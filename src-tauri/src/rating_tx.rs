/* Flashki — rating_tx.rs (المهمة 01: سلامة التقييم والترحيل على سطح المكتب)
   ─────────────────────────────────────────────────────────────────────────────
   معاملة SQLite حقيقية على اتصال واحد ثابت:
   1) rate_card_atomic  — تحديث حالة البطاقة + إدراج المراجعة في معاملة واحدة
      (BEGIN IMMEDIATE … COMMIT) مع فرز rating_uid يمنع تكرار حدث التقييم
      (نقر مزدوج / إعادة إرسال بعد انقطاع). عند أي فشل: ROLLBACK كامل
      واستعادة إعدادات الاتصال، فلا يظهر أبداً نصف حفظ.
   2) migrate_database  — ترحيل المخطط داخل معاملة واحدة على اتصال ثابت،
      بعد نسخة احتياطية متسقة قابلة للفتح (VACUUM INTO + تحقق بالفتح والاستعلام)،
      وتحقق أعداد الصفوف والفهارس والعلاقات قبل الاعتماد. إن تعذرت النسخة
      الاحتياطية لا يبدأ الترحيل إطلاقاً والقاعدة كما هي.
   هذا الملف مستقل عن tauri عمداً (rusqlite + serde_json فقط) كي تُختبر منطق
   المعاملات فعلياً بهيئة اختبار مستقلة (rating_tx_tests) دون بناء مكدس Tauri.

   3) rate_question_atomic — المسار الفعلي للتقييم في نموذج (معنى + سؤال): تحديث
      حالة السؤال + مرآة البطاقة (أعمدة الحالة) + تأخير الأسئلة الشقيقة + إدراج
      المراجعة، كلها في معاملة واحدة على الاتصال الثابت نفسه، بفرز rating_uid
      قبل أي كتابة. كان هذا المسار على سطح المكتب متسلسلاً عبر جسر
      tauri-plugin-sql (اتصال من مجموعة اتصالات، بلا معاملة ولا فرز تكرار). */

use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/* علامة القيد القديم (v1.7.4): CHECK (ease_factor BETWEEN 1.3 AND 3.0) بينما
   الخوارزمية تنتج حتى 3.2 — أي حفظ ease>3.0 يُرفض. الترحيل يعيد بناء cards. */
pub const OLD_CHECK_MARK: &str = "BETWEEN 1.3 AND 3.0";

pub const CARD_UPSERT_SQL: &str = "INSERT INTO cards (id, deck_id, front, back, hint, tags, audio_front, audio_back, image_path, generated_from, lang, cefr, example, example_translation, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25) ON CONFLICT(id) DO UPDATE SET id=excluded.id, deck_id=excluded.deck_id, front=excluded.front, back=excluded.back, hint=excluded.hint, tags=excluded.tags, audio_front=excluded.audio_front, audio_back=excluded.audio_back, image_path=excluded.image_path, generated_from=excluded.generated_from, lang=excluded.lang, cefr=excluded.cefr, example=excluded.example, example_translation=excluded.example_translation, ease_factor=excluded.ease_factor, interval_days=excluded.interval_days, repetitions=excluded.repetitions, lapses=excluded.lapses, status=excluded.status, due_date=excluded.due_date, suspended_until=excluded.suspended_until, last_review_at=excluded.last_review_at, created_at=excluded.created_at, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at";

pub const REVIEW_INSERT_SQL: &str = "INSERT INTO reviews (card_id, deck_id, rating, reviewed_at, reviewed_local_date, duration_ms, session_id, rating_uid) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)";

const CARDS_MIG_DDL: &str = "CREATE TABLE cards_mig (id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id), front TEXT NOT NULL, back TEXT NOT NULL, hint TEXT DEFAULT '', tags TEXT DEFAULT '[]', audio_front TEXT, audio_back TEXT, image_path TEXT, generated_from TEXT REFERENCES ai_generations(id) ON DELETE SET NULL, lang TEXT, cefr TEXT CHECK (cefr IS NULL OR cefr IN ('A1','A2','B1','B2','C1','C2')), example TEXT DEFAULT '', example_translation TEXT DEFAULT '', ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.2), interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0), repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0), lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0), status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended')), due_date INTEGER NOT NULL, suspended_until INTEGER, last_review_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)";

const CARDS_MIG_INDEXES: [&str; 4] = [
    "CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(due_date, status) WHERE deleted_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck_id) WHERE deleted_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_cards_cefr ON cards(cefr) WHERE deleted_at IS NULL AND cefr IS NOT NULL",
    "CREATE INDEX IF NOT EXISTS idx_cards_generated ON cards(generated_from) WHERE generated_from IS NOT NULL",
];

/* ── اتصال ثابت بإعدادات موحدة: WAL + مفاتيح أجنبية مفعلة + مهلة قفل ──
   (+31) مستخدمة في الاختبارات فقط (تطبيق الإنتاج يفتح عبر open_db_file) —
   تُستبعد من بناء الإنتاج لصمت تحذير dead_code. */
#[cfg(test)]
pub fn open_conn(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    )?;
    configure_conn(&conn)?;
    Ok(conn)
}

/* اتصال المعاملات في التطبيق: يفتح ملف القاعدة الذي أنشأه tauri-plugin-sql فقط،
   بلا CREATE — إن غاب الملف يظهر خطأ واضحاً بدل إنشاء قاعدة فارغة في مكان
   خاطئ ثم قراءة «قاعدة غير جاهزة» منها طوال الجلسة. الإعدادات نفسها في كل المسارات. */
pub fn open_db_file(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    configure_conn(&conn)?;
    Ok(conn)
}

fn configure_conn(conn: &Connection) -> rusqlite::Result<()> {
    conn.busy_timeout(std::time::Duration::from_millis(4000))?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
    Ok(())
}

/* ── مسار ملف القاعدة: tauri-plugin-sql يحل «sqlite:flashki.db» إلى
   {app_config_dir}/flashki.db حصراً (DbPool::connect في 2.6.0، النسخة المقفولة في
   Cargo.lock)، على كل المنصات بلا استثناء. الاتصال الثابت يفتح الملف نفسه: لو فتح
   ملفاً في مجلد آخر انفصلت قراءة الواجهة (عبر الملحق) عن كتابة التقييم (هنا).
   لا يُبحث عن ملف في مجلدات أخرى ولا يُنشأ الملف هنا. إن تعذر حل مجلد الإعدادات
   نفسه تُجرَّب مجلدات البيانات بترتيب ثابت، وإن تعذر كل شيء فخطأ واضح لا مسار
   مخترع. ── */
pub const DB_FILE_NAME: &str = "flashki.db";
pub fn resolve_db_path_in(
    config_dir: Option<PathBuf>,
    data_dir: Option<PathBuf>,
    local_data_dir: Option<PathBuf>,
) -> Result<PathBuf, String> {
    [config_dir, data_dir, local_data_dir]
        .into_iter()
        .flatten()
        .next()
        .map(|d| d.join(DB_FILE_NAME))
        .ok_or_else(|| "تعذر تحديد مجلد قاعدة البيانات".to_string())
}

/* ── غلاف الاتصال الثابت (يستدعيه lib.rs داخل قفل التطبيق): الفتحة تُفتح مرة
   واحدة، وبعد كل طلب يُفحص الاتصال — لو بقيت معاملة مفتوحة بعد فشل (تعذر
   ROLLBACK نفسه) يُهمل الاتصال (إغلاقه يرجع ما لم يُعتمد) ويُفتح آخر نظيف بإعدادات
   الإنتاج في الطلب التالي، فلا تبقى حالة نصف مفتوحة على عمر التطبيق. ── */
pub fn with_cached_conn<T>(
    slot: &mut Option<Connection>,
    open: impl FnOnce() -> Result<Connection, String>,
    f: impl FnOnce(&Connection) -> Result<T, String>,
) -> Result<T, String> {
    if slot.is_none() {
        *slot = Some(open()?);
    }
    let out = f(slot.as_ref().unwrap());
    let stuck = !slot.as_ref().unwrap().is_autocommit();
    if stuck {
        *slot = None;
    }
    out
}

/* جداول التطبيق موجودة في الملف المفتوح؟ ملف فارغ أو ملف آخر في موقع القاعدة
   يُرفض بوضوح (DB_NOT_READY) قبل أي كتابة — لا مسار بديل عبر الجسر. */
pub fn require_tables(conn: &Connection, tables: &[&str]) -> Result<(), String> {
    let mut names = String::new();
    for t in tables {
        if !names.is_empty() {
            names.push(',');
        }
        names.push('\'');
        names.push_str(t);
        names.push('\'');
    }
    let n: i64 = conn
        .query_row(
            &format!("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ({})", names),
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    if (n as usize) < tables.len() {
        return Err("DB_NOT_READY: flashki tables missing".to_string());
    }
    Ok(())
}

fn set_foreign_keys(conn: &Connection, on: bool) {
    let _ = conn.pragma_update(None, "foreign_keys", if on { "ON" } else { "OFF" });
}

/* ── إغلاق معاملة موحّد: فشل COMMIT يُرجِع أيضاً (لا تُترك معاملة مفتوحة على
   الاتصال الثابت)، وإعدادات الاتصال تُستعاد في كل المسارات ── */
fn finish_tx<T>(conn: &Connection, res: Result<T, String>) -> Result<T, String> {
    let out = match res {
        Ok(v) => match conn.execute_batch("COMMIT;") {
            Ok(()) => Ok(v),
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK;");
                Err(format!("COMMIT failed: {}", e))
            }
        },
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK;");
            Err(e)
        }
    };
    set_foreign_keys(conn, true); /* استعادة إعدادات الاتصال حتى عند الفشل */
    out
}

/* ── نقطة إيقاف عملية حقيقية (اختبارات القبول فقط) ──
   في بناء الاختبار: إذا ضُبط FLASHKI_TX_CRASH على اسم النقطة تُكتب علامة
   «جاهز» (FLASHKI_TX_CRASH_READY) وتتوقف العملية مكانها حتى يقتلها الاختبار
   الأب (SIGKILL) — فتُترك المعاملة مفتوحة على ملف SQLite حقيقي كما في انقطاع
   الكهرباء. في بناء الإنتاج: لا شيء إطلاقاً. */
#[cfg(test)]
fn crash_point(tag: &str) {
    let Ok(want) = std::env::var("FLASHKI_TX_CRASH") else { return };
    if want != tag {
        return;
    }
    match std::env::var("FLASHKI_TX_CRASH_READY") {
        Ok(path) if !path.is_empty() => {
            let _ = std::fs::write(&path, b"ready");
            loop {
                std::thread::sleep(std::time::Duration::from_secs(3600));
            }
        }
        _ => std::process::abort(),
    }
}
#[cfg(not(test))]
#[inline(always)]
fn crash_point(_tag: &str) {}

/* ── قراءة قيم JSON (البنية snake_case المرسلة من db.js) ── */
fn jv_to_sql(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else {
                SqlValue::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        _ => SqlValue::Null,
    }
}
fn row_vals(row: &Value, keys: &[&str]) -> Vec<SqlValue> {
    keys.iter()
        .map(|k| jv_to_sql(row.get(*k).unwrap_or(&Value::Null)))
        .collect()
}
pub const CARD_COLS: [&str; 25] = [
    "id", "deck_id", "front", "back", "hint", "tags", "audio_front", "audio_back", "image_path",
    "generated_from", "lang", "cefr", "example", "example_translation", "ease_factor",
    "interval_days", "repetitions", "lapses", "status", "due_date", "suspended_until",
    "last_review_at", "created_at", "updated_at", "deleted_at",
];
pub const REVIEW_COLS: [&str; 8] = [
    "card_id", "deck_id", "rating", "reviewed_at", "reviewed_local_date", "duration_ms",
    "session_id", "rating_uid",
];

/* ═════════ التقييم الذري ═════════ */
pub struct RateOutcome {
    pub id: i64,
    pub deduplicated: bool,
}

pub fn rate_card_atomic(
    conn: &Connection,
    card_row: &Value,
    review_row: &Value,
) -> Result<RateOutcome, String> {
    let uid = jstr_val(review_row.get("rating_uid")).filter(|s| !s.is_empty());
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("BEGIN failed: {}", e))?;
    let res = (|| -> Result<RateOutcome, String> {
        /* فرز التكرار: نفس rating_uid → أعِد معرف الحدث الموجود دون إدراج جديد */
        if let Some(u) = &uid {
            let existing: Option<i64> = conn
                .query_row(
                    "SELECT id FROM reviews WHERE rating_uid = ?1 LIMIT 1",
                    params![u],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(id) = existing {
                return Ok(RateOutcome { id, deduplicated: true });
            }
        }
        /* تحديث حالة البطاقة — UPSERT بلا حذف ضمني فلا يطلق CASCADE على المراجعات */
        conn.execute(CARD_UPSERT_SQL, params_from_iter(row_vals(card_row, &CARD_COLS)))
            .map_err(|e| format!("card upsert: {}", e))?;
        crash_point("rate_card_between_writes");
        /* إدراج المراجعة مع rating_uid */
        conn.execute(
            REVIEW_INSERT_SQL,
            params_from_iter(row_vals(review_row, &REVIEW_COLS)),
        )
        .map_err(|e| format!("review insert: {}", e))?;
        let id: i64 = conn
            .query_row("SELECT last_insert_rowid()", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        Ok(RateOutcome { id, deduplicated: false })
    })();
    finish_tx(conn, res)
}

/* ═════════ التقييم الذري للسؤال (نموذج معنى + سؤال) ═════════
   نفس عبارات مسار wasm في db.js حرفياً وبالترتيب نفسه: تحديث حالة السؤال
   (UPSERT بلا حذف ضمني) ← تحديث أعمدة الحالة في مرآة البطاقة ← تأخير الأسئلة
   الشقيقة ومراياها ← إدراج المراجعة آخراً (مفتاحها الأجنبي يحمي المرآة).
   معرّف rating_uid يُفحص أولاً داخل المعاملة: حدث التقييم الواحد يُسجَّل مرة
   واحدة مهما تكرر الطلب. يعيد {id, deduplicated}. */
pub const QUESTION_COLS: [&str; 23] = [
    "id", "meaning_id", "deck_id", "skill", "direction", "prompt_lang", "answer_lang",
    "ambiguous", "hint", "hold_until", "anki_card_id", "anki_deck_name", "ease_factor",
    "interval_days", "repetitions", "lapses", "status", "due_date", "suspended_until",
    "last_review_at", "created_at", "updated_at", "deleted_at",
];
pub const QUESTION_UPSERT_SQL: &str = "INSERT INTO questions (id, meaning_id, deck_id, skill, direction, prompt_lang, answer_lang, ambiguous, hint, hold_until, anki_card_id, anki_deck_name, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23) ON CONFLICT(id) DO UPDATE SET id=excluded.id, meaning_id=excluded.meaning_id, deck_id=excluded.deck_id, skill=excluded.skill, direction=excluded.direction, prompt_lang=excluded.prompt_lang, answer_lang=excluded.answer_lang, ambiguous=excluded.ambiguous, hint=excluded.hint, hold_until=excluded.hold_until, anki_card_id=excluded.anki_card_id, anki_deck_name=excluded.anki_deck_name, ease_factor=excluded.ease_factor, interval_days=excluded.interval_days, repetitions=excluded.repetitions, lapses=excluded.lapses, status=excluded.status, due_date=excluded.due_date, suspended_until=excluded.suspended_until, last_review_at=excluded.last_review_at, created_at=excluded.created_at, updated_at=excluded.updated_at, deleted_at=excluded.deleted_at";
pub const ANCHOR_UPDATE_SQL: &str = "UPDATE cards SET ease_factor=?1, interval_days=?2, repetitions=?3, lapses=?4, status=?5, due_date=?6, suspended_until=?7, last_review_at=?8, updated_at=?9 WHERE id=?10";
pub const SIBLING_QUESTION_UPDATE_SQL: &str =
    "UPDATE questions SET due_date=?1, hold_until=?2, updated_at=?3 WHERE id=?4";
pub const SIBLING_ANCHOR_UPDATE_SQL: &str = "UPDATE cards SET due_date=?1, updated_at=?2 WHERE id=?3";
const ANCHOR_COLS: [&str; 10] = [
    "ease_factor", "interval_days", "repetitions", "lapses", "status", "due_date",
    "suspended_until", "last_review_at", "updated_at", "id",
];

pub fn rate_question_atomic(
    conn: &Connection,
    question_row: &Value,
    anchor: &Value,
    siblings: &[Value],
    review_row: &Value,
) -> Result<RateOutcome, String> {
    let uid = jstr_val(review_row.get("rating_uid")).filter(|s| !s.is_empty());
    let qid = jstr_val(question_row.get("id")).unwrap_or_default();
    if qid.is_empty() {
        return Err("rate_question_atomic: صف السؤال بلا معرف".to_string());
    }
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("BEGIN failed: {}", e))?;
    let res = (|| -> Result<RateOutcome, String> {
        if let Some(id) = existing_review_id(conn, uid.as_deref())? {
            return Ok(RateOutcome { id, deduplicated: true });
        }
        conn.execute(
            QUESTION_UPSERT_SQL,
            params_from_iter(row_vals(question_row, &QUESTION_COLS)),
        )
        .map_err(|e| format!("question upsert: {}", e))?;
        conn.execute(ANCHOR_UPDATE_SQL, params_from_iter(row_vals(anchor, &ANCHOR_COLS)))
            .map_err(|e| format!("anchor update: {}", e))?;
        for s in siblings {
            conn.execute(
                SIBLING_QUESTION_UPDATE_SQL,
                params![
                    jv_to_sql(s.get("due_date").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("hold_until").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("updated_at").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("id").unwrap_or(&Value::Null)),
                ],
            )
            .map_err(|e| format!("sibling update: {}", e))?;
            conn.execute(
                SIBLING_ANCHOR_UPDATE_SQL,
                params![
                    jv_to_sql(s.get("due_date").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("updated_at").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("id").unwrap_or(&Value::Null)),
                ],
            )
            .map_err(|e| format!("sibling anchor update: {}", e))?;
        }
        crash_point("question_between_writes");
        conn.execute(
            REVIEW_INSERT_SQL,
            params_from_iter(row_vals(review_row, &REVIEW_COLS)),
        )
        .map_err(|e| format!("review insert: {}", e))?;
        let id: i64 = conn
            .query_row("SELECT last_insert_rowid()", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        Ok(RateOutcome { id, deduplicated: false })
    })();
    finish_tx(conn, res)
}

/* معرف حدث المراجعة الموجود مسبقاً لهذا rating_uid (داخل معاملة مفتوحة) */
fn existing_review_id(conn: &Connection, uid: Option<&str>) -> Result<Option<i64>, String> {
    let Some(u) = uid else { return Ok(None) };
    conn.query_row(
        "SELECT id FROM reviews WHERE rating_uid = ?1 LIMIT 1",
        params![u],
        |r| r.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

/* ═════════ المهمة 03 (+15): تراجع واحد عن آخر تقييم ═════════
   حذف حدث المراجعة الملغى + استعادة الحالة السابقة في معاملة واحدة عبر finish_tx:
   صف السؤال إن وُجد، ثم مرآة البطاقة، ثم مواعيد الأسئلة الشقيقة وحبسها كما كانت
   قبل التقييم. الحدث الملغى يخرج من التدريب كلياً. الحذف الثنائي لنفس المعرف →
   خطأ (أمانة التراجع). فشل أي خطوة أو فشل COMMIT نفسه → ROLLBACK كامل مع استعادة
   إعدادات الاتصال — لا حالة نصف محفوظة على الاتصال الثابت. */
pub fn undo_last_review(
    conn: &Connection,
    review_uid: &str,
    card_row: &Value,
    question_row: Option<&Value>,
    siblings: &[Value],
) -> Result<Value, String> {
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("BEGIN failed: {}", e))?;
    let res = (|| -> Result<Value, String> {
        let deleted = conn
            .execute("DELETE FROM reviews WHERE rating_uid = ?1", params![review_uid])
            .map_err(|e| format!("delete review {}: {}", review_uid, e))?;
        if deleted == 0 {
            return Err(format!(
                "حدث المراجعة {} غير موجود — ربما تراجعت عنه سابقاً",
                review_uid
            ));
        }
        crash_point("undo_between_writes");
        let mut restored_question: Option<String> = None;
        if let Some(q) = question_row {
            conn.execute(
                QUESTION_UPSERT_SQL,
                params_from_iter(row_vals(q, &QUESTION_COLS)),
            )
            .map_err(|e| format!("restore question: {}", e))?;
            restored_question = jstr_val(q.get("id"));
        }
        conn.execute(
            CARD_UPSERT_SQL,
            params_from_iter(row_vals(card_row, &CARD_COLS)),
        )
        .map_err(|e| format!("restore card: {}", e))?;
        for s in siblings {
            conn.execute(
                SIBLING_QUESTION_UPDATE_SQL,
                params![
                    jv_to_sql(s.get("due_date").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("hold_until").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("updated_at").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("id").unwrap_or(&Value::Null)),
                ],
            )
            .map_err(|e| format!("sibling restore: {}", e))?;
            conn.execute(
                SIBLING_ANCHOR_UPDATE_SQL,
                params![
                    jv_to_sql(s.get("due_date").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("updated_at").unwrap_or(&Value::Null)),
                    jv_to_sql(s.get("id").unwrap_or(&Value::Null)),
                ],
            )
            .map_err(|e| format!("sibling anchor restore: {}", e))?;
        }
        let restored_id: String = card_row["id"]
            .as_str()
            .map(|s| s.to_string())
            .unwrap_or_default();
        Ok(json!({
            "ran": true, "changed": true,
            "review_uid": review_uid,
            "restored_card_id": restored_id,
            "restored_question_id": restored_question
        }))
    })();
    finish_tx(conn, res)
}

/* ═════════ (+15) معاملة عامة لحفظ البطاقة على سطح المكتب ═════════
   حفظ البطاقة = (معنى + سؤال + مرآة anchor) كان يُنفَّذ متسلسلاً عبر الجسر — أي
   فشل في منتصفه يترك نصف حفظ. الآن: قائمة عبارات {sql, params} من db.js تُنفَّذ
   كلها في معاملة واحدة BEGIN IMMEDIATE … COMMIT على الاتصال الثابت، مع فحص
   foreign_key_check قبل الاعتماد، وfinish_tx يتراجع عند أي فشل (بما فيه فشل
   COMMIT) ويستعيد إعدادات الاتصال. أي عبارة فاشلة = لم يتغير شيء إطلاقاً. */
pub fn run_statements_atomic(conn: &Connection, statements: &[Value]) -> Result<Value, String> {
    if statements.is_empty() {
        return Ok(json!({ "ran": false, "changed": false, "statements": 0 }));
    }
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("BEGIN failed: {}", e))?;
    let res = (|| -> Result<Value, String> {
        for (i, st) in statements.iter().enumerate() {
            let sql = jstr_val(st.get("sql")).unwrap_or_default();
            if sql.trim().is_empty() {
                return Err(format!("العبارة {} بلا SQL", i + 1));
            }
            let mut stmt = conn
                .prepare(&sql)
                .map_err(|e| format!("prepare #{}: {}", i + 1, e))?;
            let empty: Vec<Value> = Vec::new();
            let params_json = st.get("params").and_then(|p| p.as_array()).unwrap_or(&empty);
            for (pi, p) in params_json.iter().enumerate() {
                stmt.raw_bind_parameter(pi + 1, jv_to_sql(p))
                    .map_err(|e| format!("bind #{}: {}", i + 1, e))?;
            }
            {
                let mut rows = stmt.raw_query();
                while let Some(row) = rows.next().map_err(|e| format!("exec #{}: {}", i + 1, e))? {
                    let _ = row;
                }
            }
            if i == 0 && statements.len() > 1 {
                crash_point("save_between_statements");
            }
        }
        let fk = fk_violations(conn)?;
        if !fk.is_empty() {
            return Err(format!("foreign_key_check فشل داخل المعاملة: {}", fk));
        }
        Ok(json!({ "ran": true, "changed": true, "statements": statements.len() }))
    })();
    finish_tx(conn, res)
}

/* انتهاكات المفاتيح الخارجية الحالية (داخل معاملة مفتوحة) — حتى 5 للرسالة */
fn fk_violations(conn: &Connection) -> Result<String, String> {
    let mut stmt = conn
        .prepare("PRAGMA foreign_key_check")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.raw_query();
    let mut out: Vec<String> = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let t: String = row.get(0).map_err(|e| e.to_string())?;
        let rid: i64 = row.get(1).map_err(|e| e.to_string())?;
        out.push(format!("{}#{}", t, rid));
        if out.len() >= 5 {
            break;
        }
    }
    Ok(out.join(", "))
}

fn jstr_val(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) => Some(s.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

/* صف مراجعة تجهيزي عام — تستخدمه اختبارات backup_tx (بنية صف JS بعد buildRow).
   (+31) تجهيزة اختبارات حصراً — تُستبعد من بناء الإنتاج لصمت تحذير dead_code. */
#[cfg(test)]
pub fn review_row_fixture(uid: Option<&str>, card_id: &str) -> Value {
    serde_json::json!({
        "card_id": card_id, "deck_id": "dk1", "rating": 3,
        "reviewed_at": 1700000000000i64, "reviewed_local_date": "2026-12-24",
        "duration_ms": 1500, "session_id": null,
        "rating_uid": uid
    })
}

/* ═════════ فحوصات المخطط ═════════ */
pub fn needs_cards_rebuild(conn: &Connection) -> Result<bool, String> {
    let sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='cards'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(sql.map(|s| s.contains(OLD_CHECK_MARK)).unwrap_or(false))
}
pub fn has_rating_uid(conn: &Connection) -> Result<bool, String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(reviews)")
        .map_err(|e| e.to_string())?;
    let mut found = false;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let name: String = row.get(1).map_err(|e| e.to_string())?;
        if name == "rating_uid" {
            found = true;
        }
    }
    Ok(found)
}
fn count_table(conn: &Connection, table: &str) -> Result<i64, String> {
    let sql = format!("SELECT COUNT(*) FROM {}", table);
    conn.query_row(&sql, [], |r| r.get(0))
        .map_err(|e| e.to_string())
}

/* ═════════ الترحيل الآمن ═════════ */
/* 0) فحص مسبق بلا أي تعديل: أعمدة cards يجب أن تطابق ما يُنسخ بالاسم، وتُسجَّل
      أسماء الفهارس قبل البدء. 1) نسخة احتياطية متسقة قابلة للفتح: VACUUM INTO خارج
      المعاملة، ثم فتح النسخة والاستعلام عنها ومطابقة أعدادها مع القاعدة الحية —
      إن فشل أي شيء يُلغى الترحيل ولا تُمس القاعدة. 2) إعادة البناء داخل معاملة
      واحدة على الاتصال الثابت. 3) تحقق قبل الاعتماد: أعداد البطاقات والأقسام
      والمراجعات، تطابق المحتوى مع النسخة الاحتياطية (عبارة EXCEPT على كل الأعمدة)،
      أسماء الفهارس، وforeign_key_check. 4) استعادة إعدادات الاتصال في كل المسارات،
      وROLLBACK إذا فشل COMMIT. */
pub fn migrate_database(
    conn: &Connection,
    db_path: &Path,
    backup_path: &Path,
) -> Result<Value, String> {
    let needs_rebuild = needs_cards_rebuild(conn)?;
    let add_uid = !has_rating_uid(conn)?;
    if !needs_rebuild && !add_uid {
        /* مخطط محدث — ضمان فهرس uid فقط (schema.sql لا ينشئه عمداً: القواعد القديمة
           بلا العمود وينهار CREATE INDEX عليها قبل الترحيل) */
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(rating_uid) WHERE rating_uid IS NOT NULL",
            [],
        )
        .map_err(|e| format!("idx_reviews_uid: {}", e))?;
        return Ok(json!({
            "ran": false, "changed": false,
            "db_path": db_path.to_string_lossy(),
            "duplicate_uids": count_duplicate_uids(conn)?,
            "message": "المخطط محدث — لا ترحيل مطلوب"
        }));
    }
    /* فحص مسبق: لا نسخة احتياطية ولا ترحيل إذا كان مخطط cards لا يُنسخ بأمان */
    let indexes_before = index_list(conn)?;
    let fk_before = count_fk_violations(conn)?;
    if needs_rebuild {
        check_card_columns(&table_columns(conn, "cards")?)?;
    }
    /* لا يبدأ الترحيل إذا تعذرت النسخة الاحتياطية */
    if backup_path.exists() {
        let _ = std::fs::remove_file(backup_path);
    }
    conn.execute(
        "VACUUM INTO ?1",
        params![backup_path.to_string_lossy().to_string()],
    )
    .map_err(|e| {
        format!(
            "backup failed (VACUUM INTO): {} — أُلغي الترحيل والقاعدة كما هي",
            e
        )
    })?;
    let rows_before = count_table(conn, "cards")?;
    let reviews_before = count_table(conn, "reviews")?;
    let decks_before = count_table(conn, "decks")?;
    verify_backup(conn, backup_path, rows_before, reviews_before)?;
    /* النسخة الاحتياطية تُرفَق بالاتصال للمطابقة بعدها (لا تُقرأ منها إلا صفوف) */
    conn.execute(
        "ATTACH DATABASE ?1 AS mig_bk",
        params![backup_path.to_string_lossy().to_string()],
    )
    .map_err(|e| format!("backup attach: {} — أُلغي الترحيل والقاعدة كما هي", e))?;

    /* تعطيل FK خارج المعاملة (كي لا يطلق DROP CASCADE على المراجعات) ثم معاملة واحدة */
    set_foreign_keys(conn, false);
    let outcome = (|| -> Result<Value, String> {
        conn.execute_batch("BEGIN IMMEDIATE;")
            .map_err(|e| format!("BEGIN failed: {}", e))?;
        let res = (|| -> Result<Value, String> {
            let mut rows_after = rows_before;
            if needs_rebuild {
                conn.execute_batch(CARDS_MIG_DDL)
                    .map_err(|e| format!("cards_mig DDL: {}", e))?;
                /* نسخ بأعمدة مسمّاة: لا يُفترض ترتيب أعمدة القاعدة القديمة */
                conn.execute(&cards_mig_copy_sql(), [])
                    .map_err(|e| format!("cards_mig copy: {}", e))?;
                conn.execute("DROP TABLE cards", [])
                    .map_err(|e| format!("cards_mig drop: {}", e))?;
                conn.execute("ALTER TABLE cards_mig RENAME TO cards", [])
                    .map_err(|e| format!("cards_mig rename: {}", e))?;
                for st in CARDS_MIG_INDEXES.iter() {
                    conn.execute(st, []).map_err(|e| format!("index: {}", e))?;
                }
                rows_after = count_table(conn, "cards")?;
                if rows_after != rows_before {
                    return Err(format!(
                        "عدد البطاقات تغير بعد الترحيل: {} → {}",
                        rows_before, rows_after
                    ));
                }
            }
            crash_point("migration_midway");
            if add_uid {
                conn.execute("ALTER TABLE reviews ADD COLUMN rating_uid TEXT", [])
                    .map_err(|e| format!("add rating_uid: {}", e))?;
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(rating_uid) WHERE rating_uid IS NOT NULL",
                    [],
                )
                .map_err(|e| format!("idx_reviews_uid: {}", e))?;
            }
            /* تحقق الأعداد: المراجعات والأقسام لا تمسها إعادة البناء */
            let reviews_after = count_table(conn, "reviews")?;
            if reviews_after != reviews_before {
                return Err(format!(
                    "عدد المراجعات تغير بعد الترحيل: {} → {}",
                    reviews_before, reviews_after
                ));
            }
            let decks_after = count_table(conn, "decks")?;
            if decks_after != decks_before {
                return Err(format!(
                    "عدد الأقسام تغير بعد الترحيل: {} → {}",
                    decks_before, decks_after
                ));
            }
            let uid_now = has_rating_uid(conn)?;
            if add_uid && !uid_now {
                return Err("عمود rating_uid غائب بعد الترحيل".to_string());
            }
            /* تحقق الفهارس بالاسم: كل فهرس سابق (خارج cards التي أُعيد بناؤها) باقٍ،
               والفهارس الأساسية وفهرس uid موجودة */
            let indexes_after = index_list(conn)?;
            let dropped = dropped_card_indexes(&indexes_before, &indexes_after);
            verify_indexes(&indexes_before, &indexes_after, uid_now)?;
            verify_content(conn)?;
            /* تحقق العلاقات: لا مخالفة مفتاح أجنبي تُضافها إعادة البناء */
            let fk_after = count_fk_violations(conn)?;
            if fk_after != fk_before {
                return Err(format!(
                    "foreign_key_check فشل بعد الترحيل: {} مخالفة (قبل الترحيل {})",
                    fk_after, fk_before
                ));
            }
            Ok(json!({
                "ran": true, "changed": true,
                "cards_rebuilt": needs_rebuild,
                "uid_column_added": add_uid,
                "rows_before": rows_before,
                "rows_after": rows_after,
                "decks": decks_after,
                "reviews_before": reviews_before,
                "reviews_after": reviews_after,
                "indexes": indexes_after.len(),
                "indexes_before": indexes_before.len(),
                "dropped_card_indexes": dropped,
                "content_verified": true,
                "fk_violations_before": fk_before,
                "duplicate_uids": count_duplicate_uids(conn)?,
                "backup_path": backup_path.to_string_lossy(),
                "db_path": db_path.to_string_lossy()
            }))
        })();
        finish_tx(conn, res)
    })();
    let _ = conn.execute_batch("DETACH DATABASE mig_bk;");
    outcome
}

fn cards_mig_copy_sql() -> String {
    let cols = CARD_COLS.join(", ");
    format!("INSERT INTO cards_mig ({cols}) SELECT {cols} FROM cards")
}

/* أعمدة جدول بترتيبها */
fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", table))
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut names = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        names.push(row.get::<_, String>(1).map_err(|e| e.to_string())?);
    }
    Ok(names)
}

/* مخطط cards القديم يجب أن يحمل أعمدة الإنتاج الـ25 بالضبط: عمود ناقص يعجز
   النسخ، وزائد سيُفقد مع إعادة البناء — فيُلغى الترحيل والقاعدة كما هي */
fn check_card_columns(cols: &[String]) -> Result<(), String> {
    let missing: Vec<&str> = CARD_COLS
        .iter()
        .copied()
        .filter(|c| !cols.iter().any(|x| x == c))
        .collect();
    if !missing.is_empty() {
        return Err(format!(
            "مخطط cards القديم ناقص أعمدة لا يستطيع الترحيل نسخها: {} — أُلغي الترحيل والقاعدة كما هي",
            missing.join(", ")
        ));
    }
    let extra: Vec<&String> = cols
        .iter()
        .filter(|x| !CARD_COLS.iter().any(|c| *c == x.as_str()))
        .collect();
    if !extra.is_empty() {
        return Err(format!(
            "مخطط cards يحمل أعمدة غير متوقعة سيُفقدها الترحيل: {} — أُلغي الترحيل والقاعدة كما هي",
            extra.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")
        ));
    }
    Ok(())
}

/* الفهارس المسماة (الاسم، الجدول) — فهارس PK التلقائية مستثناة */
fn index_list(conn: &Connection) -> Result<Vec<(String, String)>, String> {
    let mut stmt = conn
        .prepare("SELECT name, tbl_name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

const CARDS_MIG_INDEX_NAMES: [&str; 4] = [
    "idx_cards_due", "idx_cards_deck", "idx_cards_cefr", "idx_cards_generated",
];
pub const REQUIRED_INDEXES: [&str; 8] = [
    "idx_cards_due", "idx_cards_deck", "idx_cards_cefr", "idx_cards_generated",
    "idx_reviews_card", "idx_reviews_date", "idx_reviews_deck", "idx_decks_deleted",
];
pub const UID_INDEX: &str = "idx_reviews_uid";

fn verify_indexes(
    before: &[(String, String)],
    after: &[(String, String)],
    uid_present: bool,
) -> Result<(), String> {
    let has = |name: &str| after.iter().any(|(n, _)| n == name);
    let mut missing: Vec<&str> = Vec::new();
    for (name, table) in before {
        if table != "cards" && !has(name) {
            missing.push(name.as_str());
        }
    }
    for name in REQUIRED_INDEXES.iter() {
        if !has(name) {
            missing.push(name);
        }
    }
    if uid_present && !has(UID_INDEX) {
        missing.push(UID_INDEX);
    }
    if !missing.is_empty() {
        return Err(format!(
            "فهارس مفقودة بعد الترحيل: {}",
            missing.join(", ")
        ));
    }
    Ok(())
}

/* فهارس على cards من غير فهارس الإنتاج تُفقد مع إعادة البناء — تُبلَّغ ولا تُفشل */
fn dropped_card_indexes(before: &[(String, String)], after: &[(String, String)]) -> Vec<String> {
    before
        .iter()
        .filter(|(name, table)| {
            table == "cards"
                && !CARDS_MIG_INDEX_NAMES.contains(&name.as_str())
                && !after.iter().any(|(n, _)| n == name)
        })
        .map(|(name, _)| name.clone())
        .collect()
}

/* مطابقة المحتوى مع النسخة الاحتياطية المرفقة (mig_bk): كل صف في الأصل موجود
   بالمثل في المخطط الجديد وبالعكس — على كل أعمدة cards وأعمدة المراجعات القديمة */
fn verify_content(conn: &Connection) -> Result<(), String> {
    let card_cols = CARD_COLS.join(", ");
    for (table, cols) in [
        ("cards", card_cols.as_str()),
        (
            "reviews",
            "card_id, deck_id, rating, reviewed_at, reviewed_local_date, duration_ms, session_id",
        ),
    ] {
        let lost: i64 = conn
            .query_row(
                &format!("SELECT COUNT(*) FROM (SELECT {cols} FROM mig_bk.{table} EXCEPT SELECT {cols} FROM main.{table})"),
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("content check {}: {}", table, e))?;
        let gained: i64 = conn
            .query_row(
                &format!("SELECT COUNT(*) FROM (SELECT {cols} FROM main.{table} EXCEPT SELECT {cols} FROM mig_bk.{table})"),
                [],
                |r| r.get(0),
            )
            .map_err(|e| format!("content check {}: {}", table, e))?;
        if lost != 0 || gained != 0 {
            return Err(format!(
                "محتوى {} لا يطابق النسخة الاحتياطية بعد الترحيل (صفوف مفقودة {} / مختلفة {}) — أُلغي الترحيل",
                table, lost, gained
            ));
        }
    }
    Ok(())
}

fn count_fk_violations(conn: &Connection) -> Result<i64, String> {
    let mut stmt = conn
        .prepare("PRAGMA main.foreign_key_check")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut bad = 0i64;
    while rows.next().map_err(|e| e.to_string())?.is_some() {
        bad += 1;
    }
    Ok(bad)
}

/* عدد المراجعات التي يتكرر معرف حدثها — 0 في البيانات السليمة (يُبلَّغ للتشخيص) */
fn count_duplicate_uids(conn: &Connection) -> Result<Option<i64>, String> {
    if !has_rating_uid(conn)? {
        return Ok(None);
    }
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM reviews WHERE rating_uid IS NOT NULL AND rating_uid IN (SELECT rating_uid FROM reviews WHERE rating_uid IS NOT NULL GROUP BY rating_uid HAVING COUNT(*) > 1)",
            [],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(Some(n))
}

/* التحقق من النسخة الاحتياطية: تُفتَح في اتصال مستقل، integrity_check،
   والأعداد مطابقة للقاعدة الحية قبل أي تعديل */
fn verify_backup(
    live: &Connection,
    backup_path: &std::path::Path,
    rows_before: i64,
    reviews_before: i64,
) -> Result<(), String> {
    let bk = Connection::open_with_flags(backup_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("backup not openable: {}", e))?;
    let ok: String = bk
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| format!("backup integrity: {}", e))?;
    if ok != "ok" {
        return Err(format!("backup integrity_check = {} — أُلغي الترحيل", ok));
    }
    let bk_cards: i64 = bk
        .query_row("SELECT COUNT(*) FROM cards", [], |r| r.get::<_, i64>(0))
        .map_err(|e| format!("backup cards count: {}", e))?;
    let bk_reviews: i64 = bk
        .query_row("SELECT COUNT(*) FROM reviews", [], |r| r.get::<_, i64>(0))
        .map_err(|e| format!("backup reviews count: {}", e))?;
    let live_reviews = count_table(live, "reviews")?;
    if bk_cards != rows_before || bk_reviews != reviews_before || live_reviews != reviews_before {
        return Err(format!(
            "backup counts mismatch: cards {}/{} reviews {}/{} — أُلغي الترحيل",
            bk_cards, rows_before, bk_reviews, reviews_before
        ));
    }
    Ok(())
}

/* ═════════ اختبارات التكامل (cargo test — بيئة rusqlite الحقيقية) ═════════ */
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_db(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "flashki_txtest_{}_{}.db",
            tag,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        p
    }

    /* مخطط أساسي (مطابق لـ schema.sql الجديد) + قسم وبطاقة */
    fn init_schema(conn: &Connection, with_uid: bool) {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS ai_generations (
                id TEXT PRIMARY KEY, deck_id TEXT,
                source_type TEXT NOT NULL DEFAULT 'text' CHECK (source_type IN ('text','image')),
                source_preview TEXT DEFAULT '', cards_count INTEGER NOT NULL DEFAULT 0 CHECK (cards_count >= 0),
                prompt_used TEXT DEFAULT '', created_at INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS decks (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
                icon TEXT DEFAULT '', color TEXT DEFAULT '', position INTEGER DEFAULT 0 CHECK (position >= 0),
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
            CREATE TABLE IF NOT EXISTS cards (
                id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id),
                front TEXT NOT NULL, back TEXT NOT NULL, hint TEXT DEFAULT '', tags TEXT DEFAULT '[]',
                audio_front TEXT, audio_back TEXT, image_path TEXT,
                generated_from TEXT REFERENCES ai_generations(id) ON DELETE SET NULL,
                lang TEXT, cefr TEXT CHECK (cefr IS NULL OR cefr IN ('A1','A2','B1','B2','C1','C2')),
                example TEXT DEFAULT '', example_translation TEXT DEFAULT '',
                ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.2),
                interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
                repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
                lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
                status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended')),
                due_date INTEGER NOT NULL, suspended_until INTEGER, last_review_at INTEGER,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
            CREATE INDEX IF NOT EXISTS idx_cards_due ON cards(due_date, status) WHERE deleted_at IS NULL;
            CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck_id) WHERE deleted_at IS NULL;
            CREATE INDEX IF NOT EXISTS idx_cards_cefr ON cards(cefr) WHERE deleted_at IS NULL AND cefr IS NOT NULL;
            CREATE INDEX IF NOT EXISTS idx_cards_generated ON cards(generated_from) WHERE generated_from IS NOT NULL;
            CREATE TABLE IF NOT EXISTS reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
                deck_id TEXT NOT NULL,
                rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
                reviewed_at INTEGER NOT NULL, reviewed_local_date TEXT NOT NULL,
                duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
                session_id TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_reviews_card ON reviews(card_id);
            CREATE INDEX IF NOT EXISTS idx_reviews_date ON reviews(reviewed_local_date, deck_id);
            CREATE INDEX IF NOT EXISTS idx_reviews_deck ON reviews(deck_id, reviewed_at);
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY, deck_id TEXT,
                mode TEXT NOT NULL DEFAULT 'normal' CHECK (mode IN ('normal','cram')),
                started_at INTEGER NOT NULL, ended_at INTEGER,
                reviewed_count INTEGER NOT NULL DEFAULT 0 CHECK (reviewed_count >= 0),
                correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count <= reviewed_count));
            CREATE TABLE IF NOT EXISTS audio_cache (
                id INTEGER PRIMARY KEY AUTOINCREMENT, cache_key TEXT NOT NULL UNIQUE,
                kind TEXT NOT NULL DEFAULT 'card' CHECK (kind IN ('card','story','word','speak')),
                ref_id TEXT, voice TEXT, rate TEXT, source_text TEXT, audio_b64 TEXT NOT NULL,
                bytes INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
            ",
        )
        .unwrap();
        if with_uid {
            conn.execute("ALTER TABLE reviews ADD COLUMN rating_uid TEXT", [])
                .unwrap();
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(rating_uid) WHERE rating_uid IS NOT NULL",
                [],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO decks (id, name, created_at, updated_at) VALUES ('dk1','D1',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO cards (id, deck_id, front, back, ease_factor, interval_days, repetitions, lapses, status, due_date, created_at, updated_at)
             VALUES ('c1','dk1','die Bank','المصرف',2.5,0,0,0,'new',1,1,1)",
            [],
        )
        .unwrap();
    }

    fn card_row(ease: f64) -> Value {
        json!({
            "id": "c1", "deck_id": "dk1", "front": "die Bank", "back": "المصرف",
            "hint": "", "tags": "[]", "audio_front": null, "audio_back": null,
            "image_path": null, "generated_from": null, "lang": "de", "cefr": "B1",
            "example": "", "example_translation": "",
            "ease_factor": ease, "interval_days": 2, "repetitions": 1, "lapses": 0,
            "status": "review", "due_date": 1700000000000i64,
            "suspended_until": null, "last_review_at": null,
            "created_at": 1, "updated_at": 2, "deleted_at": null
        })
    }
    fn review_row(uid: Option<&str>, card_id: &str) -> Value {
        json!({
            "card_id": card_id, "deck_id": "dk1", "rating": 3,
            "reviewed_at": 1700000000000i64, "reviewed_local_date": "2026-12-24",
            "duration_ms": 1500, "session_id": null,
            "rating_uid": uid
        })
    }

    fn card_ease(conn: &Connection) -> f64 {
        conn.query_row("SELECT ease_factor FROM cards WHERE id='c1'", [], |r| r.get(0))
            .unwrap()
    }
    fn review_count(conn: &Connection) -> i64 {
        count_table(conn, "reviews").unwrap()
    }
    fn fk_on(conn: &Connection) -> bool {
        /* إصلاح (المهمة 01): PRAGMA foreign_keys تُعيد Integer (0/1) وليس نصاً —
           قراءة String كانت ترمي InvalidColumnType وتُسقط الاختبارات زوراً */
        let v: i64 = conn
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        v != 0
    }

    #[test]
    fn t01_rate_success_updates_card_and_inserts_review() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn, true);
        let out = rate_card_atomic(&conn, &card_row(2.65), &review_row(Some("u1"), "c1")).unwrap();
        assert!(!out.deduplicated);
        assert!(out.id > 0);
        assert_eq!(review_count(&conn), 1);
        assert!((card_ease(&conn) - 2.65).abs() < 1e-9);
        assert!(fk_on(&conn));
    }

    #[test]
    fn t02_uid_dedup_same_rating_once() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn, true);
        let a = rate_card_atomic(&conn, &card_row(2.65), &review_row(Some("uid-x"), "c1")).unwrap();
        let b = rate_card_atomic(&conn, &card_row(2.9), &review_row(Some("uid-x"), "c1")).unwrap();
        assert!(!a.deduplicated && b.deduplicated);
        assert_eq!(a.id, b.id, "إعادة الإرسال تعيد معرف الحدث الأصلي");
        assert_eq!(review_count(&conn), 1, "حدث واحد فقط رغم مرورين");
    }

    #[test]
    fn t03_fk_failure_rolls_back_card_update() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn, true);
        let before = card_ease(&conn);
        let err = rate_card_atomic(&conn, &card_row(3.1), &review_row(Some("u2"), "ghost-card"))
            .err()
            .expect("يجب أن يفشل المراجعة الشبحية");
        assert!(err.contains("review insert") || err.contains("FOREIGN KEY"), "الخطأ: {}", err);
        assert!((card_ease(&conn) - before).abs() < 1e-9, "البطاقة لم تتغير (تراجع كامل)");
        assert_eq!(review_count(&conn), 0);
        assert!(fk_on(&conn), "إعدادات الاتصال مستعادة حتى عند الفشل");
    }

    #[test]
    fn t04_failure_between_writes_rolls_back_everything() {
        /* إيقاف العملية بين الكتابتين: بطاقة صالحة + مراجعة تنتهك NOT NULL */
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn, true);
        let before = card_ease(&conn);
        let bad = json!({
            "card_id": "c1", "deck_id": "dk1", "rating": 3,
            "reviewed_at": 1700000000000i64, "reviewed_local_date": null,
            "duration_ms": 0, "session_id": null, "rating_uid": "u3"
        });
        let err = rate_card_atomic(&conn, &card_row(3.0), &bad).err().expect("يجب أن يفشل");
        assert!(err.contains("review insert"), "الفشل في الكتابة الثانية: {}", err);
        assert!((card_ease(&conn) - before).abs() < 1e-9, "لا نصف حفظ — البطاقة كما كانت");
        assert_eq!(review_count(&conn), 0);
    }

    /* قاعدة «كما تركها v1.7.4»: CHECK قديم + بلا عمود uid */
    fn make_legacy_db(path: &PathBuf) {
        {
            let conn = Connection::open(path).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
            conn.execute_batch(
                "CREATE TABLE decks (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '', icon TEXT DEFAULT '', color TEXT DEFAULT '', position INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
                CREATE TABLE cards (id TEXT PRIMARY KEY, deck_id TEXT NOT NULL REFERENCES decks(id), front TEXT NOT NULL, back TEXT NOT NULL, hint TEXT DEFAULT '', tags TEXT DEFAULT '[]', audio_front TEXT, audio_back TEXT, image_path TEXT, generated_from TEXT, lang TEXT, cefr TEXT, example TEXT DEFAULT '', example_translation TEXT DEFAULT '', ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.0), interval_days INTEGER NOT NULL DEFAULT 0, repetitions INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'new', due_date INTEGER NOT NULL, suspended_until INTEGER, last_review_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
                CREATE TABLE reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, deck_id TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4), reviewed_at INTEGER NOT NULL, reviewed_local_date TEXT NOT NULL, duration_ms INTEGER NOT NULL DEFAULT 0, session_id TEXT);
                /* إصلاح (المهمة 01): قاعدة v1.7.4 حقيقية تحمل فهارسها الثمانية —
                   كانت غائبة عن المُجهّز فيفشل تحقق «>= 7 فهارس» بعد الترحيل زوراً */
                CREATE INDEX idx_cards_due      ON cards(due_date, status) WHERE deleted_at IS NULL;
                CREATE INDEX idx_cards_deck     ON cards(deck_id) WHERE deleted_at IS NULL;
                CREATE INDEX idx_cards_cefr     ON cards(cefr) WHERE deleted_at IS NULL AND cefr IS NOT NULL;
                CREATE INDEX idx_cards_generated ON cards(generated_from) WHERE generated_from IS NOT NULL;
                CREATE INDEX idx_reviews_card   ON reviews(card_id);
                CREATE INDEX idx_reviews_date   ON reviews(reviewed_local_date, deck_id);
                CREATE INDEX idx_reviews_deck   ON reviews(deck_id, reviewed_at);
                CREATE INDEX idx_decks_deleted  ON decks(deleted_at) WHERE deleted_at IS NOT NULL;
                /* إصلاح (المهمة 01): جداول v1.7.4 المتبقية — قاعدة قديمة حقيقية تحملها
                   كاملة، وأهمها ai_generations لأن cards المرحّلة تُحيل إليها بمفتاح أجنبي */
                CREATE TABLE ai_generations (
                    id TEXT PRIMARY KEY, deck_id TEXT,
                    source_type TEXT NOT NULL DEFAULT 'text' CHECK (source_type IN ('text','image')),
                    source_preview TEXT DEFAULT '', cards_count INTEGER NOT NULL DEFAULT 0 CHECK (cards_count >= 0),
                    prompt_used TEXT DEFAULT '', created_at INTEGER NOT NULL);
                CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE sessions (
                    id TEXT PRIMARY KEY, deck_id TEXT,
                    mode TEXT NOT NULL DEFAULT 'normal' CHECK (mode IN ('normal','cram')),
                    started_at INTEGER NOT NULL, ended_at INTEGER,
                    reviewed_count INTEGER NOT NULL DEFAULT 0 CHECK (reviewed_count >= 0),
                    correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count <= reviewed_count));
                CREATE TABLE audio_cache (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, cache_key TEXT NOT NULL UNIQUE,
                    kind TEXT NOT NULL DEFAULT 'card' CHECK (kind IN ('card','story','word','speak')),
                    ref_id TEXT, voice TEXT, rate TEXT, source_text TEXT, audio_b64 TEXT NOT NULL,
                    bytes INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
                ",
            )
            .unwrap();
            conn.execute("INSERT INTO decks (id,name,created_at,updated_at) VALUES ('dk-old','قديم',1,1)", []).unwrap();
            conn.execute("INSERT INTO cards (id,deck_id,front,back,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at) VALUES ('c-old1','dk-old','der Garten','الحديقة',2.5,4,1,0,'review',1,1,1)", []).unwrap();
            conn.execute("INSERT INTO cards (id,deck_id,front,back,ease_factor,interval_days,repetitions,lapses,status,due_date,created_at,updated_at) VALUES ('c-old2','dk-old','das Haus','البيت',2.9,10,3,0,'review',1,1,1)", []).unwrap();
            for i in 0..5 {
                conn.execute("INSERT INTO reviews (card_id,deck_id,rating,reviewed_at,reviewed_local_date,duration_ms) VALUES ('c-old2','dk-old',3,?,?1,3200)", [i]).unwrap();
            }
        }
    }

    #[test]
    fn t05_migration_with_backup_and_reopen() {
        let path = temp_db("mig_ok");
        make_legacy_db(&path);
        let conn = open_conn(&path).unwrap();
        assert!(needs_cards_rebuild(&conn).unwrap());
        assert!(!has_rating_uid(&conn).unwrap());
        let backup = path.with_extension("backup.db");
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["changed"], json!(true));
        assert_eq!(rep["rows_before"], json!(2));
        assert_eq!(rep["rows_after"], json!(2));
        assert_eq!(rep["uid_column_added"], json!(true));
        /* إعادة الفتح على اتصال جديد: المخطط الجديد + البيانات كلها */
        drop(conn);
        let conn2 = open_conn(&path).unwrap();
        assert!(!needs_cards_rebuild(&conn2).unwrap());
        assert!(has_rating_uid(&conn2).unwrap());
        assert_eq!(count_table(&conn2, "cards").unwrap(), 2);
        assert_eq!(count_table(&conn2, "reviews").unwrap(), 5);
        /* النسخة الاحتياطية نفسها قابلة للفتح وتحوي القديم */
        let bk = Connection::open_with_flags(&backup, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let ok: String = bk.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(ok, "ok");
        assert_eq!(count_table(&bk, "cards").unwrap(), 2);
        assert_eq!(count_table(&bk, "reviews").unwrap(), 5);
        /* التقييم فوق القاعدة المرحلة يعمل ويسجل حدثاً واحداً.
           إصلاح (المهمة 01): الصف يجب أن يطابق القاعدة القديمة (c-old2/dk-old) —
           كانت card_row() ترسل c1/dk1 فيُخلف FK ويُسقط الاختبار زوراً */
        let legacy_card = json!({
            "id": "c-old2", "deck_id": "dk-old", "front": "das Haus", "back": "البيت",
            "hint": "", "tags": "[]", "audio_front": null, "audio_back": null,
            "image_path": null, "generated_from": null, "lang": "de", "cefr": null,
            "example": "", "example_translation": "",
            "ease_factor": 2.65, "interval_days": 10, "repetitions": 3, "lapses": 0,
            "status": "review", "due_date": 1700000000000i64,
            "suspended_until": null, "last_review_at": null,
            "created_at": 1, "updated_at": 2, "deleted_at": null
        });
        let out = rate_card_atomic(&conn2, &legacy_card, &review_row(Some("u9"), "c-old2")).unwrap();
        assert!(out.id > 0);
        assert_eq!(count_table(&conn2, "reviews").unwrap(), 6);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup);
    }

    #[test]
    fn t06_migration_failure_midway_keeps_original() {
        /* محاكاة انقطاع وسط الترحيل: بقايا جدول مؤقت من محاولة سابقة → فشل
           داخل المعاملة → تراجع كامل + القاعدة الأصلية بكل بياناتها + FK مستعادة */
        let path = temp_db("mig_fail");
        make_legacy_db(&path);
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute("CREATE TABLE cards_mig (id TEXT PRIMARY KEY)", []).unwrap();
        }
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("backup2.db");
        let err = migrate_database(&conn, &path, &backup).err().expect("يجب أن يفشل بسبب بقايا cards_mig");
        assert!(err.contains("cards_mig DDL"), "الخطأ: {}", err);
        /* الأصل سليم: CHECK القديم موجود والصفوف كاملة وFK مفعلة */
        assert!(needs_cards_rebuild(&conn).unwrap(), "CHECK القديم كما هو");
        assert_eq!(count_table(&conn, "cards").unwrap(), 2);
        assert_eq!(count_table(&conn, "reviews").unwrap(), 5);
        assert!(fk_on(&conn));
        /* النسخة الاحتياطية اتخذت قبل الفشل وتظل قابلة للفتح */
        assert!(backup.exists());
        let bk = Connection::open_with_flags(&backup, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let ok: String = bk.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(ok, "ok");
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup);
    }

    #[test]
    fn t07_fresh_db_no_migration_needed() {
        let path = temp_db("mig_fresh");
        {
            let conn = Connection::open(&path).unwrap();
            init_schema(&conn, true);
        }
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("backup3.db");
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["ran"], json!(false), "لا ترحيل لمخطط محدث");
        assert!(!backup.exists(), "لا نسخة احتياطية إن لم يبدأ الترحيل");
        let _ = std::fs::remove_file(&path);
    }
    #[test]
    fn t16_undo_last_review_restores_state_and_removes_event() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn, true);
        /* تقييمان متتاليان */
        let out1 = rate_card_atomic(&conn, &card_row(2.65), &review_row(Some("u1"), "c1")).unwrap();
        rate_card_atomic(&conn, &card_row(2.8), &review_row(Some("u2"), "c1")).unwrap();
        assert_eq!(review_count(&conn), 2);
        assert!((card_ease(&conn) - 2.8).abs() < 1e-9);
        /* تراجع عن الثاني: الحدث الملغى يخرج من التدريب وحالة البطاقة تعود */
        let rep = undo_last_review(&conn, "u2", &card_row(2.65), None, &[]).unwrap();
        assert_eq!(rep["ran"], json!(true));
        assert_eq!(rep["restored_card_id"], json!("c1"));
        assert_eq!(review_count(&conn), 1, "الحدث الملغى استُبعد من السجل");
        assert!((card_ease(&conn) - 2.65).abs() < 1e-9, "حالة البطاقة استُعيدت");
        assert!(fk_on(&conn));
        /* تراجع مزدوج بنفس المعرف → خطأ واضح (أمانة التراجع الواحد) */
        let err = undo_last_review(&conn, "u2", &card_row(2.65), None, &[]).err().expect("يجب أن يرفض");
        assert!(err.contains("غير موجود"), "الخطأ: {}", err);
        /* التقييم الأول لم يمس */
        assert_eq!(review_count(&conn), 1);
        assert!(out1.id > 0);
    }

    /* ═════════ اختبارات المهمة 01 (العدّ الجديد): تقييم السؤال الذري، فشل COMMIT،
       إيقاف عملية حقيقية، التزامن، حل المسار، تقوية الترحيل ═════════
       كلها على ملفات فعلية بقاعدة «كما تركها v1.7.4» (make_legacy_db). */

    fn cleanup(paths: &[&Path]) {
        for p in paths {
            for suffix in ["", "-wal", "-shm"] {
                let mut f = p.as_os_str().to_os_string();
                f.push(suffix);
                let _ = std::fs::remove_file(Path::new(&f));
            }
        }
    }
    fn integrity(conn: &Connection) -> String {
        conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap()
    }
    fn count_sql(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }
    /* صف بطاقة من القاعدة القديمة (dk-old/c-old2: ease 2.9، فاصل 10، تكرارات 3) */
    fn old_card_row(ease: f64) -> Value {
        json!({
            "id": "c-old2", "deck_id": "dk-old", "front": "das Haus", "back": "البيت",
            "hint": "", "tags": "[]", "audio_front": null, "audio_back": null,
            "image_path": null, "generated_from": null, "lang": "de", "cefr": null,
            "example": "", "example_translation": "",
            "ease_factor": ease, "interval_days": 10, "repetitions": 3, "lapses": 0,
            "status": "review", "due_date": 1700000000000i64,
            "suspended_until": null, "last_review_at": null,
            "created_at": 1, "updated_at": 2, "deleted_at": null
        })
    }
    /* المخطط الحقيقي للمشروع — كما ينفذه التطبيق عند الإقلاع فوق قاعدة قديمة */
    fn real_schema() -> String {
        include_str!("../../src/schema.sql").to_owned()
    }
    /* نموذج (معنى + سؤالان شقيقان مرتبطان بمرآتي البطاقتين) كما ينتجه migrateModel/saveCard */
    fn add_model(conn: &Connection) {
        conn.execute_batch(&real_schema()).unwrap();
        conn.execute(
            "INSERT INTO meanings (id, deck_id, language, lemma, translation, created_at, updated_at)
             VALUES ('m_c-old1','dk-old','de','Haus','البيت',1,1)",
            [],
        )
        .unwrap();
        for (qid, skill) in [("c-old1", "comprehension"), ("c-old2", "production")] {
            conn.execute(
                "INSERT INTO questions (id, meaning_id, deck_id, skill, direction, prompt_lang, answer_lang, ambiguous, hint, hold_until, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at)
                 VALUES (?1,'m_c-old1','dk-old',?2,'t2n','de','ar',0,'',NULL,2.5,0,0,0,'new',1,NULL,NULL,1,1,NULL)",
                params![qid, skill],
            )
            .unwrap();
        }
    }
    /* قاعدة قديمة بعد إقلاع التطبيق عليها: الترحيل نفّذ ثم أُضيف النموذج */
    fn prepared_legacy(tag: &str) -> (PathBuf, PathBuf) {
        let path = temp_db(tag);
        make_legacy_db(&path);
        let backup = path.with_extension("prepped-backup.db");
        {
            let conn = open_db_file(&path).unwrap();
            migrate_database(&conn, &path, &backup).unwrap();
            add_model(&conn);
        }
        (path, backup)
    }
    fn row_json(conn: &Connection, table: &str, id: &str) -> Value {
        let mut stmt = conn
            .prepare(&format!("SELECT * FROM {} WHERE id = ?1", table))
            .unwrap();
        let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
        let mut rows = stmt.query(params![id]).unwrap();
        let r = rows.next().unwrap().unwrap();
        let mut m = serde_json::Map::new();
        for (i, n) in names.iter().enumerate() {
            let v: SqlValue = r.get(i).unwrap();
            m.insert(
                n.clone(),
                match v {
                    SqlValue::Null => Value::Null,
                    SqlValue::Integer(i) => json!(i),
                    SqlValue::Real(f) => json!(f),
                    SqlValue::Text(s) => Value::String(s),
                    SqlValue::Blob(_) => Value::Null,
                },
            );
        }
        Value::Object(m)
    }
    /* صف السؤال بعد تطبيق الخوارزمية (الحالة الجديدة) — كما يبنيه store.js */
    fn question_fixture(conn: &Connection, id: &str, ease: f64, due: i64, now: i64) -> Value {
        let mut q = row_json(conn, "questions", id);
        q["ease_factor"] = json!(ease);
        q["interval_days"] = json!(6);
        q["repetitions"] = json!(2);
        q["lapses"] = json!(1);
        q["status"] = json!("review");
        q["due_date"] = json!(due);
        q["last_review_at"] = json!(now);
        q["updated_at"] = json!(now);
        q
    }
    fn anchor_of(q: &Value, now: i64) -> Value {
        json!({
            "id": q["id"], "ease_factor": q["ease_factor"], "interval_days": q["interval_days"],
            "repetitions": q["repetitions"], "lapses": q["lapses"], "status": q["status"],
            "due_date": q["due_date"], "suspended_until": q["suspended_until"],
            "last_review_at": now, "updated_at": now
        })
    }
    fn col(conn: &Connection, table: &str, column: &str, id: &str) -> SqlValue {
        conn.query_row(
            &format!("SELECT {} FROM {} WHERE id = ?1", column, table),
            params![id],
            |r| r.get(0),
        )
        .unwrap()
    }
    const NOW: i64 = 1_700_000_000_000;
    const TOMORROW: i64 = NOW + 86_400_000;

    #[test]
    fn q01_question_rating_writes_question_anchor_siblings_and_review_together() {
        let (path, backup) = prepared_legacy("q01");
        let conn = open_db_file(&path).unwrap();
        let q = question_fixture(&conn, "c-old2", 3.1, TOMORROW, NOW);
        let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
        let out = rate_question_atomic(&conn, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("q-u1"), "c-old2")).unwrap();
        assert!(!out.deduplicated && out.id > 0);
        /* السؤال */
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(3.1));
        assert_eq!(col(&conn, "questions", "repetitions", "c-old2"), SqlValue::Integer(2));
        /* مرآة البطاقة: أعمدة الحالة فقط */
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(3.1));
        assert_eq!(col(&conn, "cards", "interval_days", "c-old2"), SqlValue::Integer(6));
        assert_eq!(col(&conn, "cards", "lapses", "c-old2"), SqlValue::Integer(1));
        assert_eq!(col(&conn, "cards", "last_review_at", "c-old2"), SqlValue::Integer(NOW));
        assert_eq!(col(&conn, "cards", "front", "c-old2"), SqlValue::Text("das Haus".into()), "نص البطاقة لا يمس");
        /* الشقيقة: موعدها وحبسها في السؤال وموعدها في المرآة */
        assert_eq!(col(&conn, "questions", "hold_until", "c-old1"), SqlValue::Integer(TOMORROW));
        assert_eq!(col(&conn, "questions", "due_date", "c-old1"), SqlValue::Integer(TOMORROW));
        assert_eq!(col(&conn, "cards", "due_date", "c-old1"), SqlValue::Integer(TOMORROW));
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old1"), SqlValue::Real(2.5), "حالة الشقيقة غير الموقّتة لا تتغير");
        /* الحدث */
        assert_eq!(review_count(&conn), 6);
        let uid: Option<String> = conn
            .query_row("SELECT rating_uid FROM reviews WHERE id = ?1", params![out.id], |r| r.get(0))
            .unwrap();
        assert_eq!(uid.as_deref(), Some("q-u1"));
        assert!(fk_on(&conn));
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn q02_same_rating_uid_is_one_event_without_rewriting_state() {
        let (path, backup) = prepared_legacy("q02");
        let conn = open_db_file(&path).unwrap();
        let q = question_fixture(&conn, "c-old2", 3.1, TOMORROW, NOW);
        let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
        let first = rate_question_atomic(&conn, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("q-dup"), "c-old2")).unwrap();
        /* إعادة إرسال الحدث نفسه بحالة مختلفة: لا كتابة إطلاقاً */
        let again = question_fixture(&conn, "c-old2", 2.0, NOW + 1, NOW + 5);
        let second = rate_question_atomic(&conn, &again, &anchor_of(&again, NOW + 5), &[], &review_row(Some("q-dup"), "c-old2")).unwrap();
        assert!(second.deduplicated);
        assert_eq!(first.id, second.id, "نفس معرف الحدث الأصلي");
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(3.1));
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(3.1));
        assert_eq!(col(&conn, "cards", "last_review_at", "c-old2"), SqlValue::Integer(NOW));
        assert_eq!(review_count(&conn), 6);
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn q03_review_insert_failure_rolls_back_question_anchor_and_siblings() {
        let (path, backup) = prepared_legacy("q03");
        let conn = open_db_file(&path).unwrap();
        let q = question_fixture(&conn, "c-old2", 3.1, TOMORROW, NOW);
        let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
        /* المراجعة تشير إلى بطاقة غير موجودة → المفتاح الأجنبي يرفض آخر كتابة */
        let err = rate_question_atomic(&conn, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("q-u3"), "ghost-card"))
            .err()
            .expect("يجب أن يفشل إدراج المراجعة");
        assert!(err.contains("review insert"), "الخطأ: {}", err);
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(2.5), "السؤال لم يتغير");
        assert_eq!(col(&conn, "questions", "repetitions", "c-old2"), SqlValue::Integer(0));
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9), "المرآة لم تتغير");
        assert_eq!(col(&conn, "cards", "interval_days", "c-old2"), SqlValue::Integer(10));
        assert_eq!(col(&conn, "questions", "hold_until", "c-old1"), SqlValue::Null, "الشقيقة لم تتغير");
        assert_eq!(col(&conn, "cards", "due_date", "c-old1"), SqlValue::Integer(1));
        assert_eq!(review_count(&conn), 5);
        assert!(fk_on(&conn), "إعدادات الاتصال مستعادة حتى عند الفشل");
        assert!(conn.is_autocommit(), "لا معاملة مفتوحة بعد الفشل");
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn q04_reviews_without_uid_keep_legacy_behaviour() {
        /* مراجعات قديمة بلا معرف حدث: لا فرز (لا معرف) ولا رفض */
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn, true);
        rate_card_atomic(&conn, &card_row(2.6), &review_row(None, "c1")).unwrap();
        rate_card_atomic(&conn, &card_row(2.7), &review_row(Some(""), "c1")).unwrap();
        assert_eq!(review_count(&conn), 2);
    }

    #[test]
    fn q05_question_row_without_id_is_rejected_before_any_write() {
        let (path, backup) = prepared_legacy("q05");
        let conn = open_db_file(&path).unwrap();
        let err = rate_question_atomic(&conn, &json!({ "ease_factor": 3.0 }), &json!({}), &[], &review_row(Some("q-u5"), "c-old2"))
            .err()
            .expect("يجب أن يُرفض صف بلا معرف");
        assert!(err.contains("بلا معرف"), "الخطأ: {}", err);
        assert!(conn.is_autocommit());
        assert_eq!(review_count(&conn), 5);
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    /* ── فشل COMMIT: المعاملة لا تبقى مفتوحة والقاعدة كما كانت ── */
    #[test]
    fn c01_commit_refused_rolls_back_rating_and_restores_connection() {
        let (path, backup) = prepared_legacy("c01");
        let conn = open_db_file(&path).unwrap();
        conn.commit_hook(Some(|| true)); /* كل COMMIT يتحول إلى ROLLBACK — محاكاة التزام مرفوض */
        let err = rate_card_atomic(&conn, &old_card_row(3.0), &review_row(Some("c-u1"), "c-old2"))
            .err()
            .expect("يجب أن يفشل الالتزام");
        assert!(err.starts_with("COMMIT failed"), "الخطأ: {}", err);
        conn.commit_hook::<fn() -> bool>(None);
        assert!(conn.is_autocommit(), "لا معاملة مفتوحة على الاتصال الثابت بعد فشل COMMIT");
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9), "البطاقة كما كانت");
        assert_eq!(review_count(&conn), 5);
        assert!(fk_on(&conn), "إعدادات الاتصال مستعادة");
        /* الاتصال نفسه يواصل العمل بعد ذلك */
        rate_card_atomic(&conn, &old_card_row(3.0), &review_row(Some("c-u2"), "c-old2")).unwrap();
        assert_eq!(review_count(&conn), 6);
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn c02_migration_commit_refused_keeps_original_and_detaches_backup() {
        let path = temp_db("c02");
        make_legacy_db(&path);
        let backup = path.with_extension("c02-backup.db");
        let conn = open_db_file(&path).unwrap();
        conn.commit_hook(Some(|| true));
        let err = migrate_database(&conn, &path, &backup).err().expect("يجب أن يفشل الالتزام");
        assert!(err.starts_with("COMMIT failed"), "الخطأ: {}", err);
        conn.commit_hook::<fn() -> bool>(None);
        assert!(conn.is_autocommit(), "لا معاملة مفتوحة");
        assert!(fk_on(&conn), "FK مستعادة");
        assert!(needs_cards_rebuild(&conn).unwrap(), "CHECK القديم كما هو");
        assert!(!has_rating_uid(&conn).unwrap(), "لا عمود uid جديد");
        assert_eq!(count_table(&conn, "cards").unwrap(), 2);
        assert_eq!(review_count(&conn), 5);
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM sqlite_master WHERE name='cards_mig'"), 0, "لا جدول مؤقت باقٍ");
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM pragma_database_list WHERE name = 'mig_bk'"), 0, "النسخة الاحتياطية فُكّ الارتباط بها");
        assert!(backup.exists(), "النسخة الاحتياطية أُخذت قبل المحاولة وتظل قابلة للفتح");
        /* المحاولة التالية على الاتصال نفسه تنجح */
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["changed"], json!(true));
        assert_eq!(rep["rows_after"], json!(2));
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    /* ── إيقاف عملية حقيقية (SIGKILL) ثم إعادة الفتح ── */
    #[test]
    #[ignore] /* تعمل كعملية ابن فقط عندما يستدعيها الاختبار الأب (kill_at) */
    fn zz_crash_child_role() {
        let Ok(db) = std::env::var("FLASHKI_TX_CRASH_DB") else { return };
        let path = PathBuf::from(&db);
        let conn = open_db_file(&path).unwrap();
        let op = std::env::var("FLASHKI_TX_CRASH_OP").unwrap_or_default();
        match op.as_str() {
            "rate_card" => {
                rate_card_atomic(&conn, &old_card_row(3.1), &review_row(Some("crash-uid"), "c-old2")).unwrap();
            }
            "rate_question" => {
                let q = question_fixture(&conn, "c-old2", 3.1, TOMORROW, NOW);
                let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
                rate_question_atomic(&conn, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("crash-uid"), "c-old2")).unwrap();
            }
            "migrate" => {
                migrate_database(&conn, &path, &path.with_extension("crash-backup.db")).unwrap();
            }
            _ => {}
        }
    }

    /* يشغّل ثنائي الاختبار نفسه كعملية ابن، ينتظر بلوغ نقطة الإيقاف (معاملة مفتوحة
       على ملف حقيقي)، ثم يقتل العملية قتلاً فورياً ويعيد حالتها */
    fn kill_at(crash_tag: &str, db: &Path, op: &str) -> std::process::ExitStatus {
        use std::os::unix::process::ExitStatusExt;
        let ready = db.with_extension(format!("{}.ready", crash_tag));
        let _ = std::fs::remove_file(&ready);
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "zz_crash_child_role", "--nocapture", "--test-threads=1"])
            .env("FLASHKI_TX_CRASH", crash_tag)
            .env("FLASHKI_TX_CRASH_DB", db)
            .env("FLASHKI_TX_CRASH_OP", op)
            .env("FLASHKI_TX_CRASH_READY", &ready)
            .spawn()
            .expect("تشغيل العملية الابن");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
        while !ready.exists() {
            assert!(std::time::Instant::now() < deadline, "العملية الابن لم تصل إلى نقطة الإيقاف {}", crash_tag);
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        child.kill().expect("SIGKILL");
        let status = child.wait().unwrap();
        assert_eq!(status.signal(), Some(9), "يجب أن تنتهي العملية الابن بإشارة القتل 9");
        let _ = std::fs::remove_file(&ready);
        status
    }

    #[test]
    fn k01_kill_between_card_write_and_review_then_reopen_no_half_state() {
        let (path, backup) = prepared_legacy("k01");
        let status = kill_at("rate_card_between_writes", &path, "rate_card");
        assert!(!status.success(), "لم تكتمل العملية");
        let conn = open_db_file(&path).unwrap(); /* إعادة الفتح بعد القتل */
        assert_eq!(integrity(&conn), "ok");
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9), "تحديث البطاقة لم يُحفظ دون المراجعة");
        assert_eq!(col(&conn, "cards", "updated_at", "c-old2"), SqlValue::Integer(1));
        assert_eq!(review_count(&conn), 5, "المراجعة لم تُسجل");
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM reviews WHERE rating_uid='crash-uid'"), 0);
        assert!(conn.is_autocommit());
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn k02_kill_between_question_writes_and_review_then_reopen_no_half_state() {
        let (path, backup) = prepared_legacy("k02");
        let status = kill_at("question_between_writes", &path, "rate_question");
        assert!(!status.success());
        let conn = open_db_file(&path).unwrap();
        assert_eq!(integrity(&conn), "ok");
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(2.5), "السؤال لم يتغير");
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9), "المرآة لم تتغير");
        assert_eq!(col(&conn, "cards", "interval_days", "c-old2"), SqlValue::Integer(10));
        assert_eq!(col(&conn, "questions", "hold_until", "c-old1"), SqlValue::Null, "الشقيقة لم تتأخر");
        assert_eq!(review_count(&conn), 5);
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn k03_kill_mid_migration_on_legacy_db_then_reopen_and_migrate_again() {
        let path = temp_db("k03");
        make_legacy_db(&path);
        let crash_backup = path.with_extension("crash-backup.db");
        let status = kill_at("migration_midway", &path, "migrate");
        assert!(!status.success());
        /* إعادة الفتح: القاعدة القديمة كما كانت تماماً */
        let conn = open_db_file(&path).unwrap();
        assert_eq!(integrity(&conn), "ok");
        assert!(needs_cards_rebuild(&conn).unwrap(), "CHECK القديم باقٍ — إعادة البناء لم تُعتمد");
        assert!(!has_rating_uid(&conn).unwrap(), "عمود uid لم يُضف");
        assert_eq!(count_table(&conn, "cards").unwrap(), 2);
        assert_eq!(review_count(&conn), 5);
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9));
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM sqlite_master WHERE name='cards_mig'"), 0, "لا جدول مؤقت باقٍ");
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_autoindex%'"), 8, "فهارس القاعدة القديمة الثمانية كما هي");
        assert!(fk_on(&conn));
        /* الترحيل بعد الانقطاع يكتمل ويُتحقق منه */
        let backup = path.with_extension("k03-backup.db");
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["changed"], json!(true));
        assert_eq!(rep["content_verified"], json!(true));
        assert_eq!(rep["reviews_after"], json!(5));
        drop(conn);
        let conn = open_db_file(&path).unwrap();
        assert!(!needs_cards_rebuild(&conn).unwrap());
        assert!(has_rating_uid(&conn).unwrap());
        assert_eq!(review_count(&conn), 5);
        drop(conn);
        cleanup(&[&path, &backup, &crash_backup]);
    }

    /* ── التزامن: تقييم المستخدم الواحد يولّد حدثاً واحداً ── */
    #[test]
    fn s01_two_simultaneous_ratings_on_shared_connection_one_event() {
        use std::sync::{Arc, Barrier, Mutex};
        let (path, backup) = prepared_legacy("s01");
        let shared = Arc::new(Mutex::new(open_db_file(&path).unwrap())); /* اتصال ثابت واحد كما في التطبيق */
        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let (c, b) = (Arc::clone(&shared), Arc::clone(&barrier));
            handles.push(std::thread::spawn(move || {
                b.wait(); /* نقرتان في اللحظة نفسها */
                let guard = c.lock().unwrap();
                rate_card_atomic(&guard, &old_card_row(3.0), &review_row(Some("double-click"), "c-old2")).unwrap()
            }));
        }
        let outs: Vec<RateOutcome> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(outs.iter().filter(|o| !o.deduplicated).count(), 1, "كتابة واحدة فقط");
        assert_eq!(outs[0].id, outs[1].id, "النقرتان تعيدان معرف الحدث نفسه");
        assert_eq!(review_count(&*shared.lock().unwrap()), 6, "حدث واحد في السجل");
        drop(shared);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn s02_burst_of_same_uid_through_question_path_one_event() {
        use std::sync::{Arc, Barrier, Mutex};
        let (path, backup) = prepared_legacy("s02");
        let shared = Arc::new(Mutex::new(open_db_file(&path).unwrap()));
        let barrier = Arc::new(Barrier::new(8));
        let mut handles = Vec::new();
        for i in 0..8u32 {
            let (c, b) = (Arc::clone(&shared), Arc::clone(&barrier));
            handles.push(std::thread::spawn(move || {
                b.wait();
                let guard = c.lock().unwrap();
                let ease = 2.0 + (i as f64) / 100.0;
                let q = question_fixture(&guard, "c-old2", ease, TOMORROW, NOW);
                let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
                rate_question_atomic(&guard, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("burst-uid"), "c-old2")).unwrap()
            }));
        }
        let outs: Vec<RateOutcome> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(outs.iter().filter(|o| !o.deduplicated).count(), 1);
        assert_eq!(review_count(&*shared.lock().unwrap()), 6);
        let guard = shared.lock().unwrap();
        /* الحالة المحفوظة تعود للكاتب الواحد فقط (تكرارات 2 وحتى المُرسل الأعلى لا يعيد الكتابة) */
        assert_eq!(col(&guard, "questions", "repetitions", "c-old2"), SqlValue::Integer(2));
        drop(guard);
        drop(shared);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn s03_independent_connections_same_uid_still_one_event() {
        /* دفاع إضافي: حتى لو جرى تقييمان على اتصالين مستقلين (خارج قفل التطبيق)
           فإن قفل الكتابة في SQLite يرتب المعاملتين، فيرى الثانية معرف الحدث الأول */
        use std::sync::{Arc, Barrier};
        let (path, backup) = prepared_legacy("s03");
        let barrier = Arc::new(Barrier::new(4));
        let mut handles = Vec::new();
        for i in 0..4u32 {
            let (p, b) = (path.clone(), Arc::clone(&barrier));
            handles.push(std::thread::spawn(move || {
                let conn = open_db_file(&p).unwrap();
                b.wait();
                rate_card_atomic(&conn, &old_card_row(2.6 + (i as f64) * 0.05), &review_row(Some("two-connections"), "c-old2")).unwrap()
            }));
        }
        let outs: Vec<RateOutcome> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(outs.iter().filter(|o| !o.deduplicated).count(), 1);
        let conn = open_db_file(&path).unwrap();
        assert_eq!(review_count(&conn), 6);
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn s04_distinct_ratings_each_get_their_own_event() {
        use std::sync::{Arc, Barrier, Mutex};
        let (path, backup) = prepared_legacy("s04");
        let shared = Arc::new(Mutex::new(open_db_file(&path).unwrap()));
        let barrier = Arc::new(Barrier::new(6));
        let mut handles = Vec::new();
        for i in 0..6u32 {
            let (c, b) = (Arc::clone(&shared), Arc::clone(&barrier));
            handles.push(std::thread::spawn(move || {
                b.wait();
                let guard = c.lock().unwrap();
                rate_card_atomic(&guard, &old_card_row(2.5 + (i as f64) * 0.05), &review_row(Some(format!("uid-{}", i).as_str()), "c-old2")).unwrap()
            }));
        }
        let outs: Vec<RateOutcome> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(outs.iter().filter(|o| !o.deduplicated).count(), 6, "تقييمات مختلفة = أحداث مختلفة");
        let conn = open_db_file(&path).unwrap();
        assert_eq!(review_count(&conn), 11);
        drop(conn);
        drop(shared);
        cleanup(&[&path, &backup]);
    }

    /* ── مسار القاعدة ── */
    #[test]
    fn p01_db_path_follows_plugin_location_without_creating_files() {
        let base = temp_db("paths");
        let cfg = base.with_file_name("p01_config");
        let data = base.with_file_name("p01_data");
        std::fs::create_dir_all(&cfg).unwrap();
        std::fs::create_dir_all(&data).unwrap();
        let cfg_db = cfg.join(DB_FILE_NAME);
        let data_db = data.join(DB_FILE_NAME);
        /* قاعدة جديدة: موقع الملحق المتوقع، ولا يُنشأ الملف هنا */
        let p = resolve_db_path_in(Some(cfg.clone()), Some(data.clone()), None).unwrap();
        assert_eq!(p, cfg_db);
        assert!(!cfg_db.exists());
        /* ملف في مجلد البيانات فقط (بقايا/نسخة يدوية): لا يُفتح — الواجهة تقرأ من
           موقع الملحق، وفتح ملف آخر يفصل القراءة عن الكتابة */
        std::fs::write(&data_db, b"stray").unwrap();
        assert_eq!(resolve_db_path_in(Some(cfg.clone()), Some(data.clone()), None).unwrap(), cfg_db);
        assert_eq!(std::fs::read(&data_db).unwrap(), b"stray", "الملف الدخيل لا يُمس");
        /* تعذر حل مجلد الإعدادات → مجلد البيانات ثم المحلي */
        assert_eq!(resolve_db_path_in(None, Some(data.clone()), None).unwrap(), data_db);
        assert_eq!(resolve_db_path_in(None, None, Some(data.clone())).unwrap(), data_db);
        /* الموجود في موقع الملحق يُستخدم كما هو */
        std::fs::write(&cfg_db, b"new").unwrap();
        assert_eq!(resolve_db_path_in(Some(cfg.clone()), Some(data.clone()), None).unwrap(), cfg_db);
        /* بلا مجلدات → خطأ واضح لا مسار مخترع */
        assert!(resolve_db_path_in(None, None, None).is_err());
        let _ = std::fs::remove_dir_all(&cfg);
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn p02_open_db_file_never_creates_a_stray_database() {
        let missing = temp_db("missing");
        let _ = std::fs::remove_file(&missing);
        assert!(open_db_file(&missing).is_err());
        assert!(!missing.exists(), "لا يجوز إنشاء قاعدة فارغة عند غياب الملف");
    }

    /* ── غلاف الاتصال الثابت بنمط lib.rs (فتحة داخل قفل + require_tables + الأمر) ── */
    fn shell_rate_question(
        slot: &mut Option<Connection>,
        path: &Path,
        q: &Value,
        anchor: &Value,
        sib: &[Value],
        rv: &Value,
    ) -> Result<Value, String> {
        with_cached_conn(
            slot,
            || open_db_file(path).map_err(|e| format!("open db {}: {}", path.display(), e)),
            |c| {
                require_tables(c, &["cards", "reviews", "questions"])?;
                rate_question_atomic(c, q, anchor, sib, rv)
                    .map(|o| json!({ "id": o.id, "deduplicated": o.deduplicated }))
            },
        )
    }

    #[test]
    fn w01_connection_left_inside_a_transaction_is_discarded_and_reopened_clean() {
        let (path, backup) = prepared_legacy("w01");
        let mut slot: Option<Connection> = None;
        let open = || open_db_file(&path).map_err(|e| e.to_string());
        assert!(with_cached_conn(&mut slot, open, |c| Ok(c.is_autocommit())).unwrap());
        assert!(slot.is_some());
        /* فشل يترك معاملة مفتوحة (حالة تعذر ROLLBACK نفسه) داخلها كتابة لم تُعتمد */
        let err = with_cached_conn(&mut slot, open, |c| {
            c.execute_batch("BEGIN IMMEDIATE").unwrap();
            c.execute("UPDATE cards SET ease_factor = 3.2 WHERE id = 'c-old2'", []).unwrap();
            Err::<(), String>("boom".to_string())
        })
        .unwrap_err();
        assert_eq!(err, "boom");
        assert!(slot.is_none(), "الاتصال العالق داخل معاملة يُهمل");
        /* الطلب التالي: اتصال نظيف — لا معاملة مفتوحة، مفاتيح أجنبية مفعلة،
           والكتابة غير المعتمدة لم تصل إلى الملف */
        let (auto, fk) = with_cached_conn(&mut slot, open, |c| Ok((c.is_autocommit(), fk_on(c)))).unwrap();
        assert!(auto);
        assert!(fk);
        let conn = open_db_file(&path).unwrap();
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9), "الكتابة داخل المعاملة المعلّقة لم تُحفظ");
        drop(conn);
        assert!(slot.is_some(), "الاتصال النظيف يُعاد استخدامه");
        drop(slot);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn w02_not_ready_database_is_refused_before_any_write() {
        let path = temp_db("w02");
        drop(open_conn(&path).unwrap()); /* ملف بلا جداول التطبيق */
        let conn = open_db_file(&path).unwrap();
        assert_eq!(require_tables(&conn, &["cards", "reviews"]).unwrap_err(), "DB_NOT_READY: flashki tables missing");
        assert_eq!(require_tables(&conn, &["cards", "reviews", "questions"]).unwrap_err(), "DB_NOT_READY: flashki tables missing");
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM sqlite_master WHERE type='table'"), 0);
        drop(conn);
        let (ready, backup) = prepared_legacy("w02b");
        let conn = open_db_file(&ready).unwrap();
        require_tables(&conn, &["cards", "reviews"]).unwrap();
        require_tables(&conn, &["cards", "reviews", "questions"]).unwrap();
        assert!(require_tables(&conn, &["cards", "nope"]).unwrap_err().starts_with("DB_NOT_READY"));
        drop(conn);
        cleanup(&[&path, &ready, &backup]);
    }

    #[test]
    fn w03_shell_pattern_dedups_clicks_and_stays_healthy_after_failure() {
        use std::sync::{Arc, Barrier, Mutex};
        let (path, backup) = prepared_legacy("w03");
        let slot = Arc::new(Mutex::new(None)); /* RatingDb في التطبيق */
        let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
        /* فشل حقيقي (بطاقة شبح تخالف المفتاح الأجنبي) → رفض، بلا أثر وبلا معاملة معلّقة */
        {
            let mut guard = slot.lock().unwrap();
            let q = question_fixture(&open_db_file(&path).unwrap(), "c-old2", 3.0, TOMORROW, NOW);
            let err = shell_rate_question(&mut guard, &path, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("shell-ghost"), "ghost-card")).unwrap_err();
            assert!(err.contains("FOREIGN KEY"), "{}", err);
            assert!(guard.as_ref().unwrap().is_autocommit());
            assert_eq!(review_count(guard.as_ref().unwrap()), 5);
            assert_eq!(col(guard.as_ref().unwrap(), "questions", "ease_factor", "c-old2"), SqlValue::Real(2.5));
        }
        /* نقرتان متزامنتان على الفتحة نفسها → حدث واحد */
        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let (s, p, b) = (Arc::clone(&slot), path.clone(), Arc::clone(&barrier));
            let sib = sib.clone();
            handles.push(std::thread::spawn(move || {
                b.wait();
                let mut guard = s.lock().unwrap();
                let q = question_fixture(&open_db_file(&p).unwrap(), "c-old2", 3.0, TOMORROW, NOW);
                shell_rate_question(&mut guard, &p, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("shell-double"), "c-old2"))
            }));
        }
        let outs: Vec<Value> = handles.into_iter().map(|h| h.join().unwrap().unwrap()).collect();
        assert_eq!(outs.iter().filter(|o| o["deduplicated"] == json!(false)).count(), 1, "حدث واحد فقط");
        assert_eq!(outs[0]["id"], outs[1]["id"], "النقرتان تعيدان معرف الحدث نفسه");
        let guard = slot.lock().unwrap();
        assert_eq!(review_count(guard.as_ref().unwrap()), 6);
        assert!(guard.as_ref().unwrap().is_autocommit());
        drop(guard);
        drop(slot);
        cleanup(&[&path, &backup]);
    }

    /* ── تقوية الترحيل ── */
    #[test]
    fn m01_migration_report_verifies_counts_indexes_and_content() {
        let path = temp_db("m01");
        make_legacy_db(&path);
        let backup = path.with_extension("m01-backup.db");
        let conn = open_db_file(&path).unwrap();
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["rows_before"], json!(2));
        assert_eq!(rep["rows_after"], json!(2));
        assert_eq!(rep["decks"], json!(1));
        assert_eq!(rep["reviews_after"], json!(5));
        assert_eq!(rep["indexes_before"], json!(8), "فهارس v1.7.4 الثمانية");
        assert_eq!(rep["indexes"], json!(9), "الثمانية + فهرس rating_uid");
        assert_eq!(rep["dropped_card_indexes"], json!([]));
        assert_eq!(rep["content_verified"], json!(true));
        assert_eq!(rep["fk_violations_before"], json!(0));
        assert_eq!(rep["duplicate_uids"], json!(0));
        for name in REQUIRED_INDEXES.iter().chain(std::iter::once(&UID_INDEX)) {
            assert_eq!(
                count_sql(&conn, &format!("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='{}'", name)),
                1,
                "الفهرس {} موجود", name
            );
        }
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn m02_second_run_is_noop_with_diagnostics() {
        let (path, backup) = prepared_legacy("m02");
        let conn = open_db_file(&path).unwrap();
        let rep = migrate_database(&conn, &path, &path.with_extension("m02-second.db")).unwrap();
        assert_eq!(rep["ran"], json!(false));
        assert_eq!(rep["duplicate_uids"], json!(0));
        /* بعد الترحيل يقبل CHECK الجديد قيمة 3.2 التي تنتجها الخوارزمية */
        rate_card_atomic(&conn, &old_card_row(3.2), &review_row(Some("m02-u1"), "c-old2")).unwrap();
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(3.2));
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn m03_reordered_legacy_columns_are_copied_by_name() {
        let path = temp_db("m03");
        make_legacy_db(&path);
        {
            /* قاعدة قديمة أعمدة cards فيها بترتيب مختلف عن الإنتاج */
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = OFF; BEGIN;").unwrap();
            conn.execute_batch(
                "CREATE TABLE cards_ro (hint TEXT DEFAULT '', id TEXT PRIMARY KEY, tags TEXT DEFAULT '[]',
                    deck_id TEXT NOT NULL REFERENCES decks(id), front TEXT NOT NULL, back TEXT NOT NULL,
                    audio_front TEXT, audio_back TEXT, image_path TEXT, generated_from TEXT, lang TEXT, cefr TEXT,
                    example TEXT DEFAULT '', example_translation TEXT DEFAULT '',
                    ease_factor REAL NOT NULL DEFAULT 2.5 CHECK (ease_factor BETWEEN 1.3 AND 3.0),
                    interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
                    repetitions INTEGER NOT NULL DEFAULT 0 CHECK (repetitions >= 0),
                    lapses INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
                    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','learning','review','suspended')),
                    due_date INTEGER NOT NULL, suspended_until INTEGER, last_review_at INTEGER,
                    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);",
            )
            .unwrap();
            conn.execute_batch(
                "INSERT INTO cards_ro (hint, id, tags, deck_id, front, back, audio_front, audio_back, image_path, generated_from, lang, cefr, example, example_translation, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at)
                 SELECT hint, id, tags, deck_id, front, back, audio_front, audio_back, image_path, generated_from, lang, cefr, example, example_translation, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at FROM cards;
                 DROP TABLE cards; ALTER TABLE cards_ro RENAME TO cards; COMMIT;",
            )
            .unwrap();
        }
        let backup = path.with_extension("m03-backup.db");
        let conn = open_db_file(&path).unwrap();
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["content_verified"], json!(true), "كل صف مطابق للنسخة الاحتياطية عموداً بعمود");
        assert_eq!(col(&conn, "cards", "front", "c-old2"), SqlValue::Text("das Haus".into()));
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9));
        assert_eq!(review_count(&conn), 5);
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn m04_unexpected_card_column_refuses_migration_before_backup() {
        let path = temp_db("m04");
        make_legacy_db(&path);
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute("ALTER TABLE cards ADD COLUMN future_col TEXT", []).unwrap();
        }
        let backup = path.with_extension("m04-backup.db");
        let conn = open_db_file(&path).unwrap();
        let err = migrate_database(&conn, &path, &backup).err().expect("يجب أن يرفض الترحيل");
        assert!(err.contains("غير متوقعة"), "الخطأ: {}", err);
        assert!(!backup.exists(), "لا نسخة احتياطية ولا ترحيل بعد الرفض");
        assert!(needs_cards_rebuild(&conn).unwrap(), "القاعدة كما هي");
        assert_eq!(count_table(&conn, "cards").unwrap(), 2);
        assert!(fk_on(&conn));
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn m05_preexisting_fk_violation_is_reported_not_blamed_on_migration() {
        let path = temp_db("m05");
        make_legacy_db(&path);
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = OFF;").unwrap();
            conn.execute(
                "INSERT INTO reviews (card_id, deck_id, rating, reviewed_at, reviewed_local_date, duration_ms) VALUES ('ghost-card','dk-old',3,1,'2026-01-01',0)",
                [],
            )
            .unwrap();
        }
        let backup = path.with_extension("m05-backup.db");
        let conn = open_db_file(&path).unwrap();
        let rep = migrate_database(&conn, &path, &backup).unwrap();
        assert_eq!(rep["fk_violations_before"], json!(1), "المخالفة القديمة مُبلَّغ عنها");
        assert_eq!(rep["reviews_after"], json!(6));
        assert_eq!(rep["content_verified"], json!(true));
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    /* ═════════ (+15) التراجع الذري في نموذج المعنى والسؤال + حفظ البطاقة الذري ═════════ */

    #[test]
    fn q10_undo_question_rating_restores_question_anchor_and_siblings() {
        let (path, backup) = prepared_legacy("q10");
        let conn = open_db_file(&path).unwrap();
        /* اللقطات قبل التقييم — كما يبنيها store.js للتراجع (السؤال + المرآة + الشقيقة) */
        let pre_q = row_json(&conn, "questions", "c-old2");
        let pre_card = row_json(&conn, "cards", "c-old2");
        let pre_sib = vec![json!({ "id": "c-old1", "due_date": 1, "hold_until": Value::Null, "updated_at": 1 })];
        let q = question_fixture(&conn, "c-old2", 3.1, TOMORROW, NOW);
        let sib = vec![json!({ "id": "c-old1", "due_date": TOMORROW, "hold_until": TOMORROW, "updated_at": NOW })];
        let out = rate_question_atomic(&conn, &q, &anchor_of(&q, NOW), &sib, &review_row(Some("q-u10"), "c-old2")).unwrap();
        assert!(!out.deduplicated && out.id > 0);
        let rep = undo_last_review(&conn, "q-u10", &pre_card, Some(&pre_q), &pre_sib).unwrap();
        assert_eq!(rep["ran"], json!(true));
        assert_eq!(rep["restored_question_id"], json!("c-old2"));
        /* السؤال والمرآة والشقيقة تعود كما كانت قبل التقييم */
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(2.5), "سهولة السؤال استُعيدت");
        assert_eq!(col(&conn, "questions", "repetitions", "c-old2"), SqlValue::Integer(0));
        assert_eq!(col(&conn, "cards", "ease_factor", "c-old2"), SqlValue::Real(2.9), "مرآة البطاقة استُعيدت");
        assert_eq!(col(&conn, "cards", "interval_days", "c-old2"), SqlValue::Integer(10));
        assert_eq!(col(&conn, "questions", "hold_until", "c-old1"), SqlValue::Null, "حبس الشقيقة رُفع");
        assert_eq!(col(&conn, "questions", "due_date", "c-old1"), SqlValue::Integer(1));
        assert_eq!(col(&conn, "cards", "due_date", "c-old1"), SqlValue::Integer(1), "المرآة تتبع موعد السؤال في عمليات الشقيقة (كما في مسار wasm)");
        assert_eq!(review_count(&conn), 5, "الحدث الملغى استُبعد من السجل");
        assert!(fk_on(&conn));
        assert_eq!(integrity(&conn), "ok");
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn q11_undo_commit_refused_leaves_rating_and_state_intact() {
        let (path, backup) = prepared_legacy("q11");
        let conn = open_db_file(&path).unwrap();
        let pre_q = row_json(&conn, "questions", "c-old2");
        let pre_card = row_json(&conn, "cards", "c-old2");
        let q = question_fixture(&conn, "c-old2", 3.1, TOMORROW, NOW);
        rate_question_atomic(&conn, &q, &anchor_of(&q, NOW), &[], &review_row(Some("q-u11"), "c-old2")).unwrap();
        conn.commit_hook(Some(|| true)); /* كل COMMIT يتحول إلى ROLLBACK — محاكاة التزام مرفوض */
        let err = undo_last_review(&conn, "q-u11", &pre_card, Some(&pre_q), &[]).err().expect("يجب أن يفشل الالتزام");
        assert!(err.starts_with("COMMIT failed"), "الخطأ: {}", err);
        conn.commit_hook::<fn() -> bool>(None);
        assert!(conn.is_autocommit(), "لا معاملة مفتوحة على الاتصال بعد فشل COMMIT");
        assert!(fk_on(&conn), "إعدادات الاتصال مستعادة");
        /* لا شيء تغيّر: الحدث والحالة الجديدة باقيان */
        assert_eq!(review_count(&conn), 6);
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(3.1));
        /* والاتصال نفسه يكمل: تراجع فعلي بعد إزالة الخطأ */
        undo_last_review(&conn, "q-u11", &pre_card, Some(&pre_q), &[]).unwrap();
        assert_eq!(review_count(&conn), 5);
        assert_eq!(col(&conn, "questions", "ease_factor", "c-old2"), SqlValue::Real(2.5));
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn s01_card_save_runs_meaning_question_and_mirror_in_one_transaction() {
        let (path, backup) = prepared_legacy("s01");
        let conn = open_db_file(&path).unwrap();
        let now = NOW;
        let statements = vec![
            json!({ "sql": "INSERT OR REPLACE INTO meanings (id, deck_id, language, lemma, translation, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    "params": ["m_new", "dk-old", "de", "das Buch", "الكتاب", now, now] }),
            json!({ "sql": "INSERT OR REPLACE INTO questions (id, meaning_id, deck_id, skill, direction, prompt_lang, answer_lang, ambiguous, hint, hold_until, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)",
                    "params": ["q-new", "m_new", "dk-old", "comprehension", "t2n", "de", "ar", 0, "", Value::Null, 2.5, 0, 0, 0, "new", now, Value::Null, Value::Null, now, now, Value::Null] }),
            json!({ "sql": "UPDATE cards SET due_date=?1, updated_at=?2 WHERE id=?3", "params": [now + 1000, now, "c-old2"] }),
        ];
        let rep = run_statements_atomic(&conn, &statements).unwrap();
        assert_eq!(rep["ran"], json!(true));
        assert_eq!(rep["statements"], json!(3));
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM meanings WHERE id='m_new'"), 1);
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM questions WHERE id='q-new'"), 1);
        assert_eq!(col(&conn, "cards", "due_date", "c-old2"), SqlValue::Integer(now + 1000));
        assert!(fk_on(&conn));
        assert!(conn.is_autocommit());
        drop(conn);
        cleanup(&[&path, &backup]);
    }

    #[test]
    fn s02_statement_failure_rolls_back_every_previous_statement() {
        let (path, backup) = prepared_legacy("s02");
        let conn = open_db_file(&path).unwrap();
        let now = NOW;
        let statements = vec![
            json!({ "sql": "INSERT OR REPLACE INTO meanings (id, deck_id, language, lemma, translation, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    "params": ["m_bad", "dk-old", "de", "der Stuhl", "الكرسي", now, now] }),
            /* عبارة فاشلة: مفتاح أجنبي إلى معنى غير موجود */
            json!({ "sql": "INSERT INTO questions (id, meaning_id, deck_id, skill, direction, prompt_lang, answer_lang, ambiguous, hint, hold_until, ease_factor, interval_days, repetitions, lapses, status, due_date, suspended_until, last_review_at, created_at, updated_at, deleted_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)",
                    "params": ["q-bad", "m_missing", "dk-old", "comprehension", "t2n", "de", "ar", 0, "", Value::Null, 2.5, 0, 0, 0, "new", now, Value::Null, Value::Null, now, now, Value::Null] }),
        ];
        let err = run_statements_atomic(&conn, &statements).err().expect("يجب أن يفشل");
        assert!(err.contains("exec #2") || err.contains("foreign_key_check"), "الخطأ: {}", err);
        assert_eq!(count_sql(&conn, "SELECT COUNT(*) FROM meanings WHERE id='m_bad'"), 0, "العبارة الأولى تراجعت معها");
        assert!(fk_on(&conn));
        assert!(conn.is_autocommit(), "لا معاملة مفتوحة بعد الفشل");
        drop(conn);
        cleanup(&[&path, &backup]);
    }
}
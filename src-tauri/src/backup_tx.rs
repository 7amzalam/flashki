/* Flashki — backup_tx.rs (المهمة 02: الاستعادة الذرية والمسح الآمن)
   ──────────────────────────────────────────────────────────────────────
   نفس قواعد نسخة الويب (db.js) حرفياً فوق SQLite حقيقية:
   1) نسخة احتياطية متسقة قابلة للفتح (VACUUM INTO + تحقق بالفتح ومطابقة الأعداد)
      قبل أي استبدال أو مسح — إن تعذرت لم يبدأ أي شيء.
   2) حذف التابع قبل الأصل، وإدراج الأصل قبل التابع.
   3) العملية كلها معاملة واحدة (BEGIN IMMEDIATE … COMMIT) مع تحقق أعداد الصفوف
      وforeign_key_check قبل الاعتماد، واستعادة إعدادات الاتصال حتى عند الفشل.
   4) لا يُحذف أي ملف مستخدم قبل نجاح تغيير القاعدة (الملفات إدارة JS).
   الملف مستقل عن tauri (rusqlite + serde_json فقط) كي يُختبر بهيئة
   rating_tx_tests نفسها. بنية payload مطابقة لخطة JS: صفوف snake_case. */

use rusqlite::types::Value as SqlValue;
use rusqlite::{params, Connection, OpenFlags}; /* بلا OptionalExtension — غير مستخدم هنا */
use serde_json::{json, Value};

fn jv(v: &Value) -> SqlValue {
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
fn vals(row: &Value, keys: &[&str]) -> Vec<SqlValue> {
    keys.iter()
        .map(|k| jv(row.get(*k).unwrap_or(&Value::Null)))
        .collect()
}

const MEANINGS_COLS: &[&str] = &["id", "deck_id", "language", "lemma", "original_form", "pos", "translation", "notes", "tags", "cefr", "examples", "source", "generated_from", "media", "anki_note_id", "anki_guid", "anki_model", "anki_fields", "created_at", "updated_at", "deleted_at"];
const QUESTIONS_COLS: &[&str] = &["id", "meaning_id", "deck_id", "skill", "direction", "prompt_lang", "answer_lang", "ambiguous", "hint", "hold_until", "anki_card_id", "anki_deck_name", "ease_factor", "interval_days", "repetitions", "lapses", "status", "due_date", "suspended_until", "last_review_at", "created_at", "updated_at", "deleted_at"];
const STORIES_COLS: &[&str] = &["id", "title", "content", "fmt", "created_at", "updated_at", "meta", "source"];
const DECK_COLS: [&str; 9] = [
    "id", "name", "description", "icon", "color", "position", "created_at", "updated_at", "deleted_at",
];
const DECK_SQL: &str = "INSERT OR REPLACE INTO decks (id, name, description, icon, color, position, created_at, updated_at, deleted_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)";

const AIGEN_COLS: [&str; 7] = [
    "id", "deck_id", "source_type", "source_preview", "cards_count", "prompt_used", "created_at",
];
const AIGEN_SQL: &str = "INSERT OR REPLACE INTO ai_generations (id, deck_id, source_type, source_preview, cards_count, prompt_used, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)";

const SESSION_COLS: [&str; 7] = [
    "id", "deck_id", "mode", "started_at", "ended_at", "reviewed_count", "correct_count",
];
const SESSION_SQL: &str = "INSERT OR REPLACE INTO sessions (id, deck_id, mode, started_at, ended_at, reviewed_count, correct_count) VALUES (?1,?2,?3,?4,?5,?6,?7)";

const AUDIO_COLS: [&str; 9] = [
    "cache_key", "kind", "ref_id", "voice", "rate", "source_text", "audio_b64", "bytes", "created_at",
];
const AUDIO_SQL: &str = "INSERT OR REPLACE INTO audio_cache (cache_key, kind, ref_id, voice, rate, source_text, audio_b64, bytes, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)";

/* مرجع rating_tx: نفس SQL تحديث البطاقة وإدراج المراجعة المستخدم في التقييم الذري */
use crate::rating_tx::{CARD_UPSERT_SQL, REVIEW_INSERT_SQL};

/* ترتيب الحذف: التابع قبل الأصل — reviews ثم cards ثم decks ثم بقية الجداول */
const WIPE_ORDER: [&str; 6] = [
    "reviews", "cards", "decks", "ai_generations", "sessions", "audio_cache",
];
const DATA_TABLES: [&str; 7] = [
    "reviews", "cards", "decks", "ai_generations", "sessions", "audio_cache", "settings",
];

// These tables do not exist on some pre-model installations.
fn model_tables(conn: &Connection) -> Result<Vec<&'static str>, String> {
    let mut tables = Vec::new();
    for t in ["questions", "meanings", "stories"] {
        if conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [t], |r| r.get::<_, bool>(0)).map_err(|e| e.to_string())? {
            tables.push(t);
        }
    }
    Ok(tables)
}

fn count(conn: &Connection, table: &str) -> Result<i64, String> {
    let sql = format!("SELECT COUNT(*) FROM {}", table);
    conn.query_row(&sql, [], |r| r.get(0))
        .map_err(|e| format!("count {}: {}", table, e))
}

/* نسخة احتياطية متسقة قابلة للفتح + مطابقة أعدادها مع القاعدة الحية قبل أي تعديل */
fn take_backup(conn: &Connection, backup_path: &std::path::Path) -> Result<(), String> {
    if backup_path.exists() {
        return Err("Backup already exists. Retry with a fresh backup filename.".into());
    }
    conn.execute(
        "VACUUM INTO ?1",
        params![backup_path.to_string_lossy().to_string()],
    )
    .map_err(|e| format!("backup failed (VACUUM INTO): {} — أُلغي الإجراء والقاعدة كما هي", e))?;
    let bk = Connection::open_with_flags(backup_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("backup not openable: {}", e))?;
    let ok: String = bk
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(|e| format!("backup integrity: {}", e))?;
    if ok != "ok" {
        return Err(format!("backup integrity_check = {} — أُلغي الإجراء", ok));
    }
    for t in DATA_TABLES.iter().chain(model_tables(conn)?.iter()) {
        let live = count(conn, t)?;
        let saved = count(&bk, t)?;
        if live != saved {
            return Err(format!(
                "backup counts mismatch على {}: {}/{} — أُلغي الإجراء",
                t, saved, live
            ));
        }
    }
    Ok(())
}

fn set_fk(conn: &Connection, on: bool) {
    let _ = conn.pragma_update(None, "foreign_keys", if on { "ON" } else { "OFF" });
}

/* ═════════ الاستعادة الشاملة الذرية ═════════ */
pub fn restore_database(
    conn: &Connection,
    payload: &Value,
    db_path: &std::path::Path,
    backup_path: &std::path::Path,
) -> Result<Value, String> {
    /* تحقق بنية payload قبل أي شيء — حتى النسخة الاحتياطية لا تُتخذ لملف تالف */
    let empty = Vec::new();
    let decks = payload["decks"].as_array().ok_or("بنية الملف غير مكتملة (decks)")?;
    let cards = payload["cards"].as_array().ok_or("بنية الملف غير مكتملة (cards)")?;
    let reviews = payload["reviews"].as_array().unwrap_or(&empty);
    let ai_gens = payload["aiGens"].as_array().unwrap_or(&empty);
    let sessions = payload["sessions"].as_array().unwrap_or(&empty);
    let audio = payload["audioCache"].as_array().unwrap_or(&empty);
    let kv = payload["kv"].as_array().unwrap_or(&empty);
    let expected = payload["expected"].as_object();

    /* نسخة قابلة للاستعادة قبل الاستبدال — إن تعذرت لا يبدأ شيء */
    take_backup(conn, backup_path)?;

    let mut rows_before: std::collections::HashMap<&str, i64> = std::collections::HashMap::new();
    for t in DATA_TABLES.iter() {
        rows_before.insert(t, count(conn, t)?);
    }

    set_fk(conn, false);
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("BEGIN failed: {}", e))?;
    let res = (|| -> Result<Value, String> {
        /* حذف التابع قبل الأصل */
        for table in model_tables(conn)? {
            if table != "stories" || payload[table].is_array() {
                conn.execute(&format!("DELETE FROM {}", table), []).map_err(|e| e.to_string())?;
            }
        }
        for t in WIPE_ORDER.iter() {
            conn.execute(&format!("DELETE FROM {}", t), [])
                .map_err(|e| format!("clear {}: {}", t, e))?;
        }
        /* الإعدادات تُستبدل فقط إن حملتها النسخة (null = تبقى كما هي) */
        let replace_settings = !payload["settings"].is_null();
        if replace_settings {
            conn.execute("DELETE FROM settings", [])
                .map_err(|e| format!("clear settings: {}", e))?;
        }
        /* إدراج الأصل قبل التابع: التوليدات ثم الأقسام ثم البطاقات ثم السجل */
        for g in ai_gens {
            conn.execute(AIGEN_SQL, params_from(&vals(g, &AIGEN_COLS)))
                .map_err(|e| format!("ai_generations insert: {}", e))?;
        }
        for d in decks {
            conn.execute(DECK_SQL, params_from(&vals(d, &DECK_COLS)))
                .map_err(|e| format!("decks insert: {}", e))?;
        }
        if let Some(items) = payload["meanings"].as_array() {
            for item in items {
                conn.execute("INSERT INTO meanings (id,deck_id,language,lemma,original_form,pos,translation,notes,tags,cefr,examples,source,generated_from,media,anki_note_id,anki_guid,anki_model,anki_fields,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    params_from(&vals(item, MEANINGS_COLS)))
                    .map_err(|e| format!("meanings insert: {}", e))?;
            }
        }
        if let Some(items) = payload["questions"].as_array() {
            for item in items {
                conn.execute("INSERT INTO questions (id,meaning_id,deck_id,skill,direction,prompt_lang,answer_lang,ambiguous,hint,hold_until,anki_card_id,anki_deck_name,ease_factor,interval_days,repetitions,lapses,status,due_date,suspended_until,last_review_at,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    params_from(&vals(item, QUESTIONS_COLS)))
                    .map_err(|e| format!("questions insert: {}", e))?;
            }
        }
        if let Some(items) = payload["stories"].as_array() {
            for item in items {
                conn.execute("INSERT INTO stories (id,title,content,fmt,created_at,updated_at,meta,source) VALUES (?,?,?,?,?,?,?,?)",
                    params_from(&vals(item, STORIES_COLS)))
                    .map_err(|e| format!("stories insert: {}", e))?;
            }
        }
        for d in decks {
            if let Some(parent) = d["parent_id"].as_str() {
                conn.execute("UPDATE decks SET parent_id=?1 WHERE id=?2", params![parent,d["id"].as_str()])
                    .map_err(|e| e.to_string())?;
            }
        }
        for c in cards {
            conn.execute(
                CARD_UPSERT_SQL,
                params_from(&vals(c, &crate::rating_tx::CARD_COLS)),
            )
            .map_err(|e| format!("cards insert: {}", e))?;
        }
        /* عمود rating_uid مضمون (قاعدة قديمة لم تمر بالترحيل بعد؟) */
        if !crate::rating_tx::has_rating_uid(conn)? {
            conn.execute("ALTER TABLE reviews ADD COLUMN rating_uid TEXT", [])
                .map_err(|e| format!("add rating_uid: {}", e))?;
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(rating_uid) WHERE rating_uid IS NOT NULL",
                [],
            )
            .map_err(|e| format!("idx_reviews_uid: {}", e))?;
        }
        for r in reviews {
            conn.execute(
                REVIEW_INSERT_SQL,
                params_from(&vals(r, &crate::rating_tx::REVIEW_COLS)),
            )
            .map_err(|e| format!("reviews insert: {}", e))?;
        }
        for s in sessions {
            conn.execute(SESSION_SQL, params_from(&vals(s, &SESSION_COLS)))
                .map_err(|e| format!("sessions insert: {}", e))?;
        }
        for a in audio {
            conn.execute(AUDIO_SQL, params_from(&vals(a, &AUDIO_COLS)))
                .map_err(|e| format!("audio_cache insert: {}", e))?;
        }
        for k in kv {
            let key = k["key"].as_str().unwrap_or("");
            if key.is_empty() {
                continue;
            }
            let val = k["value"].as_str().unwrap_or("null").to_string();
            conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1,?2)", params![key, val])
                .map_err(|e| format!("kv insert {}: {}", key, e))?;
        }
        if replace_settings {
            let s = serde_json::to_string(&payload["settings"]).map_err(|e| e.to_string())?;
            conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1,?2)", params!["settings", s])
                .map_err(|e| format!("settings insert: {}", e))?;
        }
        if !payload["profile"].is_null() {
            let s = serde_json::to_string(&payload["profile"]).map_err(|e| e.to_string())?;
            conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1,?2)", params!["user_profile", s])
                .map_err(|e| format!("profile insert: {}", e))?;
        }
        /* تحقق الأعداد مقابل المتوقع + العلاقات قبل الاعتماد */
        if let Some(exp) = expected {
            for (t, want) in exp.iter() {
                let got = count(conn, t)?;
                let want = want.as_i64().unwrap_or(-1);
                if got != want {
                    return Err(format!(
                        "عدد {} بعد الاستعادة {} ≠ المتوقع {} — تراجع كامل",
                        t, got, want
                    ));
                }
            }
        }
        let mut stmt = conn.prepare("PRAGMA foreign_key_check").map_err(|e| e.to_string())?;
        let mut bad = 0i64;
        let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
        while rows.next().map_err(|e| e.to_string())?.is_some() {
            bad += 1;
        }
        if bad > 0 {
            return Err(format!("foreign_key_check فشل بعد الاستعادة: {} مخالفة", bad));
        }
        let mut imported = serde_json::Map::new();
        for t in DATA_TABLES.iter() {
            imported.insert((*t).to_string(), json!(count(conn, t)?));
        }
        Ok(json!({
            "ran": true, "changed": true,
            "imported": imported,
            "backup_path": backup_path.to_string_lossy(),
            "db_path": db_path.to_string_lossy()
        }))
    })();
    match res {
        Ok(rep) => {
            conn.execute_batch("COMMIT;").map_err(|e| format!("COMMIT failed: {}", e))?;
            set_fk(conn, true);
            Ok(rep)
        }
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK;");
            set_fk(conn, true); /* استعادة إعدادات الاتصال حتى عند الفشل */
            Err(e)
        }
    }
}

/* ═════════ المسح الكامل الذرية ═════════ */
pub fn wipe_database(
    conn: &Connection,
    db_path: &std::path::Path,
    backup_path: &std::path::Path,
) -> Result<Value, String> {
    take_backup(conn, backup_path)?;
    // Keep FK enforcement on. Dropping the transaction also rolls back
    // a failed COMMIT. Never leave work for a second JS connection.
    let tx = rusqlite::Transaction::new_unchecked(
        conn, rusqlite::TransactionBehavior::Immediate,
    ).map_err(|e| format!("BEGIN failed: {}", e))?;
    let mut tables = model_tables(&tx)?;
    tables.extend(WIPE_ORDER);
    tables.push("settings");
    let mut removed = serde_json::Map::new();
    for &table in &tables {
        removed.insert(table.to_string(), json!(count(&tx, table)?));
    }
    for &table in &tables {
        tx.execute(&format!("DELETE FROM {}", table), [])
            .map_err(|e| format!("wipe {}: {}", table, e))?;
    }
    for &table in &tables {
        if count(&tx, table)? != 0 {
            return Err(format!("wipe {}: rows remain", table));
        }
    }
    if tx.prepare("PRAGMA main.foreign_key_check").map_err(|e| e.to_string())?
        .exists([]).map_err(|e| e.to_string())? {
        return Err("foreign_key_check failed. Rolled back.".into());
    }
    tx.commit().map_err(|e| format!("COMMIT failed: {}", e))?;
    Ok(json!({
        "ran": true, "changed": true, "removed": removed,
        "backup_path": backup_path.to_string_lossy(),
        "db_path": db_path.to_string_lossy()
    }))
}

/* ═════════ نسخة احتياطية مستقلة (قبل الاستعادة/المسح أو للاسترجاع اليدوي) ═════════ */
pub fn backup_database(conn: &Connection, db_path: &std::path::Path) -> Result<Value, String> {
    let backup = db_path.with_file_name(format!(
        "flashki-backup-{}.db",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    take_backup(conn, &backup)?;
    Ok(json!({ "ok": true, "path": backup.to_string_lossy(), "db_path": db_path.to_string_lossy() }))
}

/* ملاحظة إصلاح ترجمة (المهمة 01): rusqlite لا يقبّل مُكرِّراً خاماً كوسيط —
   يجب تغليفه بـ ParamsFromIter كي يتحقق القيد Params. لا تغيير في المنطق. */
fn params_from(vals: &[SqlValue]) -> rusqlite::ParamsFromIter<impl Iterator<Item = SqlValue> + '_> {
    rusqlite::params_from_iter(vals.iter().cloned())
}

/* ═════════ اختبارات التكامل (cargo test — SQLite حقيقية على ملفات) ═════════ */
#[cfg(test)]
mod tests {
    use super::*;
    use crate::rating_tx::{open_conn, rate_card_atomic, review_row_fixture};
    use std::path::PathBuf;

    fn temp_db(tag: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "flashki_bktx_{}_{}.db",
            tag,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        p
    }

    /* مكتبة ممتلئة: قسمان + 3 بطاقات (واحدة بصورة وواحدة بصوت data URL) + سجل + توليد + جلسة + كاش + إعدادات */
    fn seed_full_library(path: &PathBuf) -> i64 {
        let conn = open_conn(path).unwrap();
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
            CREATE TABLE IF NOT EXISTS reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
                deck_id TEXT NOT NULL, rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
                reviewed_at INTEGER NOT NULL, reviewed_local_date TEXT NOT NULL,
                duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0), session_id TEXT);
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
                bytes INTEGER DEFAULT 0, created_at INTEGER NOT NULL);",
        )
        .unwrap();
        conn.execute("ALTER TABLE reviews ADD COLUMN rating_uid TEXT", []).unwrap();
        conn.execute_batch(
            "INSERT INTO ai_generations (id, deck_id, source_type, source_preview, cards_count, prompt_used, created_at) VALUES ('g1','dk1','text','نص',2,'p',1);
            INSERT INTO decks (id, name, created_at, updated_at) VALUES ('dk1','ألماني',1,1), ('dk2','إنجليزي',2,2);
            INSERT INTO cards (id, deck_id, front, back, image_path, audio_front, ease_factor, interval_days, repetitions, lapses, status, due_date, created_at, updated_at) VALUES
              ('c1','dk1','die Bank','المصرف','images/c1.png','data:audio/webm;base64,AAAA',2.5,0,0,0,'new',10,1,1),
              ('c2','dk1','das Haus','البيت',NULL,NULL,2.6,3,1,0,'review',20,2,2),
              ('c3','dk2','book','كتاب',NULL,NULL,2.7,5,2,0,'review',30,3,3);
            INSERT INTO reviews (card_id, deck_id, rating, reviewed_at, reviewed_local_date, duration_ms) VALUES
              ('c1','dk1',3,100,'2026-12-01',1500), ('c1','dk1',2,200,'2026-12-02',2000), ('c2','dk1',4,300,'2026-12-03',900);
            INSERT INTO sessions (id, deck_id, mode, started_at, ended_at, reviewed_count, correct_count) VALUES ('s1','dk1','normal',1,2,3,2);
            INSERT INTO audio_cache (cache_key, kind, ref_id, voice, rate, source_text, audio_b64, bytes, created_at) VALUES ('k1','card','c1','de-DE','+0%','die Bank','QUJD',4,1);
            INSERT INTO settings (key, value) VALUES ('settings','{\"lang\":\"ar\",\"apiKey\":\"SECRET-LOCAL\"}'), ('user_profile','{\"name\":\"أحمد\"}');",
        )
        .unwrap();
        let n = count(&conn, "cards").unwrap();
        conn.close().unwrap();
        n
    }

    /* نسخة قديمة اصطناعية (v1): قسم واحد + بطاقتان (إحداهما بلا srs) + سجلان فقط */
    fn old_backup_payload() -> Value {
        json!({
            "decks": [
                { "id": "dk-old", "name": "قسم قديم", "description": "", "icon": "📚", "color": "#8b5cf6",
                  "position": 0, "created_at": 1600000000000i64, "updated_at": 1600000000000i64, "deleted_at": null }
            ],
            "cards": [
                { "id": "co1", "deck_id": "dk-old", "front": "der Garten", "back": "الحديقة", "hint": "", "tags": "[]",
                  "audio_front": null, "audio_back": null, "image_path": null, "generated_from": null,
                  "lang": "de", "cefr": "A1", "example": "", "example_translation": "",
                  "ease_factor": 2.5, "interval_days": 4, "repetitions": 1, "lapses": 0, "status": "review",
                  "due_date": 1700000000000i64, "suspended_until": null, "last_review_at": null,
                  "created_at": 1600000000000i64, "updated_at": 1600000000000i64, "deleted_at": null },
                { "id": "co2", "deck_id": "dk-old", "front": "das Haus", "back": "البيت", "hint": "", "tags": "[]",
                  "audio_front": "data:audio/webm;base64,QUJDRA==", "audio_back": null, "image_path": "data:image/png;base64,iVBORw0KGgo=",
                  "generated_from": null, "lang": "de", "cefr": null, "example": "", "example_translation": "",
                  "ease_factor": 2.5, "interval_days": 0, "repetitions": 0, "lapses": 0, "status": "new",
                  "due_date": 1700000000000i64, "suspended_until": null, "last_review_at": null,
                  "created_at": 1600000000000i64, "updated_at": 1600000000000i64, "deleted_at": null }
            ],
            "reviews": [
                { "card_id": "co1", "deck_id": "dk-old", "rating": 3, "reviewed_at": 1660000000000i64,
                  "reviewed_local_date": "2026-01-01", "duration_ms": 1200, "session_id": null, "rating_uid": null },
                { "card_id": "co2", "deck_id": "dk-old", "rating": 4, "reviewed_at": 1660001000000i64,
                  "reviewed_local_date": "2026-01-02", "duration_ms": 800, "session_id": null, "rating_uid": "old-uid-1" }
            ],
            "settings": { "lang": "de", "theme": "dark" },
            "profile": { "name": "قديم", "nativeLang": "ar", "targetLang": "de" },
            "expected": { "decks": 1, "cards": 2, "reviews": 2, "ai_generations": 0, "sessions": 0, "audio_cache": 0 }
        })
    }

    #[test]
    fn t10_restore_old_backup_into_full_library_compare_content_and_media() {
        let path = temp_db("restore_full");
        seed_full_library(&path);
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("restore-bk.db");
        let rep = restore_database(&conn, &old_backup_payload(), &path, &backup).unwrap();
        assert_eq!(rep["imported"]["decks"], json!(1));
        assert_eq!(rep["imported"]["cards"], json!(2));
        assert_eq!(rep["imported"]["reviews"], json!(2));
        /* قارن المحتوى بعد «إعادة الفتح»: اتصال جديد من الملف */
        drop(conn);
        let conn2 = open_conn(&path).unwrap();
        assert_eq!(count(&conn2, "decks").unwrap(), 1);
        assert_eq!(count(&conn2, "cards").unwrap(), 2);
        assert_eq!(count(&conn2, "reviews").unwrap(), 2);
        assert_eq!(count(&conn2, "ai_generations").unwrap(), 0, "النسخة القديمة بلا توليدات — المكتبة تصبح حالة النسخة");
        assert_eq!(count(&conn2, "audio_cache").unwrap(), 0);
        assert_eq!(count(&conn2, "sessions").unwrap(), 0);
        /* الوسائط: صوت data URL + صورة data URL محفوظان كما هما */
        let audio: String = conn2
            .query_row("SELECT audio_front FROM cards WHERE id='co2'", [], |r| r.get(0))
            .unwrap();
        assert!(audio.starts_with("data:audio/webm;base64,"));
        let img: String = conn2
            .query_row("SELECT image_path FROM cards WHERE id='co2'", [], |r| r.get(0))
            .unwrap();
        assert!(img.starts_with("data:image/png;base64,"));
        /* إعدادات النسخة حلّت محل القديمة (بلا مفتاح — النسخة لا تحمل أسراراً) */
        let settings: String = conn2
            .query_row("SELECT value FROM settings WHERE key='settings'", [], |r| r.get(0))
            .unwrap();
        let s: Value = serde_json::from_str(&settings).unwrap();
        assert_eq!(s["lang"], json!("de"));
        assert!(s.get("apiKey").is_none());
        /* التقييم فوق القاعدة المستعادة يعمل */
        let out = rate_card_atomic(&conn2, &json!({
            "id": "co1", "deck_id": "dk-old", "front": "der Garten", "back": "الحديقة", "hint": "", "tags": "[]",
            "audio_front": null, "audio_back": null, "image_path": null, "generated_from": null, "lang": "de", "cefr": "A1",
            "example": "", "example_translation": "", "ease_factor": 2.6, "interval_days": 4, "repetitions": 1, "lapses": 0,
            "status": "review", "due_date": 1700000000000i64, "suspended_until": null, "last_review_at": null,
            "created_at": 1600000000000i64, "updated_at": 1600000000001i64, "deleted_at": null
        }), &review_row_fixture(Some("restore-uid-1"), "co1")).unwrap();
        assert!(out.id > 0);
        assert_eq!(count(&conn2, "reviews").unwrap(), 3);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup);
    }

    #[test]
    fn t11_corrupted_payload_rejected_before_any_change() {
        let path = temp_db("corrupt");
        seed_full_library(&path);
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("corrupt-bk.db");
        let before_cards = count(&conn, "cards").unwrap();
        /* ملف تالف: بلا مصفوفة decks */
        let bad = json!({ "app": "Flashki", "version": 1 });
        let err = restore_database(&conn, &bad, &path, &backup).err().expect("يجب أن يرفض");
        assert!(err.contains("decks"), "الخطأ: {}", err);
        assert_eq!(count(&conn, "cards").unwrap(), before_cards, "لم يُغيَّر شيء");
        assert!(!backup.exists(), "لا نسخة احتياطية ولا ترحيل لملف تالف");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn t12_restore_failure_midway_keeps_original() {
        let path = temp_db("restore_fail");
        seed_full_library(&path);
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("fail-bk.db");
        /* بطاقة بلا وجه (NOT NULL) → فشل وسط الإدراج داخل المعاملة */
        let mut payload = old_backup_payload();
        payload["cards"][0]["front"] = Value::Null;
        let before: (i64, i64, i64) = (
            count(&conn, "decks").unwrap(),
            count(&conn, "cards").unwrap(),
            count(&conn, "reviews").unwrap(),
        );
        let err = restore_database(&conn, &payload, &path, &backup).err().expect("يجب أن يفشل");
        assert!(err.contains("cards insert") || err.contains("NOT NULL"), "الخطأ: {}", err);
        /* الأصل سليم تماماً + FK مستعادة + النسخة الاحتياطية موجودة قابلة للفتح */
        assert_eq!(before.0, count(&conn, "decks").unwrap());
        assert_eq!(before.1, count(&conn, "cards").unwrap());
        assert_eq!(before.2, count(&conn, "reviews").unwrap());
        /* إصلاح (المهمة 01): البراغما تُعيد Integer وليس String — كانت القراءة القديمة ترمي InvalidColumnType */
        let fk: i64 = conn.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).unwrap();
        assert!(fk != 0, "FK مستعادة بعد التراجع");
        assert!(backup.exists());
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup);
    }

    #[test]
    fn t13_wipe_success_on_copy_zeros_everything() {
        let path = temp_db("wipe_ok");
        seed_full_library(&path);
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("wipe-bk.db");
        /* إصلاح (المهمة 01): removed في التقرير = الأعداد قبل المسح حسب التصميم —
           كان الاختبار يقارنها بأعداد ما بعد المسح (صفر) ففشل زوراً */
        let mut pre: std::collections::HashMap<String, i64> = Default::default();
        for t in DATA_TABLES.iter() {
            pre.insert((*t).to_string(), count(&conn, t).unwrap());
        }
        let rep = wipe_database(&conn, &path, &backup).unwrap();
        for t in DATA_TABLES.iter() {
            assert_eq!(rep["removed"][*t], json!(pre[*t]), "removed = العدد قبل المسح على {}", t);
            assert_eq!(count(&conn, t).unwrap(), 0, "جدول {} يجب أن يصفر", t);
        }
        /* النسخة الاحتياطية قابلة للاستعادة: تفتح وتحوي المكتبة القديمة كاملة */
        let bk = Connection::open_with_flags(&backup, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        assert_eq!(count(&bk, "cards").unwrap(), 3);
        assert_eq!(count(&bk, "reviews").unwrap(), 3);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup);
    }

    #[test]
    fn t14_wipe_failure_midway_keeps_original() {
        let path = temp_db("wipe_fail");
        seed_full_library(&path);
        let conn = open_conn(&path).unwrap();
        let backup = path.with_extension("wfail-bk.db");
        /* إصلاح (المهمة 01): محاكاة فشل وسط المسح فعلياً — مُحفِّز يجهض حذف decks
           بعد نجاح حذف reviews وcards داخل المعاملة (كان اختبار القديم يحذف جدولاً
           كاملاً فيتوقف الفشل عند مرحلة العد الاحتياطي قبل المسح أصلاً) */
        conn.execute_batch("CREATE TRIGGER fail_wipe BEFORE DELETE ON decks BEGIN SELECT RAISE(ABORT, 'simulated-mid-wipe-failure'); END;").unwrap();
        let err = wipe_database(&conn, &path, &backup).err().expect("يجب أن يفشل");
        assert!(err.contains("wipe decks"), "الخطأ: {}", err);
        /* الأصل سليم بالكامل: كل الجداول كما كانت وFK مستعادة */
        assert_eq!(count(&conn, "decks").unwrap(), 2);
        assert_eq!(count(&conn, "cards").unwrap(), 3);
        assert_eq!(count(&conn, "reviews").unwrap(), 3);
        assert_eq!(count(&conn, "ai_generations").unwrap(), 1);
        assert_eq!(count(&conn, "sessions").unwrap(), 1);
        assert_eq!(count(&conn, "audio_cache").unwrap(), 1);
        assert_eq!(count(&conn, "settings").unwrap(), 2);
        let fk: i64 = conn.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).unwrap();
        assert!(fk != 0, "FK مستاعدة بعد التراجع");
        assert!(backup.exists(), "النسخة الاحتياطية اتخذت قبل المسح");
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup);
    }

    #[test]
    fn t15_backup_database_creates_openable_copy() {
        let path = temp_db("bk_cmd");
        seed_full_library(&path);
        let conn = open_conn(&path).unwrap();
        let rep = backup_database(&conn, &path).unwrap();
        assert_eq!(rep["ok"], json!(true));
        let bk_path = std::path::PathBuf::from(rep["path"].as_str().unwrap().to_string());
        assert!(bk_path.exists());
        let bk = Connection::open_with_flags(&bk_path, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        let ok: String = bk.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
        assert_eq!(ok, "ok");
        assert_eq!(count(&bk, "cards").unwrap(), 3);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&bk_path);
    }
}

#[cfg(test)]
#[test]
fn wipe_current_schema_and_rollback() {
    let dir = std::env::temp_dir().join(format!("flashki-wipe-{}-{}",std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir(&dir).unwrap();
    let path=dir.join("main.db");
    let conn=Connection::open(&path).unwrap();
    conn.execute_batch(include_str!("../../src/schema.sql")).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON;
      INSERT INTO decks(id,name,created_at,updated_at) VALUES('d','B1',1,1);
      INSERT INTO stories(id,content) VALUES ('s','Story');
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<4667)
      INSERT INTO meanings(id,deck_id,lemma,created_at,updated_at) SELECT i,'d','Wort',1,1 FROM n;
      INSERT INTO questions(id,meaning_id,deck_id,due_date,created_at,updated_at)
        SELECT id,id,'d',1,1,1 FROM meanings;
      INSERT INTO cards(id,deck_id,front,back,due_date,created_at,updated_at)
        SELECT id,'d','Wort','كلمة',1,1,1 FROM meanings;
      UPDATE cards SET deleted_at=5 WHERE CAST(id AS INTEGER)>4538;
      INSERT INTO reviews(card_id,deck_id,rating,reviewed_at,reviewed_local_date) VALUES('1','d',3,4,'2026-01-01');").unwrap();
    // Reproduce the old order in a disposable transaction only.
    conn.execute_batch("BEGIN; PRAGMA defer_foreign_keys=ON; DELETE FROM reviews; DELETE FROM cards; DELETE FROM decks;").unwrap();
    assert_eq!(conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check",[],|r|r.get::<_,i64>(0)).unwrap(),9334);
    conn.execute_batch("ROLLBACK; CREATE TRIGGER stop_wipe BEFORE DELETE ON decks BEGIN SELECT RAISE(ABORT,'stop'); END;").unwrap();
    assert!(wipe_database(&conn,&path,&dir.join("first.db")).is_err());
    for name in ["questions","meanings","cards"] { assert_eq!(count(&conn,name).unwrap(),4667); }
    assert_eq!(count(&conn,"reviews").unwrap(),1);
    conn.execute_batch("DROP TRIGGER stop_wipe").unwrap();
    let backup=dir.join("saved.db");
    let rep=wipe_database(&conn,&path,&backup).unwrap();
    assert_eq!(rep["removed"]["questions"],4667);
    drop(conn);
    {
        let db=Connection::open(&path).unwrap();
        let saved=Connection::open(&backup).unwrap();
        for name in ["questions","meanings","cards","decks","stories","reviews"] {
            assert_eq!(count(&db,name).unwrap(),0);
            assert!(count(&saved,name).unwrap()>0);
        }
        assert!(!db.prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap());
    }
    std::fs::remove_dir_all(dir).unwrap();
}

/* Flashki — Tauri core.
   محلي 100%: البيانات على جهاز المستخدم (SQLite عبر tauri-plugin-sql).
   الاتصال الخارجي الوحيد: Gemini (توليد البطاقات) + Edge TTS (النطق).
   التحديثات: tauri-plugin-updater (فحص من الإعدادات). */

use base64::Engine;
use serde_json::json;
use tauri::Manager;

mod gemini;
mod local_objects;
mod release_packages;
mod edge_tts;
mod rating_tx;
mod backup_tx;

use std::sync::Mutex;

/* ═══════ المهمة 01: التقييم الذري والترحيل على اتصال واحد ثابت ═══════
   tauri-plugin-sql لا يوفر API معاملات ولا يضمن نفس الاتصال بين استدعاءَي
   execute()، لذا يحمل هذا الوحدة اتصال rusqlite واحداً مفتوحاً عبر عمر التطبيق
   (اتصال ثابت) وتنفَّذ المعاملات فيه مباشرة عبر rating_tx.rs. لا يوجد مسار
   تعويضي متسلسل عبر الجسر: إذا تعذر الأمر الذرّي يفشل التقييم ولا تتغير أي بيانات. */
struct RatingDb(Mutex<Option<rusqlite::Connection>>);
struct RatingDbPath(Mutex<Option<std::path::PathBuf>>);

fn resolve_db_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    /* tauri-plugin-sql يفتح «sqlite:flashki.db» في {app_config_dir} حصراً
       (DbPool::connect في 2.6.0). الاتصال الثابت يفتح الملف نفسه وإلا انفصلت
       قراءة الواجهة عن كتابة التقييم. البحث عن الملف في app_data أولاً (الإصدار
       السابق) كان يفتح ملفاً آخر إن وُجد هناك، كما كان فتح الاتصال بعلامة CREATE
       ينشئ قاعدة فارغة في مجلد بلا قاعدة. القاعدة هنا: موقع الملحق دائماً، بلا
       إنشاء. المسار المختار يعود في تقارير الأوامر كي يوثَّق ويُفحص. */
    let p = app.path();
    rating_tx::resolve_db_path_in(
        p.app_config_dir().ok(),
        p.app_data_dir().ok(),
        p.app_local_data_dir().ok(),
    )
}

fn resolve_db_path_cached(
    app: &tauri::AppHandle,
    state: &Mutex<Option<std::path::PathBuf>>,
) -> Result<std::path::PathBuf, String> {
    let mut guard = state.lock().map_err(|_| "path state poisoned".to_string())?;
    if guard.is_none() {
        *guard = Some(resolve_db_path(app)?);
    }
    Ok(guard.clone().unwrap())
}

fn with_conn<T>(
    app: &tauri::AppHandle,
    rdb: &Mutex<Option<rusqlite::Connection>>,
    rpath: &Mutex<Option<std::path::PathBuf>>,
    f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    let path = resolve_db_path_cached(app, rpath)?;
    let mut guard = rdb.lock().map_err(|_| "connection state poisoned".to_string())?;
    /* بلا CREATE: الملف ينشئه الملحق فقط؛ إن غاب فخطأ واضح يعاد في الطلب التالي.
       الاتصال يُفتح مرة ويُعاد استخدامه؛ وإن بقيت معاملة مفتوحة بعد فشل يُهمل
       الاتصال ويُفتح آخر نظيف في الطلب التالي (rating_tx::with_cached_conn). */
    rating_tx::with_cached_conn(
        &mut *guard,
        || {
            rating_tx::open_db_file(&path)
                .map_err(|e| format!("open db {}: {}", path.display(), e))
        },
        f,
    )
}

#[tauri::command]
fn rate_card_atomic(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
    card_row: String,
    review_row: String,
) -> Result<serde_json::Value, String> {
    let card: serde_json::Value =
        serde_json::from_str(&card_row).map_err(|e| format!("bad card row: {}", e))?;
    let review: serde_json::Value =
        serde_json::from_str(&review_row).map_err(|e| format!("bad review row: {}", e))?;
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        /* ملف بلا جداول التطبيق → خطأ واضح، لا كتابة متسلسلة عبر الجسر */
        rating_tx::require_tables(conn, &["cards", "reviews"])?;
        rating_tx::rate_card_atomic(conn, &card, &review)
            .map(|o| json!({ "id": o.id, "deduplicated": o.deduplicated }))
    })
}

/* المهمة 01/04: التقييم الفعلي في نموذج (معنى + سؤال) — صف السؤال، أعمدة الحالة
   في مرآة البطاقة (anchor)، تأخير الأسئلة الشقيقة، وسجل المراجعة، كلها في معاملة
   واحدة على الاتصال الثابت. payload = JSON {question, anchor, siblings, review}. */
#[tauri::command]
fn rate_question_atomic(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
    payload: String,
) -> Result<serde_json::Value, String> {
    let req: serde_json::Value =
        serde_json::from_str(&payload).map_err(|e| format!("bad rating payload: {}", e))?;
    let empty: Vec<serde_json::Value> = Vec::new();
    let siblings: Vec<serde_json::Value> = req["siblings"].as_array().cloned().unwrap_or(empty);
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        rating_tx::require_tables(conn, &["cards", "reviews", "questions"])?;
        rating_tx::rate_question_atomic(
            conn,
            &req["question"],
            &req["anchor"],
            &siblings,
            &req["review"],
        )
        .map(|o| json!({ "id": o.id, "deduplicated": o.deduplicated }))
    })
}

#[tauri::command]
fn migrate_database(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
) -> Result<serde_json::Value, String> {
    let path = resolve_db_path_cached(&app, &rating_db_path.0)?;
    if !path.exists() {
        return Ok(json!({
            "ran": false, "changed": false,
            "db_path": path.to_string_lossy(),
            "message": "قاعدة جديدة — لا ترحيل مطلوب"
        }));
    }
    let backup = path.with_file_name(format!(
        "flashki-backup-{}.db",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    ));
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        rating_tx::migrate_database(conn, &path, &backup)
    })
}

/* ═══════ المهمة 03 (+15): تراجع واحد عن آخر تقييم — معاملة واحدة على الاتصال الثابت ═══════
   payload = JSON {reviewUid, cardRow, questionRow?, siblings?}: حذف حدث المراجعة
   واستعادة السؤال والمرآة ومواعيد الشقيقة في معاملة واحدة (finish_tx) — فشل أي
   خطوة أو فشل COMMIT يتراجع كلياً ويستعيد إعدادات الاتصال. لا مسار متسلسل. */
#[tauri::command]
fn undo_last_review(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
    payload: String,
) -> Result<serde_json::Value, String> {
    let req: serde_json::Value =
        serde_json::from_str(&payload).map_err(|e| format!("bad undo payload: {}", e))?;
    let empty: Vec<serde_json::Value> = Vec::new();
    let siblings: Vec<serde_json::Value> = req["siblings"].as_array().cloned().unwrap_or(empty);
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        rating_tx::require_tables(conn, &["cards", "reviews"])?;
        rating_tx::undo_last_review(
            conn,
            req["reviewUid"].as_str().unwrap_or_default(),
            &req["cardRow"],
            req["questionRow"].as_object().map(|_| &req["questionRow"]),
            &siblings,
        )
    })
}

/* ═══════ (+15) حفظ البطاقة الذري على سطح المكتب ═══════
   payload = JSON {statements: [{sql, params}]} — قائمة عبارات db.js (معنى + سؤال +
   مرآة) تُنفَّذ كلها في معاملة واحدة على الاتصال الثابت مع فحص المفاتيح الأجنبية
   قبل الاعتماد. أي عبارة فاشلة = لم يتغير شيء إطلاقاً. */
#[tauri::command]
async fn run_atomic_statements(
    app: tauri::AppHandle,
    rating_db: tauri::State<'_, RatingDb>,
    rating_db_path: tauri::State<'_, RatingDbPath>,
    payload: String,
) -> Result<serde_json::Value, String> {
    let req: serde_json::Value =
        serde_json::from_str(&payload).map_err(|e| format!("bad statements payload: {}", e))?;
    let statements = req["statements"].as_array().ok_or_else(|| "missing statements".to_string())?;
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        rating_tx::run_statements_atomic(conn, statements)
    })
}

/* ═══════ المهمة 02: الاستعادة الذرية والمسح الآمن والنسخة الاحتياطية ═══════ */
#[tauri::command]
fn restore_data(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
    payload: String,
) -> Result<serde_json::Value, String> {
    let plan: serde_json::Value =
        serde_json::from_str(&payload).map_err(|e| format!("bad restore payload: {}", e))?;
    let path = resolve_db_path_cached(&app, &rating_db_path.0)?;
    let backup = path.with_file_name(format!(
        "flashki-backup-restore-{}.db",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    ));
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        backup_tx::restore_database(conn, &plan, &path, &backup)
    })
}

#[tauri::command]
fn wipe_all_data(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
) -> Result<serde_json::Value, String> {
    let path = resolve_db_path_cached(&app, &rating_db_path.0)?;
    let backup = path.with_file_name(format!(
        "flashki-backup-wipe-{}.db",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        backup_tx::wipe_database(conn, &path, &backup)
    })
}

mod legacy;

#[tauri::command]
async fn legacy_chunk(app: tauri::AppHandle, token: u64, offset: u64, bytes: Vec<u8>, finish: bool) -> Result<(), String> {
    let path = resolve_db_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || legacy::receive(&path, token, offset, &bytes, finish))
        .await.map_err(|_| "migration worker failed".to_string())?
}

#[tauri::command]
fn backup_database(
    app: tauri::AppHandle,
    rating_db: tauri::State<RatingDb>,
    rating_db_path: tauri::State<RatingDbPath>,
) -> Result<serde_json::Value, String> {
    let path = resolve_db_path_cached(&app, &rating_db_path.0)?;
    with_conn(&app, &rating_db.0, &rating_db_path.0, |conn| {
        backup_tx::backup_database(conn, &path)
    })
}

#[tauri::command]
async fn gemini_generate(
    api_key: String,
    model: String,
    prompt: String,
    json_mode: Option<bool>,
    schema: Option<serde_json::Value>,
    use_thinking: Option<bool>,
    max_tokens: Option<u32>,
) -> Result<serde_json::Value, String> {
    let model = model.trim().to_string();
    if model.is_empty() || !model.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.') {
        return Err("invalid model name".into());
    }
    if api_key.trim().is_empty() {
        return Err("missing API key".into());
    }
    if prompt.trim().is_empty() {
        return Err("empty prompt".into());
    }
    let (text, usage) = gemini::generate(
        &api_key,
        &model,
        &prompt,
        json_mode.unwrap_or(true),
        schema,
        use_thinking.unwrap_or(true),
        max_tokens,
    )
    .await?;
    Ok(json!({ "text": text, "usage": usage }))
}

/* قائمة النماذج المتاحة (المهمة 10) — تستخدم أيضاً لفحص صحة الاعتماد بلا توليد.
   التحقق نفسه كما في gemini_generate، والمفتاح لا يُسجَّل في اللوج. */
#[tauri::command]
async fn gemini_list_models(
    api_key: String,
) -> Result<serde_json::Value, String> {
    if api_key.trim().is_empty() {
        return Err("missing API key".into());
    }
    gemini::list_models(&api_key).await
}

/* النطق: Edge TTS عبر WebSocket — يعيد MP3 بترميز base64 (يُخزَّن ويُشغَّل محلياً) */
#[tauri::command]
async fn edge_tts_synthesize(
    text: String,
    voice: String,
    rate: Option<String>,
) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err("empty text".into());
    }
    if !voice.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid voice".into());
    }
    let rate = rate.unwrap_or_else(|| "+0%".to_string());
    edge_tts::synthesize(&text, &voice, &rate).await
}

/* المهمة 12: التوليد المجمّع مع حدود زمنية للكلمات — طلب واحد لكل صوت/لغة،
   الرد JSON يحمل الصوت والخريطة الزمنية (المعالجة في speech.js).
   الأمر القديم edge_tts_synthesize يبقى كما هو (توافقية وتراجع). */
#[tauri::command]
async fn edge_tts_synthesize_batch(
    text: String,
    voice: String,
    rate: Option<String>,
) -> Result<serde_json::Value, String> {
    if text.trim().is_empty() {
        return Err("empty text".into());
    }
    if !voice.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("invalid voice".into());
    }
    let rate = rate.unwrap_or_else(|| "+0%".to_string());
    /* synthesize_with_timings يعيد JSON بالأشكال النهائية نفسها التي يتوقعها speech.js:
       { audio, boundaries, format } — إعادة مباشرة بلا إعادة تغليف (إصلاح بناء E0609). */
    edge_tts::synthesize_with_timings(&text, &voice, &rate).await
}

/* ───── صور البطاقات: {app_data}/images/{card_id}.{png|jpg|webp} ───── */

const IMAGE_MAGIC_OK: fn(&[u8]) -> Option<&'static str> = |b| {
    if b.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("png")
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
};

fn valid_id(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[tauri::command]
fn save_card_image(
    app: tauri::AppHandle,
    card_id: String,
    data_base64: String,
) -> Result<String, String> {
    if !valid_id(&card_id) {
        return Err("invalid card id".into());
    }
    /* JS يرسل إما base64 خالص أو data URL — نقبل الاثنين */
    let payload = data_base64.split(',').last().unwrap_or("").trim();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| format!("bad base64: {}", e))?;
    if bytes.len() < 12 {
        return Err("image too small".into());
    }
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("image too large (max 8MB)".into());
    }
    let ext = IMAGE_MAGIC_OK(&bytes).ok_or("unsupported image (png/jpg/webp only)")?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("images");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{}.{}", card_id, ext));
    std::fs::write(&file, &bytes).map_err(|e| e.to_string())?;
    Ok(format!("images/{}.{}", card_id, ext))
}

#[tauri::command]
fn load_card_image(app: tauri::AppHandle, path: String) -> Result<String, String> {
    /* مسار آمن فقط: images/<اسم ملف بسيط> — لا .. ولا مسارات مطلقة */
    let ok = path
        .strip_prefix("images/")
        .map(|name| {
            !name.is_empty()
                && !name.contains("..")
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        })
        .unwrap_or(false);
    if !ok {
        return Err("invalid image path".into());
    }
    let full = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(&path);
    let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
    let mime = match full.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return Err("unsupported extension".into()),
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", mime, b64))
}

/* حفظ ملف التصدير في مجلد التنزيلات — وسم <a download> لا يعمل في webview تورّي */
#[tauri::command]
fn save_export_file(
    app: tauri::AppHandle,
    file_name: String,
    contents: String,
) -> Result<String, String> {
    let ok_name = !file_name.contains("..")
        && file_name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if !ok_name {
        return Err("invalid file name".into());
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&file_name);
    std::fs::write(&path, contents).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/* تفريغ ملفات المستخدم عند «حذف كل البيانات»: يحذف مجلد صور البطاقات بالكامل */
#[tauri::command]
fn purge_user_files(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("images");
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/* إعادة تشغيل التطبيق بعد تثبيت تحديث (يستدعيها updater في الإعدادات) */
#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

// Only aggregate counters. No story text, paths, account names or API keys.
#[tauri::command]
fn startup_metrics(load_ms: u64, ready_ms: u64, cards: u64, native_sql: bool) {
    eprintln!(
        "[Flashki] startup load_ms={load_ms} ready_ms={ready_ms} cards={cards} native_sql={native_sql}"
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:flashki.db", vec![])
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(release_packages::DownloadedPackage::default())
        .manage(RatingDb(Mutex::new(None)))
        .manage(RatingDbPath(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            gemini_generate,
            gemini_list_models,
            edge_tts_synthesize,
            edge_tts_synthesize_batch,
            save_card_image,
            local_objects::local_objects,
            load_card_image,
            save_export_file,
            purge_user_files,
            restart_app,
            release_packages::release_package_options,
            release_packages::manual_release_version,
            release_packages::download_release_package,
            release_packages::open_release_package,
            startup_metrics,
            rate_card_atomic,
            rate_question_atomic,
            migrate_database,
            restore_data,
            wipe_all_data,
            legacy_chunk,
            backup_database,
            undo_last_review,
            run_atomic_statements
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

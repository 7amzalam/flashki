/* tx_harness — مشغّل فعلي لمنطق المعاملات من خارج Rust.
   يقرأ طلب JSON من stdin وينفذه على ملف SQLite حقيقي عبر ملف الإنتاج نفسه
   (rating_tx.rs مضمَّن في المكتبة بـ#[path])، ثم يطبع النتيجة JSON في سطر واحد.
   الغرض: اختبار تكامل جسر JS ↔ أوامر Rust (tests/task01_tauri_bridge_tests.cjs)
   عندما يتعذر بناء تطبيق Tauri كامل — يحل محل طبقة الأوامر فقط (invoke)،
   أما منطق المعاملات والترحيل فهو كود الإنتاج نفسه. ليس جزءاً من التطبيق.

   الاستخدام:
     echo '{"cmd":"probe","db":"/path/flashki.db"}' | tx_harness
   رمز الخروج: 0 نجاح، 1 رفض الطلب (النتيجة تحمل ok:false وerror)، 2 طلب غير مقروء.

   الأوامر:
     probe                معلومات الاتصال (إصدار SQLite، journal_mode، foreign_keys)
     sql                  {statements:[{sql,params}], create:true} — كل عبارة في اتصال جديد
                          بإعدادات الإنتاج (كما يوزّع tauri-plugin-sql العبارات على اتصالاته)؛
                          create ينشئ ملفاً فارغاً إن لم يكن موجوداً (سلوك مجمّع الاتصالات)
     rate_card_atomic     {card_row, review_row}
     rate_question_atomic {question_row, anchor, siblings, review_row}
     undo_last_review     {review_uid, card_row, question_row?, siblings?} — (+15) معاملة واحدة
     run_statements_atomic {statements:[{sql,params}]} — (+15) حفظ البطاقة في معاملة واحدة
     migrate_database     نسخة احتياطية بجانب الملف ثم rating_tx::migrate_database
     resolve_db_path      {config_dir, data_dir, local_data_dir}
     open                 فتح ملف القاعدة بإعدادات الإنتاج (بلا إنشاء) */
use rating_tx_tests::rating_tx;
use rusqlite::types::Value as SqlValue;
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};

fn main() {
    std::process::exit(run());
}

fn run() -> i32 {
    let mut buf = String::new();
    if std::io::stdin().read_to_string(&mut buf).is_err() {
        eprintln!("tx_harness: cannot read stdin");
        return 2;
    }
    let out = match serde_json::from_str::<Value>(&buf) {
        Ok(req) => handle(&req),
        Err(e) => json!({ "ok": false, "error": format!("bad request: {}", e) }),
    };
    let code = if out["ok"] == Value::Bool(true) { 0 } else { 1 };
    println!("{}", out);
    code
}

fn db_path(req: &Value) -> Result<PathBuf, String> {
    let p = req["db"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| "missing db path".to_string())?;
    Ok(PathBuf::from(p))
}

fn handle(req: &Value) -> Value {
    let cmd = req["cmd"].as_str().unwrap_or("");
    let res = match cmd {
        "resolve_db_path" => rating_tx::resolve_db_path_in(
            opt_path(&req["config_dir"]),
            opt_path(&req["data_dir"]),
            opt_path(&req["local_data_dir"]),
        )
        .map(|p| json!({ "path": p.to_string_lossy() })),
        _ => {
            let path = match db_path(req) {
                Ok(p) => p,
                Err(e) => return fail(e),
            };
            match cmd {
                "probe" => probe(&path),
                "open" => open(&path).map(|r| r),
                "sql" => create_on_request(&path, req["create"] == Value::Bool(true))
                    .and_then(|_| run_sql(&path, &req["statements"])),
                "rate_card_atomic" => with_conn(&path, |c| {
                    rating_tx::rate_card_atomic(c, &req["card_row"], &req["review_row"])
                        .map(|o| json!({ "id": o.id, "deduplicated": o.deduplicated }))
                }),
                "rate_question_atomic" => with_conn(&path, |c| {
                    let empty: Vec<Value> = Vec::new();
                    let siblings: Vec<Value> = req["siblings"]
                        .as_array()
                        .cloned()
                        .unwrap_or_else(|| empty.clone());
                    rating_tx::rate_question_atomic(
                        c,
                        &req["question_row"],
                        &req["anchor"],
                        &siblings,
                        &req["review_row"],
                    )
                    .map(|o| json!({ "id": o.id, "deduplicated": o.deduplicated }))
                }),
                "undo_last_review" => with_conn(&path, |c| {
                    let empty: Vec<Value> = Vec::new();
                    let siblings: Vec<Value> = req["siblings"]
                        .as_array()
                        .cloned()
                        .unwrap_or_else(|| empty.clone());
                    rating_tx::undo_last_review(
                        c,
                        req["review_uid"].as_str().unwrap_or_default(),
                        &req["card_row"],
                        req["question_row"].as_object().map(|_| &req["question_row"]),
                        &siblings,
                    )
                }),
                "run_statements_atomic" => with_conn(&path, |c| {
                    let empty: Vec<Value> = Vec::new();
                    let statements: Vec<Value> = req["statements"]
                        .as_array()
                        .cloned()
                        .unwrap_or_else(|| empty.clone());
                    rating_tx::run_statements_atomic(c, &statements)
                }),
                "migrate_database" => {
                    if !path.is_file() {
                        Ok(json!({
                            "ran": false, "changed": false,
                            "db_path": path.to_string_lossy(),
                            "message": "قاعدة جديدة — لا ترحيل مطلوب"
                        }))
                    } else {
                        let backup = backup_name(&path);
                        with_conn(&path, |c| rating_tx::migrate_database(c, &path, &backup))
                    }
                }
                other => Err(format!("unknown cmd: {}", other)),
            }
        }
    };
    match res {
        Ok(v) => json!({ "ok": true, "result": v }),
        Err(e) => fail(e),
    }
}

fn fail(e: String) -> Value {
    json!({ "ok": false, "error": e })
}

fn opt_path(v: &Value) -> Option<PathBuf> {
    v.as_str().filter(|s| !s.is_empty()).map(PathBuf::from)
}

fn with_conn<T>(path: &Path, f: impl FnOnce(&rusqlite::Connection) -> Result<T, String>) -> Result<T, String> {
    let conn = rating_tx::open_db_file(path)
        .map_err(|e| format!("open db {}: {}", path.display(), e))?;
    f(&conn)
}

/* tauri-plugin-sql يفتح القاعدة عبر مجمّع اتصالاته فينشئ الملف عند أول فتح؛
   يعيد الاختبار إنتاج هذا السلوك بعلم create (ملف فارغ، بلا أي جداول) */
fn create_on_request(path: &Path, create: bool) -> Result<(), String> {
    if !create || path.is_file() {
        return Ok(());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("mkdir {}: {}", dir.display(), e))?;
    }
    std::fs::File::create(path).map_err(|e| format!("create {}: {}", path.display(), e))?;
    Ok(())
}

fn conn_info(conn: &rusqlite::Connection) -> Result<Value, String> {
    let version: String = conn
        .query_row("SELECT sqlite_version()", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let jm: String = conn
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let fk: i64 = conn
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(json!({ "sqlite_version": version, "journal_mode": jm, "foreign_keys": fk }))
}

fn probe(path: &Path) -> Result<Value, String> {
    with_conn(path, conn_info)
}

fn open(path: &Path) -> Result<Value, String> {
    with_conn(path, conn_info)
}

fn json_val(v: SqlValue) -> Value {
    match v {
        SqlValue::Null => Value::Null,
        SqlValue::Integer(i) => json!(i),
        SqlValue::Real(f) => serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null),
        SqlValue::Text(s) => Value::String(s),
        SqlValue::Blob(b) => json!(b.iter().map(|x| *x as i64).collect::<Vec<i64>>()),
    }
}

fn is_query(sql: &str) -> bool {
    let head: String = sql
        .trim_start()
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect::<String>()
        .to_ascii_lowercase();
    head == "select" || head == "pragma" || head == "with" || head == "values"
}

fn run_sql(path: &Path, statements: &Value) -> Result<Value, String> {
    let list = statements
        .as_array()
        .ok_or_else(|| "sql: statements must be an array".to_string())?;
    let mut out: Vec<Value> = Vec::new();
    for st in list {
        let sql = st["sql"].as_str().ok_or_else(|| "sql: missing sql".to_string())?;
        let params: Vec<SqlValue> = st["params"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|v| match v {
                        Value::Null => SqlValue::Null,
                        Value::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
                        Value::Number(n) => n
                            .as_i64()
                            .map(SqlValue::Integer)
                            .unwrap_or_else(|| SqlValue::Real(n.as_f64().unwrap_or(0.0))),
                        Value::String(s) => SqlValue::Text(s.clone()),
                        other => SqlValue::Text(other.to_string()),
                    })
                    .collect()
            })
            .unwrap_or_default();
        /* اتصال جديد لكل عبارة: توزيع الجسر على اتصالاته، وبإعدادات الإنتاج نفسها */
        let conn = rating_tx::open_db_file(path)
            .map_err(|e| format!("open db {}: {}", path.display(), e))?;
        if is_query(sql) {
            let mut stmt = conn.prepare(sql).map_err(|e| format!("{}: {}", sql, e))?;
            let names: Vec<String> = stmt
                .column_names()
                .iter()
                .map(|s| s.to_string())
                .collect();
            let count = names.len();
            let mut rows = stmt
                .query(rusqlite::params_from_iter(params.iter()))
                .map_err(|e| format!("{}: {}", sql, e))?;
            let mut rows_json: Vec<Vec<Value>> = Vec::new();
            while let Some(r) = rows.next().map_err(|e| format!("{}: {}", sql, e))? {
                let mut line: Vec<Value> = Vec::with_capacity(count);
                for i in 0..count {
                    line.push(json_val(r.get::<_, SqlValue>(i).map_err(|e| format!("{}: {}", sql, e))?));
                }
                rows_json.push(line);
            }
            out.push(json!({ "columns": names, "rows": rows_json }));
        } else {
            /* خطوات حتى النهاية مع تجاهل الصفوف: PRAGMA journal_mode = WAL يعيد صفاً
               وrusqlite::execute يرفض العبارة المعيدة لصفوف */
            let mut stmt = conn.prepare(sql).map_err(|e| format!("{}: {}", sql, e))?;
            for (i, p) in params.iter().enumerate() {
                stmt.raw_bind_parameter(i + 1, p)
                    .map_err(|e| format!("{}: bind: {}", sql, e))?;
            }
            {
                let mut rows = stmt.raw_query();
                while rows.next().map_err(|e| format!("{}: {}", sql, e))?.is_some() {}
            }
            drop(stmt);
            let changes = conn.changes();
            out.push(json!({ "changes": changes }));
        }
    }
    Ok(json!({ "results": out }))
}

fn backup_name(path: &Path) -> PathBuf {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    path.with_file_name(format!("flashki-backup-{}.db", secs))
}

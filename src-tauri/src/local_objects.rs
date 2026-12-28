// Fixed private database. The webview never supplies paths or SQL.
use rusqlite::{params, Connection, OptionalExtension};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::Manager;

static CACHED_DB: OnceLock<Mutex<Option<(PathBuf, Connection)>>> = OnceLock::new();

#[derive(serde::Deserialize)]
pub struct Request {
    space: String,
    keys: Vec<String>,
    values: Option<Vec<String>>,
    remove: bool,
}

#[tauri::command]
pub async fn local_objects(app: tauri::AppHandle, req: Request) -> Result<Vec<serde_json::Value>, String> {
    if req.space.len()!=48 || !req.space.bytes().all(|c|c.is_ascii_hexdigit())
        || req.keys.is_empty() || req.keys.len()>128
        || req.keys.iter().any(|k| k.is_empty() || k.len()>90 || !k.bytes().all(|c|c.is_ascii_alphanumeric() || c==b':' || c==b'-'))
        || req.values.as_ref().is_some_and(|v|v.len()!=req.keys.len()) {
        return Err("Invalid local objects".into());
    }
    let dir = app.path().app_data_dir().map_err(|e|e.to_string())?.join("local-storage");
    std::fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
    let path=dir.join(format!("{}.db",req.space));
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<serde_json::Value>, String> {
        let slot = CACHED_DB.get_or_init(|| Mutex::new(None));
        let mut guard = slot.lock().map_err(|_| "local objects state poisoned".to_string())?;
        let needs_open = guard.as_ref().map(|(p, _)| p != &path).unwrap_or(true);
        if needs_open {
            let db = Connection::open(&path).map_err(|e| e.to_string())?;
            db.execute_batch(
                "PRAGMA cache_size = -16384; PRAGMA temp_store = FILE; CREATE TABLE IF NOT EXISTS objects(k TEXT PRIMARY KEY, v TEXT NOT NULL);"
            ).map_err(|e| e.to_string())?;
            *guard = Some((path, db));
        }
        let db = &mut guard.as_mut().unwrap().1;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for (i, key) in req.keys.iter().enumerate() {
            if req.remove {
                tx.execute("DELETE FROM objects WHERE k=?1", [key]).map_err(|e| e.to_string())?;
            } else if let Some(ref values) = req.values {
                let sql = if key.starts_with("fkm:") {"INSERT OR IGNORE INTO objects VALUES (?1,?2)"} else {"INSERT OR REPLACE INTO objects VALUES (?1,?2)"};
                out.push(serde_json::Value::Bool(tx.execute(sql, params![key, values[i]]).map_err(|e| e.to_string())? > 0));
            } else {
                let row: Option<String> = tx.query_row("SELECT v FROM objects WHERE k=?1", [key], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
                out.push(serde_json::json!(row));
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(out)
    }).await.map_err(|e|e.to_string())?
}

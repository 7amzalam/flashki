use rusqlite::Connection;
use std::io::Write;

// Keep the uploaded snapshot as an independent recovery file.
pub fn receive(
    path: &std::path::Path,
    token: u64,
    offset: u64,
    bytes: &[u8],
    finish: bool,
) -> Result<(), String> {
    let source = path.with_file_name(format!("legacy-{token}.db"));
    let io = |_| "legacy backup: check free space".to_string();
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .create_new(offset == 0)
        .open(&source)
        .map_err(io)?;
    if file.metadata().map_err(io)?.len() != offset {
        return Err("snapshot offset".into());
    }
    file.write_all(bytes).map_err(io)?;
    if !finish {
        return Ok(());
    }
    file.sync_all().map_err(io)?;
    drop(file);
    let mut db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|_| "target unavailable")?;
    db.busy_timeout(std::time::Duration::from_secs(5)).map_err(|_| "busy".to_string())?;
    merge(&mut db, &source)
}

// Only return stable categories and known table names. No content or paths in the UI.
fn merge(db: &mut Connection, source: &std::path::Path) -> Result<(), String> {
    let mut stage = String::from("invalid");
    merge_checked(db, source, &mut stage).map_err(|err| {
        use rusqlite::ErrorCode::*;
        match err.sqlite_error_code() {
            Some(DiskFull) => "space".into(),
            Some(DatabaseBusy | DatabaseLocked) => "busy".into(),
            Some(DatabaseCorrupt | NotADatabase) => "invalid".into(),
            Some(SystemIoFailure) => "storage".into(),
            Some(ConstraintViolation) => "constraint".into(),
            _ => stage,
        }
    })
}

fn merge_checked(db: &mut Connection, source: &std::path::Path, stage: &mut String) -> rusqlite::Result<()> {
    db.execute_batch("PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;")?;
    db.execute(
        "ATTACH DATABASE ? AS old",
        [source.to_string_lossy().as_ref()],
    )?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute_batch("PRAGMA defer_foreign_keys=ON")?;
    if tx.query_row("PRAGMA old.integrity_check", [], |r| r.get::<_, String>(0))? != "ok" {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let mut found = false;
    for table in [
        "decks",
        "ai_generations",
        "stories",
        "cards",
        "meanings",
        "questions",
        "reviews",
        "sessions",
        "audio_cache",
        "meta",
        "settings",
    ] {
        *stage = format!("schema:{table}");
        let mut stmt = tx.prepare(&format!("PRAGMA old.table_info({table})"))?;
        let names = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .collect::<Result<Vec<_>, _>>()?;
        if names.is_empty() {
            continue;
        }
        found |= table == "cards";
        let cols = names
            .iter()
            .map(|n| format!("\"{}\"", n.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(",");
        // The current DB owns its schema stamp. migrateModel independently
        // checks for missing questions on restart, including older v2 cards.
        let filter = if table == "meta" { " WHERE key != 'schema_version'" } else { "" };
        let policy = if table == "settings" {
            "REPLACE"
        } else {
            "IGNORE"
        };
        tx.execute(
            &format!(
                "INSERT OR {policy} INTO main.{table} ({cols}) SELECT {cols} FROM old.{table}{filter}"
            ),
            [],
        )?;
        let check = format!(
            "SELECT EXISTS(SELECT {cols} FROM old.{table}{filter} EXCEPT SELECT {cols} FROM main.{table})"
        );
        if tx.query_row(&check, [], |r| r.get::<_, bool>(0))? {
            *stage = format!("conflict:{table}");
            return Err(rusqlite::Error::InvalidQuery);
        }
    }
    *stage = if found { "foreign_keys" } else { "invalid" }.into();
    if !found || tx.prepare("PRAGMA main.foreign_key_check")?.exists([])? {
        return Err(rusqlite::Error::InvalidQuery);
    }
    *stage = "commit".into();
    tx.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn atomic_merge() {
        let path = std::env::temp_dir().join(format!("legacy-{}.db", std::process::id()));
        let src = Connection::open(&path).unwrap();
        let schema="CREATE TABLE cards(id TEXT PRIMARY KEY, front TEXT); CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);";
        src.execute_batch(schema).unwrap();
        src.execute_batch("INSERT INTO cards VALUES ('1','A'),('2','B'); INSERT INTO settings VALUES ('settings','OLD')").unwrap();
        drop(src);
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(schema).unwrap();
        db.execute_batch("INSERT INTO cards VALUES ('2','C'); INSERT INTO settings VALUES ('settings','DEFAULT')").unwrap();
        assert_eq!(merge(&mut db, &path).unwrap_err(), "conflict:cards");
        assert_eq!(
            db.query_row("SELECT count(*) FROM cards", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        db.execute_batch("DETACH old; DELETE FROM cards").unwrap();
        for _ in 0..2 {
            merge(&mut db, &path).unwrap();
            db.execute_batch("DETACH old").unwrap();
        }
        assert_eq!(
            db.query_row("SELECT value FROM settings", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "OLD"
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM cards", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
        std::fs::remove_file(path).unwrap();
    }
}

#[cfg(test)]
#[test]
fn interrupted_upload_and_reopen() {
    let dir = std::env::temp_dir().join(format!(
        "flashki-upload-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir(&dir).unwrap();
    let path = dir.join("target.db");
    let source = dir.join("source.db");
    let schema = include_str!("../../src/schema.sql");
    Connection::open(&path)
        .unwrap()
        .execute_batch(schema)
        .unwrap();
    let db = Connection::open(&source).unwrap();
    db.execute_batch(schema).unwrap();
    db.execute_batch("INSERT INTO decks(id,name,created_at,updated_at) VALUES ('d','Test',1,1);
        INSERT INTO cards(id,deck_id,front,back,image_path,audio_front,created_at,updated_at,due_date)
        VALUES ('c','d','Ärztin','طبيبة','image','voice',1,1,1);
        INSERT INTO reviews(card_id,deck_id,rating,reviewed_at,reviewed_local_date) VALUES ('c','d',3,10,'2026-01-01');
        INSERT INTO stories(id,content) VALUES ('s','Dr. Müller.');
        INSERT INTO audio_cache(cache_key,audio_b64,created_at) VALUES ('voice','YWJj',1);
        INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version','2.0');
        INSERT INTO settings(key,value) VALUES ('settings','OLD');").unwrap();
    drop(db);
    Connection::open(&path).unwrap().execute("INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version','3.0')",[]).unwrap();
    let bytes = std::fs::read(&source).unwrap();
    receive(&path, 1, 0, &bytes[..4096], false).unwrap();
    assert!(receive(&path, 1, 123, &bytes[4096..], true).is_err());
    assert_eq!(
        Connection::open(&path)
            .unwrap()
            .query_row("SELECT count(*) FROM cards", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
    for token in [2, 3] {
        receive(&path, token, 0, &bytes[..4096], false).unwrap();
        receive(&path, token, 4096, &bytes[4096..], true).unwrap();
        let db = Connection::open(&path).unwrap();
        assert_eq!(db.query_row("SELECT count(*) FROM cards c JOIN reviews r ON c.id=r.card_id JOIN decks d ON c.deck_id=d.id JOIN audio_cache a ON a.cache_key=c.audio_front JOIN stories s JOIN settings t WHERE c.image_path='image' AND c.front='Ärztin' AND r.rating=3 AND a.audio_b64='YWJj' AND s.content='Dr. Müller.' AND t.value='OLD'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
    }
    assert_eq!(Connection::open(&path).unwrap().query_row("SELECT value FROM meta WHERE key='schema_version'", [], |r|r.get::<_,String>(0)).unwrap(),"3.0");
    std::fs::remove_dir_all(dir).unwrap();
}

use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const RELEASES: &str = "https://github.com/7amzalam/flashki/releases";
#[derive(Default)]
pub struct DownloadedPackage(Mutex<Option<(PathBuf, String)>>);

const MAX_PACKAGE: u64 = 400 * 1024 * 1024;

fn version_parts(value: &str) -> Option<[u32; 3]> {
    let parts: Vec<_> = value.split('.').collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|part| part.len() > 8 || !part.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    Some([
        parts[0].parse().ok()?,
        parts[1].parse().ok()?,
        parts[2].parse().ok()?,
    ])
}

fn filename(version: &str, kind: &str) -> Option<String> {
    version_parts(version)?;
    Some(match kind {
        "deb" => format!("Flashki_{version}_amd64.deb"),
        "rpm" => format!("Flashki-{version}-1.x86_64.rpm"),
        "appimage" => format!("Flashki_{version}_amd64.AppImage"),
        "exe" => format!("Flashki_{version}_x64-setup.exe"),
        "msi" => format!("Flashki_{version}_x64_en-US.msi"),
        "dmg" => format!("Flashki_{version}_universal.dmg"),
        "preview" => format!("Flashki_{version}_universal_preview.dmg"),
        "apk" => format!("flashki-android-v{version}.apk"),
        _ => return None,
    })
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| e.to_string())
}

async fn get(http: &reqwest::Client, url: String) -> Result<reqwest::Response, String> {
    http.get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| e.to_string())
}

async fn release_text(http: &reqwest::Client, url: String) -> Result<String, String> {
    let mut res = get(http, url).await?;
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > 32_768 {
            return Err("Release verification file is too large".into());
        }
        bytes.extend(chunk);
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

fn decode_tauri(value: &str) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(value.trim())
        .map_err(|e| e.to_string())?;
    String::from_utf8(bytes).map_err(|e| e.to_string())
}

async fn signed_package(
    app: &AppHandle,
    http: &reqwest::Client,
    url: &str,
    kind: &str,
) -> Result<Option<(PublicKey, Signature)>, String> {
    if !matches!(kind, "appimage" | "exe" | "msi") {
        return Ok(None);
    }
    let encoded = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config["pubkey"].as_str())
        .ok_or("Updater public key is unavailable")?;
    let key = PublicKey::decode(&decode_tauri(encoded)?).map_err(|e| e.to_string())?;
    let encoded = release_text(http, format!("{url}.sig")).await?;
    let signature = Signature::decode(&decode_tauri(&encoded)?).map_err(|e| e.to_string())?;
    Ok(Some((key, signature)))
}

async fn checksums(http: &reqwest::Client, version: &str) -> Result<String, String> {
    if version_parts(version).is_none() {
        return Err("Invalid release version".into());
    }
    release_text(http, format!("{RELEASES}/download/v{version}/SHA256SUMS")).await
}

fn checksum(checksums: &str, name: &str) -> Option<String> {
    checksums.lines().find_map(|line| {
        let (hash, file) = line.split_once("  ")?;
        (file == name && hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

#[tauri::command]
pub async fn release_package_options(version: String) -> Result<Vec<String>, String> {
    let sums = checksums(&client()?, &version).await?;
    Ok([
        "deb", "rpm", "appimage", "exe", "msi", "dmg", "preview", "apk",
    ]
    .into_iter()
    .filter(|kind| {
        filename(&version, kind)
            .and_then(|name| checksum(&sums, &name))
            .is_some()
    })
    .map(str::to_owned)
    .collect())
}

#[tauri::command]
pub async fn manual_release_version(app: AppHandle) -> Result<Option<String>, String> {
    let value: serde_json::Value = get(
        &client()?,
        format!("{RELEASES}/latest/download/latest.json"),
    )
    .await?
    .json()
    .await
    .map_err(|e| e.to_string())?;
    let version = value["version"].as_str().ok_or("Missing release version")?;
    let current = app.package_info().version.to_string();
    let newer = version_parts(version)
        .zip(version_parts(&current))
        .is_some_and(|(new, old)| new > old);
    Ok(newer.then(|| version.to_owned()))
}

fn package_path(app: &AppHandle, version: &str, kind: &str) -> Result<PathBuf, String> {
    let name = filename(version, kind).ok_or("Invalid installer selection")?;
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("updates")
        .join(name))
}

#[derive(Clone, serde::Serialize)]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

#[tauri::command]
pub async fn download_release_package(
    app: AppHandle,
    version: String,
    kind: String,
    progress: Channel<Progress>,
) -> Result<(), String> {
    let path = package_path(&app, &version, &kind)?;
    let name = filename(&version, &kind).ok_or("Invalid installer selection")?;
    let http = client()?;
    let expected = checksum(&checksums(&http, &version).await?, &name)
        .ok_or("Installer checksum is unavailable")?;
    let url = format!("{RELEASES}/download/v{version}/{name}");
    let signed = signed_package(&app, &http, &url, &kind).await?;
    let mut verifier = signed
        .as_ref()
        .map(|(key, signature)| key.verify_stream(signature))
        .transpose()
        .map_err(|e| e.to_string())?;
    let mut response = get(&http, url).await?;
    let total = response.content_length();
    if total.is_some_and(|size| size > MAX_PACKAGE) {
        return Err("Installer exceeds the size limit".into());
    }
    std::fs::create_dir_all(path.parent().ok_or("Missing update cache")?)
        .map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing update cache")?)
        .map_err(|e| e.to_string())?;
    let result = async {
        let mut hash = Sha256::new();
        let mut received = 0;
        let mut last_report = 0;
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            received += chunk.len() as u64;
            if received > MAX_PACKAGE {
                return Err("Installer exceeds the size limit".into());
            }
            hash.update(&chunk);
            if let Some(signature) = &mut verifier {
                signature.update(&chunk);
            }
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            if received - last_report >= 256 * 1024 {
                let _ = progress.send(Progress { received, total });
                last_report = received;
            }
        }
        if received == 0 || format!("{:x}", hash.finalize()) != expected {
            return Err("Installer checksum did not match".into());
        }
        if let Some(mut signature) = verifier.take() {
            signature.finalize().map_err(|e| e.to_string())?;
        }
        file.as_file().sync_all().map_err(|e| e.to_string())?;
        let _ = progress.send(Progress {
            received,
            total: Some(received),
        });
        Ok::<(), String>(())
    }
    .await;
    result?;
    file.persist(&path).map_err(|e| e.to_string())?;
    *app.state::<DownloadedPackage>()
        .0
        .lock()
        .map_err(|e| e.to_string())? = Some((path, expected));
    Ok(())
}

#[tauri::command]
pub async fn open_release_package(
    app: AppHandle,
    version: String,
    kind: String,
    handoff: bool,
) -> Result<bool, String> {
    let path = package_path(&app, &version, &kind)?;
    let expected = app
        .state::<DownloadedPackage>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .filter(|(saved, _)| saved == &path)
        .map(|(_, hash)| hash.clone())
        .ok_or("Download the installer first")?;
    let mut file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let bytes = std::io::copy(
        &mut Read::by_ref(&mut file).take(MAX_PACKAGE + 1),
        &mut hash,
    )
    .map_err(|e| e.to_string())?;
    if bytes == 0 || bytes > MAX_PACKAGE || format!("{:x}", hash.finalize()) != expected {
        return Err("Installer checksum did not match".into());
    }
    let linux_package = cfg!(all(target_os = "linux", target_arch = "x86_64"))
        && matches!(kind.as_str(), "deb" | "rpm");
    if handoff && linux_package && std::path::Path::new("/usr/bin/gnome-software").is_file() {
        let status = std::process::Command::new("/usr/bin/gnome-software")
            .arg("--local-filename")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        drop(status);
        app.exit(0);
        return Ok(true);
    }
    let mac_image = cfg!(target_os = "macos") && matches!(kind.as_str(), "dmg" | "preview");
    let windows_installer = cfg!(all(target_os = "windows", target_arch = "x86_64"))
        && matches!(kind.as_str(), "exe" | "msi");
    if handoff && (mac_image || windows_installer) {
        app.opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string())?;
        if windows_installer {
            app.exit(0);
        }
        return Ok(true);
    }
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())?;
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_installer_names_and_checksums_are_exact() {
        assert_eq!(
            filename("1.19.5", "deb").as_deref(),
            Some("Flashki_1.19.5_amd64.deb")
        );
        assert_eq!(
            filename("1.19.5", "rpm").as_deref(),
            Some("Flashki-1.19.5-1.x86_64.rpm")
        );
        assert!(filename("../1.19.5", "deb").is_none());
        assert!(filename("1.19.5", "../../deb").is_none());
        assert!(filename("1.19.5-preview", "deb").is_none());
        let hash = "a".repeat(64);
        let manifest = format!(
            "{hash}  Flashki_1.19.5_amd64.deb
"
        );
        assert_eq!(checksum(&manifest, "Flashki_1.19.5_amd64.deb"), Some(hash));
        assert!(checksum(&manifest, "Flashki_1.19.4_amd64.deb").is_none());
    }
}

//! App updates from GitHub Releases through Tauri's updater plugin (https://v2.tauri.app/plugin/updater/).
//!
//! Trevor (2026-12-03): nothing installs without the host choosing it. The admin Updates card
//! (approved mockup, project files `songbird/screens/updates/admin-updates.png`) shows what this
//! module knows (`update_status`). The host presses Update (`update_install`): it downloads,
//! stops the room server cleanly and restarts on the new version. The card only offers that
//! between songs. Two settings, kept in `updates.json` in the app's data folder:
//!
//! - "Look for updates when Songbird opens" (on to start): one check as the app opens.
//! - "Install updates by itself" (off to start): a newer version downloads in the background
//!   and installs when Songbird closes (`install_on_exit`), so it never restarts during a party.
//!
//! Only release builds made with the updater's public key have the plugin (scripts/release.ts,
//! docs/releasing.md); in other builds the card says this copy cannot update itself.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The host's update settings.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub check_on_open: bool,
    pub install_by_itself: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            check_on_open: true,
            install_by_itself: false,
        }
    }
}

/// What the updater is doing.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Idle,
    Checking,
    /// Downloading for the Update button; it installs and restarts when done.
    Downloading,
    /// Downloading in the background for "Install updates by itself".
    Preparing,
    /// Downloaded, and installs when Songbird closes.
    ReadyOnClose,
    Restarting,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewVersion {
    version: String,
    /// The release notes, as written on the GitHub Release.
    notes: Option<String>,
    /// RFC 3339.
    date: Option<String>,
}

/// What `update_status` answers; the card turns it into words (src/lib/core/updates/updates.ts).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// False in builds without the updater (development and test builds).
    can_update: bool,
    current: String,
    settings: Settings,
    phase: Phase,
    /// When the last check finished, in milliseconds since 1970.
    checked_at: Option<u64>,
    newer: Option<NewVersion>,
    downloaded: u64,
    total: Option<u64>,
    /// The last check's or download's error, as the updater gave it.
    error: Option<String>,
}

struct Inner {
    settings: Settings,
    phase: Phase,
    checked_at: Option<u64>,
    update: Option<Update>,
    downloaded: u64,
    total: Option<u64>,
    error: Option<String>,
    /// Downloaded bytes waiting for the app to close.
    ready: Option<(Update, Vec<u8>)>,
    job: Option<JoinHandle<()>>,
}

/// The app's updater state.
pub struct Updates {
    enabled: bool,
    current: String,
    settings_path: PathBuf,
    inner: Mutex<Inner>,
}

const NOT_AVAILABLE: &str = "not-available";

impl Updates {
    pub fn new(enabled: bool, current: String, data_dir: PathBuf) -> Self {
        let settings_path = data_dir.join("updates.json");
        let settings = read_settings(&settings_path);
        Updates {
            enabled,
            current,
            settings_path,
            inner: Mutex::new(Inner {
                settings,
                phase: Phase::Idle,
                checked_at: None,
                update: None,
                downloaded: 0,
                total: None,
                error: None,
                ready: None,
                job: None,
            }),
        }
    }

    fn status(&self) -> Status {
        let inner = self.inner.lock().unwrap();
        Status {
            can_update: self.enabled,
            current: self.current.clone(),
            settings: inner.settings,
            phase: inner.phase,
            checked_at: inner.checked_at,
            newer: inner.update.as_ref().map(describe),
            downloaded: inner.downloaded,
            total: inner.total,
            error: inner.error.clone(),
        }
    }
}

/// Reads the settings file; a missing or damaged file gives the defaults.
pub fn read_settings(path: &std::path::Path) -> Settings {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_settings(path: &std::path::Path, settings: &Settings) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?;
    // Written beside it and renamed, so a crash never leaves half a file.
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, path).map_err(|e| e.to_string())
}

/// True when this build's config has the updater section a signed release build adds.
pub fn configured<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config().plugins.0.contains_key("updater")
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn describe(update: &Update) -> NewVersion {
    NewVersion {
        version: update.version.clone(),
        notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
        date: update.date.and_then(|d| {
            d.format(&time::format_description::well_known::Rfc3339)
                .ok()
        }),
    }
}

/// Asks GitHub for a newer version and records the answer.
async fn check(app: &AppHandle) -> Result<Option<Update>, String> {
    let updates = app.state::<Updates>();
    updates.inner.lock().unwrap().phase = Phase::Checking;
    let found = match app.updater() {
        Ok(updater) => updater.check().await.map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    let mut inner = updates.inner.lock().unwrap();
    inner.phase = if inner.ready.is_some() {
        Phase::ReadyOnClose
    } else {
        Phase::Idle
    };
    match &found {
        Ok(update) => {
            inner.checked_at = Some(now_ms());
            inner.error = None;
            inner.update = update.clone();
        }
        Err(error) => inner.error = Some(error.clone()),
    }
    found
}

async fn download(app: &AppHandle, update: &Update, phase: Phase) -> Result<Vec<u8>, String> {
    let updates = app.state::<Updates>();
    {
        let mut inner = updates.inner.lock().unwrap();
        inner.phase = phase;
        inner.downloaded = 0;
        inner.total = None;
        inner.error = None;
    }
    let progress = app.clone();
    let result = update
        .download(
            move |chunk, total| {
                let updates = progress.state::<Updates>();
                let mut inner = updates.inner.lock().unwrap();
                inner.downloaded += chunk as u64;
                inner.total = total;
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string());
    if let Err(error) = &result {
        let mut inner = updates.inner.lock().unwrap();
        inner.phase = Phase::Idle;
        inner.error = Some(error.clone());
    }
    result
}

/// "Install updates by itself": download in the background, install when Songbird closes.
async fn prepare(app: AppHandle, update: Update) {
    let Ok(bytes) = download(&app, &update, Phase::Preparing).await else {
        return;
    };
    let updates = app.state::<Updates>();
    let mut inner = updates.inner.lock().unwrap();
    inner.ready = Some((update, bytes));
    inner.phase = Phase::ReadyOnClose;
    inner.job = None;
}

/// Starts the background download when the setting is on and there is something newer.
fn prepare_if_wanted(app: &AppHandle) {
    let updates = app.state::<Updates>();
    let mut inner = updates.inner.lock().unwrap();
    let busy = inner.ready.is_some() || inner.job.is_some();
    if !inner.settings.install_by_itself || busy {
        return;
    }
    if let Some(update) = inner.update.clone() {
        inner.job = Some(tauri::async_runtime::spawn(prepare(app.clone(), update)));
    }
}

/// Run once as the app opens.
pub fn on_open(app: &AppHandle) {
    let updates = app.state::<Updates>();
    if !updates.enabled || !updates.inner.lock().unwrap().settings.check_on_open {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if matches!(check(&app).await, Ok(Some(_))) {
            prepare_if_wanted(&app);
        }
    });
}

#[tauri::command]
pub fn update_status(updates: State<'_, Updates>) -> Status {
    updates.status()
}

/// "Check now".
#[tauri::command]
pub async fn update_check(app: AppHandle, updates: State<'_, Updates>) -> Result<Status, String> {
    if !updates.enabled {
        return Err(NOT_AVAILABLE.into());
    }
    if check(&app).await.is_ok() {
        prepare_if_wanted(&app);
    }
    Ok(updates.status())
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    updates: State<'_, Updates>,
    settings: Settings,
) -> Result<Status, String> {
    write_settings(&updates.settings_path, &settings)?;
    {
        let mut inner = updates.inner.lock().unwrap();
        inner.settings = settings;
        if !settings.install_by_itself {
            // Turned off: stop a background download and forget one waiting for the close.
            if let Some(job) = inner.job.take() {
                job.abort();
            }
            inner.ready = None;
            if matches!(inner.phase, Phase::Preparing | Phase::ReadyOnClose) {
                inner.phase = Phase::Idle;
            }
        }
    }
    if updates.enabled {
        prepare_if_wanted(&app);
    }
    Ok(updates.status())
}

/// The Update button: download, stop the room server, install and start the new version.
/// Answers at once; the card follows the download through `update_status`.
#[tauri::command]
pub fn update_install(app: AppHandle, updates: State<'_, Updates>) -> Result<Status, String> {
    if !updates.enabled {
        return Err(NOT_AVAILABLE.into());
    }
    {
        let mut inner = updates.inner.lock().unwrap();
        if matches!(inner.phase, Phase::Downloading | Phase::Restarting) {
            return Ok(drop_and_status(inner, &updates));
        }
        // A background download for "install by itself" gives way to the button.
        if let Some(job) = inner.job.take() {
            job.abort();
        }
        let ready = inner.ready.take();
        let update = inner.update.clone();
        inner.phase = Phase::Downloading;
        let handle = app.clone();
        inner.job = Some(tauri::async_runtime::spawn(async move {
            let result = install_now(&handle, ready, update).await;
            let updates = handle.state::<Updates>();
            let mut inner = updates.inner.lock().unwrap();
            inner.job = None;
            if let Err(error) = result {
                inner.phase = Phase::Idle;
                inner.error = Some(error);
            }
        }));
    }
    Ok(updates.status())
}

fn drop_and_status(inner: std::sync::MutexGuard<'_, Inner>, updates: &Updates) -> Status {
    drop(inner);
    updates.status()
}

async fn install_now(
    app: &AppHandle,
    ready: Option<(Update, Vec<u8>)>,
    known: Option<Update>,
) -> Result<(), String> {
    let (update, bytes) = match ready {
        Some(ready) => ready,
        None => {
            let update = match known {
                Some(update) => update,
                None => check(app).await?.ok_or("up-to-date")?,
            };
            let bytes = download(app, &update, Phase::Downloading).await?;
            (update, bytes)
        }
    };
    app.state::<Updates>().inner.lock().unwrap().phase = Phase::Restarting;
    // The room is saved after every change (box/room-file.ts); a clean stop tells the next start
    // that nothing crashed.
    crate::stop_room(app);
    // On Windows this hands over to the installer, which closes the app and opens the new one.
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}

/// "Cancel" while the Update button's download runs.
#[tauri::command]
pub fn update_cancel(updates: State<'_, Updates>) -> Status {
    {
        let mut inner = updates.inner.lock().unwrap();
        if inner.phase == Phase::Downloading {
            if let Some(job) = inner.job.take() {
                job.abort();
            }
            inner.phase = Phase::Idle;
        }
    }
    updates.status()
}

/// Called as the app exits: installs an update downloaded for "Install updates by itself",
/// without reopening the app.
pub fn install_on_exit<R: Runtime>(app: &AppHandle<R>) {
    let Some(updates) = app.try_state::<Updates>() else {
        return;
    };
    let Some((update, bytes)) = updates.inner.lock().unwrap().ready.take() else {
        return;
    };
    let version = update.version.clone();
    if let Err(error) = update.restart_after_install(false).install(bytes) {
        eprintln!("Songbird could not install version {version}: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::{Settings, read_settings, write_settings};

    #[test]
    fn settings_start_with_checking_on_and_installing_off() {
        let settings = Settings::default();
        assert!(settings.check_on_open);
        assert!(!settings.install_by_itself);
    }

    #[test]
    fn settings_survive_a_save_and_a_damaged_file_gives_defaults() {
        let dir = std::env::temp_dir().join(format!("songbird-updates-{}", std::process::id()));
        let path = dir.join("updates.json");
        let saved = Settings {
            check_on_open: false,
            install_by_itself: true,
        };
        write_settings(&path, &saved).unwrap();
        assert_eq!(read_settings(&path), saved);
        std::fs::write(&path, b"{not json").unwrap();
        assert_eq!(read_settings(&path), Settings::default());
        std::fs::write(&path, br#"{"installByItself":true}"#).unwrap();
        assert_eq!(
            read_settings(&path),
            Settings {
                check_on_open: true,
                install_by_itself: true
            }
        );
        let _ = std::fs::remove_dir_all(dir);
    }
}

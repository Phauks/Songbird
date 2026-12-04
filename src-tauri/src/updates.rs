//! App updates from GitHub Releases through Tauri's updater plugin (https://v2.tauri.app/plugin/updater/).
//!
//! Trevor (2026-12-03): nothing installs without the host choosing it. The admin window asks
//! `update_check`, shows what is new, and the host presses Update (`update_install`), which
//! downloads, stops the room server cleanly and restarts on the new version. The optional
//! "Install updates by itself" setting calls `update_prepare` instead: the download happens in
//! the background and the install waits until Songbird closes (`install_on_exit`), so it never
//! restarts during a party.
//!
//! Only release builds made with the updater's public key have the plugin (scripts/release.ts,
//! docs/releasing.md); in any other build these commands answer "not available".

use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Whether this build can update, and an update downloaded for installing when the app closes.
pub struct Updates {
    pub enabled: bool,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

impl Updates {
    pub fn new(enabled: bool) -> Self {
        Updates {
            enabled,
            ready: Mutex::new(None),
        }
    }
}

/// True when this build's config has the updater section a signed release build adds.
pub fn configured<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config().plugins.0.contains_key("updater")
}

/// What `update_check` answers.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    /// False in builds without the updater (development and test builds).
    available_in_this_build: bool,
    current: String,
    /// The newer version, if there is one.
    newer: Option<NewVersion>,
    /// A newer version already downloaded, waiting for the app to close.
    ready_on_close: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewVersion {
    version: String,
    /// The release notes, as written on the GitHub Release.
    notes: Option<String>,
    /// RFC 3339.
    date: Option<String>,
}

/// Sent to the admin window while an update downloads.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

const NOT_AVAILABLE: &str = "This copy of Songbird was not built to update itself. Download the newest one from GitHub Releases.";

async fn find_update<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Update>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

fn describe(update: &Update) -> NewVersion {
    NewVersion {
        version: update.version.clone(),
        notes: update.body.clone(),
        date: update.date.and_then(|d| {
            d.format(&time::format_description::well_known::Rfc3339)
                .ok()
        }),
    }
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    if !updates.enabled {
        return Ok(UpdateInfo {
            available_in_this_build: false,
            current,
            newer: None,
            ready_on_close: false,
        });
    }
    let newer = find_update(&app).await?.map(|u| describe(&u));
    let ready_on_close = updates.ready.lock().unwrap().is_some();
    Ok(UpdateInfo {
        available_in_this_build: true,
        current,
        newer,
        ready_on_close,
    })
}

async fn download<R: Runtime>(app: &AppHandle<R>, update: &Update) -> Result<Vec<u8>, String> {
    let mut downloaded = 0u64;
    let window = app.clone();
    update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                let _ = window.emit_to("admin", "update-progress", Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())
}

/// The Update button: download, stop the room server, install and start the new version.
/// The admin window only offers it between songs.
#[tauri::command]
pub async fn update_install(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    if !updates.enabled {
        return Err(NOT_AVAILABLE.into());
    }
    let Some(update) = find_update(&app).await? else {
        return Err("Songbird is already up to date.".into());
    };
    let bytes = download(&app, &update).await?;
    // The room is saved after every change (box/room-file.ts); a clean stop tells the next start
    // that nothing crashed.
    crate::stop_room(&app);
    // On Windows this hands over to the installer, which closes the app and opens the new one.
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}

/// "Install updates by itself": download now, install when Songbird closes.
/// Answers the version that will be installed, or None when already up to date.
#[tauri::command]
pub async fn update_prepare(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<Option<String>, String> {
    if !updates.enabled {
        return Err(NOT_AVAILABLE.into());
    }
    if let Some((ready, _)) = updates.ready.lock().unwrap().as_ref() {
        return Ok(Some(ready.version.clone()));
    }
    let Some(update) = find_update(&app).await? else {
        return Ok(None);
    };
    let bytes = download(&app, &update).await?;
    let version = update.version.clone();
    *updates.ready.lock().unwrap() = Some((update, bytes));
    Ok(Some(version))
}

/// Called as the app exits: installs an update `update_prepare` downloaded, without reopening.
pub fn install_on_exit<R: Runtime>(app: &AppHandle<R>) {
    let Some(updates) = tauri::Manager::try_state::<Updates>(app) else {
        return;
    };
    let Some((update, bytes)) = updates.ready.lock().unwrap().take() else {
        return;
    };
    let version = update.version.clone();
    if let Err(error) = update.restart_after_install(false).install(bytes) {
        eprintln!("Songbird could not install version {version}: {error}");
    }
}

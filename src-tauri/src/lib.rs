//! Songbird's desktop app. It starts the room server (`box/server.ts`, compiled with Bun into
//! the `songbird-room` sidecar), waits for it to print its address and host key, then opens the
//! host window and the stage window on it. Phones join the same server over Wi-Fi.
//!
//! Crash recovery (Trevor, 2026-12-03): Tauri starts sidecars but does not watch them, so this
//! file does. If the room server stops on its own, it is started again with growing waits
//! (1 s, 2 s, 4 s, up to 30 s), and the windows are pointed at it once it is ready. The room
//! itself is saved by the server after every change (box/room-file.ts), so nothing is lost.
//! The host key is made here once per app run, so a restarted server keeps the same key.

use serde::Deserialize;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::{ShellExt, process::CommandChild, process::CommandEvent};

mod gamepad;
mod monitor;
mod updates;

/// What the room server prints once it is listening: `SONGBIRD_READY {"port":…,"key":…,"code":…}`.
#[derive(Deserialize)]
struct Ready {
    port: u16,
    key: String,
}

/// The running room server and whether the app is on its way out.
struct RoomServer {
    child: Mutex<Option<CommandChild>>,
    quitting: AtomicBool,
    key: String,
}

/// Reads one line of the room server's output; returns the address details once it is ready.
fn parse_ready(line: &str) -> Option<Ready> {
    let json = line.trim().strip_prefix("SONGBIRD_READY ")?;
    serde_json::from_str(json).ok()
}

/// How long to wait before restart number `restarts` (1 for the first): 1 s, 2 s, 4 s, ... 30 s.
fn restart_delay(restarts: u32) -> Duration {
    let seconds = 1u64 << restarts.saturating_sub(1).min(5);
    Duration::from_secs(seconds.min(30))
}

/// A server that ran this long before stopping counts as healthy: the waits start over.
const HEALTHY_RUN: Duration = Duration::from_secs(60);

/// A random host key, as hex. Only this app's windows get it.
fn new_host_key() -> String {
    let mut bytes = [0u8; 18];
    getrandom::fill(&mut bytes).expect("the system random number source works");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn page_url(ready: &Ready, path: &str) -> tauri::Url {
    format!("http://localhost:{}{path}#key={}", ready.port, ready.key)
        .parse()
        .expect("valid local URL")
}

/// Opens the windows the first time; after a restart, points the open ones at the new address.
fn show_windows(app: &AppHandle, ready: &Ready) -> tauri::Result<()> {
    if let (Some(admin), Some(stage)) = (
        app.get_webview_window("admin"),
        app.get_webview_window("stage"),
    ) {
        admin.navigate(page_url(ready, "/admin"))?;
        stage.navigate(page_url(ready, "/stage"))?;
        return Ok(());
    }
    WebviewWindowBuilder::new(
        app,
        "admin",
        WebviewUrl::External(page_url(ready, "/admin")),
    )
    .title("Songbird")
    .inner_size(1280.0, 860.0)
    .build()?;
    let stage = WebviewWindowBuilder::new(
        app,
        "stage",
        WebviewUrl::External(page_url(ready, "/stage")),
    )
    .title("Songbird stage")
    .inner_size(1600.0, 900.0)
    .build()?;
    // With a TV attached as a second screen, put the stage there, full screen.
    let monitors = app.available_monitors()?;
    let primary = app.primary_monitor()?;
    if let Some(tv) = monitors
        .iter()
        .find(|m| Some(m.name()) != primary.as_ref().map(|p| p.name()))
    {
        stage.set_position(*tv.position())?;
        stage.set_fullscreen(true)?;
    }
    Ok(())
}

/// Spike: starts the Rust room server (room/) inside this process. No sidecar, no restart
/// loop: the room runs on its own thread and the windows open once it is listening.
#[cfg(any(feature = "rust-room", feature = "rust-room-js"))]
fn start_rust_room(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let config = songbird_room::Config {
        port: 8080,
        web_dir: app.path().resource_dir()?.join("web"),
        data_dir: app.path().app_data_dir()?,
        host_key: app.state::<RoomServer>().key.clone(),
    };
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        match songbird_room::start(config).await {
            Ok(ready) => {
                let ready = Ready { port: ready.port, key: ready.key };
                if let Err(error) = show_windows(&handle, &ready) {
                    eprintln!("Songbird could not open its windows: {error}");
                }
            }
            Err(error) => {
                eprintln!("Songbird could not start the room: {error}");
                handle.exit(1);
            }
        }
    });
    Ok(())
}

/// Starts the room server and watches it. `restarts` counts restarts in a row.
fn start_room(app: &AppHandle, restarts: u32) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(any(feature = "rust-room", feature = "rust-room-js"))]
    if restarts == 0 {
        return start_rust_room(app);
    }
    let server = app.state::<RoomServer>();
    let data = app.path().app_data_dir()?;
    let web = app.path().resource_dir()?.join("web");
    let (mut events, child) = app
        .shell()
        .sidecar("songbird-room")?
        .env("SONGBIRD_MODE", "desktop")
        .env("SONGBIRD_DATA", data.to_string_lossy().to_string())
        .env("SONGBIRD_BUILD", web.to_string_lossy().to_string())
        .env("SONGBIRD_HOST_KEY", server.key.clone())
        .env("SONGBIRD_RESTARTS", restarts.to_string())
        .spawn()?;
    *server.child.lock().unwrap() = Some(child);

    let handle = app.clone();
    let started = Instant::now();
    tauri::async_runtime::spawn(async move {
        let mut ready_seen = false;
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(bytes) if !ready_seen => {
                    let text = String::from_utf8_lossy(&bytes).to_string();
                    if let Some(ready) = text.lines().find_map(parse_ready) {
                        ready_seen = true;
                        if let Err(error) = show_windows(&handle, &ready) {
                            eprintln!("Songbird could not open its windows: {error}");
                        }
                    }
                }
                CommandEvent::Terminated(status) => {
                    let server = handle.state::<RoomServer>();
                    server.child.lock().unwrap().take();
                    if server.quitting.load(Ordering::SeqCst) {
                        break;
                    }
                    eprintln!("The room server stopped ({status:?}); starting it again.");
                    let next = if started.elapsed() >= HEALTHY_RUN {
                        1
                    } else {
                        restarts + 1
                    };
                    tokio_sleep(restart_delay(next)).await;
                    if server.quitting.load(Ordering::SeqCst) {
                        break;
                    }
                    if let Err(error) = start_room(&handle, next) {
                        eprintln!("Songbird could not restart the room server: {error}");
                        handle.exit(1);
                    }
                    break;
                }
                _ => {}
            }
        }
    });
    Ok(())
}

async fn tokio_sleep(duration: Duration) {
    // tauri's async runtime is tokio; a blocking sleep on a worker thread would stall it.
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(duration)).await;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        // https links in the admin window open in the browser: Report a problem, Releases
        // (src/lib/client/links.ts). Which addresses may open is in capabilities/links.json.
        .plugin(tauri_plugin_opener::init())
        .manage(RoomServer {
            child: Mutex::new(None),
            quitting: AtomicBool::new(false),
            key: new_host_key(),
        })
        .manage(monitor::MicMonitor::new())
        .manage(gamepad::Pads::new())
        .invoke_handler(tauri::generate_handler![
            monitor::monitor_apply,
            monitor::monitor_status,
            monitor::monitor_devices,
            monitor::monitor_test_delay,
            updates::update_status,
            updates::update_check,
            updates::update_settings,
            updates::update_install,
            updates::update_cancel,
            gamepad::pad_status,
            gamepad::pad_rumble,
            gamepad::pad_steam_keyboard
        ])
        .setup(|app| {
            gamepad::start(app.handle());
            // Only signed release builds carry the updater's settings (docs/releasing.md).
            let can_update = updates::configured(app.handle());
            if can_update {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            let version = app.package_info().version.to_string();
            app.manage(updates::Updates::new(
                can_update,
                version,
                app.path().app_data_dir()?,
            ));
            start_room(app.handle(), 0)?;
            updates::on_open(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Songbird failed to start");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            stop_room(handle);
            updates::install_on_exit(handle);
        }
    });
}

/// Stops the room server for good (quitting, or installing an update).
pub(crate) fn stop_room(app: &AppHandle) {
    let server = app.state::<RoomServer>();
    server.quitting.store(true, Ordering::SeqCst);
    if let Some(mut child) = server.child.lock().unwrap().take() {
        // Ask for a clean stop, so the next start knows nothing crashed and the tunnel
        // closes; then make sure it is gone.
        let _ = child.write(b"quit\n");
        std::thread::sleep(Duration::from_millis(500));
        let _ = child.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::{new_host_key, parse_ready, restart_delay};
    use std::time::Duration;

    #[test]
    fn reads_the_ready_line() {
        let ready =
            parse_ready(r#"SONGBIRD_READY {"port":8080,"key":"abc","code":"KMBT"}"#).unwrap();
        assert_eq!(ready.port, 8080);
        assert_eq!(ready.key, "abc");
    }

    #[test]
    fn ignores_other_lines() {
        assert!(parse_ready("  Stage: http://localhost:8080/stage").is_none());
        assert!(parse_ready("SONGBIRD_READY not json").is_none());
    }

    #[test]
    fn restart_waits_grow_and_stop_at_thirty_seconds() {
        let waits: Vec<u64> = (1..=8).map(|n| restart_delay(n).as_secs()).collect();
        assert_eq!(waits, vec![1, 2, 4, 8, 16, 30, 30, 30]);
        assert_eq!(restart_delay(0), Duration::from_secs(1));
    }

    #[test]
    fn host_keys_are_long_and_different() {
        let (a, b) = (new_host_key(), new_host_key());
        assert_eq!(a.len(), 36);
        assert_ne!(a, b);
    }
}

//! Songbird's desktop app. It starts the room server (`box/server.ts`, compiled with Bun into
//! the `songbird-room` sidecar), waits for it to print its address and host key, then opens the
//! host window and the stage window on it. Phones join the same server over Wi-Fi.

use serde::Deserialize;
use std::sync::Mutex;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_shell::{process::CommandChild, process::CommandEvent, ShellExt};

/// What the room server prints once it is listening: `SONGBIRD_READY {"port":…,"key":…,"code":…}`.
#[derive(Deserialize)]
struct Ready {
    port: u16,
    key: String,
}

/// The running room server, so it can be stopped when the app quits.
struct RoomServer(Mutex<Option<CommandChild>>);

/// Reads one line of the room server's output; returns the address details once it is ready.
fn parse_ready(line: &str) -> Option<Ready> {
    let json = line.trim().strip_prefix("SONGBIRD_READY ")?;
    serde_json::from_str(json).ok()
}

fn open_windows(app: &tauri::AppHandle, ready: &Ready) -> tauri::Result<()> {
    let base = format!("http://localhost:{}", ready.port);
    let url = |path: &str| -> WebviewUrl {
        WebviewUrl::External(format!("{base}{path}#key={}", ready.key).parse().expect("valid local URL"))
    };
    WebviewWindowBuilder::new(app, "admin", url("/admin"))
        .title("Songbird")
        .inner_size(1280.0, 860.0)
        .build()?;
    let stage = WebviewWindowBuilder::new(app, "stage", url("/stage"))
        .title("Songbird stage")
        .inner_size(1600.0, 900.0)
        .build()?;
    // With a TV attached as a second screen, put the stage there, full screen.
    let monitors = app.available_monitors()?;
    let primary = app.primary_monitor()?;
    if let Some(tv) = monitors.iter().find(|m| Some(m.name()) != primary.as_ref().map(|p| p.name())) {
        stage.set_position(*tv.position())?;
        stage.set_fullscreen(true)?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(RoomServer(Mutex::new(None)))
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            let web = app.path().resource_dir()?.join("web");
            let (mut events, child) = app
                .shell()
                .sidecar("songbird-room")?
                .env("SONGBIRD_MODE", "desktop")
                .env("SONGBIRD_DATA", data.to_string_lossy().to_string())
                .env("SONGBIRD_BUILD", web.to_string_lossy().to_string())
                .spawn()?;
            *app.state::<RoomServer>().0.lock().unwrap() = Some(child);

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut opened = false;
                while let Some(event) = events.recv().await {
                    match event {
                        CommandEvent::Stdout(bytes) if !opened => {
                            let text = String::from_utf8_lossy(&bytes).to_string();
                            if let Some(ready) = text.lines().find_map(parse_ready) {
                                opened = true;
                                if let Err(error) = open_windows(&handle, &ready) {
                                    eprintln!("Songbird could not open its windows: {error}");
                                }
                            }
                        }
                        CommandEvent::Terminated(status) => {
                            eprintln!("The room server stopped: {status:?}");
                            handle.exit(1);
                        }
                        _ => {}
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Songbird failed to start");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(child) = handle.state::<RoomServer>().0.lock().unwrap().take() {
                let _ = child.kill();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::parse_ready;

    #[test]
    fn reads_the_ready_line() {
        let ready = parse_ready(r#"SONGBIRD_READY {"port":8080,"key":"abc","code":"KMBT"}"#).unwrap();
        assert_eq!(ready.port, 8080);
        assert_eq!(ready.key, "abc");
    }

    #[test]
    fn ignores_other_lines() {
        assert!(parse_ready("  Stage: http://localhost:8080/stage").is_none());
        assert!(parse_ready("SONGBIRD_READY not json").is_none());
    }
}

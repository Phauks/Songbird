//! Commands the admin window uses for live mic monitoring (`monitor/`, cpal and our own effects).
//! Each runs off the main thread, since opening audio devices and the delay test can take a moment.

use std::sync::Arc;

use songbird_monitor::engine::{Devices, Monitor, MonitorConfig, Status};
use tauri::State;

/// The app's one mic monitor.
pub struct MicMonitor(pub Arc<Monitor>);

impl MicMonitor {
    pub fn new() -> Self {
        MicMonitor(Arc::new(Monitor::new()))
    }
}

async fn off_main<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn monitor_apply(
    monitor: State<'_, MicMonitor>,
    config: MonitorConfig,
) -> Result<(), String> {
    let m = monitor.0.clone();
    off_main(move || m.apply(config).map_err(|e| format!("{e:#}"))).await
}

#[tauri::command]
pub async fn monitor_status(monitor: State<'_, MicMonitor>) -> Result<Status, String> {
    let m = monitor.0.clone();
    off_main(move || Ok(m.status())).await
}

#[tauri::command]
pub async fn monitor_devices() -> Result<Devices, String> {
    off_main(|| songbird_monitor::engine::devices().map_err(|e| format!("{e:#}"))).await
}

#[tauri::command]
pub async fn monitor_test_delay(monitor: State<'_, MicMonitor>) -> Result<f64, String> {
    let m = monitor.0.clone();
    off_main(move || m.test_delay().map_err(|e| format!("{e:#}"))).await
}

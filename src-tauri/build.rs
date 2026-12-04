fn main() {
    // The admin window loads the room server's page (http://localhost), so these commands need
    // listing here and a remote capability (capabilities/monitor.json, updates.json and
    // controller.json) before it may call them.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "monitor_apply",
            "monitor_status",
            "monitor_devices",
            "monitor_test_delay",
            "update_status",
            "update_check",
            "update_settings",
            "update_install",
            "update_cancel",
            "pad_status",
            "pad_rumble",
            "pad_steam_keyboard",
        ]),
    ))
    .expect("failed to run the Tauri build script");
}

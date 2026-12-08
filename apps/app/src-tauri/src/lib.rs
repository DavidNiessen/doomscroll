//! Doomscroll application entry point shared by the desktop and mobile builds.

pub mod bridge;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_webbridge::init())
        .run(tauri::generate_context!())
        .expect("error while running the Doomscroll application");
}

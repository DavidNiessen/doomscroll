// Commands the bridge page may call back into. Only `respond` exists, and it
// is granted at runtime to bridge webviews on the session's own origins.
const COMMANDS: &[&str] = &["respond"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .ios_path("ios")
        .build();
}

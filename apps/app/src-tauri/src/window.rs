//! The main window, and the title bar the app draws for it on desktop
//! systems.
//!
//! With [`TitleBar::Custom`] the UI merges the title bar into its own
//! headers and draws the window controls the way each system does:
//!
//! - **macOS** keeps its own traffic lights. The title bar becomes a
//!   transparent overlay, and the lights move down to the middle of the
//!   UI's headers.
//! - **Windows** and **Linux** lose the system's decorations. The UI draws
//!   minimize, maximize and close itself: Windows' caption buttons, or the
//!   buttons of a GTK header bar, in the order the desktop is set to.
//!
//! The UI asks for [`WindowChrome`] to know what to draw, and hears about
//! changes through [`CHROME_CHANGED`].

use serde::Serialize;
use tauri::{App, AppHandle, Manager, Runtime, WebviewWindow};
use ts_rs::TS;

use crate::MAIN_WINDOW;
use doomscroll_core::storage::TitleBar;

/// Emitted to the main window with the new [`WindowChrome`] when it changed.
pub const CHROME_CHANGED: &str = "window-chrome-changed";

/// How tall the UI's headers are, in logical pixels: `h-14` in the UI.
#[cfg(target_os = "macos")]
const HEADER_HEIGHT: f64 = 56.0;

/// The traffic lights' distance from the left edge, in logical pixels. The
/// UI keeps 80px free for them (`--ds-chrome-macos` in `global.css`): 16px
/// before them, 54px for the three lights, 10px after.
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS_X: f64 = 16.0;

/// Who draws the title bar, and in which system's manner.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ChromeStyle {
    /// The system or the window manager; the UI draws nothing.
    System,
    /// The system's traffic lights over the UI's headers.
    Macos,
    /// Windows' caption buttons, drawn by the UI.
    Windows,
    /// The buttons of a GTK header bar, drawn by the UI.
    Linux,
}

/// A window control the UI draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum WindowButton {
    Minimize,
    Maximize,
    Close,
}

/// What a double click on the title bar does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TitleBarAction {
    ToggleMaximize,
    Minimize,
    None,
}

/// What the UI needs to stand in for the system's title bar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WindowChrome {
    /// Whether the app can draw the title bar here: on desktop systems.
    pub available: bool,
    pub style: ChromeStyle,
    /// The controls at the start (left) of the title bar, in order.
    pub start: Vec<WindowButton>,
    /// The controls at the end (right) of the title bar, in order.
    pub end: Vec<WindowButton>,
    /// What a double click on the title bar does, as the system is set.
    pub double_click: TitleBarAction,
    /// Whether the title bar setting takes effect only once the app
    /// restarts. macOS cannot switch a window's title bar in place.
    pub restart_required: bool,
}

/// How the system is set up to treat title bars.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SystemTitleBar {
    start: Vec<WindowButton>,
    end: Vec<WindowButton>,
    double_click: TitleBarAction,
}

impl SystemTitleBar {
    /// Reads the system's preferences. Must run on the main thread.
    fn read() -> Self {
        #[cfg(target_os = "linux")]
        {
            gtk_prefs::read()
        }
        #[cfg(target_os = "macos")]
        {
            Self {
                start: Vec::new(),
                end: Vec::new(),
                double_click: macos_double_click(macos_prefs::double_click_action().as_deref()),
            }
        }
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        {
            Self {
                start: Vec::new(),
                end: vec![
                    WindowButton::Minimize,
                    WindowButton::Maximize,
                    WindowButton::Close,
                ],
                double_click: TitleBarAction::ToggleMaximize,
            }
        }
    }
}

/// Which title bar the window has, kept as managed state.
#[derive(Debug)]
pub struct ChromeState(std::sync::Mutex<ChromeInner>);

#[derive(Debug)]
struct ChromeInner {
    /// What the window was made with. macOS keeps it until a restart.
    created_with: TitleBar,
    /// What the settings ask for.
    wanted: TitleBar,
    system: SystemTitleBar,
}

impl ChromeState {
    fn lock(&self) -> std::sync::MutexGuard<'_, ChromeInner> {
        // The data stays consistent even if a holder panicked.
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// What the UI should draw right now.
    pub fn chrome(&self) -> WindowChrome {
        let inner = self.lock();
        chrome_for(inner.created_with, inner.wanted, &inner.system)
    }
}

/// The style of a custom title bar on this system.
fn custom_style() -> ChromeStyle {
    if cfg!(target_os = "macos") {
        ChromeStyle::Macos
    } else if cfg!(windows) {
        ChromeStyle::Windows
    } else {
        ChromeStyle::Linux
    }
}

fn chrome_for(created_with: TitleBar, wanted: TitleBar, system: &SystemTitleBar) -> WindowChrome {
    // Windows and Linux switch in place; macOS shows what it was made with.
    let shown = if cfg!(target_os = "macos") {
        created_with
    } else {
        wanted
    };
    let custom = cfg!(desktop) && shown == TitleBar::Custom;
    WindowChrome {
        available: cfg!(desktop),
        style: if custom {
            custom_style()
        } else {
            ChromeStyle::System
        },
        start: if custom {
            system.start.clone()
        } else {
            Vec::new()
        },
        end: if custom {
            system.end.clone()
        } else {
            Vec::new()
        },
        double_click: system.double_click,
        restart_required: shown != wanted,
    }
}

/// Creates the main window from its configuration, with the title bar the
/// settings ask for, and starts following the system's title bar
/// preferences.
pub fn create_main_window<R: Runtime>(app: &App<R>, title_bar: TitleBar) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .expect("tauri.conf.json configures the main window")
        .clone();
    let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;

    #[cfg(target_os = "macos")]
    let builder = if title_bar == TitleBar::Custom {
        // AppKit centres the lights in a title bar as tall as one light
        // plus `y`; that title bar has to be twice the distance to the
        // headers' middle.
        let light = 14.0;
        builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(
                TRAFFIC_LIGHTS_X,
                HEADER_HEIGHT - light,
            ))
    } else {
        builder
    };
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.decorations(title_bar == TitleBar::System);

    builder.build()?;

    app.manage(ChromeState(std::sync::Mutex::new(ChromeInner {
        created_with: title_bar,
        wanted: title_bar,
        system: SystemTitleBar::read(),
    })));
    #[cfg(target_os = "linux")]
    gtk_prefs::watch(app.handle());
    Ok(())
}

/// Switches the title bar to what the settings ask for, where the system
/// can do that in place, and tells the UI.
pub fn set_title_bar<R: Runtime>(app: &AppHandle<R>, title_bar: TitleBar) {
    let Some(state) = app.try_state::<ChromeState>() else {
        return;
    };
    {
        let mut inner = state.lock();
        if inner.wanted == title_bar {
            return;
        }
        inner.wanted = title_bar;
    }
    #[cfg(any(windows, target_os = "linux"))]
    if let Some(window) = app.get_webview_window(MAIN_WINDOW)
        && let Err(error) = window.set_decorations(title_bar == TitleBar::System)
    {
        tracing::warn!(%error, "could not switch the title bar");
    }
    notify(app, &state);
}

fn notify<R: Runtime>(app: &AppHandle<R>, state: &ChromeState) {
    use tauri::Emitter;
    if let Err(error) = app.emit_to(MAIN_WINDOW, CHROME_CHANGED, state.chrome()) {
        tracing::warn!(%error, "could not tell the UI about the title bar");
    }
}

#[tauri::command]
pub fn window_chrome<R: Runtime>(app: AppHandle<R>) -> WindowChrome {
    match app.try_state::<ChromeState>() {
        Some(state) => state.chrome(),
        None => chrome_for(TitleBar::System, TitleBar::System, &SystemTitleBar::read()),
    }
}

/// Opens the window menu (restore, move, size, minimize, maximize, close)
/// at a point of the window, in logical pixels from its top left corner,
/// as a right click on a Windows title bar does. Does nothing elsewhere:
/// macOS has no such menu, and GTK opens it only for its own events.
#[tauri::command]
pub fn window_system_menu<R: Runtime>(window: WebviewWindow<R>, x: f64, y: f64) {
    #[cfg(windows)]
    windows_menu::show(&window, x, y);
    #[cfg(not(windows))]
    let _ = (window, x, y);
}

/// Reads the action of macOS's "Double-click a window's title bar to"
/// setting: `AppleActionOnDoubleClick`.
#[cfg(any(target_os = "macos", test))]
fn macos_double_click(action: Option<&str>) -> TitleBarAction {
    match action {
        Some("Minimize") => TitleBarAction::Minimize,
        Some("None") => TitleBarAction::None,
        // "Maximize" (zoom), "Fill", and the default when it was never set.
        _ => TitleBarAction::ToggleMaximize,
    }
}

#[cfg(target_os = "macos")]
mod macos_prefs {
    use objc2_foundation::{NSString, NSUserDefaults};

    /// `AppleActionOnDoubleClick` from the global domain, if it is set.
    pub(super) fn double_click_action() -> Option<String> {
        let defaults = NSUserDefaults::standardUserDefaults();
        defaults
            .stringForKey(&NSString::from_str("AppleActionOnDoubleClick"))
            .map(|value| value.to_string())
    }
}

/// Parses GTK's `gtk-decoration-layout`: the buttons before and after the
/// title, such as `appmenu:minimize,maximize,close` or `close:`. Names
/// other than the three window controls (`appmenu`, `icon`, `spacer`) are
/// left out: the UI has no such buttons.
#[cfg(any(target_os = "linux", test))]
fn parse_decoration_layout(layout: &str) -> (Vec<WindowButton>, Vec<WindowButton>) {
    let buttons = |side: &str| {
        let mut buttons = Vec::new();
        for name in side.split(',').map(str::trim) {
            let button = match name {
                "minimize" => WindowButton::Minimize,
                "maximize" => WindowButton::Maximize,
                "close" => WindowButton::Close,
                _ => continue,
            };
            if !buttons.contains(&button) {
                buttons.push(button);
            }
        }
        buttons
    };
    match layout.split_once(':') {
        Some((start, end)) => {
            let start = buttons(start);
            let end = buttons(end)
                .into_iter()
                .filter(|button| !start.contains(button))
                .collect();
            (start, end)
        }
        // Without a colon, everything is on the start side.
        None => (buttons(layout), Vec::new()),
    }
}

/// Maps GTK's `gtk-titlebar-double-click`. Actions the UI cannot take
/// (`lower`, `menu`) do nothing, as they would not do what was asked.
#[cfg(any(target_os = "linux", test))]
fn gtk_double_click(action: Option<&str>) -> TitleBarAction {
    match action {
        Some("minimize") => TitleBarAction::Minimize,
        Some("none" | "lower" | "menu") => TitleBarAction::None,
        // "toggle-maximize" and its horizontal and vertical variants.
        _ => TitleBarAction::ToggleMaximize,
    }
}

#[cfg(target_os = "linux")]
mod gtk_prefs {
    use gtk::prelude::GtkSettingsExt;
    use tauri::{AppHandle, Manager, Runtime};

    use super::{ChromeState, SystemTitleBar, gtk_double_click, notify, parse_decoration_layout};

    /// GTK's default when the desktop sets nothing.
    const DEFAULT_LAYOUT: &str = "menu:minimize,maximize,close";

    pub(super) fn read() -> SystemTitleBar {
        let settings = gtk::Settings::default();
        let layout = settings
            .as_ref()
            .and_then(GtkSettingsExt::gtk_decoration_layout);
        let (start, end) = parse_decoration_layout(layout.as_deref().unwrap_or(DEFAULT_LAYOUT));
        let double_click = settings
            .as_ref()
            .and_then(GtkSettingsExt::gtk_titlebar_double_click);
        SystemTitleBar {
            start,
            end,
            double_click: gtk_double_click(double_click.as_deref()),
        }
    }

    /// Follows changes to the desktop's title bar settings.
    pub(super) fn watch<R: Runtime>(app: &AppHandle<R>) {
        let Some(settings) = gtk::Settings::default() else {
            return;
        };
        let refresh = {
            let app = app.clone();
            move || {
                let Some(state) = app.try_state::<ChromeState>() else {
                    return;
                };
                let system = read();
                {
                    let mut inner = state.lock();
                    if inner.system == system {
                        return;
                    }
                    inner.system = system;
                }
                notify(&app, &state);
            }
        };
        let on_double_click = refresh.clone();
        settings.connect_gtk_decoration_layout_notify(move |_| refresh());
        settings.connect_gtk_titlebar_double_click_notify(move |_| on_double_click());
    }
}

#[cfg(windows)]
mod windows_menu {
    use tauri::{Runtime, WebviewWindow};
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnableMenuItem, GetSystemMenu, IsZoomed, MF_BYCOMMAND, MF_ENABLED, MF_GRAYED, PostMessageW,
        SC_CLOSE, SC_MAXIMIZE, SC_MINIMIZE, SC_MOVE, SC_RESTORE, SC_SIZE, SetMenuDefaultItem,
        TPM_RETURNCMD, TPM_RIGHTBUTTON, TrackPopupMenu, WM_SYSCOMMAND,
    };

    pub(super) fn show<R: Runtime>(window: &WebviewWindow<R>, x: f64, y: f64) {
        let (Ok(hwnd), Ok(origin), Ok(scale)) = (
            window.hwnd(),
            window.inner_position(),
            window.scale_factor(),
        ) else {
            return;
        };
        #[allow(clippy::cast_possible_truncation, reason = "screen coordinates fit")]
        let (screen_x, screen_y) = (
            origin.x + (x * scale).round() as i32,
            origin.y + (y * scale).round() as i32,
        );
        // The menu tracks the mouse in a modal loop of the thread that owns
        // the window. A handle is only an address, so it can travel there.
        let handle = hwnd.0 as usize;
        let shown = window.run_on_main_thread(move || track(handle as HWND, screen_x, screen_y));
        if let Err(error) = shown {
            tracing::warn!(%error, "could not open the window menu");
        }
    }

    #[allow(
        unsafe_code,
        reason = "Win32 calls on the app's own window, on the thread that owns it"
    )]
    fn track(hwnd: HWND, x: i32, y: i32) {
        // SAFETY: `hwnd` is the main window, alive while its event loop
        // runs this closure; the menu belongs to it and the calls only
        // read and update that menu.
        unsafe {
            let menu = GetSystemMenu(hwnd, 0);
            if menu.is_null() {
                return;
            }
            let maximized = IsZoomed(hwnd) != 0;
            for (item, enabled) in [
                (SC_RESTORE, maximized),
                (SC_MOVE, !maximized),
                (SC_SIZE, !maximized),
                (SC_MINIMIZE, true),
                (SC_MAXIMIZE, !maximized),
                (SC_CLOSE, true),
            ] {
                let state = if enabled { MF_ENABLED } else { MF_GRAYED };
                EnableMenuItem(menu, item, MF_BYCOMMAND | state);
            }
            SetMenuDefaultItem(menu, SC_CLOSE, 0);
            let command = TrackPopupMenu(
                menu,
                TPM_RETURNCMD | TPM_RIGHTBUTTON,
                x,
                y,
                0,
                hwnd,
                std::ptr::null(),
            );
            if let Ok(command @ 1..) = usize::try_from(command) {
                PostMessageW(hwnd, WM_SYSCOMMAND, command, 0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use WindowButton::{Close, Maximize, Minimize};

    #[test]
    fn decoration_layouts() {
        assert_eq!(
            parse_decoration_layout("appmenu:minimize,maximize,close"),
            (vec![], vec![Minimize, Maximize, Close])
        );
        // GNOME's default: close alone.
        assert_eq!(
            parse_decoration_layout("appmenu:close"),
            (vec![], vec![Close])
        );
        // Buttons on the left, as on elementary OS or old Ubuntu.
        assert_eq!(
            parse_decoration_layout("close,minimize,maximize:"),
            (vec![Close, Minimize, Maximize], vec![])
        );
        assert_eq!(
            parse_decoration_layout("close:maximize"),
            (vec![Close], vec![Maximize])
        );
        assert_eq!(
            parse_decoration_layout(" icon , close : spacer, minimize "),
            (vec![Close], vec![Minimize])
        );
        assert_eq!(parse_decoration_layout("close"), (vec![Close], vec![]));
        assert_eq!(parse_decoration_layout(""), (vec![], vec![]));
        // A button named twice is drawn once.
        assert_eq!(
            parse_decoration_layout("close:close,close"),
            (vec![Close], vec![])
        );
    }

    #[test]
    fn double_click_actions() {
        assert_eq!(gtk_double_click(None), TitleBarAction::ToggleMaximize);
        assert_eq!(
            gtk_double_click(Some("toggle-maximize-vertically")),
            TitleBarAction::ToggleMaximize
        );
        assert_eq!(gtk_double_click(Some("minimize")), TitleBarAction::Minimize);
        assert_eq!(gtk_double_click(Some("menu")), TitleBarAction::None);
        assert_eq!(macos_double_click(None), TitleBarAction::ToggleMaximize);
        assert_eq!(
            macos_double_click(Some("Fill")),
            TitleBarAction::ToggleMaximize
        );
        assert_eq!(
            macos_double_click(Some("Minimize")),
            TitleBarAction::Minimize
        );
        assert_eq!(macos_double_click(Some("None")), TitleBarAction::None);
    }

    fn system() -> SystemTitleBar {
        SystemTitleBar {
            start: vec![Close],
            end: vec![Minimize, Maximize],
            double_click: TitleBarAction::Minimize,
        }
    }

    #[test]
    fn custom_chrome_carries_the_system_layout() {
        let chrome = chrome_for(TitleBar::Custom, TitleBar::Custom, &system());
        assert_eq!(chrome.style, custom_style());
        assert_eq!(chrome.start, vec![Close]);
        assert_eq!(chrome.end, vec![Minimize, Maximize]);
        assert_eq!(chrome.double_click, TitleBarAction::Minimize);
        assert!(!chrome.restart_required);
    }

    #[test]
    fn system_chrome_draws_nothing() {
        let chrome = chrome_for(TitleBar::System, TitleBar::System, &system());
        assert_eq!(chrome.style, ChromeStyle::System);
        assert!(chrome.start.is_empty() && chrome.end.is_empty());
        assert!(!chrome.restart_required);
    }

    #[test]
    fn switching_applies_in_place_except_on_macos() {
        let chrome = chrome_for(TitleBar::Custom, TitleBar::System, &system());
        if cfg!(target_os = "macos") {
            assert_eq!(chrome.style, ChromeStyle::Macos);
            assert!(chrome.restart_required);
        } else {
            assert_eq!(chrome.style, ChromeStyle::System);
            assert!(!chrome.restart_required);
        }
    }
}

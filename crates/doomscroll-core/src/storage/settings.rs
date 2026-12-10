//! Application settings, stored as one versionless JSON document.
//!
//! Every field has a default, so new settings can be added at any time and
//! old documents keep loading.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Database, Result};

const KEY: &str = "app";

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct AppSettings {
    pub theme: Theme,
    /// UI language (`en`, `de`, ...). `None` follows the system.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Who draws the window's title bar on desktop systems.
    pub title_bar: TitleBar,
    pub playback: PlaybackSettings,
    pub feed: FeedSettings,
    pub privacy: PrivacySettings,
    pub wellbeing: WellbeingSettings,
    pub media: MediaSettings,
    pub updates: UpdateSettings,
    pub shortcuts: ShortcutSettings,
    pub onboarding_completed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Theme {
    #[default]
    System,
    Dark,
    Light,
    /// Pure black for OLED screens.
    Oled,
}

/// Who draws the title bar of the app's window on desktop systems.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TitleBar {
    /// The app's own, merged into its headers, with window controls drawn
    /// the way the system draws them.
    #[default]
    Custom,
    /// The one the system or window manager draws.
    System,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct PlaybackSettings {
    pub autoplay: bool,
    /// Scroll to the next item when a video ends.
    pub auto_advance: bool,
    /// Loop videos instead of advancing (ignored when `auto_advance`).
    pub loop_videos: bool,
    pub start_muted: bool,
    pub default_rate: f32,
    pub volume: f32,
    /// Which column plays sound.
    pub audio_focus: AudioFocus,
    pub quality: VideoQuality,
}

impl Default for PlaybackSettings {
    fn default() -> Self {
        Self {
            autoplay: true,
            auto_advance: false,
            loop_videos: true,
            start_muted: false,
            default_rate: 1.0,
            volume: 0.8,
            audio_focus: AudioFocus::Hover,
            quality: VideoQuality::Auto,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum AudioFocus {
    /// The column under the pointer (or last touched) plays sound.
    #[default]
    Hover,
    /// Sound moves only when clicking a column or using the keyboard.
    Click,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum VideoQuality {
    #[default]
    Auto,
    /// Lowest bitrate variant; for metered connections.
    DataSaver,
    High,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct FeedSettings {
    /// Skip items already in the watch history.
    pub hide_watched: bool,
    /// Never show the same item in two columns.
    pub dedupe_across_feeds: bool,
    pub hide_sponsored: bool,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_duration_secs: Option<u32>,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_duration_secs: Option<u32>,
}

impl Default for FeedSettings {
    fn default() -> Self {
        Self {
            hide_watched: false,
            dedupe_across_feeds: true,
            hide_sponsored: true,
            min_duration_secs: None,
            max_duration_secs: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct PrivacySettings {
    pub record_history: bool,
    /// Automatically delete history older than this many days.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub history_retention_days: Option<u32>,
}

impl Default for PrivacySettings {
    fn default() -> Self {
        Self {
            record_history: true,
            history_retention_days: Some(90),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct WellbeingSettings {
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub daily_limit_minutes: Option<u32>,
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub break_reminder_minutes: Option<u32>,
    /// Desaturate the UI once the daily limit is reached.
    pub grayscale_after_limit: bool,
    pub show_session_timer: bool,
}

impl Default for WellbeingSettings {
    fn default() -> Self {
        Self {
            daily_limit_minutes: None,
            break_reminder_minutes: Some(30),
            grayscale_after_limit: true,
            show_session_timer: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct MediaSettings {
    /// Disk cache budget for videos and images.
    pub cache_size_mb: u32,
    /// Upcoming items per column whose first bytes are preloaded.
    pub prefetch_count: u32,
}

impl Default for MediaSettings {
    fn default() -> Self {
        Self {
            cache_size_mb: 1024,
            prefetch_count: 2,
        }
    }
}

/// Self-updates, in builds that can update themselves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct UpdateSettings {
    /// Look for a new version at start and twice a day. Each check asks
    /// GitHub for the latest release, so it can be turned off.
    pub check_automatically: bool,
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            check_automatically: true,
        }
    }
}

/// Keyboard shortcuts the user changed.
///
/// The interface owns the list of actions and their default keys. Only the
/// actions the user changed are stored, so an action missing here keeps
/// following the defaults, even when a later version changes them.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct ShortcutSettings {
    /// The keys of each changed action, by the action's name. An empty list
    /// leaves the action without a key.
    pub bindings: BTreeMap<String, Vec<KeyBinding>>,
}

/// A key and the modifiers held with it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct KeyBinding {
    /// The key as the browser's `KeyboardEvent.key` names it, letters in
    /// lower case: `w`, `ArrowDown`, `?`, ` ` for Space.
    pub key: String,
    pub shift: bool,
    /// ⌘ on Apple platforms, Ctrl elsewhere.
    #[serde(rename = "mod")]
    pub modifier: bool,
}

impl Database {
    pub fn settings(&self) -> Result<AppSettings> {
        Ok(self.get_json(KEY)?.unwrap_or_default())
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        self.set_json(KEY, settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_round_trip() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.settings().unwrap();
        assert_eq!(settings, AppSettings::default());
        settings.theme = Theme::Oled;
        settings.wellbeing.daily_limit_minutes = Some(45);
        db.save_settings(&settings).unwrap();
        assert_eq!(db.settings().unwrap(), settings);
    }

    #[test]
    fn partial_documents_fill_in_defaults() {
        let settings: AppSettings =
            serde_json::from_str(r#"{ "theme": "light", "playback": { "autoplay": false } }"#)
                .unwrap();
        assert_eq!(settings.theme, Theme::Light);
        assert!(!settings.playback.autoplay);
        assert!(settings.updates.check_automatically);
        assert!((settings.playback.volume - 0.8).abs() < f32::EPSILON);
        assert!(settings.feed.dedupe_across_feeds);
        assert_eq!(settings.title_bar, TitleBar::Custom);
        assert!(settings.shortcuts.bindings.is_empty());
    }

    #[test]
    fn shortcuts_round_trip_in_the_interface_format() {
        let json = r#"{ "shortcuts": { "bindings": {
            "next": [{ "key": "n" }, { "key": "ArrowDown", "shift": true }],
            "palette": [{ "key": "p", "mod": true }],
            "save": []
        } } }"#;
        let settings: AppSettings = serde_json::from_str(json).unwrap();
        let bindings = &settings.shortcuts.bindings;
        assert_eq!(
            bindings["next"],
            [
                KeyBinding {
                    key: "n".into(),
                    ..KeyBinding::default()
                },
                KeyBinding {
                    key: "ArrowDown".into(),
                    shift: true,
                    modifier: false,
                },
            ]
        );
        assert!(bindings["palette"][0].modifier);
        assert!(bindings["save"].is_empty());

        let db = Database::open_in_memory().unwrap();
        db.save_settings(&settings).unwrap();
        assert_eq!(db.settings().unwrap(), settings);
        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(saved["shortcuts"]["bindings"]["palette"][0]["mod"], true);
    }

    #[test]
    fn title_bar_round_trips() {
        let settings: AppSettings = serde_json::from_str(r#"{ "titleBar": "system" }"#).unwrap();
        assert_eq!(settings.title_bar, TitleBar::System);
        let json = serde_json::to_value(&settings).unwrap();
        assert_eq!(json["titleBar"], "system");
    }
}

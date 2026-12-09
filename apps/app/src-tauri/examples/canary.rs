//! Checks that the providers still work, the way the app reaches them: the
//! same sessions, hidden provider pages and requests, signed out.
//!
//! Every feed kind that needs no account is loaded, a first page and, when
//! the feed has more, a second one. The result is a Markdown table on
//! standard output (and in the job summary on GitHub Actions); the exit
//! code is 1 when a feed that should work did not. A provider that will not
//! answer the machine at all (a challenge, a rate limit) is reported but
//! does not fail the run, as it tells nothing about the provider. What the
//! providers log on the way goes to standard error. Feeds that need an
//! account, which is every Instagram feed, are listed as skipped: CI holds
//! no provider accounts.
//!
//! With `--signed-in`, the feeds of a provider are loaded as the account
//! signed in to the app on this machine, if there is one: the way to check a
//! fix for a feed that needs an account, without opening the app. Close the
//! app first, so the two do not open the same account's pages.
//!
//!   cargo run -p doomscroll --example canary -- --signed-in
//!
//! The hidden pages need a display; on a Linux server, run it with Xvfb:
//!
//!   xvfb-run cargo run -p doomscroll --example canary
//!
//! `.github/workflows/canary.yml` runs it every day.

use std::fmt::Write as _;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use doomscroll_core::provider::{AuthRequirement, Provider, SourceSupport};
use doomscroll_core::source::{FeedSource, SourceKind};
use doomscroll_core::storage::{Account, AccountStatus, Database};
use doomscroll_core::transport::Locale;
use doomscroll_core::{ProviderError, ProviderId};
use doomscroll_lib::sessions::{BridgeSessions, SessionSource};
use tauri::{AppHandle, Manager, RunEvent, Runtime};

/// How long one page may take, the hidden page's start included.
const PAGE_TIMEOUT: Duration = Duration::from_secs(60);

enum Outcome {
    Works {
        items: usize,
        pages: usize,
    },
    Broken(String),
    /// The provider would not answer this machine (a challenge, a rate
    /// limit). That says nothing about whether it changed: servers in data
    /// centres are challenged far more often than people at home.
    Blocked(String),
    Skipped(&'static str),
}

struct Check {
    provider: String,
    source: FeedSource,
    signed_in: bool,
    experimental: bool,
    outcome: Outcome,
}

impl Check {
    /// Broken, and not one the provider is known to change often.
    fn fails(&self) -> bool {
        matches!(self.outcome, Outcome::Broken(_)) && !self.experimental
    }
}

/// A feed of `kind` that exists on `provider`, as a user would add it.
fn sample(provider: ProviderId, kind: SourceKind) -> FeedSource {
    match kind {
        SourceKind::ForYou => FeedSource::ForYou,
        SourceKind::Following => FeedSource::Following,
        SourceKind::Hashtag => FeedSource::Hashtag { tag: "cats".into() },
        SourceKind::Search => FeedSource::Search {
            query: "cooking".into(),
        },
        // The providers' own accounts, which are not going away.
        SourceKind::Creator => FeedSource::Creator {
            handle: match provider {
                ProviderId::TikTok => "tiktok",
                ProviderId::Instagram => "instagram",
                ProviderId::YouTube => "YouTube",
            }
            .into(),
        },
    }
}

async fn check_feed<R: Runtime>(
    sessions: &BridgeSessions<R>,
    provider: &Arc<dyn Provider>,
    account: Option<&Account>,
    source: &FeedSource,
) -> Outcome {
    let attempt = async {
        let live = sessions.session(provider, account).await?;
        let first = provider.fetch_page(&live.session, source, None).await?;
        if first.items.is_empty() {
            return Ok(Outcome::Broken("the first page was empty".into()));
        }
        let Some(cursor) = first.next else {
            return Ok(Outcome::Works {
                items: first.items.len(),
                pages: 1,
            });
        };
        let second = provider
            .fetch_page(&live.session, source, Some(&cursor))
            .await?;
        if second.items.is_empty() {
            return Ok(Outcome::Broken("the second page was empty".into()));
        }
        Ok(Outcome::Works {
            items: first.items.len() + second.items.len(),
            pages: 2,
        })
    };
    match tokio::time::timeout(PAGE_TIMEOUT * 2, attempt).await {
        Ok(Ok(outcome)) => outcome,
        Ok(Err(error @ (ProviderError::Challenge { .. } | ProviderError::RateLimited { .. }))) => {
            Outcome::Blocked(error_text(&error))
        }
        Ok(Err(error)) => Outcome::Broken(error_text(&error)),
        Err(_) => Outcome::Broken(format!(
            "no answer within {}s",
            (PAGE_TIMEOUT * 2).as_secs()
        )),
    }
}

fn error_text(error: &ProviderError) -> String {
    // One line, so it fits a table cell.
    error.to_string().replace(['\n', '|'], " ")
}

/// The accounts signed in to the app on this machine. Only read: the
/// accounts' sessions live in their webview profiles, which the hidden
/// pages open like the app does.
fn local_accounts<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<Account>, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("doomscroll.db");
    if !path.exists() {
        return Err(format!("the app has no data at {}", path.display()));
    }
    Database::open(&path)
        .and_then(|db| db.list_accounts())
        .map_err(|error| error.to_string())
}

async fn run_checks<R: Runtime>(app: &AppHandle<R>, accounts: &[Account]) -> Vec<Check> {
    let sessions = BridgeSessions::new(app.clone(), Locale::default());
    let mut checks = Vec::new();
    for provider in doomscroll_providers::all() {
        let descriptor = provider.descriptor().clone();
        let account = accounts.iter().find(|account| {
            account.provider == descriptor.id && account.status == AccountStatus::Active
        });
        for SourceSupport {
            kind,
            auth,
            experimental,
        } in descriptor.sources
        {
            let source = sample(descriptor.id, kind);
            let outcome = if auth == AuthRequirement::Required && account.is_none() {
                Outcome::Skipped("needs an account")
            } else {
                check_feed(&sessions, &provider, account, &source).await
            };
            checks.push(Check {
                provider: descriptor.name.clone(),
                source,
                signed_in: account.is_some(),
                experimental,
                outcome,
            });
        }
    }
    checks
}

fn describe(source: &FeedSource) -> String {
    match source {
        FeedSource::ForYou => "For You".into(),
        FeedSource::Following => "Following".into(),
        FeedSource::Hashtag { tag } => format!("Hashtag #{tag}"),
        FeedSource::Creator { handle } => format!("Creator @{handle}"),
        FeedSource::Search { query } => format!("Search “{query}”"),
    }
}

fn report(checks: &[Check]) -> String {
    let mut out =
        String::from("## Providers\n\n| Provider | Feed | Result |\n| --- | --- | --- |\n");
    for check in checks {
        let result = match &check.outcome {
            Outcome::Works { items, pages } => format!("✅ {items} videos on {pages} page(s)"),
            Outcome::Broken(reason) if check.experimental => {
                format!("⚠️ {reason} (experimental)")
            }
            Outcome::Broken(reason) => format!("❌ {reason}"),
            Outcome::Blocked(reason) => format!("🚧 not answered here: {reason}"),
            Outcome::Skipped(why) => format!("➖ skipped: {why}"),
        };
        let _ = writeln!(
            out,
            "| {} | {}{} | {result} |",
            check.provider,
            describe(&check.source),
            if check.signed_in { " (signed in)" } else { "" }
        );
    }
    out
}

/// Prints what the app's own code logs to standard error, so a feed that
/// fails comes with the provider's account of it.
struct StderrLog;

impl log::Log for StderrLog {
    fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
        metadata.level() <= log::Level::Info && metadata.target().starts_with("doomscroll")
    }

    fn log(&self, record: &log::Record<'_>) {
        if self.enabled(record.metadata()) {
            eprintln!(
                "[{}] {}: {}",
                record.level(),
                record.target(),
                record.args()
            );
        }
    }

    fn flush(&self) {}
}

fn main() -> ExitCode {
    if log::set_logger(&StderrLog).is_ok() {
        log::set_max_level(log::LevelFilter::Info);
    }
    let mut context = tauri::generate_context!();
    // No interface: only the hidden provider pages the checks open.
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_webbridge::init())
        .build(context)
        .expect("the canary app builds");

    let handle = app.handle().clone();
    let accounts = if std::env::args().any(|argument| argument == "--signed-in") {
        match local_accounts(&handle) {
            Ok(accounts) => accounts,
            Err(error) => {
                eprintln!("cannot check signed in: {error}");
                return ExitCode::FAILURE;
            }
        }
    } else {
        Vec::new()
    };
    tauri::async_runtime::spawn(async move {
        let checks = run_checks(&handle, &accounts).await;
        let table = report(&checks);
        println!("{table}");
        if let Ok(summary) = std::env::var("GITHUB_STEP_SUMMARY") {
            let _ = std::fs::write(summary, &table);
        }
        let failed = checks.iter().any(Check::fails);
        handle.exit(i32::from(failed));
    });

    let code = app.run_return(|_, event| {
        // Closing the last hidden page asks to exit, without a code; only
        // the checks end the run, with one.
        if let RunEvent::ExitRequested {
            code: None, api, ..
        } = event
        {
            api.prevent_exit();
        }
    });
    if code == 0 {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

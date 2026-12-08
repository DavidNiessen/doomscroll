//! Checks that the providers still work, the way the app reaches them: the
//! same sessions, hidden provider pages and requests, signed out.
//!
//! Every feed kind that needs no account is loaded, a first page and, when
//! the feed has more, a second one. The result is a Markdown table on
//! standard output (and in the job summary on GitHub Actions); the exit
//! code is 1 when a feed that should work did not. A provider that will not
//! answer the machine at all (a challenge, a rate limit) is reported but
//! does not fail the run, as it tells nothing about the provider. Feeds that need an
//! account, which is every Instagram feed, are listed as skipped: CI holds
//! no provider accounts.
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
use doomscroll_core::transport::Locale;
use doomscroll_core::{ProviderError, ProviderId};
use doomscroll_lib::sessions::{BridgeSessions, SessionSource};
use tauri::{AppHandle, RunEvent, Runtime};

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
    source: &FeedSource,
) -> Outcome {
    let attempt = async {
        let live = sessions.session(provider, None).await?;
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

async fn run_checks<R: Runtime>(app: &AppHandle<R>) -> Vec<Check> {
    let sessions = BridgeSessions::new(app.clone(), Locale::default());
    let mut checks = Vec::new();
    for provider in doomscroll_providers::all() {
        let descriptor = provider.descriptor().clone();
        for SourceSupport {
            kind,
            auth,
            experimental,
        } in descriptor.sources
        {
            let source = sample(descriptor.id, kind);
            let outcome = if auth == AuthRequirement::Required {
                Outcome::Skipped("needs an account")
            } else {
                check_feed(&sessions, &provider, &source).await
            };
            checks.push(Check {
                provider: descriptor.name.clone(),
                source,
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
            "| {} | {} | {result} |",
            check.provider,
            describe(&check.source)
        );
    }
    out
}

fn main() -> ExitCode {
    let mut context = tauri::generate_context!();
    // No interface: only the hidden provider pages the checks open.
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_webbridge::init())
        .build(context)
        .expect("the canary app builds");

    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let checks = run_checks(&handle).await;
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

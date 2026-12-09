//! The scripts the TikTok provider runs in TikTok's page, run in Node
//! against a stand-in for the page. Skipped where Node is not installed.

mod common;

use common::run_in_page;
use doomscroll_providers::tiktok::{CHECK_SCRIPT, PREPARE_SCRIPT};
use pretty_assertions::assert_eq;
use serde_json::{Value, json};
use url::Url;

/// A TikTok page that made `requests` (URLs) of its own.
fn page(requests: &[&str]) -> String {
    let requests = serde_json::to_string(requests).unwrap();
    format!(
        r"
        window.location = new URL('https://www.tiktok.com/explore');
        window.navigator = {{
          language: 'de-DE', platform: 'Win32', appCodeName: 'Mozilla',
          appVersion: '5.0 (Windows NT 10.0)', onLine: true, cookieEnabled: true,
        }};
        window.screen = {{ width: 1920, height: 1080 }};
        window.history = {{ length: 3 }};
        const requests = {requests};
        window.performance = {{
          getEntriesByType: (type) => type === 'resource' ? requests.map((name) => ({{ name }})) : [],
        }};
        window.document = {{
          cookie: 'msToken=token%3D; s_v_web_id=verify_abc; other=1',
          getElementById: (id) => id === '__UNIVERSAL_DATA_FOR_REHYDRATION__'
            ? {{ textContent: JSON.stringify({{ __DEFAULT_SCOPE__: {{ 'webapp.app-context': {{
                wid: '7300000000000000001', region: 'DE', language: 'de', odinId: '42',
                user: {{ uid: '123' }},
              }} }} }}) }}
            : null,
        }};
        window.byted_acrawler = {{ frontierSign: () => ({{ 'X-Bogus': 'signed' }}) }};
        window.requests = requests;
        "
    )
}

/// What `prepare` makes of a request for `url`, sent with `transport`.
fn prepare(page_setup: &str, url: &str, transport: &str) -> Option<Url> {
    let request = json!({ "url": url, "method": "GET", "headers": [], "transport": transport });
    let result = run_in_page(page_setup, &format!("({PREPARE_SCRIPT})({request})"))?;
    Some(Url::parse(result["url"].as_str().unwrap()).unwrap())
}

fn param(url: &Url, key: &str) -> Option<String> {
    url.query_pairs()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.into_owned())
}

fn keys(url: &Url) -> Vec<String> {
    url.query_pairs()
        .map(|(name, _)| name.into_owned())
        .collect()
}

const OURS: &str =
    "https://www.tiktok.com/api/recommend/item_list/?aid=1988&count=16&from_page=fyp&pullType=1";

#[test]
fn copies_the_parameters_of_the_pages_own_request() {
    let own = "https://www.tiktok.com/api/recommend/item_list/?aid=1988&WebIdLastTime=17&\
               clientABVersions=1%2C2&count=8&cursor=5&from_page=fyp&browser_name=Edge&\
               msToken=old&X-Bogus=theirs&X-Gnarly=theirs";
    let Some(url) = prepare(&page(&[own]), OURS, "fetch") else {
        return;
    };

    // The page's own browser description, even where ours would differ.
    assert_eq!(param(&url, "WebIdLastTime").as_deref(), Some("17"));
    assert_eq!(param(&url, "clientABVersions").as_deref(), Some("1,2"));
    assert_eq!(param(&url, "browser_name").as_deref(), Some("Edge"));
    // But this request's own parameters, and no borrowed signatures.
    assert_eq!(param(&url, "count").as_deref(), Some("16"));
    assert_eq!(param(&url, "cursor"), None);
    assert_eq!(param(&url, "msToken"), None);
    assert_eq!(param(&url, "X-Bogus"), None);
    assert_eq!(param(&url, "X-Gnarly"), None);
}

#[test]
fn leaves_the_token_and_the_signatures_to_the_sdk() {
    // TikTok's SDK adds them to every request; one that already has an
    // msToken ends up with two, which TikTok answers without any videos.
    let ours = format!("{OURS}&msToken=stale&X-Bogus=stale&_signature=stale");
    let Some(url) = prepare(&page(&[]), &ours, "fetch") else {
        return;
    };
    for key in ["msToken", "X-Bogus", "X-Gnarly", "_signature", "verifyFp"] {
        assert_eq!(param(&url, key), None, "{key}");
    }
    assert_eq!(param(&url, "count").as_deref(), Some("16"));
}

#[test]
fn prefers_the_same_endpoint_then_any_item_list() {
    let detail = "https://www.tiktok.com/api/user/detail/?aid=1988&from=detail";
    let explore =
        "https://www.tiktok.com/api/explore/item_list/?aid=1988&from=explore&categoryType=1";
    let Some(url) = prepare(&page(&[explore, detail]), OURS, "fetch") else {
        return;
    };
    assert_eq!(param(&url, "from").as_deref(), Some("explore"));
    // Which list to show belongs to the page's request alone.
    assert_eq!(param(&url, "categoryType"), None);

    let same = "https://www.tiktok.com/api/recommend/item_list/?aid=1988&from=recommend";
    let url = prepare(&page(&[same, explore, detail]), OURS, "fetch").unwrap();
    assert_eq!(param(&url, "from").as_deref(), Some("recommend"));
}

#[test]
fn never_copies_its_own_earlier_requests() {
    // Two requests in one page: the second must not borrow from the first.
    let setup = page(&[]);
    let request = json!({ "url": OURS, "method": "GET", "headers": [], "transport": "fetch" });
    let Some(result) = run_in_page(
        &setup,
        &format!(
            "(async () => {{
               const prepare = {PREPARE_SCRIPT};
               const first = await prepare({request});
               requests.push(first.url + '&X-Bogus=signed&extra=1');
               return prepare({request});
             }})()"
        ),
    ) else {
        return;
    };
    let url = Url::parse(result["url"].as_str().unwrap()).unwrap();
    assert_eq!(param(&url, "extra"), None);
}

#[test]
fn describes_the_browser_when_the_page_made_no_request() {
    let Some(url) = prepare(&page(&[]), OURS, "fetch") else {
        return;
    };
    for (key, value) in [
        ("app_name", "tiktok_web"),
        ("device_platform", "web_pc"),
        ("os", "windows"),
        ("language", "de"),
        ("browser_language", "de-DE"),
        ("browser_platform", "Win32"),
        ("browser_version", "5.0 (Windows NT 10.0)"),
        ("screen_width", "1920"),
        ("history_len", "3"),
        ("data_collection_enabled", "true"),
        ("device_id", "7300000000000000001"),
        ("region", "DE"),
        ("odinId", "42"),
        ("priority_region", "DE"),
        ("user_is_login", "true"),
    ] {
        assert_eq!(param(&url, key).as_deref(), Some(value), "{key}");
    }
    assert_eq!(keys(&url).iter().filter(|key| *key == "count").count(), 1);
}

/// What `check.js` says about a page that made `requests`, after the bridge
/// sent `sent`.
fn inspect(requests: &[&str], sent: &[&str]) -> Option<Value> {
    let sent = serde_json::to_string(sent).unwrap();
    let setup = format!(
        "{}
        window.__doomscroll = {{ sent: {sent} }};
        window.document.querySelectorAll = () => [];",
        page(requests)
    );
    run_in_page(&setup, &format!("({CHECK_SCRIPT})()"))
}

#[test]
fn tells_what_a_refused_request_lacked() {
    let own = "https://www.tiktok.com/api/recommend/item_list/?aid=1988&verifyFp=v&odinId=1&\
               count=8&X-Bogus=DFSzswVuAAAAAA0000000000000000&X-Gnarly=MA0000000000000000";
    let sent = "https://www.tiktok.com/api/recommend/item_list/?aid=1988&count=16&odinId=2";
    let signed =
        format!("{sent}&extra=1&msToken=a&X-Bogus=1&msToken=b&X-Gnarly=MA0000000000000000");
    let Some(report) = inspect(&[own, &signed], &[sent]) else {
        return;
    };

    assert_eq!(report["lastRequest"], "/api/recommend/item_list/");
    assert_eq!(
        report["signatures"],
        json!(["msToken", "X-Bogus", "X-Gnarly"])
    );
    // Sent twice: what TikTok refuses a request for.
    assert_eq!(report["repeated"], json!(["msToken"]));
    assert_eq!(report["missing"], json!(["verifyFp"]));
    assert_eq!(report["extra"], json!(["extra"]));
    assert_eq!(report["parameters"], 8);
    assert_eq!(report["deviceId"], true);
    assert_eq!(report["template"], "/api/recommend/item_list/");
}

#[test]
fn says_when_the_page_made_no_request_to_compare_with() {
    let sent = "https://www.tiktok.com/api/recommend/item_list/?aid=1988&count=16";
    let Some(report) = inspect(&[sent], &[sent]) else {
        return;
    };
    assert_eq!(report["template"], Value::Null);
    assert_eq!(report["missing"], json!([]));
}

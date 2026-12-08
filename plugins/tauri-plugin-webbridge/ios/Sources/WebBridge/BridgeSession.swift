import Foundation
import WebKit

/// One hidden page. The web view sits in the app's view hierarchy (web views
/// outside a window may stop running timers) but is 1×1 pt, transparent and
/// hidden from touches and accessibility, so it is never seen.
///
/// Scripts run with `callAsyncJavaScript` in the page's content world, so the
/// page's own `fetch` (and whatever the site hooked into it) is used and the
/// resolved value comes back directly. All methods run on the main thread.
final class BridgeSession: NSObject, WKNavigationDelegate, WKUIDelegate {
    let id: String
    let profile: ProfileArg
    let webView: WKWebView
    private let hosts: Hosts
    private let onGone: (String) -> Void
    private var loaded: ((Result<Void, Error>) -> Void)?
    private var waiting: [UUID: (String) -> Void] = [:]
    private var destroyed = false

    init(args: OpenArgs, onGone: @escaping (String) -> Void) {
        id = args.session
        profile = args.profile
        hosts = Hosts(args.allowedHosts)
        self.onGone = onGone

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = Profiles.store(for: args.profile)
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsInlineMediaPlayback = false
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: configuration)
        super.init()

        if let userAgent = args.userAgent { webView.customUserAgent = userAgent }
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.alpha = 0
        webView.isUserInteractionEnabled = false
        webView.accessibilityElementsHidden = true
    }

    func load(url: URL, in container: UIView?, timeout: TimeInterval, completion: @escaping (Result<Void, Error>) -> Void) {
        loaded = completion
        container?.addSubview(webView)
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in
            self?.finishLoading(.failure(BridgeError.message("the page did not finish loading within \(Int(timeout * 1000)) ms")))
        }
        webView.load(URLRequest(url: url))
    }

    /// Evaluates `script` (an expression resolving to a result object) and
    /// calls `completion` with the result JSON, or an error result.
    func evaluate(_ script: String, timeout: TimeInterval, completion: @escaping (String) -> Void) {
        let requestId = UUID()
        waiting[requestId] = completion
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in
            self?.answer(requestId, BridgeSession.errorResult("the page did not answer within \(Int(timeout * 1000)) ms"))
        }
        // Stringifying in the page avoids WebKit's lossy bridging of values.
        webView.callAsyncJavaScript(
            "return JSON.stringify(await (\(script)));", arguments: [:], in: nil, in: .page
        ) { [weak self] result in
            switch result {
            case .success(let value):
                self?.answer(requestId, (value as? String) ?? BridgeSession.errorResult("the page sent no result"))
            case .failure(let error):
                self?.answer(requestId, BridgeSession.errorResult(error.localizedDescription))
            }
        }
    }

    private func answer(_ requestId: UUID, _ result: String) {
        waiting.removeValue(forKey: requestId)?(result)
    }

    private func finishLoading(_ result: Result<Void, Error>) {
        let completion = loaded
        loaded = nil
        completion?(result)
    }

    func destroy() {
        guard !destroyed else { return }
        destroyed = true
        finishLoading(.failure(BridgeError.message("the bridge session is closed")))
        let pending = waiting.values
        waiting.removeAll()
        pending.forEach { $0(BridgeSession.errorResult("the bridge session is closed")) }
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.removeFromSuperview()
    }

    static func errorResult(_ message: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: ["error": message])
        return data.flatMap { String(data: $0, encoding: .utf8) } ?? #"{"error":"unknown error"}"#
    }

    // MARK: WKNavigationDelegate

    func webView(
        _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        decisionHandler(!mainFrame || hosts.allows(navigationAction.request.url) ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if hosts.allows(webView.url) { finishLoading(.success(())) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The content process crashed or was killed to free memory; this
        // page is gone and the session must be reopened.
        onGone(id)
    }

    // MARK: WKUIDelegate

    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        nil
    }
}

enum BridgeError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let message): return message
        }
    }
}

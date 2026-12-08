import UIKit
import WebKit

/// A sign-in page presented modally. It polls the profile's cookies once a
/// second and finishes as soon as all session cookies are present.
/// Cancelling or swiping the sheet away cancels.
final class LoginController: UIViewController, WKUIDelegate, WKNavigationDelegate,
    UIAdaptivePresentationControllerDelegate
{
    private let args: LoginArgs
    private let store: WKWebsiteDataStore
    private let onDone: ([[String: Any?]]?) -> Void
    private var webView: WKWebView!
    private var timer: Timer?
    private var finished = false

    init(args: LoginArgs, store: WKWebsiteDataStore, onDone: @escaping ([[String: Any?]]?) -> Void) {
        self.args = args
        self.store = store
        self.onDone = onDone
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = args.title
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            barButtonSystemItem: .cancel, target: self, action: #selector(cancel))

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        if let userAgent = args.userAgent { webView.customUserAgent = userAgent }
        view.addSubview(webView)

        if let url = URL(string: args.url) { webView.load(URLRequest(url: url)) }
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.poll() }
    }

    private func poll() {
        guard !finished, let url = URL(string: args.cookieUrl) else { return }
        Profiles.cookies(in: store, for: url) { [weak self] cookies in
            guard let self = self, Profiles.hasSession(cookies, required: self.args.sessionCookies) else { return }
            DispatchQueue.main.async { self.finish(cookies) }
        }
    }

    @objc private func cancel() {
        finish(nil)
    }

    private func finish(_ cookies: [[String: Any?]]?) {
        guard !finished else { return }
        finished = true
        timer?.invalidate()
        navigationController?.dismiss(animated: true)
        onDone(cookies)
    }

    // Swiping the sheet away counts as cancelling.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(nil)
    }

    // Sign-in popups (e.g. "continue with …") open in this page instead.
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        webView.load(navigationAction.request)
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
}

import Foundation
import Tauri
import UIKit
import WebKit

/// iOS side of tauri-plugin-webbridge (see the crate docs). The Rust side
/// (`src/mobile.rs`) calls these commands; pages never do.
final class WebBridgePlugin: Plugin {
    private var sessions: [String: BridgeSession] = [:]

    @objc public func open(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(OpenArgs.self)
        guard let url = URL(string: args.url) else {
            invoke.reject("invalid URL")
            return
        }
        DispatchQueue.main.async {
            let session = BridgeSession(args: args) { [weak self] id in self?.closeSession(id) }
            self.sessions[args.session] = session
            session.load(
                url: url, in: PluginManager.shared.viewController?.view,
                timeout: args.timeoutMs / 1000
            ) { [weak self] result in
                switch result {
                case .success:
                    invoke.resolve()
                case .failure(let error):
                    self?.closeSession(args.session)
                    invoke.reject(error.localizedDescription)
                }
            }
        }
    }

    @objc public func evaluate(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(EvaluateArgs.self)
        DispatchQueue.main.async {
            guard let session = self.sessions[args.session] else {
                WebBridgePlugin.resolveJSON(invoke, BridgeSession.errorResult("the bridge session is closed"))
                return
            }
            session.evaluate(args.script, timeout: args.timeoutMs / 1000) { result in
                WebBridgePlugin.resolveJSON(invoke, result)
            }
        }
    }

    @objc public func cookies(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(CookiesArgs.self)
        DispatchQueue.main.async {
            guard let session = self.sessions[args.session], let url = URL(string: args.url) else {
                invoke.reject("the bridge session is closed")
                return
            }
            Profiles.cookies(in: session.webView.configuration.websiteDataStore, for: url) { cookies in
                invoke.resolve(["cookies": cookies])
            }
        }
    }

    @objc public func close(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(SessionArgs.self)
        DispatchQueue.main.async {
            self.closeSession(args.session)
            invoke.resolve()
        }
    }

    @objc public func login(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(LoginArgs.self)
        guard args.profile.kind == "persistent", let id = args.profile.id.flatMap(UUID.init(uuidString:)) else {
            invoke.reject("sign-in needs a persistent profile")
            return
        }
        DispatchQueue.main.async {
            guard let presenter = invoke.presentingViewController() else {
                invoke.reject("there is no window to show the sign-in page in")
                return
            }
            let controller = LoginController(args: args, store: Profiles.store(forPersistent: id)) { cookies in
                if let cookies = cookies {
                    invoke.resolve(["outcome": "signedIn", "cookies": cookies])
                } else {
                    invoke.resolve(["outcome": "cancelled"])
                }
            }
            let navigation = UINavigationController(rootViewController: controller)
            navigation.presentationController?.delegate = controller
            presenter.present(navigation, animated: true)
        }
    }

    @objc public func clearProfile(_ invoke: Invoke) throws {
        let args = try invoke.parseArgs(ProfileIdArgs.self)
        guard let id = UUID(uuidString: args.id) else {
            invoke.reject("invalid profile id")
            return
        }
        DispatchQueue.main.async {
            self.sessions.values
                .filter { $0.profile.kind == "persistent" && $0.profile.id.flatMap(UUID.init(uuidString:)) == id }
                .map(\.id)
                .forEach(self.closeSession)
            Profiles.delete(id: id) { error in
                if let error = error {
                    invoke.reject(error.localizedDescription)
                } else {
                    invoke.resolve()
                }
            }
        }
    }

    /// Must run on the main thread.
    private func closeSession(_ id: String) {
        sessions.removeValue(forKey: id)?.destroy()
    }

    /// Resolves with a JSON object given as text.
    private static func resolveJSON(_ invoke: Invoke, _ json: String) {
        let parsed = json.data(using: .utf8)
            .flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        let object: JsonObject = parsed?.mapValues { Optional($0) } ?? ["error": "the page sent an invalid result"]
        invoke.resolve(object)
    }
}

@_cdecl("init_plugin_webbridge")
func initPlugin() -> Plugin {
    WebBridgePlugin()
}

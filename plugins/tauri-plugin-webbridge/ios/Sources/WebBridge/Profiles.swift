import Foundation
import WebKit

/// Maps the plugin's profiles onto website data stores.
enum Profiles {
    /// The store for `profile`. Persistent profiles are isolated on iOS 17+;
    /// before that they share the app's default store, so accounts of the
    /// same provider share cookies (the docs state this limitation).
    static func store(for profile: ProfileArg) -> WKWebsiteDataStore {
        guard profile.kind == "persistent", let id = profile.id.flatMap(UUID.init(uuidString:)) else {
            return .nonPersistent()
        }
        return store(forPersistent: id)
    }

    static func store(forPersistent id: UUID) -> WKWebsiteDataStore {
        if #available(iOS 17.0, *) {
            return WKWebsiteDataStore(forIdentifier: id)
        }
        return .default()
    }

    /// Deletes a persistent profile. No WebView may use it any more.
    static func delete(id: UUID, completion: @escaping (Error?) -> Void) {
        if #available(iOS 17.0, *) {
            WKWebsiteDataStore.remove(forIdentifier: id, completionHandler: completion)
            return
        }
        // The shared default store also holds the app's own UI data, so
        // only cookies (which the UI does not use) are removed.
        let cookieStore = WKWebsiteDataStore.default().httpCookieStore
        cookieStore.getAllCookies { cookies in
            let group = DispatchGroup()
            for cookie in cookies {
                group.enter()
                cookieStore.delete(cookie) { group.leave() }
            }
            group.notify(queue: .main) { completion(nil) }
        }
    }

    /// The cookies `store` would send to `url`, as JSON objects.
    static func cookies(
        in store: WKWebsiteDataStore, for url: URL, completion: @escaping ([[String: Any?]]) -> Void
    ) {
        store.httpCookieStore.getAllCookies { cookies in
            let host = (url.host ?? "").lowercased()
            let path = url.path.isEmpty ? "/" : url.path
            let matching = cookies.filter { cookie in
                let domain = cookie.domain.lowercased()
                let domainMatches =
                    domain.hasPrefix(".")
                    ? host == String(domain.dropFirst()) || host.hasSuffix(domain)
                    : host == domain
                return domainMatches && path.hasPrefix(cookie.path)
                    && (!cookie.isSecure || url.scheme == "https")
            }
            completion(
                matching.map { cookie in
                    [
                        "name": cookie.name,
                        "value": cookie.value,
                        "domain": cookie.domain,
                        "path": cookie.path,
                        "secure": cookie.isSecure,
                        "httpOnly": cookie.isHTTPOnly,
                        "expires": cookie.expiresDate.map { Int64($0.timeIntervalSince1970) },
                    ]
                })
        }
    }

    static func hasSession(_ cookies: [[String: Any?]], required: [String]) -> Bool {
        guard !required.isEmpty else { return false }
        let present = Set(
            cookies.compactMap { cookie -> String? in
                guard let value = cookie["value"] as? String, !value.isEmpty else { return nil }
                return cookie["name"] as? String
            })
        return required.allSatisfy(present.contains)
    }
}

/// Host checks shared by sessions; mirrors `host_allowed` in Rust.
struct Hosts {
    private let domains: [String]

    init(_ hosts: [String]) {
        domains = hosts.map { $0.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")) }
    }

    func allows(_ url: URL?) -> Bool {
        guard let url = url else { return false }
        switch url.scheme {
        case "about", "blob", "data": return true
        case "https": break
        default: return false
        }
        guard var host = url.host?.lowercased() else { return false }
        if host.hasSuffix(".") { host.removeLast() }
        return domains.contains { host == $0 || host.hasSuffix("." + $0) }
    }
}

import ExpoModulesCore
import WebKit

public class KuroCookieBridgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KuroCookieBridge")

    AsyncFunction("getCookiesAsync") { (urlString: String, promise: Promise) in
      DispatchQueue.main.async {
        let host = URL(string: urlString)?.host ?? "youtube.com"
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
          let matching = cookies.filter { cookie in
            let domain = cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : cookie.domain
            return host == domain || host.hasSuffix("." + domain)
          }
          let header = matching.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
          promise.resolve(header)
        }
      }
    }

    AsyncFunction("clearCookiesAsync") { (promise: Promise) in
      DispatchQueue.main.async {
        let store = WKWebsiteDataStore.default().httpCookieStore
        store.getAllCookies { cookies in
          let group = DispatchGroup()
          for cookie in cookies where cookie.domain.contains("youtube") || cookie.domain.contains("google") {
            group.enter()
            store.delete(cookie) {
              group.leave()
            }
          }
          group.notify(queue: .main) {
            promise.resolve(nil)
          }
        }
      }
    }
  }
}

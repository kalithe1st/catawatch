import UIKit
import WebKit
import UserNotifications

/// Hosts the CataWatch UI + engine (bundled web/ folder) and answers its native calls.
final class WebViewController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    static let shared = WebViewController()
    static let userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    static let background = UIColor(red: 0xE9 / 255.0, green: 0xE7 / 255.0, blue: 0xE3 / 255.0, alpha: 1)

    private(set) var webView: WKWebView!
    let catawiki = CatawikiFetcher()
    var bgCompletions: [String: () -> Void] = [:]
    private var pageReady = false
    private var queuedEvents: [String] = []
    private let io = DispatchQueue(label: "catawatch.io")

    private lazy var dataDir: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("CataWatch", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        return base
    }()

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 90
        config.httpAdditionalHeaders = ["User-Agent": WebViewController.userAgent, "Accept-Language": "en-US,en;q=0.9"]
        return URLSession(configuration: config)
    }()

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func loadView() {
        let root = UIView()
        root.backgroundColor = Self.background
        view = root

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "native")
        let web = WKWebView(frame: .zero, configuration: config)
        web.translatesAutoresizingMaskIntoConstraints = false
        web.isOpaque = false
        web.backgroundColor = Self.background
        web.scrollView.backgroundColor = Self.background
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsLinkPreview = false
        web.navigationDelegate = self
        web.uiDelegate = self
        if #available(iOS 16.4, *) { web.isInspectable = true }

        catawiki.attach(to: root)
        root.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])
        webView = web
        loadPage()
    }

    private func loadPage() {
        pageReady = false
        guard let dir = Bundle.main.url(forResource: "web", withExtension: nil) else { return }
        webView.loadFileURL(dir.appendingPathComponent("index.html"), allowingReadAccessTo: dir)
    }

    // MARK: Native → JS events

    func emit(_ name: String, _ payload: Any?) {
        let js = "window.__native && window.__native.emit(\(Self.jsLiteral(name)), \(Self.jsLiteral(payload)))"
        if pageReady { webView?.evaluateJavaScript(js, completionHandler: nil) } else { queuedEvents.append(js) }
    }

    private static func jsLiteral(_ value: Any?) -> String {
        guard let value = value else { return "null" }
        guard let data = try? JSONSerialization.data(withJSONObject: [value]), let text = String(data: data, encoding: .utf8) else { return "null" }
        return String(text.dropFirst().dropLast())
    }

    // MARK: JS → native calls

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(nil, "bad message"); return
        }
        let reply: (Any) -> Void = { value in DispatchQueue.main.async { replyHandler(value, nil) } }
        let dir = dataDir

        switch op {
        case "ready":
            pageReady = true
            let pending = queuedEvents
            queuedEvents.removeAll()
            for js in pending { webView.evaluateJavaScript(js, completionHandler: nil) }
            reply(true)

        case "readAll":
            io.async {
                var files: [String: String] = [:]
                let names = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
                for name in names where name.hasSuffix(".json") {
                    if let text = try? String(contentsOf: dir.appendingPathComponent(name), encoding: .utf8) { files[name] = text }
                }
                reply(files)
            }

        case "write":
            guard let name = safeName(body["name"]), let data = body["data"] as? String else { reply(["error": "bad write"]); return }
            io.async {
                do { try data.write(to: dir.appendingPathComponent(name), atomically: true, encoding: .utf8); reply(true) }
                catch { reply(["error": error.localizedDescription]) }
            }

        case "remove":
            guard let name = safeName(body["name"]) else { reply(true); return }
            io.async { try? FileManager.default.removeItem(at: dir.appendingPathComponent(name)); reply(true) }

        case "fetch":
            fetch(body, reply)

        case "cwLoad":
            let url = body["url"] as? String ?? ""
            catawiki.load(url) { error in reply(error.map { ["error": $0] as Any } ?? true) }

        case "cwEval":
            let code = body["code"] as? String ?? "null"
            catawiki.eval(code) { value, error in
                if let error = error { reply(["error": error]) } else { reply(["value": value ?? NSNull()]) }
            }

        case "notify":
            let content = UNMutableNotificationContent()
            content.title = body["title"] as? String ?? "CataWatch"
            content.body = body["body"] as? String ?? ""
            if (body["sound"] as? Bool) ?? true { content.sound = .default }
            if let lotId = body["lotId"] as? String { content.userInfo = ["lotId": lotId] }
            let id = body["id"] as? String ?? UUID().uuidString
            UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
            reply(true)

        case "schedule":
            schedule(body["items"] as? [[String: Any]] ?? [])
            reply(true)

        case "askNotify":
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in reply(granted) }

        case "open":
            if let s = body["url"] as? String, let url = URL(string: s), url.scheme == "https" { UIApplication.shared.open(url) }
            reply(true)

        case "openLot":
            if let s = body["url"] as? String, let url = URL(string: s), url.host?.hasSuffix("catawiki.com") == true {
                let browser = UINavigationController(rootViewController: BrowserViewController(url: url))
                browser.modalPresentationStyle = .fullScreen
                present(browser, animated: true)
            }
            reply(true)

        case "haptic":
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            reply(true)

        case "bgDone":
            if let token = body["token"] as? String, let done = bgCompletions[token] { done() }
            reply(true)

        default:
            replyHandler(nil, "unknown op \(op)")
        }
    }

    private func safeName(_ value: Any?) -> String? {
        guard let name = value as? String, !name.isEmpty, name.range(of: "^[A-Za-z0-9._-]+$", options: .regularExpression) != nil, !name.hasPrefix(".") else { return nil }
        return name
    }

    private func fetch(_ body: [String: Any], _ reply: @escaping (Any) -> Void) {
        guard let s = body["url"] as? String, let url = URL(string: s), let scheme = url.scheme, scheme == "https" || scheme == "http" else {
            reply(["error": "bad url"]); return
        }
        var request = URLRequest(url: url)
        request.httpMethod = body["method"] as? String ?? "GET"
        if let timeout = body["timeout"] as? Double { request.timeoutInterval = timeout }
        for (k, v) in body["headers"] as? [String: String] ?? [:] { request.setValue(v, forHTTPHeaderField: k) }
        session.dataTask(with: request) { data, response, error in
            if let error = error { reply(["error": error.localizedDescription]); return }
            let http = response as? HTTPURLResponse
            var headers: [String: String] = [:]
            for (k, v) in http?.allHeaderFields ?? [:] { headers[String(describing: k).lowercased()] = String(describing: v) }
            let data = data ?? Data()
            let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) ?? ""
            reply(["status": http?.statusCode ?? 0, "url": response?.url?.absoluteString ?? s, "body": text, "headers": headers])
        }.resume()
    }

    /// Ending-soon alerts for watched lots, scheduled ahead so they fire even when the app is closed.
    private func schedule(_ items: [[String: Any]]) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { pending in
            let old = pending.map { $0.identifier }.filter { $0.hasPrefix("end-") }
            center.removePendingNotificationRequests(withIdentifiers: old)
            let now = Date().timeIntervalSince1970
            for item in items.prefix(60) {
                guard let id = item["id"] as? String, let at = item["at"] as? Double else { continue }
                let delay = at / 1000 - now
                if delay < 2 { continue }
                let content = UNMutableNotificationContent()
                content.title = item["title"] as? String ?? "Auction ending"
                content.body = item["body"] as? String ?? ""
                if (item["sound"] as? Bool) ?? true { content.sound = .default }
                if let lotId = item["lotId"] as? String { content.userInfo = ["lotId": lotId] }
                if #available(iOS 15.0, *) { content.interruptionLevel = .timeSensitive }
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
                center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
            }
        }
    }

    // MARK: Navigation: keep the UI page in place, send links out

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.isFileURL || url.scheme == "about" { decisionHandler(.allow); return }
        if url.scheme == "https" { UIApplication.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadPage()
    }
}

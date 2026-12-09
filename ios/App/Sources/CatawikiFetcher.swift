import UIKit
import WebKit

/// A hidden WKWebView on catawiki.com. Catawiki's bot protection rejects plain HTTP clients,
/// so the engine's requests run as fetch() inside this real browser page (same as the desktop app).
/// It shares cookies with the in-app bid browser (default data store).
final class CatawikiFetcher: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    private var pending: ((String?) -> Void)?
    private var timeout: DispatchWorkItem?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.mediaTypesRequiringUserActionForPlayback = .all
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 4, height: 4), configuration: config)
        super.init()
        webView.customUserAgent = WebViewController.userAgent
        webView.navigationDelegate = self
        webView.isUserInteractionEnabled = false
        webView.alpha = 0.01
    }

    /// The page must be in the view tree or iOS throttles its JavaScript.
    func attach(to view: UIView) {
        view.insertSubview(webView, at: 0)
    }

    func load(_ urlString: String, completion: @escaping (String?) -> Void) {
        guard let url = URL(string: urlString), url.scheme == "https", url.host?.hasSuffix("catawiki.com") == true else {
            completion("bad url"); return
        }
        finish("superseded")
        pending = completion
        let work = DispatchWorkItem { [weak self] in self?.finish(nil) }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 25, execute: work)
        webView.load(URLRequest(url: url))
    }

    func eval(_ code: String, completion: @escaping (Any?, String?) -> Void) {
        webView.callAsyncJavaScript("return await (\(code));", arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): completion(value, nil)
            case .failure(let error): completion(nil, error.localizedDescription)
            }
        }
    }

    private func finish(_ error: String?) {
        timeout?.cancel()
        timeout = nil
        let callback = pending
        pending = nil
        callback?(error)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(nil) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(error.localizedDescription) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(error.localizedDescription) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish("web process ended") }
}

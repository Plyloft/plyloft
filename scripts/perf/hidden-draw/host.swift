// The Mac's own WebKit (what the app's window is), in a small window that
// never takes the keyboard. Prints the page's result and ends.
import AppKit
import WebKit

final class Reader: NSObject, WKScriptMessageHandler {
  func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
    print("PERF \(message.body)")
    exit(0)
  }
}
let page = URL(fileURLWithPath: CommandLine.arguments[1])
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let config = WKWebViewConfiguration()
let reader = Reader()
config.userContentController.add(reader, name: "perf")
let frame = NSRect(x: 40, y: 40, width: 900, height: 600)
let view = WKWebView(frame: frame, configuration: config)
let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = view
window.ignoresMouseEvents = true
// Behind the other windows a page is sent no frames unless WebKit is told
// not to look at what covers it.
let occlusion = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if view.responds(to: occlusion) {
  typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void
  unsafeBitCast(view.method(for: occlusion), to: Set.self)(view, occlusion, false)
}
window.orderBack(nil)
view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
DispatchQueue.main.asyncAfter(deadline: .now() + 60) {
  print("PERF {\"name\":\"hiddenDraw\",\"error\":\"no answer in 60 s (screen locked?)\"}")
  exit(1)
}
app.run()

import UIKit
import UserNotifications
import BackgroundTasks

@main
final class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?
    static let refreshTaskID = "local.catawatch.refresh"

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }

        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.refreshTaskID, using: DispatchQueue.main) { task in
            guard let task = task as? BGAppRefreshTask else { return }
            self.handleRefresh(task)
        }

        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WebViewController.shared
        window.makeKeyAndVisible()
        self.window = window
        scheduleRefresh()
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        WebViewController.shared.emit("background", nil)
        scheduleRefresh()
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        WebViewController.shared.emit("foreground", nil)
    }

    // MARK: Background App Refresh (iOS decides when; usually a few times an hour at most)

    func scheduleRefresh() {
        let request = BGAppRefreshTaskRequest(identifier: Self.refreshTaskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    private func handleRefresh(_ task: BGAppRefreshTask) {
        scheduleRefresh()
        let controller = WebViewController.shared
        controller.loadViewIfNeeded()
        let token = UUID().uuidString
        var finished = false
        let finish: (Bool) -> Void = { success in
            if finished { return }
            finished = true
            controller.bgCompletions.removeValue(forKey: token)
            task.setTaskCompleted(success: success)
        }
        controller.bgCompletions[token] = { finish(true) }
        task.expirationHandler = { finish(false) }
        controller.emit("bgRefresh", token)
        DispatchQueue.main.asyncAfter(deadline: .now() + 27) { finish(true) }
    }

    // MARK: Notifications

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        if let lotId = response.notification.request.content.userInfo["lotId"] as? String {
            DispatchQueue.main.async { WebViewController.shared.emit("focus", lotId) }
        }
        completionHandler()
    }
}

import ActivityKit
import Capacitor
import Foundation
import os
import UIKit
import UserNotifications

/// One line per Live Activity change, readable with Console.app or `log show --predicate 'subsystem == "io.github.idobelkin11.ironlog"'`.
/// No workout data beyond what the Lock Screen already shows.
let liveLog = Logger(subsystem: "io.github.idobelkin11.ironlog", category: "LiveActivity")
/// One line per reminder change (ids are dates and hours only).
let remindersLog = Logger(subsystem: "io.github.idobelkin11.ironlog", category: "Reminders")

/// The bridge between Iron Log's web app and iOS.
///
/// JavaScript stays the source of truth for the workout. It calls `liveSync` with the current workout state
/// (absolute timestamps, never a ticking value) whenever that state changes, and once at every launch.
/// `liveSync` is idempotent: it starts, updates or ends the single Live Activity so that it matches the state.
///
/// JS: `Capacitor.nativePromise('IronLog', '<method>', options)`.
@objc(IronLogPlugin)
public class IronLogPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "IronLogPlugin"
    public let jsName = "IronLog"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "liveSync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveBackup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readBackup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remindersStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remindersRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remindersSync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remindersClear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise)
    ]

    @objc override public func load() {
        Task { @MainActor in LiveActivityController.shared.watchExisting() }
        // Capacitor owns the notification-center delegate; this lets a reminder show while Iron Log is open too.
        bridge?.notificationRouter.localNotificationHandler = self
    }

    // MARK: Live Activity

    /// options: `{ state: LiveWorkoutState | null }`. `null` (or no state) ends every workout Live Activity.
    @objc func liveSync(_ call: CAPPluginCall) {
        let state: LiveWorkoutState?
        if let obj = call.options["state"] as? [String: Any] {
            guard let parsed = LiveWorkoutState(json: obj) else {
                call.reject("Invalid Live Activity state", "INVALID_STATE")
                return
            }
            state = parsed
        } else {
            state = nil   // null or missing: no workout
        }
        Task { @MainActor in
            let result = await LiveActivityController.shared.sync(state)
            call.resolve(result.dictionary)
        }
    }

    @objc func liveStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve(LiveActivityController.shared.status())
        }
    }

    // MARK: Data safety

    /// Keeps a copy of the latest export (the same JSON as "Export data") in the app's own files, outside WebKit storage.
    /// options: `{ json: string, week?: string }`. Never replaces a backup that has workouts with one that has none.
    /// `week` is the weekly file (Documents/iron-log-week.json); a problem with it never fails the backup.
    @objc func saveBackup(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), let data = json.data(using: .utf8), data.count <= 50_000_000 else {
            call.reject("Missing backup", "INVALID_BACKUP")
            return
        }
        guard let count = BackupFile.workoutCount(data) else {
            call.reject("Not an Iron Log export", "INVALID_BACKUP")
            return
        }
        do {
            var result = try BackupFile.write(data, workouts: count)
            if let week = call.getString("week") {
                result["weekSaved"] = WeekFile.write(week)
            }
            call.resolve(result)
        } catch {
            call.reject("Could not save the backup", "WRITE_FAILED", error)
        }
    }

    /// Resolves `{ json, savedAt, workouts }`, or `{}` when no backup exists.
    @objc func readBackup(_ call: CAPPluginCall) {
        call.resolve(BackupFile.read())
    }

    /// Shows the iOS share sheet for a text file (used by "Export data").
    /// options: `{ name: string, text: string }`. Resolves `{ completed: Bool }`.
    @objc func shareFile(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let text = call.getString("text"), let data = text.data(using: .utf8) else {
            call.reject("Missing file", "INVALID_FILE")
            return
        }
        let safeName = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(safeName.isEmpty ? "iron-log-export.json" : safeName)
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            call.reject("Could not prepare the file", "WRITE_FAILED", error)
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let host = self?.bridge?.viewController else {
                call.reject("No view to present from", "NO_VIEW")
                return
            }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.completionWithItemsHandler = { _, completed, _, error in
                if let error = error {
                    call.reject(error.localizedDescription, "SHARE_FAILED", error)
                } else {
                    call.resolve(["completed": completed])
                }
            }
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = host.view
                popover.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            host.present(sheet, animated: true)
        }
    }
}

// MARK: - Workout reminders (iOS local notifications)

/// The JavaScript side decides which reminders should exist (the same rules as the web reminders) and sends the whole list;
/// these methods make iOS hold exactly that list. Nothing leaves the phone, and nothing here needs a paid developer account.
extension IronLogPlugin: NotificationHandlerProtocol {
    /// `{ status: "granted" | "denied" | "notDetermined" | "provisional" | "ephemeral", granted: Bool }`
    @objc func remindersStatus(_ call: CAPPluginCall) {
        Reminders.status { call.resolve($0) }
    }

    /// Shows the iOS permission prompt the first time (later calls just report the current answer). Called from the switch's tap.
    @objc func remindersRequest(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, error in
            if let error { remindersLog.error("permission request failed: \(error.localizedDescription, privacy: .public)") }
            Reminders.status { call.resolve($0) }
        }
    }

    /// options: `{ items: [{ id: "YYYYMMDD-H", date: "YYYY-MM-DD", hour: 0…23, title, body }], clearDelivered?: Bool }`.
    /// Afterwards iOS holds exactly these reminders: others of ours are removed, and each id replaces itself, so nothing doubles.
    @objc func remindersSync(_ call: CAPPluginCall) {
        guard let raw = call.options["items"] as? [Any], let items = Reminders.parse(raw) else {
            call.reject("Invalid reminders", "INVALID_REMINDERS")
            return
        }
        Reminders.sync(items, clearDelivered: call.getBool("clearDelivered") ?? false) { call.resolve($0) }
    }

    /// Removes every Iron Log reminder, scheduled or already shown.
    @objc func remindersClear(_ call: CAPPluginCall) {
        Reminders.clear { call.resolve(["removed": $0]) }
    }

    /// Opens Iron Log's notification settings in the iOS Settings app.
    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else {
                call.resolve(["opened": false])
                return
            }
            UIApplication.shared.open(url) { call.resolve(["opened": $0]) }
        }
    }

    /// One short tap of the Taptic Engine for a moment in the UI: "select" (a stepper), "light" (a check), "medium" (a set done),
    /// "success" (a workout saved) or "warning". iOS skips it when System Haptics is off. Carries no data and changes nothing.
    @objc func haptic(_ call: CAPPluginCall) {
        let kind = call.getString("k") ?? "light"
        DispatchQueue.main.async {
            switch kind {
            case "select": UISelectionFeedbackGenerator().selectionChanged()
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve()
        }
    }

    // NotificationHandlerProtocol (through Capacitor's NotificationRouter)

    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        notification.request.identifier.hasPrefix(Reminders.prefix) ? [.banner, .list, .sound] : []
    }

    public func didReceive(response: UNNotificationResponse) {
        // A tap on a reminder just opens Iron Log, as on the web.
    }
}

struct ReminderItem {
    let id: String
    let year: Int, month: Int, day: Int, hour: Int
    let title: String
    let body: String
}

enum Reminders {
    static let prefix = "ironlog.rem."
    static let thread = "ironlog-reminder"
    static let maxItems = 32   // the app plans at most 21 (7 days × 3); iOS keeps up to 64 per app

    static func parse(_ raw: [Any]) -> [ReminderItem]? {
        guard raw.count <= maxItems else { return nil }
        var out: [ReminderItem] = []
        var seen = Set<String>()
        for entry in raw {
            guard let o = entry as? [String: Any],
                  let id = o["id"] as? String, id.range(of: "^[0-9]{8}-[0-9]{1,2}$", options: .regularExpression) != nil,
                  !seen.contains(id),
                  let date = o["date"] as? String, let hour = o["hour"] as? Int, (0...23).contains(hour),
                  let title = o["title"] as? String, !title.isEmpty, title.count <= 100,
                  let body = o["body"] as? String, !body.isEmpty, body.count <= 300 else { return nil }
            let p = date.split(separator: "-").compactMap { Int($0) }
            guard p.count == 3, (2000...2100).contains(p[0]), (1...12).contains(p[1]), (1...31).contains(p[2]),
                  id == String(format: "%04d%02d%02d-%d", p[0], p[1], p[2], hour) else { return nil }
            seen.insert(id)
            out.append(ReminderItem(id: id, year: p[0], month: p[1], day: p[2], hour: hour, title: title, body: body))
        }
        return out
    }

    static func status(_ done: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            let name: String
            switch settings.authorizationStatus {
            case .authorized: name = "granted"
            case .denied: name = "denied"
            case .provisional: name = "provisional"
            case .ephemeral: name = "ephemeral"
            case .notDetermined: name = "notDetermined"
            @unknown default: name = "denied"
            }
            done(["status": name, "granted": ["granted", "provisional", "ephemeral"].contains(name)])
        }
    }

    /// The trigger is a wall-clock time without a time zone: it fires at that hour in whatever zone the phone is in then.
    static func trigger(_ item: ReminderItem) -> UNCalendarNotificationTrigger {
        var when = DateComponents()
        when.year = item.year; when.month = item.month; when.day = item.day
        when.hour = item.hour; when.minute = 0; when.second = 0
        return UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
    }

    static func sync(_ items: [ReminderItem], clearDelivered: Bool, done: @escaping ([String: Any]) -> Void) {
        let center = UNUserNotificationCenter.current()
        status { st in
            guard st["granted"] as? Bool == true else {
                clear { removed in
                    remindersLog.log("sync skipped: notifications not allowed (\(st["status"] as? String ?? "-", privacy: .public)); removed=\(removed, privacy: .public)")
                    done(["scheduled": 0, "removed": removed, "failed": 0, "pending": [String](), "status": st["status"] ?? "denied"])
                }
                return
            }
            center.getPendingNotificationRequests { pending in
                let wanted = Set(items.map { prefix + $0.id })
                let stale = pending.map(\.identifier).filter { $0.hasPrefix(prefix) && !wanted.contains($0) }
                center.removePendingNotificationRequests(withIdentifiers: stale)
                if clearDelivered {
                    center.getDeliveredNotifications { shown in
                        center.removeDeliveredNotifications(withIdentifiers: shown.map(\.request.identifier).filter { $0.hasPrefix(prefix) })
                    }
                }
                let group = DispatchGroup()
                let lock = NSLock()
                var failed = 0, past = 0
                for item in items {
                    let when = Reminders.trigger(item)
                    guard when.nextTriggerDate() != nil else { past += 1; continue }   // already past: nothing to schedule
                    let content = UNMutableNotificationContent()
                    content.title = item.title
                    content.body = item.body
                    content.sound = .default
                    content.threadIdentifier = thread
                    content.interruptionLevel = .active
                    group.enter()
                    center.add(UNNotificationRequest(identifier: prefix + item.id, content: content, trigger: when)) { error in
                        if error != nil { lock.lock(); failed += 1; lock.unlock() }
                        group.leave()
                    }
                }
                group.notify(queue: .global()) {
                    center.getPendingNotificationRequests { after in
                        let ours = after.map(\.identifier).filter { $0.hasPrefix(prefix) }.map { String($0.dropFirst(prefix.count)) }.sorted()
                        remindersLog.log("sync wanted=\(items.count, privacy: .public) pending=\(ours.count, privacy: .public) removed=\(stale.count, privacy: .public) past=\(past, privacy: .public) failed=\(failed, privacy: .public) ids=\(ours.joined(separator: ","), privacy: .public)")
                        done(["scheduled": ours.count, "removed": stale.count, "failed": failed, "pending": ours, "status": "granted"])
                    }
                }
            }
        }
    }

    static func clear(_ done: @escaping (Int) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { pending in
            let ids = pending.map(\.identifier).filter { $0.hasPrefix(prefix) }
            center.removePendingNotificationRequests(withIdentifiers: ids)
            center.getDeliveredNotifications { shown in
                center.removeDeliveredNotifications(withIdentifiers: shown.map(\.request.identifier).filter { $0.hasPrefix(prefix) })
                remindersLog.log("cleared pending=\(ids.count, privacy: .public)")
                done(ids.count)
            }
        }
    }
}

// MARK: - Input

/// The workout state sent by JavaScript. Times are milliseconds since 1970 (JavaScript `Date.now()`).
struct LiveWorkoutState {
    let workoutId: String
    let content: WorkoutActivityAttributes.ContentState

    var isFinished: Bool { content.finishedAt != nil }

    init?(json o: [String: Any]) {
        func text(_ key: String, max: Int = 120) -> String? {
            guard let s = o[key] as? String else { return nil }
            return String(s.prefix(max))
        }
        func date(_ key: String) -> Date? {
            guard let n = o[key] as? NSNumber else { return nil }
            let ms = n.doubleValue
            guard ms.isFinite, ms > 946_684_800_000, ms < 4_102_444_800_000 else { return nil } // 2000…2100
            return Date(timeIntervalSince1970: ms / 1000)
        }
        let labels = o["labels"] as? [String: Any] ?? [:]
        func label(_ key: String, _ fallback: String) -> String {
            guard let s = labels[key] as? String, !s.isEmpty else { return fallback }
            return String(s.prefix(40))
        }
        guard let id = text("workoutId", max: 64), !id.isEmpty, let started = date("startedAt") else { return nil }
        let restEnd = date("restEnd")
        workoutId = id
        content = WorkoutActivityAttributes.ContentState(
            session: text("session") ?? "",
            exercise: text("exercise") ?? "",
            detail: text("detail") ?? "",
            startedAt: started,
            pausedAt: date("pausedAt"),
            restStart: restEnd == nil ? nil : date("restStart"),
            restEnd: restEnd,
            next: text("next"),
            finishedAt: date("finishedAt"),
            restLabel: label("rest", "Rest"),
            workoutLabel: label("workout", "Workout"),
            pausedLabel: label("paused", "Paused"),
            doneLabel: label("done", "Workout complete"),
            rtl: (o["rtl"] as? Bool) ?? false
        )
    }
}

// MARK: - Live Activity controller

struct LiveSyncResult {
    /// started · updated · ended · finished · none · expired · disabled · dismissedByUser · failed
    let action: String
    let activities: Int
    let enabled: Bool
    var error: String?

    var dictionary: [String: Any] {
        var d: [String: Any] = ["action": action, "activities": activities, "enabled": enabled]
        if let error = error { d["error"] = error }
        return d
    }
}

/// Owns the workout Live Activity. All calls run one after another on the main actor, so two quick updates
/// can never race and a second activity is never requested while the first is being set up.
@MainActor
final class LiveActivityController {
    static let shared = LiveActivityController()

    /// Apple ends a Live Activity after 8 hours. A workout older than that never gets (or keeps) one.
    static let maxAge: TimeInterval = 8 * 3600
    /// How long a finished workout stays on the Lock Screen.
    static let finishedLinger: TimeInterval = 5 * 60

    private var tail: Task<LiveSyncResult, Never>?
    private var watched = Set<String>()
    /// Activities this app ended itself; any other dismissal of a running activity was the user's swipe.
    private var endedByApp = Set<String>()
    private let dismissedKey = "ironlog.live.dismissedWorkouts"

    private init() {}

    /// Applies `state` after every earlier call has finished.
    func sync(_ state: LiveWorkoutState?) async -> LiveSyncResult {
        let previous = tail
        let task = Task { @MainActor () -> LiveSyncResult in
            _ = await previous?.value
            let result = await self.apply(state)
            self.logSync(state, result)
            return result
        }
        tail = task
        return await task.value
    }

    private func logSync(_ state: LiveWorkoutState?, _ result: LiveSyncResult) {
        let running = Activity<WorkoutActivityAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }.count
        let phase: String
        if let c = state?.content {
            phase = c.finishedAt != nil ? "finished" : c.pausedAt != nil ? "paused" : c.isResting(at: Date()) ? "resting" : "exercising"
        } else { phase = "none" }
        let restLeft = state?.content.restEnd.map { max(0, Int($0.timeIntervalSinceNow.rounded())) } ?? -1
        liveLog.log("sync action=\(result.action, privacy: .public) running=\(running, privacy: .public) enabled=\(result.enabled, privacy: .public) workout=\(state?.workoutId ?? "-", privacy: .public) phase=\(phase, privacy: .public) restLeft=\(restLeft, privacy: .public) exercise=\(state?.content.exercise ?? "-", privacy: .public) next=\(state?.content.next ?? "-", privacy: .public) error=\(result.error ?? "-", privacy: .public)")
    }

    func status() -> [String: Any] {
        let list = Activity<WorkoutActivityAttributes>.activities.map { activity -> [String: Any] in
            ["workoutId": activity.attributes.workoutId, "state": String(describing: activity.activityState)]
        }
        return ["enabled": ActivityAuthorizationInfo().areActivitiesEnabled, "activities": list]
    }

    /// After a relaunch: keep listening to activities that survived, so a swipe-away by the user is remembered.
    func watchExisting() {
        for activity in Activity<WorkoutActivityAttributes>.activities { watch(activity) }
    }

    /// Ends `activity` now (or with a final content and a later dismissal), remembering that the app did it.
    private func finish(_ activity: Activity<WorkoutActivityAttributes>, _ content: ActivityContent<WorkoutActivityAttributes.ContentState>? = nil,
                        policy: ActivityUIDismissalPolicy = .immediate) async {
        endedByApp.insert(activity.id)
        await activity.end(content, dismissalPolicy: policy)
    }

    private func apply(_ state: LiveWorkoutState?) async -> LiveSyncResult {
        let enabled = ActivityAuthorizationInfo().areActivitiesEnabled
        // Only running activities matter. An ended one (a finished workout's final card) is already on its way out
        // and is removed by iOS at its dismissal time.
        let live = Activity<WorkoutActivityAttributes>.activities.filter { $0.activityState == .active || $0.activityState == .stale }

        // No workout in the app: nothing may keep running.
        guard let state = state else {
            for activity in live { await finish(activity) }
            return LiveSyncResult(action: live.isEmpty ? "none" : "ended", activities: 0, enabled: enabled)
        }

        // Exactly one activity, for this workout; any other running one is left over and ends now.
        var current: Activity<WorkoutActivityAttributes>?
        for activity in live {
            if current == nil && activity.attributes.workoutId == state.workoutId {
                current = activity
            } else {
                await finish(activity)
            }
        }

        // Finished: show the final time briefly, then let the system remove it. Never start one for a finished workout.
        if state.isFinished {
            guard let activity = current else {
                return LiveSyncResult(action: "none", activities: 0, enabled: enabled)
            }
            let final = ActivityContent(state: state.content, staleDate: nil)
            await finish(activity, final, policy: .after(Date().addingTimeInterval(Self.finishedLinger)))
            return LiveSyncResult(action: "finished", activities: 0, enabled: enabled)
        }

        // Too old for a Live Activity (Apple's 8-hour limit): end, don't restart.
        if state.content.pausedAt == nil, Date().timeIntervalSince(state.content.startedAt) > Self.maxAge {
            if let activity = current { await finish(activity) }
            return LiveSyncResult(action: "expired", activities: 0, enabled: enabled)
        }

        // While resting, the rest end is when this content goes out of date: the widget then shows workout mode
        // even if the app is suspended and cannot send the update itself.
        let content = ActivityContent(state: state.content, staleDate: state.content.isResting(at: Date()) ? state.content.restEnd : nil)

        if let activity = current {
            await activity.update(content)
            return LiveSyncResult(action: "updated", activities: 1, enabled: enabled)
        }
        guard enabled else {
            return LiveSyncResult(action: "disabled", activities: 0, enabled: enabled)
        }
        if dismissedWorkouts().contains(state.workoutId) {
            return LiveSyncResult(action: "dismissedByUser", activities: 0, enabled: enabled)
        }
        do {
            let activity = try Activity.request(
                attributes: WorkoutActivityAttributes(workoutId: state.workoutId),
                content: content,
                pushType: nil
            )
            watch(activity)
            return LiveSyncResult(action: "started", activities: 1, enabled: enabled)
        } catch {
            return LiveSyncResult(action: "failed", activities: 0, enabled: enabled, error: error.localizedDescription)
        }
    }

    /// Remembers a workout whose activity the user swiped away, so it isn't brought back on the next sync.
    private func watch(_ activity: Activity<WorkoutActivityAttributes>) {
        guard !watched.contains(activity.id) else { return }
        watched.insert(activity.id)
        let workoutId = activity.attributes.workoutId
        let activityId = activity.id
        Task { @MainActor [weak self] in
            for await state in activity.activityStateUpdates {
                liveLog.log("activity workout=\(workoutId, privacy: .public) state=\(String(describing: state), privacy: .public)")
                guard state == .dismissed || state == .ended else { continue }
                if state == .dismissed, let self = self, !self.endedByApp.contains(activityId) {
                    self.rememberDismissed(workoutId)   // swiped away by the user while running
                }
                if state == .dismissed { break }
            }
            self?.watched.remove(activityId)
            self?.endedByApp.remove(activityId)
        }
    }

    private func dismissedWorkouts() -> [String] {
        UserDefaults.standard.stringArray(forKey: dismissedKey) ?? []
    }

    private func rememberDismissed(_ workoutId: String) {
        var list = dismissedWorkouts().filter { $0 != workoutId }
        list.append(workoutId)
        UserDefaults.standard.set(Array(list.suffix(10)), forKey: dismissedKey)
    }
}

// MARK: - Weekly file

/// `Documents/iron-log-week.json`: shown in Files under On My iPhone → Iron Log, so a Shortcut can attach it to an email.
/// The app itself sends nothing.
enum WeekFile {
    static func write(_ json: String) -> Bool {
        guard let data = json.data(using: .utf8), data.count <= 5_000_000,
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              obj["format"] as? String == "iron-log-week" else { return false }
        let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("iron-log-week.json")
        do {
            // Readable while the phone is locked, once it has been unlocked after a restart.
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        } catch {
            return false
        }
    }
}

// MARK: - Backup file

/// `Application Support/IronLog/auto-backup.json` (+ the previous copy as `auto-backup.prev.json`).
enum BackupFile {
    private static var folder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("IronLog", isDirectory: true)
    }
    private static var current: URL { folder.appendingPathComponent("auto-backup.json") }
    private static var previous: URL { folder.appendingPathComponent("auto-backup.prev.json") }

    /// Number of workouts in an Iron Log export, or nil if the data isn't one.
    static func workoutCount(_ data: Data) -> Int? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              obj["format"] as? String == "iron-log-export",
              let workouts = obj["workouts"] as? [Any] else { return nil }
        return workouts.count
    }

    static func write(_ data: Data, workouts: Int) throws -> [String: Any] {
        let fm = FileManager.default
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        if let old = try? Data(contentsOf: current), let oldCount = workoutCount(old) {
            // An empty export never replaces one with workouts (for example after WebKit storage was cleared).
            if workouts == 0 && oldCount > 0 {
                return ["saved": false, "reason": "wouldEmpty", "workouts": oldCount]
            }
            try? fm.removeItem(at: previous)
            try? fm.copyItem(at: current, to: previous)
        }
        try data.write(to: current, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return ["saved": true, "workouts": workouts, "savedAt": Date().timeIntervalSince1970 * 1000]
    }

    static func read() -> [String: Any] {
        guard let data = try? Data(contentsOf: current), let count = workoutCount(data),
              let json = String(data: data, encoding: .utf8) else { return [:] }
        let attrs = try? FileManager.default.attributesOfItem(atPath: current.path)
        let saved = (attrs?[.modificationDate] as? Date) ?? Date()
        return ["json": json, "workouts": count, "savedAt": saved.timeIntervalSince1970 * 1000]
    }
}

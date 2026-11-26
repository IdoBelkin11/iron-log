import ActivityKit
import Foundation

/// The data behind Iron Log's workout Live Activity.
///
/// The web app (JavaScript) owns the workout. It sends absolute timestamps only when something changes
/// (a set, a rest, an exercise); the system draws the ticking timers from these dates, so nothing has to
/// run every second and the display stays right while the app is suspended or the phone is locked.
///
/// Compiled into both the app target and the WorkoutActivity widget extension.
struct WorkoutActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// Session name, e.g. "Upper B" (in the app's language).
        var session: String
        /// Current exercise name.
        var exercise: String
        /// Secondary line, e.g. "Set 2 of 3 · Exercise 3 of 8".
        var detail: String
        /// Workout start. If the workout was ever paused this is shifted forward by the paused time,
        /// so `now − startedAt` is always the active workout time, exactly as the app shows it.
        var startedAt: Date
        /// Set while the workout is paused: the workout timer freezes at this moment.
        var pausedAt: Date?
        /// Rest window. Both are set while a rest countdown runs, nil otherwise.
        var restStart: Date?
        var restEnd: Date?
        /// "Next: …" line during rest, if any.
        var next: String?
        /// Set once the workout is finished: the workout timer freezes at this moment.
        var finishedAt: Date?
        /// Labels in the app's language.
        var restLabel: String
        var workoutLabel: String
        var pausedLabel: String
        var doneLabel: String
        /// True for Hebrew (right-to-left layout).
        var rtl: Bool
    }

    /// The app's workout id. One Live Activity per workout: used to avoid duplicates and to reconcile after a relaunch.
    var workoutId: String
}

extension WorkoutActivityAttributes.ContentState {
    /// True while a rest countdown is running at `date` (never while paused or finished).
    func isResting(at date: Date) -> Bool {
        guard let end = restEnd, pausedAt == nil, finishedAt == nil else { return false }
        return end > date
    }

    /// The moment the workout timer stands still at, if any (paused or finished).
    var frozenAt: Date? { finishedAt ?? pausedAt }

    /// Range for the count-up workout timer. The upper bound only has to lie far enough ahead.
    var workoutRange: ClosedRange<Date> { startedAt...startedAt.addingTimeInterval(24 * 3600) }

    /// Range for the rest countdown and its progress bar, or nil when not resting.
    var restRange: ClosedRange<Date>? {
        guard let end = restEnd else { return nil }
        let start = min(restStart ?? end, end)
        return start...end
    }
}

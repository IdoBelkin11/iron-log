import ActivityKit
import SwiftUI
import WidgetKit

/// Iron Log's colours (the same values as the web app's CSS variables).
private enum IL {
    static let accent = Color(red: 1.0, green: 0.420, blue: 0.208)    // --accent #ff6b35: exercising
    static let rest = Color(red: 0.204, green: 0.780, blue: 0.349)    // --ok #34c759: resting
    static let paused = Color(red: 1.0, green: 0.702, blue: 0.251)    // --warn #ffb340: paused
    static let text = Color(red: 0.957, green: 0.957, blue: 0.949)    // --text #f4f4f2
    static let muted = Color(red: 0.561, green: 0.561, blue: 0.588)   // --muted #8f8f96
    static let surface = Color(red: 0.078, green: 0.078, blue: 0.086) // --surface #141416
    static let track = Color.white.opacity(0.14)
}

/// What the activity shows at the moment it is drawn.
private enum Phase {
    case exercising, resting, paused, finished

    var color: Color {
        switch self {
        case .exercising: return IL.accent
        case .resting: return IL.rest
        case .paused: return IL.paused
        case .finished: return IL.rest
        }
    }

    var symbol: String {
        switch self {
        case .exercising: return "dumbbell.fill"
        case .resting: return "timer"
        case .paused: return "pause.fill"
        case .finished: return "checkmark"
        }
    }
}

private extension WorkoutActivityAttributes.ContentState {
    /// `stale` = the system passed the content's stale date (the rest end) without a new update from the app.
    func phase(stale: Bool, at date: Date = Date()) -> Phase {
        if finishedAt != nil { return .finished }
        if pausedAt != nil { return .paused }
        if !stale && isResting(at: date) { return .resting }
        return .exercising
    }

    func label(for phase: Phase) -> String {
        switch phase {
        case .exercising: return workoutLabel
        case .resting: return restLabel
        case .paused: return pausedLabel
        case .finished: return doneLabel
        }
    }
}

// MARK: - Timers (all drawn by the system from dates; nothing here runs every second)

/// Total workout time, counting up from the start. Frozen while paused and after the finish.
private struct WorkoutClock: View {
    let state: WorkoutActivityAttributes.ContentState

    var body: some View {
        if let frozen = state.frozenAt {
            Text(Self.clock(frozen.timeIntervalSince(state.startedAt)))
        } else {
            Text(state.startedAt, style: .timer)
        }
    }

    static func clock(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds.rounded(.down)))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

/// Rest time left, counting down to the absolute rest end and stopping at 0:00.
private struct RestClock: View {
    let range: ClosedRange<Date>

    var body: some View {
        Text(timerInterval: range, countsDown: true, showsHours: false)
    }
}

/// Rest progress: full when the rest starts, empty when it ends.
private struct RestBar: View {
    let range: ClosedRange<Date>

    var body: some View {
        ProgressView(timerInterval: range, countsDown: true) {
            EmptyView()
        } currentValueLabel: {
            EmptyView()
        }
        .progressViewStyle(.linear)
        .tint(IL.rest)
    }
}

// MARK: - Lock Screen (also StandBy, and the banner on iPhones without a Dynamic Island)

/// Kept within Apple's 160 pt Lock Screen height:
///   row 1  phase badge · session                      (resting: workout time; finished: badge only)
///   row 2  exercise                                   (finished: session, so "Workout complete" shows once, in the badge)
///   row 3  big timer (rest left, or workout time)     set / next
///   row 4  rest progress bar (resting only)
private struct LockScreenView: View {
    let state: WorkoutActivityAttributes.ContentState
    let stale: Bool

    var body: some View {
        let phase = state.phase(stale: stale)
        let resting = phase == .resting
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                PhaseBadge(phase: phase, text: state.label(for: phase))
                if phase != .finished {
                    Text(state.session)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(IL.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                if resting {
                    HStack(spacing: 4) {
                        Text(state.workoutLabel).foregroundStyle(IL.muted)
                        WorkoutClock(state: state).foregroundStyle(IL.text)
                    }
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .lineLimit(1)
                }
            }

            Text(state.title(for: phase))
                .font(.headline)
                .foregroundStyle(IL.text)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)

            HStack(alignment: .lastTextBaseline, spacing: 10) {
                Group {
                    if resting, let range = state.restRange {
                        RestClock(range: range)
                    } else {
                        WorkoutClock(state: state)
                    }
                }
                .font(.system(size: 36, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(phase.color)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                Spacer(minLength: 4)
                Text(resting ? (state.next ?? "") : (phase == .finished ? "" : state.detail))
                    .font(.caption)
                    .foregroundStyle(IL.muted)
                    .multilineTextAlignment(.trailing)
                    .lineLimit(2)
            }

            if resting, let range = state.restRange {
                RestBar(range: range)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .environment(\.layoutDirection, state.rtl ? .rightToLeft : .leftToRight)
    }
}

private struct PhaseBadge: View {
    let phase: Phase
    let text: String

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: phase.symbol).font(.caption2.weight(.bold))
            Text(text).font(.caption.weight(.semibold)).lineLimit(1)
        }
        .foregroundStyle(phase.color)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Capsule().fill(phase.color.opacity(0.16)))
    }
}

private extension WorkoutActivityAttributes.ContentState {
    /// The main line: the exercise; once finished, the session name. The app sends "Workout complete" as the exercise
    /// when it finishes, and the badge already says it, so it is not repeated.
    func title(for phase: Phase) -> String { phase == .finished && !session.isEmpty ? session : exercise }
}

// MARK: - Dynamic Island pieces

/// "Workout" / "Rest" / … with its symbol, in the phase colour.
private struct IslandPhaseLabel: View {
    let state: WorkoutActivityAttributes.ContentState
    let phase: Phase
    let edge: HorizontalEdge
    var body: some View {
        Label {
            Text(state.label(for: phase)).lineLimit(1)
        } icon: {
            Image(systemName: phase.symbol)
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(phase.color)
        .environment(\.layoutDirection, state.rtl ? .rightToLeft : .leftToRight)
        .frame(maxWidth: .infinity, alignment: edge == .leading ? .leading : .trailing)
        .padding(edge == .leading ? .leading : .trailing, 4)
    }
}

/// The workout time (frozen when paused or finished).
private struct IslandClock: View {
    let state: WorkoutActivityAttributes.ContentState
    let phase: Phase
    let edge: HorizontalEdge
    var body: some View {
        WorkoutClock(state: state)
            .font(.system(size: 17, weight: .semibold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(phase == .resting ? IL.text : phase.color)
            .multilineTextAlignment(edge == .leading ? .leading : .trailing)
            .frame(maxWidth: 80, alignment: edge == .leading ? .leading : .trailing)
            .padding(edge == .leading ? .leading : .trailing, 4)
    }
}

// MARK: - Live Activity

struct WorkoutLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: WorkoutActivityAttributes.self) { context in
            LockScreenView(state: context.state, stale: context.isStale)
                .activityBackgroundTint(IL.surface.opacity(0.94))
                .activitySystemActionForegroundColor(IL.text)
        } dynamicIsland: { context in
            let state = context.state
            let phase = state.phase(stale: context.isStale)
            return DynamicIsland {
                // The phase label goes on the reading side: left in English, right in Hebrew; the clock opposite.
                DynamicIslandExpandedRegion(.leading) {
                    if state.rtl { IslandClock(state: state, phase: phase, edge: .leading) } else { IslandPhaseLabel(state: state, phase: phase, edge: .leading) }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if state.rtl { IslandPhaseLabel(state: state, phase: phase, edge: .trailing) } else { IslandClock(state: state, phase: phase, edge: .trailing) }
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(state.title(for: phase))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(IL.text)
                        .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if phase == .resting, let range = state.restRange {
                        // Two rows only: the expanded island is short, and a third row was cut off in the simulator.
                        // "Rest" is already in the phase label above, so this row carries what comes next.
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(alignment: .lastTextBaseline) {
                                Text(state.next ?? state.restLabel)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(IL.muted)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                                Spacer(minLength: 8)
                                RestClock(range: range)
                                    .font(.system(size: 28, weight: .bold, design: .rounded))
                                    .monospacedDigit()
                                    .foregroundStyle(IL.rest)
                                    .multilineTextAlignment(.trailing)
                                    .lineLimit(1)
                            }
                            RestBar(range: range)
                        }
                        .padding(.horizontal, 4)
                        .environment(\.layoutDirection, state.rtl ? .rightToLeft : .leftToRight)
                    } else if !state.detail.isEmpty && phase != .finished {
                        Text(state.detail).font(.caption).foregroundStyle(IL.muted).lineLimit(1)
                    }
                }
            } compactLeading: {
                Image(systemName: phase.symbol)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(phase.color)
            } compactTrailing: {
                // Rest countdown first; otherwise the workout time. Fixed widths keep the island narrow
                // (a live timer otherwise reserves room for its widest value).
                if phase == .resting, let range = state.restRange {
                    RestClock(range: range)
                        .font(.system(size: 15, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(IL.rest)
                        .multilineTextAlignment(.trailing)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .frame(width: 44, alignment: .trailing)
                } else {
                    WorkoutClock(state: state)
                        .font(.system(size: 15, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(phase.color)
                        .multilineTextAlignment(.trailing)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .frame(width: 62, alignment: .trailing)
                }
            } minimal: {
                if phase == .resting, let range = state.restRange {
                    RestClock(range: range)
                        .font(.system(size: 12, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                        .foregroundStyle(IL.rest)
                        .multilineTextAlignment(.center)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .frame(width: 36)
                } else {
                    Image(systemName: phase.symbol)
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(phase.color)
                }
            }
            .keylineTint(phase.color)
        }
    }
}

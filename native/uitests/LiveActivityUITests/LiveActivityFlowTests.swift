import XCTest

/// Iron Log's Live Activity, end to end in the iOS Simulator.
///
/// - Drives the real, freshly installed app through its own workout UI (disposable simulator data; no real user data).
/// - Every step saves a screenshot and the texts SpringBoard exposes (Lock Screen / Dynamic Island).
/// - Navigation checks print `IRONLOG-CHECK PASS|FAIL …` and fail the test when a step cannot be done.
/// - What the Live Activity shows is judged from the screenshots and from the app's own log
///   (`log show --predicate 'subsystem == "io.github.idobelkin11.ironlog"'`), both kept by the workflow.
final class LiveActivityFlowTests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "io.github.idobelkin11.ironlog")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private var shotNo = 0
    private lazy var outDir: URL? = ProcessInfo.processInfo.environment["EVIDENCE_DIR"].map { URL(fileURLWithPath: $0) }

    /// Hebrew labels: the app's default language (public/index.html, T.he).
    enum L {
        static let obStart = "מתחילים", startEmpty = "להתחיל ריק"
        static let start = "התחלת אימון", trainAnyway = "להתאמן בכל זאת", resume = "חזרה לאימון"
        static let set1 = "סט 1", set2 = "סט 2", set3 = "סט 3", skip = "דילוג", plus15 = "+15 s", minus15 = "−15 s", next = "לתרגיל הבא"
        static let finish = "סיום", confirmFinish = "לסיים ולשמור", backHome = "חזרה למסך הבית"
        static let discard = "ביטול אימון", confirmDiscard = "לבטל"
        static let settings = "הגדרות", reminders = "תזכורות לאימון", remOnPrefix = "פועלת", remOffPrefix = "עד שלוש התראות"
        static let today = "היום", repsPlus = "חזרות +", repsMinus = "חזרות −", reps1 = "חזרות 1"
        // Live Activity labels the app sends
        static let liveRest = "מנוחה", liveWorkout = "אימון", liveDone = "האימון הושלם"
    }

    override func setUpWithError() throws {
        continueAfterFailure = true
    }

    // MARK: - The flow

    func testLiveActivityThroughAWorkout() throws {
        app.launch()

        // 1. First launch → start with an empty history (fresh simulator install) → Today
        tap(L.obStart, "first-run Start", timeout: 90)
        tap(L.startEmpty, "Start empty (confirmation)")
        sleep(2); shot("app-today")

        // 1. Start a real workout from Today
        startWorkout("1st workout")
        check("workout screen is open", waitFor(L.set1, 20))
        sleep(3); shot("app-workout")

        // 2 + 3. Live Activity on the Lock Screen while exercising
        lockScreen(); shot("lock-exercising")
        observe("Lock Screen shows the workout label '\(L.liveWorkout)'", sbContains(L.liveWorkout))
        unlockToApp()

        // 4. Dynamic Island while exercising (app in the background)
        goHome(); shot("island-compact-exercising")
        expandIsland("exercising")
        app.activate(); waitForeground()

        // 5. Rest: tick set 1
        tap(L.set1, "tick set 1 (rest starts)"); sleep(2); shot("app-rest")
        goHome(); shot("island-compact-resting")
        expandIsland("resting")
        lockScreen(); shot("lock-rest-a")
        observe("Lock Screen shows the rest label '\(L.liveRest)'", sbContains(L.liveRest))
        sleep(8); shot("lock-rest-b-8s-later")

        // 6. The rest runs out while the app is in the background (no update from the app: the stale date does it)
        unlockToHome()
        sleep(190)   // longest default rest is 180 s
        shot("island-compact-after-rest-end")
        lockScreen(); shot("lock-after-rest-end")
        observe("after the rest: Lock Screen shows '\(L.liveWorkout)' again", sbContains(L.liveWorkout))
        unlockToApp(); sleep(2); shot("app-after-rest-end")

        // 5 (cont.). ±15 s and skip on the next set
        tap(L.set2, "tick set 2 (second rest)"); sleep(2)
        lockScreen(); shot("lock-rest-2"); unlockToApp()
        tap(L.plus15, "+15 s"); sleep(2)
        lockScreen(); shot("lock-rest-2-plus15"); unlockToApp()
        tap(L.minus15, "−15 s"); sleep(2)
        tap(L.skip, "skip rest"); sleep(2)
        lockScreen(); shot("lock-after-skip"); unlockToApp()

        // 7. Next exercise
        tap(L.next, "next exercise"); sleep(2); shot("app-exercise-2")
        lockScreen(); shot("lock-exercise-2"); unlockToApp()
        goHome(); expandIsland("exercise-2"); app.activate(); waitForeground()

        // 7 (cont.). Exercise 2's last set: the rest names the next exercise
        tap(L.set1, "exercise 2: tick set 1"); tap(L.skip, "skip rest")
        tap(L.set2, "exercise 2: tick set 2"); tap(L.skip, "skip rest")
        tap(L.set3, "exercise 2: tick the last set"); sleep(2); shot("app-rest-before-exercise-3")
        lockScreen(); shot("lock-rest-next-exercise"); unlockToApp()
        goHome(); expandIsland("resting-next-exercise"); app.activate(); waitForeground()
        tap(L.skip, "skip rest"); sleep(1)

        // 8. Finish the workout
        tap(L.finish, "Finish"); tap(L.confirmFinish, "Finish and save"); sleep(3); shot("app-summary")
        lockScreen(); shot("lock-finished")
        observe("Lock Screen shows '\(L.liveDone)'", sbContains(L.liveDone))
        let doneCount = springboardTexts().reduce(0) { $0 + $1.components(separatedBy: L.liveDone).count - 1 }
        observe("'\(L.liveDone)' appears once on the finished card (seen \(doneCount)×)", doneCount == 1)
        unlockToApp()
        tap(L.backHome, "summary → Today"); sleep(2)
        goHome(); shot("island-after-finish")
        sleep(5 * 60 + 20)   // the final card stays 5 minutes, then iOS removes it
        lockScreen(); shot("lock-5min-after-finish")
        observe("final card gone after 5 minutes", !sbContains(L.liveDone))
        unlockToApp()

        // 9. Lifecycle: second workout, app killed mid-rest, relaunch (one card, not two), then discard
        startWorkout("2nd workout")
        tap(L.set1, "tick set 1 (2nd workout)"); sleep(2)
        app.terminate(); sleep(3)
        lockScreen(); shot("lock-app-killed-mid-rest"); unlockToHome()
        app.activate(); waitForeground(); sleep(6); shot("app-relaunched")
        lockScreen(); shot("lock-after-relaunch"); unlockToApp()
        if !waitFor(L.discard, 5) { tap(L.resume, "resume workout after relaunch") }
        tap(L.discard, "Discard workout"); tap(L.confirmDiscard, "confirm discard"); sleep(3)
        shot("app-after-discard")
        lockScreen(); shot("lock-after-discard")
        observe("no workout card after discard", !sbContains(L.liveRest) && !sbContains(L.liveDone))
        unlockToApp()
    }

    // MARK: - Workout screen: no page zoom (the real WKWebView)

    /// Runs last (alphabetical order), on the same install. On the workout screen a double tap and a pinch must not zoom the page
    /// (the "+" button keeps its on-screen frame) and every tap must count: a double tap on Reps "+" is two taps (+2), five quick
    /// taps are +5, five on "−" bring it back. For comparison it then pinches on Today, where the page may still zoom (observed,
    /// not required: it shows whether this web view zooms at all). Disposable simulator data; the workout is discarded.
    func testWorkoutScreenNoZoom() throws {
        app.launch(); waitForeground()
        if waitFor(L.discard, 3) == false && waitFor(L.resume, 3) { tap(L.resume, "resume an open workout") }
        if !waitFor(L.discard, 3) {
            tap(L.today, "Today", timeout: 60); sleep(1)
            startWorkout("no-zoom check")
        }
        check("workout screen is open", waitFor(L.set1, 20))
        let plus = app.webViews.buttons[L.repsPlus].firstMatch, minus = app.webViews.buttons[L.repsMinus].firstMatch
        let reps = app.webViews.textFields[L.reps1].firstMatch
        let found = plus.waitForExistence(timeout: 15) && minus.exists && reps.exists
        check("Reps −/+ and the set 1 reps field found", found)
        guard found else { dumpWebView("reps stepper"); return }
        func value() -> Int? { Int(((reps.value as? String) ?? "").trimmingCharacters(in: .whitespaces)) }
        func same(_ a: CGRect, _ b: CGRect) -> Bool { abs(a.width - b.width) < 1 && abs(a.height - b.height) < 1 && abs(a.midX - b.midX) < 2 && abs(a.midY - b.midY) < 2 }
        let v0 = value(), f0 = plus.frame
        check("reps value readable", v0 != nil, "value \(String(describing: reps.value))")
        guard let v0 else { return }
        shot("app-nozoom-before")

        plus.doubleTap(); sleep(1)
        check("double tap on + : no zoom (button frame unchanged)", same(plus.frame, f0), "\(f0) → \(plus.frame)")
        check("double tap on + = two taps (+2)", value() == v0 + 2, "\(v0) → \(String(describing: value()))")
        for _ in 0..<5 { plus.tap() }
        sleep(1)
        check("5 quick taps on + = +5", value() == v0 + 7, "\(v0) → \(String(describing: value()))")
        app.webViews.firstMatch.pinch(withScale: 2.5, velocity: 2); sleep(1)
        check("pinch on the workout screen: no zoom (button frame unchanged)", same(plus.frame, f0), "\(f0) → \(plus.frame)")
        shot("app-nozoom-after-pinch")
        for _ in 0..<7 { minus.tap() }
        sleep(1)
        check("7 quick taps on − = back to the start", value() == v0, "\(v0) → \(String(describing: value()))")

        tap(L.discard, "Discard workout"); tap(L.confirmDiscard, "confirm discard"); sleep(2)
        let todayTitle = app.webViews.buttons[L.start].firstMatch.exists ? app.webViews.buttons[L.start].firstMatch : app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", L.trainAnyway)).firstMatch
        if todayTitle.waitForExistence(timeout: 10) {
            let t0 = todayTitle.frame
            app.webViews.firstMatch.pinch(withScale: 2.5, velocity: 2); sleep(1)
            observe("for comparison, Today (no workout) still zooms with a pinch", !same(todayTitle.frame, t0))
            shot("app-today-after-pinch")
            app.webViews.firstMatch.pinch(withScale: 0.3, velocity: -2); sleep(1)
        }
    }

    // MARK: - Reminders (local notifications)

    /// Runs after the workout test (alphabetical order), on the same install. It taps the reminders *switch* itself (the
    /// web view exposes `<button role="switch" aria-label="תזכורות לאימון">` as an XCUIElement of type switch; the row's
    /// title text has the same words, so a plain label lookup is not enough): on (iOS asks once), relaunch (still on, no
    /// second prompt), off, on again. What iOS then holds is read from the app's log by the workflow.
    func testRemindersOnOffAndRelaunch() throws {
        app.launch()
        tap(L.settings, "Settings", timeout: 60); sleep(1)
        let sw = reminderSwitch()
        check("reminders switch found as a switch element", sw.waitForExistence(timeout: 15), sw.exists ? "" : "only these switches: \(switchLabels())")
        guard sw.exists else { dumpWebView("reminders switch"); return }
        check("starts off", isOn(sw) == false, "value \(String(describing: sw.value))")

        sw.tap()
        let allow = springboard.alerts.buttons["Allow"].firstMatch
        let asked = allow.waitForExistence(timeout: 15)
        check("iOS asked for notification permission, from the tap", asked)
        if asked { shot("permission-prompt"); allow.tap() }
        check("the switch is on", waitUntil { self.isOn(self.reminderSwitch()) == true }, "value \(String(describing: reminderSwitch().value))")
        check("note says reminders are on", noteStarts(L.remOnPrefix), webNote())
        shot("app-reminders-on")

        app.terminate(); sleep(2); app.launch(); sleep(8)
        tap(L.settings, "Settings after relaunch", timeout: 60); sleep(1)
        check("still on after a relaunch", waitUntil { self.isOn(self.reminderSwitch()) == true })
        check("note still says on", noteStarts(L.remOnPrefix), webNote())
        check("no second permission prompt", !springboard.alerts.firstMatch.waitForExistence(timeout: 3))
        shot("app-reminders-after-relaunch")

        reminderSwitch().tap()
        check("the switch is off", waitUntil { self.isOn(self.reminderSwitch()) == false })
        check("note says reminders are off", noteStarts(L.remOffPrefix), webNote())
        shot("app-reminders-off")

        reminderSwitch().tap()
        check("no prompt the second time", !springboard.alerts.firstMatch.waitForExistence(timeout: 3))
        check("the switch is on again", waitUntil { self.isOn(self.reminderSwitch()) == true })
        check("on again", noteStarts(L.remOnPrefix), webNote())
        shot("app-reminders-on-again")
    }

    /// The reminders switch: an element of type switch whose label is the row's title. Never the title text itself.
    private func reminderSwitch() -> XCUIElement {
        app.webViews.switches.matching(NSPredicate(format: "label == %@", L.reminders)).firstMatch
    }

    private func switchLabels() -> String {
        app.webViews.switches.allElementsBoundByIndex.map { "\($0.label)=\(String(describing: $0.value))" }.joined(separator: ", ")
    }

    /// aria-checked as XCUITest reports it: "1"/"0" (or a Bool/NSNumber on some versions); nil if unknown.
    private func isOn(_ e: XCUIElement) -> Bool? {
        guard e.exists else { return nil }
        switch e.value {
        case let s as String: return ["1", "true", "on"].contains(s.lowercased()) ? true : ["0", "false", "off"].contains(s.lowercased()) ? false : nil
        case let n as NSNumber: return n.boolValue
        default: return nil
        }
    }

    private func waitUntil(_ timeout: TimeInterval = 10, _ ok: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat { if ok() { return true }; sleep(1) } while Date() < deadline
        return ok()
    }

    private func webNote() -> String {
        app.webViews.staticTexts.allElementsBoundByIndex.map(\.label)
            .first { $0.hasPrefix(L.remOnPrefix) || $0.hasPrefix(L.remOffPrefix) || $0.contains("התראות") } ?? "(no reminder note found)"
    }

    private func noteStarts(_ prefix: String) -> Bool {
        let deadline = Date().addingTimeInterval(10)
        repeat {
            if app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch.exists { return true }
            sleep(1)
        } while Date() < deadline
        return false
    }

    // MARK: - App helpers

    /// A control in the web view by its accessible name. Buttons with aria-pressed (the set ticks) are exposed as
    /// toggles rather than buttons, so any element type with that exact label is accepted, buttons first.
    private func button(_ label: String) -> XCUIElement {
        let b = app.webViews.buttons[label].firstMatch
        if b.exists { return b }
        let any = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
        return any.exists ? any : b
    }

    private func waitFor(_ label: String, _ timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline { if button(label).exists { return true }; sleep(1) }
        return button(label).exists
    }

    private func startWorkout(_ name: String) {
        if waitFor(L.start, 15) { tap(L.start, "Start workout (\(name))"); return }
        let anyway = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", L.trainAnyway)).firstMatch
        tap(anyway, "Train anyway (\(name))")
    }

    @discardableResult
    private func tap(_ label: String, _ name: String, timeout: TimeInterval = 20) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        var element = button(label)
        while !element.exists && Date() < deadline { sleep(1); element = button(label) }
        return tap(element, name, timeout: 1)
    }

    @discardableResult
    private func tap(_ element: XCUIElement, _ name: String, timeout: TimeInterval = 20) -> Bool {
        let found = element.waitForExistence(timeout: timeout)
        check("tap: \(name)", found, found ? "" : "button not found")
        if !found { dumpWebView(name) }
        if found { element.tap(); sleep(1) }
        return found
    }

    /// What the web view exposes, for a step that could not find its control.
    private func dumpWebView(_ step: String) {
        let dump = app.webViews.firstMatch.debugDescription
        let lines = dump.split(separator: "\n").filter { $0.contains("label:") }.prefix(80)
        print("IRONLOG-DEBUG web view while looking for '\(step)':")
        lines.forEach { print("IRONLOG-DEBUG   \($0.trimmingCharacters(in: .whitespaces))") }
    }

    private func waitForeground() {
        check("Iron Log in the foreground", app.wait(for: .runningForeground, timeout: 20))
    }

    // MARK: - Device helpers

    private func pressSideButton() {
        let sel = NSSelectorFromString("pressLockButton")
        if XCUIDevice.shared.responds(to: sel) { XCUIDevice.shared.perform(sel) } else { check("side button available in this XCTest", false) }
    }

    /// Side button twice: the screen locks, then wakes on the Lock Screen (still locked).
    private func lockScreen() {
        pressSideButton(); sleep(2); pressSideButton(); sleep(3)
        for label in ["Allow", "Always Allow"] where springboard.buttons[label].exists {
            springboard.buttons[label].tap(); print("IRONLOG-NOTE tapped '\(label)' on the Live Activities prompt"); sleep(2)
        }
    }

    /// From the Lock Screen to the Home Screen (no passcode on the simulator).
    private func unlockToHome() {
        XCUIDevice.shared.press(.home); sleep(2)
        let bottom = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.99))
        bottom.press(forDuration: 0.05, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)))
        sleep(2)
    }

    private func unlockToApp() { unlockToHome(); app.activate(); waitForeground(); sleep(1) }

    private func goHome() { XCUIDevice.shared.press(.home); sleep(3) }

    /// Long-press the Dynamic Island to show the expanded presentation, then close it.
    private func expandIsland(_ name: String) {
        let width = springboard.windows.firstMatch.frame.width > 0 ? springboard.windows.firstMatch.frame.width : 402
        springboard.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: width / 2, dy: 30)).press(forDuration: 1.5)
        sleep(1); shot("island-expanded-\(name)")
        springboard.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 40, dy: 20)).tap()   // tap the status bar to close it
        sleep(2)
    }

    // MARK: - Evidence

    private func check(_ name: String, _ ok: Bool, _ detail: String = "") {
        print("IRONLOG-CHECK \(ok ? "PASS" : "FAIL") \(name)\(detail.isEmpty ? "" : " — \(detail)")")
        if !ok { XCTFail("\(name) \(detail)") }
    }

    /// Recorded, not asserted: whether SpringBoard exposes Live Activity texts to accessibility varies.
    private func observe(_ name: String, _ seen: Bool) {
        print("IRONLOG-OBSERVE \(seen ? "YES" : "NO") \(name)")
    }

    private func springboardTexts() -> [String] {
        let dump = springboard.debugDescription
        guard let re = try? NSRegularExpression(pattern: "label: '([^']*)'") else { return [] }
        var seen = Set<String>(), out = [String]()
        for m in re.matches(in: dump, range: NSRange(dump.startIndex..., in: dump)) {
            if let r = Range(m.range(at: 1), in: dump) { let s = String(dump[r]); if !s.isEmpty && seen.insert(s).inserted { out.append(s) } }
        }
        return out
    }

    private func sbContains(_ text: String) -> Bool { springboardTexts().contains { $0.contains(text) } }

    private func shot(_ name: String) {
        shotNo += 1
        let label = String(format: "%02d-%@", shotNo, name)
        let screenshot = XCUIScreen.main.screenshot()
        let image = XCTAttachment(screenshot: screenshot); image.name = label; image.lifetime = .keepAlways; add(image)
        let texts = springboardTexts()
        let text = XCTAttachment(string: texts.joined(separator: "\n")); text.name = label + "-springboard"; text.lifetime = .keepAlways; add(text)
        if let dir = outDir {
            try? screenshot.pngRepresentation.write(to: dir.appendingPathComponent(label + ".png"))
            try? texts.joined(separator: "\n").write(to: dir.appendingPathComponent(label + "-springboard.txt"), atomically: true, encoding: .utf8)
        }
        print("IRONLOG-SHOT \(label) | springboard: \(texts.prefix(30).joined(separator: " | "))")
    }
}

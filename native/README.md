# Iron Log for iPhone (Capacitor + Live Activity)

This folder turns the Iron Log web app (`../public`) into a real iPhone app and adds a **Live Activity**: while a workout
is open, the Lock Screen and the Dynamic Island show the exercise, the workout time, and a large rest countdown.

The website does not change. Netlify publishes only `public/`. On the website the new code does nothing, and the tests show
it gives the same screens and the same stored data as the live v9.4.

> **Status, honestly (27 Nov 2026):** all 39 tests pass. On GitHub Actions (macOS 26, Xcode 26.6) the app and the
> Live Activity extension **compile with no errors**. The app **installs and runs in the iOS Simulator**, and the web app's
> calls reach the Swift plugin there. A UI test drives a real workout in the iPhone 17 Pro simulator and the Live Activity
> works on the Lock Screen and in the Dynamic Island (see [Simulator end-to-end](#simulator-end-to-end)). It has **not** been
> installed on an iPhone yet, and the Live Activity has **not** been seen on a real device. That needs TestFlight ([Step 2](#step-2-put-it-on-your-iphone-with-testflight-needs-the-apple-developer-program))
> or a Mac.

Hebrew guide for using the app: [GUIDE.he.md](GUIDE.he.md).

---

## What it does

| In the app | On the Lock Screen / Dynamic Island |
| --- | --- |
| Start a workout | Session name, first exercise, workout time counting up |
| Tick a set (rest starts) | Big green rest countdown, progress bar, "Next: …" |
| Rest +15 s / −15 s | The countdown moves by exactly 15 s |
| Skip rest | Back to workout mode at once |
| Rest runs out | Stops at 0:00 and returns to workout mode, even if the app is asleep (iOS redraws it at the rest end) |
| Change exercise | New name, "Set k of n · Exercise i of N" |
| Finish | "Workout complete" badge, the session name and the final time (frozen); disappears after 5 minutes |
| Discard | Disappears at once |
| App closed and reopened | Same workout: same card, not a second one. Old or orphaned cards are removed |
| Workout open for more than 8 h | Card ends (Apple's limit). The workout itself stays in the app |
| You swipe the card away | It stays away for that workout; the next workout gets a new one |
| Hebrew / English | Labels in the app's language; Hebrew is right to left |

Colours: orange while exercising, green while resting, amber when paused.

**Why the timers never drift.** The app sends dates, not seconds: the workout start time and the exact moment the rest ends.
These are the same values the in-app clock uses. iOS draws the countdown itself from those dates. The app sends an
update only when something changes, such as a set ticked or ±15 s, and never once a second.

```
public/index.html  (workout logic + data, unchanged)
   │  liveSync(state)  — only when something changes
   ▼
IronLogPlugin.swift  (Capacitor plugin: ActivityKit request / update / end, one activity per workout)
   ▼
WorkoutActivity extension  (SwiftUI: Lock Screen card + Dynamic Island, timers drawn by iOS from dates)
```

---

## Moving your workouts into the iPhone app (one time)

iOS keeps the iPhone app's storage separate from Safari and from the Home Screen web app, so your history has to be moved
once:

1. In the **Home Screen web app**, finish any open workout (an open workout is not part of an export).
2. In the Home Screen web app, go to **Settings → Export data → Download → Save to Files**.
3. Open the **iPhone app**. The first screen explains where your history is. Tap **Restore from a backup file** and pick the file.
4. A **check screen** appears before anything is written. It shows:
   - how many workouts are new, already here, deleted here, or not valid;
   - whether your settings will come along;
   - what is never in a backup: an open workout, the contents of Recently deleted, and reminders.

   Tap **Import N workouts**, or **Cancel** (Cancel changes nothing).

Safety rules (each one is covered by a test):

- The file is checked first. A file that is not an Iron Log export, or one from a newer version, changes nothing.
- A workout already in the app is never replaced. Deleted workouts stay deleted, and a repeated workout is counted once.
- **Importing the same file twice adds nothing.** The check screen says so, and there is no Import button.
- Settings, program position, weekly tracker, machine steps, notes, body weight and preferences are taken from the backup
  only when the app has no workouts yet. The language always stays as you set it in the app.
- Starting with an empty history needs a separate **Start empty** confirmation. The app never starts empty silently.

After the move, train in one app only, because the two do not sync. The iPhone app also keeps a backup copy in its own files
(`Application Support/IronLog/auto-backup.json` plus the previous copy). If its storage is ever cleared, the first screen
offers that copy, through the same check screen. An empty history never overwrites a saved copy.

---

## Building and installing

Xcode only runs on a Mac. From Windows, the route is GitHub Actions, which provides Mac machines in the cloud.

### Step 1: the first real build (free, no Apple account)

The workflow `.github/workflows/ios-app.yml` runs automatically when the branch **`ios-live-activity`** is pushed to GitHub.
It needs no secrets.

1. **tests** (Ubuntu): all 39 tests.
2. **build** (`macos-26`, Xcode 26): this job
   - compiles the app and the Live Activity extension for the iOS Simulator, unsigned;
   - checks that the extension is embedded and that Live Activities are switched on in the app's settings file;
   - installs the app on a simulator, launches it, and takes a screenshot;
   - fails unless calls from the web app (`liveSync`, `readBackup`) reach the IronLog plugin in Swift.
3. Under **Artifacts** on the run page, download **ios-simulator-build**. It contains `build.log`, `xcode.txt`,
   `first-launch.png` and `app-console.log`.

If the build fails, the first `error:` line in `build.log` says what to fix.

GitHub can start the workflow by hand (Actions → iOS app → Run workflow) only after this file is on the default branch, which
is why the branch push starts it.

Netlify may create a separate **branch preview** for the pushed branch (for example `ios-live-activity--ironn-logg.netlify.app`)
if branch deploys are on. The production site `ironn-logg.netlify.app` changes only when `production` changes.

### Step 2: put it on your iPhone with TestFlight (needs the Apple Developer Program)

What you need: the **Apple Developer Program** (99 USD a year) and the **TestFlight** app on your iPhone. You don't need a Mac.

1. **Enroll** as an individual at developer.apple.com/programs.
2. **Register two App IDs** at developer.apple.com → Certificates, IDs & Profiles → Identifiers → + → App IDs → App:
   - `io.github.idobelkin11.ironlog` (the app)
   - `io.github.idobelkin11.ironlog.WorkoutActivity` (the Live Activity extension)

   No capabilities need to be ticked, because Live Activities need no entitlement.
3. **Create the app record** at appstoreconnect.apple.com → Apps → + → New App. Choose iOS, a unique name (for example
   "Iron Log Ido"; the Home Screen name stays "Iron Log"), the first bundle ID, and any SKU. It is used for TestFlight only
   and is never published.
4. **Create an API key** at App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → +.
   Give it the role **Admin**. With a Developer or App Manager key, Xcode's cloud signing for distribution
   fails with "Cloud signing permission error". Download the `.p8` file
   (you can download it only once), and note the **Key ID** and the **Issuer ID**.
5. **Find your Team ID** at developer.apple.com → Account → Membership details.
6. **Add four GitHub secrets** at repository → Settings → Secrets and variables → Actions → New repository secret:

   | Secret | Value |
   | --- | --- |
   | `APPLE_TEAM_ID` | Team ID |
   | `ASC_KEY_ID` | Key ID |
   | `ASC_ISSUER_ID` | Issuer ID |
   | `ASC_KEY_P8_BASE64` | the `.p8` file in Base64. In Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Downloads\AuthKey_XXXXXXXXXX.p8")) \| Set-Clipboard` |

   The secrets are used only by the TestFlight job. The workflow deletes the key file at the end of every run.
7. **Turn on uploads**: repository → Settings → Secrets and variables → Actions → **Variables** → New variable
   `IOS_TESTFLIGHT` = `true`. Push again, or run the workflow by hand with the TestFlight box ticked.
   If the first upload fails at "Upload to TestFlight" with a sign-in error, the archive and signing worked, and only the
   upload step needs to change to `xcrun altool --upload-app` with the same API key. Older Xcode versions did not use the
   API key for `destination: upload`.
8. **Install**: 5–30 minutes later the build appears in App Store Connect → TestFlight. Under **Internal Testing**,
   create a group, add yourself, and add the build. Then on the iPhone, open TestFlight → Iron Log → Install.
   TestFlight builds expire after 90 days, so install a newer build before then.

### Alternative: with a Mac and a free Apple ID

```
cd native
npm ci
npx cap sync ios
open ios/App/App.xcodeproj
```

In Xcode, open **Signing & Capabilities** and set a Team for **both** targets (App and WorkoutActivity). Then:

1. On the iPhone, turn on Developer Mode in Settings → Privacy & Security.
2. Connect the iPhone and choose it as the run destination.
3. Press Run.

Limits of free signing:

- The app stops opening after **7 days** and must be run from Xcode again.
- There is no TestFlight.
- You can sign only a few apps at a time.

Live Activities work with free signing.

### After changing the web app

Web changes reach the website through Netlify as before. The iPhone app carries its own copy of `public/`, so it needs a new
build: push again (Step 1 and 2), or run `npx cap sync ios` and press Run on a Mac.

### On the iPhone: turn Live Activities on

Live Activities are on by default. If the card never appears, check **iPhone Settings → Iron Log → Live Activities**. The
app's own Settings screen shows whether they are on.

---

## Workout reminders (local notifications)

The iPhone app has the same reminders as the web app, scheduled on the phone by iOS. There's no server and no push, so they
work with free signing and with the app closed.

- **When:** 18:00, 19:00 and 20:00 on training days, in the phone's own time zone.
- **Which days:** a day counts only when the app's scheduler (`pushSchedule`, unchanged) recommends a session on it, no workout
  has been saved that day, and the weekly target isn't reached. Once a day has become "no" (for example, a workout was saved),
  it stays off until midnight, as the reminder service keeps it.
- **Text:** the reminder service's own line for that date and hour (`netlify/lib/push-core.mjs`), in the app's language.
- **How it's kept up to date:** the app plans the next 7 days (at most 21 notifications) and replaces the whole set
  whenever anything that could change it changes: a workout saved or deleted, a new day, the language, the app opening.
  Each notification has a fixed ID (date + hour), and anything no longer planned is removed, so nothing doubles.
- **Permission:** iOS asks the first time you switch reminders on, not at launch. If notifications are refused or later
  turned off in iPhone Settings, the switch goes off and Settings explains how to turn them on, with a button that opens
  Iron Log's notification settings.
- **Storage:** the on/off choice is kept in the app (`ironlog.rem.native`) and survives restarts. It isn't part of backups,
  like the web reminder.
- **Code:**
  - JavaScript: `nremPlan` / `nremSync` / `nremEnable` / `nremDisable` / `nremBoot` / `nremRow` in `public/index.html`. They
    run only inside the app; the website's reminders are unchanged.
  - Swift: `remindersStatus` / `remindersRequest` / `remindersSync` / `remindersClear` / `openSettings` in `IronLogPlugin.swift`.
  - No new dependency.

## Technical facts

| | |
| --- | --- |
| Bundle IDs | `io.github.idobelkin11.ironlog`, extension `io.github.idobelkin11.ironlog.WorkoutActivity` (must be the app's ID + `.WorkoutActivity`) |
| Minimum iOS | 17.0 (both targets). Dynamic Island: iPhone 14 Pro and later; other iPhones show the Lock Screen card |
| Capacitor | 8.6.3 (`@capacitor/cli`, `core`, `ios`), Swift Package Manager, no CocoaPods |
| Xcode | 26 or newer. Capacitor 8 requires it, and App Store Connect has accepted only Xcode 26 / iOS 26 SDK builds since April 28, 2026. CI uses the `macos-26` runner |
| Node | 22 (CI); 20 or newer works locally |
| Entitlements | none: no App Group, no push, no iCloud |
| Info.plist | `NSSupportsLiveActivities = true`, `ITSAppUsesNonExemptEncryption = false` (no export-compliance question per build) |
| Signing | automatic. CI signs through the App Store Connect API key; a Mac signs through Xcode |
| Secrets | none for tests and the simulator build; four for TestFlight (table above) |
| Generated, not committed | `node_modules/`, `ios/App/App/public` (made by `npx cap sync ios`) |

TestFlight readiness: the project has an icon, a launch screen, a shared scheme, version numbers, an export-compliance key
and no entitlements to provision. The build number is set from the workflow run number. What is still missing: the Apple
account and the four secrets, and a first successful compile.

### Folder structure

```
native/
  package.json, package-lock.json   dev tools only (Capacitor CLI, test tools); nothing from npm ships in the app
  capacitor.config.json             app ID, app name, webDir ../public
  scripts/setup-ios.mjs             sets up the Xcode project (extension target, SceneDelegate, plists…); --check verifies
  tests/                            project checks, Swift syntax, workflow checks, bridge tests in Chrome
  ios/App/App.xcodeproj             targets "App" and "WorkoutActivity", shared scheme "App"
  ios/App/App/                      SceneDelegate → MainViewController (registers the plugin), IronLogPlugin.swift, Info.plist, icon
  ios/App/Shared/                   WorkoutActivityAttributes.swift (in both targets)
  ios/App/WorkoutActivity/          WorkoutActivityBundle.swift, WorkoutLiveActivity.swift (the card and the Dynamic Island)
  ios/App/CapApp-SPM/               Capacitor through Swift Package Manager
.github/workflows/ios-app.yml       tests → simulator build + launch → optional TestFlight upload
```

---

## Tests

```
cd native
npm ci
npm test        # 39 tests; needs Chrome (set CHROME_PATH if it isn't found)
```

| Level | Status | How |
| --- | --- | --- |
| Static checks (project, plists, workflow, Swift syntax, JS↔Swift contract) | **passed** | `ios-project.test.mjs` (14) |
| Web app + bridge in a real browser, with a simulated native plugin | **passed** | `live-activity.e2e.test.mjs` (16) |
| Workout reminders: what the app asks iOS to hold, permission, on/off, relaunch, time zones (simulated notification center) | **passed** | `reminders.e2e.test.mjs` (9) |
| Swift compile (types, iOS SDK) | **passed** (Xcode 26.6, all 7 Iron Log Swift files, no errors) | `build` job in GitHub Actions |
| Simulator build, install and launch, JS → Swift bridge | **passed** | `build` job in GitHub Actions |
| Live Activity end to end in the simulator (real workout through the app's UI) | **passed** | `uitests/` (XCUITest), `build` job |
| Installed on an iPhone | **not done** | TestFlight or Xcode |
| Live Activity / Dynamic Island on a real device | **not verified** | checklist below |

The browser tests cover these areas.

- **Live Activity lifecycle:** start, rest with an absolute end time, ±15 s, skip, rest end, exercise change, pause/resume
  (simulated), finish and discard.
- **Reliability:** relaunch reconciliation, no duplicate activities, no per-second updates, and the 8-hour limit.
- **Migration:** first launch, import check screen, Cancel, duplicate re-import, invalid and newer files, and the settings
  rule.
- **Other native features:** backup copy, share sheet, and Hebrew/English with right to left.
- **Website parity:** the website and its restore give the same screens and the same stored data as v9.4.

### Simulator end-to-end

`uitests/` holds an XCUITest, generated on CI with XcodeGen. It installs the app fresh on an iPhone 17 Pro simulator, so
it uses throwaway data, and drives a real workout through the app's own buttons:

1. start a workout;
2. lock the screen;
3. tick a set and let the rest run out while the app is in the background;
4. tick another set, then +15 s, −15 s and skip;
5. go to the next exercise and finish its sets;
6. finish the workout and wait 5 minutes;
7. start a second workout, force-quit the app during a rest, relaunch it, then discard the workout.

The test saves a screenshot at every step. The app logs one line per Live Activity change (`log show --predicate
'subsystem == "io.github.idobelkin11.ironlog"'`), and the workflow prints that log.

It cannot cover:
- the **minimal** Dynamic Island, which iOS shows only when two apps have Live Activities at once;
- real-device behaviour: redraw timing when the phone is asleep for a long time, Always On display, and battery.

### Checklist on the iPhone (first build)

- [ ] Start a workout and lock the phone: the card shows the exercise and the time counting up.
- [ ] Tick a set: a green countdown with a bar. Press −15 / +15 in the app, then lock: the countdown has moved.
- [ ] Let a rest run out while locked: it stops at 0:00 and goes back to workout mode. iOS may take a moment to redraw.
- [ ] Switch to another app (iPhone 14 Pro or later): the Dynamic Island shows the countdown. Long-press for the full view.
- [ ] Force-quit the app mid-rest and reopen it: still one card, with the same rest end.
- [ ] Finish: the final time stays for a moment, then the card disappears. Discard: the card disappears at once.
- [ ] Switch the language to Hebrew: the card reads right to left.
- [ ] Turn Live Activities off in iPhone Settings: the app says so, and nothing breaks.
- [ ] Move your data: the check screen counts are right. Import the same file again: it shows "Nothing new".

## Known limits

- **No pause button in Iron Log.** The card already follows a pause if a workout ever has one (tested); adding the button
  would be a separate change.
- **No buttons on the card** (Skip, ±15). They would need a second copy of the workout logic in Swift, while the real logic
  lives in the web view, which iOS may suspend. Tapping the card opens the app.
- **Rest end while the app is asleep:** iOS redraws at the rest end, not always to the second. There is no rest-over
  sound or notification in the background; that would need notification permission and is a separate decision.
- **Reminders** cover the next 7 days from the last time the app was opened, the same window the web reminders use. If the app
  isn't opened for a week, they stop until it is.

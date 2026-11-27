/* Static checks of the iOS project (no Mac needed). They prove structure and syntax, not that Xcode can compile it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { parse } from '@bacons/xcode/json';
import { IOS, NATIVE_DIR, PUBLIC, REPO, swiftStateContract } from './helpers.mjs';

const require = createRequire(import.meta.url);
const pbx = parse(readFileSync(join(IOS, 'App.xcodeproj', 'project.pbxproj'), 'utf8'));
const O = pbx.objects;
const targets = Object.fromEntries(O[pbx.rootObject].targets.map((k) => [O[k].name, { id: k, ...O[k] }]));
const configs = (t) => O[t.buildConfigurationList].buildConfigurations.map((c) => O[c]);
const sourcesOf = (t) => O[t.buildPhases.find((p) => O[p].isa === 'PBXSourcesBuildPhase')].files.map((f) => O[O[f].fileRef].path).sort();

test('setup script check passes (project already set up, idempotent)', () => {
  const out = execFileSync(process.execPath, [join(NATIVE_DIR, 'scripts', 'setup-ios.mjs'), '--check'], { encoding: 'utf8' });
  assert.match(out, /iOS project OK/);
});

test('two targets: the app and the WorkoutActivity widget extension', () => {
  assert.deepEqual(Object.keys(targets).sort(), ['App', 'WorkoutActivity']);
  assert.equal(targets.App.productType, 'com.apple.product-type.application');
  assert.equal(targets.WorkoutActivity.productType, 'com.apple.product-type.app-extension');
});

test('each target compiles the right Swift files; the shared model is in both', () => {
  assert.deepEqual(sourcesOf(targets.App), ['AppDelegate.swift', 'IronLogPlugin.swift', 'MainViewController.swift', 'SceneDelegate.swift', 'WorkoutActivityAttributes.swift']);
  assert.deepEqual(sourcesOf(targets.WorkoutActivity), ['WorkoutActivityAttributes.swift', 'WorkoutActivityBundle.swift', 'WorkoutLiveActivity.swift']);
});

test('the app depends on and embeds the extension (PlugIns folder)', () => {
  const dep = targets.App.dependencies.map((d) => O[d]);
  assert.equal(dep.length, 1); assert.equal(dep[0].target, targets.WorkoutActivity.id);
  const embed = targets.App.buildPhases.map((p) => O[p]).find((p) => p.isa === 'PBXCopyFilesBuildPhase');
  assert.ok(embed, 'embed phase'); assert.equal(Number(embed.dstSubfolderSpec), 13);
  assert.deepEqual(embed.files.map((f) => O[O[f].fileRef].path), ['WorkoutActivity.appex']);
});

test('iOS 17.0 minimum everywhere; the extension id follows the app id; same version numbers', () => {
  const all = [...O[O[pbx.rootObject].buildConfigurationList].buildConfigurations.map((c) => O[c]), ...configs(targets.App), ...configs(targets.WorkoutActivity)];
  for (const c of all) assert.equal(c.buildSettings.IPHONEOS_DEPLOYMENT_TARGET, '17.0', c.name);
  const app = configs(targets.App)[0].buildSettings; const ext = configs(targets.WorkoutActivity)[0].buildSettings;
  assert.equal(ext.PRODUCT_BUNDLE_IDENTIFIER, app.PRODUCT_BUNDLE_IDENTIFIER + '.WorkoutActivity');
  assert.equal(String(ext.MARKETING_VERSION), String(app.MARKETING_VERSION));
  assert.equal(String(ext.CURRENT_PROJECT_VERSION), String(app.CURRENT_PROJECT_VERSION));
  assert.equal(ext.SKIP_INSTALL, 'YES'); assert.equal(ext.INFOPLIST_FILE, 'WorkoutActivity/Info.plist');
  const cap = JSON.parse(readFileSync(join(NATIVE_DIR, 'capacitor.config.json'), 'utf8'));
  assert.equal(app.PRODUCT_BUNDLE_IDENTIFIER, cap.appId);
  assert.equal(cap.webDir, '../public', 'the iPhone app bundles the same web app the site serves');
});

test('Info.plists: Live Activities on in the app; the extension is a WidgetKit extension; no entitlements needed', () => {
  const app = readFileSync(join(IOS, 'App', 'Info.plist'), 'utf8');
  assert.match(app, /<key>NSSupportsLiveActivities<\/key>\s*<true\/>/);
  const ext = readFileSync(join(IOS, 'WorkoutActivity', 'Info.plist'), 'utf8');
  assert.match(ext, /<key>NSExtensionPointIdentifier<\/key>\s*<string>com\.apple\.widgetkit-extension<\/string>/);
  assert.match(ext, /<key>CFBundlePackageType<\/key>\s*<string>XPC!<\/string>/);
  for (const c of [...configs(targets.App), ...configs(targets.WorkoutActivity)]) assert.equal(c.buildSettings.CODE_SIGN_ENTITLEMENTS, undefined);
});

test('Main.storyboard uses MainViewController, which registers the plugin', () => {
  assert.match(readFileSync(join(IOS, 'App', 'Base.lproj', 'Main.storyboard'), 'utf8'), /customClass="MainViewController" customModule="App"/);
  assert.match(readFileSync(join(IOS, 'App', 'MainViewController.swift'), 'utf8'), /registerPluginInstance\(IronLogPlugin\(\)\)/);
});

test('SceneDelegate creates MainViewController (Capacitor 8 builds the window in code, so the storyboard alone is not enough)', () => {
  const sd = readFileSync(join(IOS, 'App', 'SceneDelegate.swift'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.match(sd, /rootViewController\s*=\s*MainViewController\(\)/);
  assert.doesNotMatch(sd, /=\s*CAPBridgeViewController\(\)/, 'a plain CAPBridgeViewController would never register the IronLog plugin');
});

test('Live Activity layout respects Apple limits: Lock Screen fixed rows within 160 pt, short compact timers', () => {
  const v = readFileSync(join(IOS, 'WorkoutActivity', 'WorkoutLiveActivity.swift'), 'utf8');
  assert.match(v, /activityBackgroundTint/); assert.match(v, /keylineTint/);
  assert.match(v, /compactTrailing/); assert.match(v, /minimal/);
  assert.match(v, /Text\(timerInterval:[^)]*countsDown: true/, 'rest counts down from timestamps, not from app updates');
  assert.match(v, /ProgressView\(timerInterval:/, 'rest bar moves on its own');
  assert.match(v, /isStale/, 'a rest that ended while the app was asleep is not shown as running');
  assert.match(v, /layoutDirection/, 'Hebrew lays out right-to-left');
  assert.match(v, /title\(for: phase\)/, 'Lock Screen and island use one title rule');
  assert.match(v, /phase == \.finished && !session\.isEmpty \? session : exercise/, 'finished card: "Workout complete" only in the badge, the session as title');
  assert.match(v, /if phase != \.finished \{\s*Text\(state\.session\)/, 'finished card does not repeat the session in the badge row');
  const sizes = [...v.matchAll(/\.system\(size:\s*(\d+)/g)].map((m) => +m[1]);
  assert.ok(Math.max(...sizes) <= 40, 'no font taller than the Lock Screen allows');
});

test('every Swift file parses (tree-sitter Swift grammar: syntax only, not types)', async () => {
  const Parser = require('web-tree-sitter');
  await Parser.init();
  const lang = await Parser.Language.load(require.resolve('tree-sitter-wasms/out/tree-sitter-swift.wasm'));
  const parser = new Parser(); parser.setLanguage(lang);
  const files = [];
  const walkDir = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (f === 'public' || f === 'node_modules') continue; if (statSync(p).isDirectory()) walkDir(p); else if (p.endsWith('.swift')) files.push(p); } };
  walkDir(IOS);
  assert.ok(files.length >= 5);
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8'); const tree = parser.parse(src);
    const visit = (n) => { const missing = typeof n.isMissing === 'function' ? n.isMissing() : n.isMissing; if (n.type === 'ERROR' || missing) bad.push(`${f}:${n.startPosition.row + 1}`); n.children.forEach(visit); };
    visit(tree.rootNode);
  }
  assert.deepEqual(bad, []);
});

test('JS ↔ Swift contract: every method the web app calls exists in the plugin, under the right name', () => {
  const html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  const called = new Set([...html.matchAll(/nativeCall\('([a-zA-Z]+)'/g)].map((m) => m[1]));
  const c = swiftStateContract();
  assert.equal(c.jsName, 'IronLog');
  assert.match(html, /nativePromise\('IronLog', method/);
  assert.ok(called.size >= 4, [...called].join());
  for (const m of called) assert.ok(c.methods.has(m), `plugin lacks ${m}`);
});

test('JS ↔ Swift contract: the shared model has every field the widget draws', () => {
  const model = readFileSync(join(IOS, 'Shared', 'WorkoutActivityAttributes.swift'), 'utf8');
  const fields = [...model.matchAll(/^\s+var ([a-zA-Z]+): /gm)].map((m) => m[1]);
  for (const f of ['session', 'exercise', 'detail', 'startedAt', 'pausedAt', 'restStart', 'restEnd', 'next', 'finishedAt', 'restLabel', 'workoutLabel', 'pausedLabel', 'doneLabel', 'rtl', 'workoutId']) assert.ok(fields.includes(f), f);
  const widget = readFileSync(join(IOS, 'WorkoutActivity', 'WorkoutLiveActivity.swift'), 'utf8');
  assert.doesNotMatch(widget, /Timer\.publish|TimelineView|\.task\s*\{/, 'nothing in the widget may tick by itself');
  assert.match(widget, /Text\(timerInterval: range, countsDown: true/);
  assert.match(widget, /Text\(state\.startedAt, style: \.timer\)/);
});

test('CI workflow: Xcode 26 runner, runs on the feature branch, simulator build needs no secrets, never deploys', () => {
  const y = readFileSync(join(REPO, '.github', 'workflows', 'ios-app.yml'), 'utf8');
  const job = (name) => { const m = y.split(/\n  (?=[a-z-]+:\n)/).find((b) => b.startsWith(name + ':')); assert.ok(m, name); return m; };
  assert.match(y, /push:\n\s+branches: \[ios-live-activity\]/);
  assert.doesNotMatch(y, /branches: \[[^\]]*production/, 'never runs for the production branch push');
  for (const j of ['build', 'sideload-ipa', 'testflight']) assert.match(job(j), /runs-on: macos-26/);
  /* SideStore IPA: unsigned iPhone build, no secrets, the extension is checked to be inside, kept as an artifact */
  assert.match(job('sideload-ipa'), /CODE_SIGNING_ALLOWED=NO/);
  assert.match(job('sideload-ipa'), /generic\/platform=iOS'/);
  assert.doesNotMatch(job('sideload-ipa'), /secrets\./, 'the sideload IPA uses no secrets');
  assert.match(job('sideload-ipa'), /PlugIns\/WorkoutActivity\.appex/);
  assert.match(job('sideload-ipa'), /name: IronLog-unsigned-ipa/);
  assert.doesNotMatch(job('sideload-ipa'), /releases|gh release|softprops/, 'kept as a run artifact, never published as a release');
  assert.match(job('build'), /CODE_SIGNING_ALLOWED=NO/);
  assert.doesNotMatch(job('build'), /secrets\./, 'the simulator build uses no secrets');
  assert.doesNotMatch(job('tests'), /secrets\./);
  assert.match(job('build'), /upload-artifact/);
  const code = y.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(code, /netlify|deploy|gh-pages|git push/i, 'nothing here publishes the website');
  assert.match(y, /^permissions:\n\s+contents: read/m);
});

test('reminders in Swift: local notifications only, fixed ids, local wall-clock triggers, shown in the foreground, no new dependency', () => {
  const src = readFileSync(join(IOS, 'App', 'IronLogPlugin.swift'), 'utf8');
  assert.match(src, /import UserNotifications/);
  assert.match(src, /static let prefix = "ironlog\.rem\."/);
  assert.match(src, /UNCalendarNotificationTrigger\(dateMatching: when, repeats: false\)/);
  assert.doesNotMatch(src, /when\.timeZone|registerForRemoteNotifications|UNPushNotificationTrigger/, 'no fixed time zone, no push');
  assert.match(src, /requestAuthorization\(options: \[\.alert, \.sound\]\)/);
  assert.match(src, /removePendingNotificationRequests\(withIdentifiers: stale\)/, 'anything no longer planned is removed');
  assert.match(src, /localNotificationHandler = self/);
  assert.match(src, /openNotificationSettingsURLString/);
  const pkg = JSON.parse(readFileSync(join(NATIVE_DIR, 'package.json'), 'utf8'));
  assert.ok(!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => /notification/i.test(d)), 'no notification package added');
  const plist = readFileSync(join(IOS, 'App', 'Info.plist'), 'utf8');
  assert.doesNotMatch(plist, /UIBackgroundModes|aps-environment/, 'no background mode or push entitlement needed');
  assert.equal(existsSync(join(IOS, 'App', 'App.entitlements')), false, 'still no entitlements (free signing)');
});

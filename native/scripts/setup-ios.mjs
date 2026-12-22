#!/usr/bin/env node
/* Iron Log iOS project setup: turns the project Capacitor generates (`npx cap add ios`) into Iron Log's app.
 *
 * Idempotent: running it again changes nothing. `--check` only verifies and exits 1 if anything is missing.
 *
 *  - App target: IronLogPlugin.swift, MainViewController.swift, Shared/WorkoutActivityAttributes.swift;
 *    iOS 17.0 minimum; NSSupportsLiveActivities in Info.plist; Main.storyboard uses MainViewController.
 *  - New target "WorkoutActivity" (WidgetKit app extension): WorkoutActivityBundle.swift, WorkoutLiveActivity.swift,
 *    Shared/WorkoutActivityAttributes.swift, its own Info.plist; embedded in the app ("Embed Foundation Extensions").
 *  - No entitlements are needed: no App Group, no push, no iCloud.
 *
 * Works on Linux, macOS and Windows (Node 20+). Uses @bacons/xcode to read and write project.pbxproj. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, build } from '@bacons/xcode/json';

const CHECK = process.argv.includes('--check');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'App');
const PBX = join(ROOT, 'App.xcodeproj', 'project.pbxproj');
const PLIST = join(ROOT, 'App', 'Info.plist');
const STORYBOARD = join(ROOT, 'App', 'Base.lproj', 'Main.storyboard');
const MIN_IOS = '17.0';
const EXT = 'WorkoutActivity';

const problems = [];
const id = (name) => createHash('md5').update('ironlog:' + name).digest('hex').slice(0, 24).toUpperCase();

/* ---------- project.pbxproj ---------- */
const text = readFileSync(PBX, 'utf8');
const proj = parse(text);
const O = proj.objects;
const root = O[proj.rootObject];
const byIsa = (isa) => Object.entries(O).filter(([, o]) => o.isa === isa);
const appTarget = Object.entries(O).find(([, o]) => o.isa === 'PBXNativeTarget' && o.name === 'App');
if (!appTarget) throw new Error('App target not found: run `npx cap add ios` first');
const [APP, app] = appTarget;
const appGroupId = O[root.mainGroup].children.find((c) => O[c].isa === 'PBXGroup' && O[c].path === 'App');
const productsId = root.productRefGroup;
const phaseOf = (target, isa) => target.buildPhases.find((p) => O[p].isa === isa);
const appSources = phaseOf(app, 'PBXSourcesBuildPhase');
const bundleId = O[O[app.buildConfigurationList].buildConfigurations[0]].buildSettings.PRODUCT_BUNDLE_IDENTIFIER;
const appSettings0 = O[O[app.buildConfigurationList].buildConfigurations[0]].buildSettings;

const want = (key, obj) => { if (!O[key]) { if (CHECK) problems.push(`missing ${obj.isa} ${obj.name || obj.path || key}`); O[key] = obj; } return key; };
const addTo = (arr, key, what) => { if (!arr.includes(key)) { if (CHECK) problems.push(`not linked: ${what}`); arr.push(key); } };
const fileRef = (name, path, type) => want(id('ref:' + name), { isa: 'PBXFileReference', lastKnownFileType: type, path, sourceTree: '<group>' });
const buildFile = (name, ref) => want(id('build:' + name), { isa: 'PBXBuildFile', fileRef: ref });

/* deployment target: project + app configurations */
for (const cfg of [...O[root.buildConfigurationList].buildConfigurations, ...O[app.buildConfigurationList].buildConfigurations]) {
  const s = O[cfg].buildSettings;
  if (s.IPHONEOS_DEPLOYMENT_TARGET !== MIN_IOS) { if (CHECK) problems.push(`deployment target ${s.IPHONEOS_DEPLOYMENT_TARGET} in ${O[cfg].name}`); s.IPHONEOS_DEPLOYMENT_TARGET = MIN_IOS; }
}

/* app sources */
const pluginRef = fileRef('IronLogPlugin.swift', 'IronLogPlugin.swift', 'sourcecode.swift');
const mainVcRef = fileRef('MainViewController.swift', 'MainViewController.swift', 'sourcecode.swift');
addTo(O[appGroupId].children, pluginRef, 'IronLogPlugin.swift in App group');
addTo(O[appGroupId].children, mainVcRef, 'MainViewController.swift in App group');
addTo(O[appSources].files, buildFile('app:IronLogPlugin.swift', pluginRef), 'IronLogPlugin.swift in App sources');
addTo(O[appSources].files, buildFile('app:MainViewController.swift', mainVcRef), 'MainViewController.swift in App sources');

/* shared model, in both targets */
const sharedRef = fileRef('WorkoutActivityAttributes.swift', 'WorkoutActivityAttributes.swift', 'sourcecode.swift');
const sharedGroup = want(id('group:Shared'), { isa: 'PBXGroup', children: [], path: 'Shared', sourceTree: '<group>' });
addTo(O[sharedGroup].children, sharedRef, 'WorkoutActivityAttributes.swift in Shared group');
addTo(O[root.mainGroup].children, sharedGroup, 'Shared group');
addTo(O[appSources].files, buildFile('app:WorkoutActivityAttributes.swift', sharedRef), 'WorkoutActivityAttributes.swift in App sources');

/* extension files */
const extGroup = want(id('group:' + EXT), { isa: 'PBXGroup', children: [], path: EXT, sourceTree: '<group>' });
addTo(O[root.mainGroup].children, extGroup, `${EXT} group`);
const bundleRef = fileRef('WorkoutActivityBundle.swift', 'WorkoutActivityBundle.swift', 'sourcecode.swift');
const liveRef = fileRef('WorkoutLiveActivity.swift', 'WorkoutLiveActivity.swift', 'sourcecode.swift');
const extPlistRef = want(id('ref:ext:Info.plist'), { isa: 'PBXFileReference', lastKnownFileType: 'text.plist.xml', path: 'Info.plist', sourceTree: '<group>' });
for (const [r, n] of [[bundleRef, 'WorkoutActivityBundle.swift'], [liveRef, 'WorkoutLiveActivity.swift'], [extPlistRef, 'Info.plist']]) addTo(O[extGroup].children, r, `${n} in ${EXT} group`);
const productRef = want(id('ref:product:' + EXT), { isa: 'PBXFileReference', explicitFileType: 'wrapper.app-extension', includeInIndex: 0, path: `${EXT}.appex`, sourceTree: 'BUILT_PRODUCTS_DIR' });
addTo(O[productsId].children, productRef, `${EXT}.appex in Products`);

/* extension build phases */
const extSources = want(id('phase:sources:' + EXT), { isa: 'PBXSourcesBuildPhase', buildActionMask: 2147483647, files: [], runOnlyForDeploymentPostprocessing: 0 });
for (const [r, n] of [[bundleRef, 'WorkoutActivityBundle.swift'], [liveRef, 'WorkoutLiveActivity.swift'], [sharedRef, 'WorkoutActivityAttributes.swift']]) addTo(O[extSources].files, buildFile('ext:' + n, r), `${n} in ${EXT} sources`);
const extFrameworks = want(id('phase:frameworks:' + EXT), { isa: 'PBXFrameworksBuildPhase', buildActionMask: 2147483647, files: [], runOnlyForDeploymentPostprocessing: 0 });
const extResources = want(id('phase:resources:' + EXT), { isa: 'PBXResourcesBuildPhase', buildActionMask: 2147483647, files: [], runOnlyForDeploymentPostprocessing: 0 });

/* extension build configurations */
const extSettings = (debug) => ({
  APPLICATION_EXTENSION_API_ONLY: 'YES',
  CODE_SIGN_STYLE: 'Automatic',
  CURRENT_PROJECT_VERSION: appSettings0.CURRENT_PROJECT_VERSION ?? 1,
  GENERATE_INFOPLIST_FILE: 'NO',
  INFOPLIST_FILE: `${EXT}/Info.plist`,
  IPHONEOS_DEPLOYMENT_TARGET: MIN_IOS,
  LD_RUNPATH_SEARCH_PATHS: ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks'],
  MARKETING_VERSION: appSettings0.MARKETING_VERSION ?? '1.0',
  PRODUCT_BUNDLE_IDENTIFIER: `${bundleId}.${EXT}`,
  PRODUCT_NAME: '$(TARGET_NAME)',
  SKIP_INSTALL: 'YES',
  SWIFT_ACTIVE_COMPILATION_CONDITIONS: debug ? 'DEBUG' : '',
  SWIFT_EMIT_LOC_STRINGS: 'YES',
  SWIFT_VERSION: '5.0',
  TARGETED_DEVICE_FAMILY: '1,2',
});
const extDebug = want(id('config:debug:' + EXT), { isa: 'XCBuildConfiguration', buildSettings: extSettings(true), name: 'Debug' });
const extRelease = want(id('config:release:' + EXT), { isa: 'XCBuildConfiguration', buildSettings: extSettings(false), name: 'Release' });
const extConfigs = want(id('configlist:' + EXT), { isa: 'XCConfigurationList', buildConfigurations: [extDebug, extRelease], defaultConfigurationIsVisible: 0, defaultConfigurationName: 'Release' });
for (const c of [extDebug, extRelease]) { const s = O[c].buildSettings; if (s.PRODUCT_BUNDLE_IDENTIFIER !== `${bundleId}.${EXT}`) { if (CHECK) problems.push('extension bundle id does not follow the app'); s.PRODUCT_BUNDLE_IDENTIFIER = `${bundleId}.${EXT}`; } }

/* extension target */
const EXT_T = want(id('target:' + EXT), {
  isa: 'PBXNativeTarget', buildConfigurationList: extConfigs, buildPhases: [extSources, extFrameworks, extResources], buildRules: [], dependencies: [],
  name: EXT, productName: EXT, productReference: productRef, productType: 'com.apple.product-type.app-extension',
});
addTo(root.targets, EXT_T, `${EXT} target in project`);
root.attributes.TargetAttributes = root.attributes.TargetAttributes || {};
if (!root.attributes.TargetAttributes[EXT_T]) { if (CHECK) problems.push('target attributes'); root.attributes.TargetAttributes[EXT_T] = { CreatedOnToolsVersion: '16.0', ProvisioningStyle: 'Automatic' }; }

/* app depends on and embeds the extension */
const proxy = want(id('proxy:' + EXT), { isa: 'PBXContainerItemProxy', containerPortal: proj.rootObject, proxyType: 1, remoteGlobalIDString: EXT_T, remoteInfo: EXT });
const dep = want(id('dependency:' + EXT), { isa: 'PBXTargetDependency', target: EXT_T, targetProxy: proxy });
addTo(app.dependencies, dep, `App depends on ${EXT}`);
const embedFile = want(id('build:embed:' + EXT), { isa: 'PBXBuildFile', fileRef: productRef, settings: { ATTRIBUTES: ['RemoveHeadersOnCopy'] } });
const embed = want(id('phase:embed:' + EXT), { isa: 'PBXCopyFilesBuildPhase', buildActionMask: 2147483647, dstPath: '', dstSubfolderSpec: 13, files: [], name: 'Embed Foundation Extensions', runOnlyForDeploymentPostprocessing: 0 });
addTo(O[embed].files, embedFile, `${EXT}.appex in Embed Foundation Extensions`);
addTo(app.buildPhases, embed, 'Embed Foundation Extensions phase in App');

/* sanity: every reference points at an existing object */
const refKeys = ['fileRef', 'buildConfigurationList', 'productReference', 'target', 'targetProxy', 'containerPortal', 'remoteGlobalIDString'];
for (const [k, o] of Object.entries(O)) {
  for (const f of refKeys) if (typeof o[f] === 'string' && /^[0-9A-F]{24}$/.test(o[f]) && !O[o[f]]) throw new Error(`${k}.${f} -> missing ${o[f]}`);
  for (const f of ['children', 'files', 'buildPhases', 'dependencies', 'buildConfigurations', 'targets']) if (Array.isArray(o[f])) for (const c of o[f]) if (!O[c]) throw new Error(`${k}.${f} -> missing ${c}`);
}
for (const f of ['IronLogPlugin.swift', 'MainViewController.swift']) if (!existsSync(join(ROOT, 'App', f))) throw new Error('missing source App/' + f);
for (const f of ['Shared/WorkoutActivityAttributes.swift', `${EXT}/WorkoutActivityBundle.swift`, `${EXT}/WorkoutLiveActivity.swift`, `${EXT}/Info.plist`]) if (!existsSync(join(ROOT, f))) throw new Error('missing source ' + f);

const out = build(proj);
if (!CHECK && out !== text) writeFileSync(PBX, out);

/* ---------- Info.plist: Live Activities; Documents shown in Files (the weekly file); standard encryption only (HTTPS), so TestFlight asks no export question ---------- */
let plist = readFileSync(PLIST, 'utf8');
for (const [key, val] of [['NSSupportsLiveActivities', '<true/>'], ['ITSAppUsesNonExemptEncryption', '<false/>'], ['UIFileSharingEnabled', '<true/>'], ['LSSupportsOpeningDocumentsInPlace', '<true/>']]) {
  if (new RegExp(`<key>${key}</key>\\s*${val.replace('/', '\\/')}`).test(plist)) continue;
  if (CHECK) { problems.push(`${key} missing in Info.plist`); continue; }
  plist = plist.replace(/(<plist version="1.0">\s*<dict>)/, `$1\n\t<key>${key}</key>\n\t${val}`); writeFileSync(PLIST, plist);
}
if (!existsSync(join(ROOT, 'App.xcodeproj', 'xcshareddata', 'xcschemes', 'App.xcscheme'))) problems.push('shared scheme App.xcscheme missing (needed by xcodebuild on CI)');

/* ---------- Main.storyboard: MainViewController (registers the plugin) ---------- */
let sb = readFileSync(STORYBOARD, 'utf8');
const capVc = 'customClass="CAPBridgeViewController" customModule="Capacitor"';
const ourVc = 'customClass="MainViewController" customModule="App" customModuleProvider="target"';
if (!sb.includes(ourVc)) {
  if (CHECK) problems.push('Main.storyboard does not use MainViewController');
  else if (sb.includes(capVc)) { sb = sb.replace(capVc, ourVc); writeFileSync(STORYBOARD, sb); }
  else throw new Error('Main.storyboard: bridge view controller not found');
}

/* ---------- SceneDelegate.swift: Capacitor 8 builds the window in code, not from Main.storyboard ---------- */
const SCENE = join(ROOT, 'App', 'SceneDelegate.swift');
let scene = readFileSync(SCENE, 'utf8');
if (!/rootViewController = MainViewController\(\)/.test(scene)) {
  if (CHECK) problems.push('SceneDelegate.swift does not create MainViewController (the IronLog plugin would never load)');
  else if (/rootViewController = CAPBridgeViewController\(\)/.test(scene)) {
    scene = scene.replace('window?.rootViewController = CAPBridgeViewController()',
      '// Iron Log: MainViewController is Capacitor\'s bridge view controller plus the IronLog plugin\n        // (Live Activity bridge). With the plain CAPBridgeViewController the plugin would never be registered.\n        window?.rootViewController = MainViewController()');
    writeFileSync(SCENE, scene);
  } else throw new Error('SceneDelegate.swift: root view controller not found');
}

if (CHECK) {
  if (problems.length) { console.error('iOS project is not set up:\n - ' + problems.join('\n - ')); process.exit(1); }
  console.log('iOS project OK: App + WorkoutActivity extension, iOS ' + MIN_IOS + ', Live Activities enabled.');
} else {
  console.log((out !== text ? 'Updated' : 'Already set up:') + ' ' + PBX);
}

// The store app is a shell around the live site: these hold what the stores and the bell rely on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const config = JSON.parse(read('../capacitor.config.json'));

test('the shell opens the live site on the brand domain, over https only', () => {
  assert.equal(config.appId, 'com.rubenganzerli.presente');
  assert.equal(config.server.url, 'https://presente.rubenganzerli.com');
  assert.equal(config.server.cleartext, false);
  // Without a connection the shell shows its own page with Riprova, never a dark screen.
  assert.equal(config.server.errorPath, 'index.html');
  assert.match(read('../www/index.html'), /Riprova/);
});

test('Android and iPhone carry the same app id', () => {
  assert.match(read('../android/app/build.gradle'), /applicationId "com\.rubenganzerli\.presente"/);
  assert.match(read('../ios/App/App.xcodeproj/project.pbxproj'), /PRODUCT_BUNDLE_IDENTIFIER = com\.rubenganzerli\.presente;/);
});

test('the bell can ring on Android: permission and status-bar glyph', () => {
  const manifest = read('../android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android\.permission\.POST_NOTIFICATIONS/);
  assert.equal(config.plugins.LocalNotifications.smallIcon, 'ic_stat_presente');
  assert.ok(existsSync(new URL('../android/app/src/main/res/drawable-xxxhdpi/ic_stat_presente.png', import.meta.url)));
});

test('the web app rings the bell at the end of each block and keeps no worker in the app', () => {
  const app = read('../../app.js');
  assert.match(app, /Bell\.ring\(state\.activeTask\.currentBlockEnd/);
  assert.match(app, /Bell\.quiet\(\)/);
  assert.match(read('../../install.js'), /isNativePlatform\(\)\) return;/);
});

test('the listing fits the stores', () => {
  const short = read('../store/android/it-IT/short_description.txt').trim();
  assert.ok(short.length <= 80, `short description ${short.length} > 80`);
  assert.ok(read('../store/ios/metadata/it/subtitle.txt').trim().length <= 30);
  assert.ok(Buffer.byteLength(read('../store/ios/metadata/it/keywords.txt').trim()) <= 100);
  assert.ok(read('../store/android/it-IT/full_description.txt').length <= 4000);
});

test('the account can be deleted inside the app (Play and App Store rule)', () => {
  const html = read('../../index.html');
  const app = read('../../app.js');
  const gate = read('../../worker/worker.js');
  assert.match(html, /id="btn-delete-account"[^>]*>Elimina account</);
  assert.match(html, /id="input-delete-password" type="password"/);
  assert.match(app, /armable\(btn, 'Elimina account\?'/);
  assert.match(app, /fetch\('__auth\/delete'/);
  assert.match(gate, /pathname === '\/__auth\/delete' && request\.method === 'POST'/);
  assert.match(gate, /b\.newsletter === false && env\.SUBSCRIBERS/);
});

// Law seamless-system-bars (Ruben, 2026-12-18): transparent edge-to-edge bars with light icons over
// Presente's ink; every screen sits inside the insets, read from one gene.
test('seamless system bars: the shell hands the insets to the page, light icons, no scrim', () => {
  assert.deepEqual(
    { insets: config.plugins.SystemBars.insetsHandling, style: config.plugins.SystemBars.style, bg: config.backgroundColor },
    { insets: 'css', style: 'DARK', bg: '#050507' },
  );
  const main = read('../android/app/src/main/java/com/rubenganzerli/presente/MainActivity.java');
  assert.match(main, /SystemBarStyle\.dark\(Color\.TRANSPARENT\), SystemBarStyle\.dark\(Color\.TRANSPARENT\)/);
  assert.match(main, /setNavigationBarContrastEnforced\(false\)/);
  assert.match(read('../android/app/src/main/res/values/styles.xml'), /windowBackground">@color\/presente_ink/);
  const css = read('../../style.css');
  assert.match(css, /--inset-top: var\(--safe-area-inset-top, env\(safe-area-inset-top, 0px\)\)/);
  assert.doesNotMatch(css.replace(/--inset-[a-z]+: var\([^;]+;/g, ''), /env\(safe-area/);
  assert.match(read('../../index.html'), /viewport-fit=cover/);
});

// The gate's sign-in page is the first screen the app shows: it wears the same gene and veil.
test('seamless system bars: the sign-in page sits inside the insets too', () => {
  const page = read('../../worker/worker.js').match(/const PAGE = `([\s\S]*?)<\/style>/)[1];
  assert.match(page, /viewport-fit=cover/);
  assert.match(page, /--inset-top:var\(--safe-area-inset-top,env\(safe-area-inset-top,0px\)\)/);
  assert.match(page, /body::before\{content:'';position:fixed;top:0;left:0;right:0;height:var\(--inset-top\)/);
  assert.match(page, /padding:max\(20px,calc\(8px \+ var\(--inset-top\)\)\)/);
  assert.doesNotMatch(page.replace(/--inset-[a-z]+:var\([^;}]+\)\)/g, ''), /env\(safe-area/);
});

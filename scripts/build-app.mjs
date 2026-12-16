#!/usr/bin/env node
// Assembles reKap.app from what the other build steps leave behind: the Swift package (native/),
// the pages (renderer/out) and the bundled tools (vendor/bin).
//
//   node scripts/build-app.mjs          → dist/reKap.app
//   node scripts/build-app.mjs --dev    → dist/reKap Dev.app: its own identifier (and with it its
//                                         own permissions) and no `rekap://` links, so it can run
//                                         next to an installed reKap without taking anything from it
//   node scripts/build-app.mjs --dmg    → also dist/reKap-<version>-arm64.dmg
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {build} from 'vite';

const root = path.join(import.meta.dirname, '..');
const isDev = process.argv.includes('--dev');
const run = (command, arguments_, options = {}) => execFileSync(command, arguments_, {stdio: 'inherit', ...options});

const renderer = path.join(root, 'renderer');
const work = path.join(root, 'dist', 'build');
const appName = isDev ? 'reKap Dev' : 'reKap';
const app = path.join(root, 'dist', `${appName}.app`);
const contents = path.join(app, 'Contents');
const resources = path.join(contents, 'Resources');
const executable = path.join(contents, 'MacOS', appName);
const tools = [path.join(root, 'vendor', 'bin', 'ffmpeg'), path.join(root, 'vendor', 'bin', 'gifsicle')];

for (const file of [path.join(renderer, 'out', 'history', 'index.html'), ...tools]) {
  if (!fs.existsSync(file)) {
    throw new Error(`${path.relative(root, file)} is missing: run \`pnpm build\``);
  }
}

// 1. The app and the helper it starts for recording
const swift = ['build', '-c', 'release', '--package-path', path.join(root, 'native'), '--arch', 'arm64'];
run('swift', swift);
const products = execFileSync('swift', [...swift, '--show-bin-path'], {encoding: 'utf8'}).trim();

// 2. `window.rekap`: one script the app runs in every page before the page's own
fs.mkdirSync(work, {recursive: true});

await build({
  configFile: false,
  root,
  mode: 'production',
  publicDir: false,
  logLevel: 'warn',
  define: {'process.env.NODE_ENV': '"production"'},
  build: {
    outDir: work,
    emptyOutDir: false,
    minify: true,
    reportCompressedSize: false,
    copyPublicDir: false,
    lib: {
      entry: path.join(renderer, 'preload', 'index.ts'),
      formats: ['iife'],
      name: 'rekapPreload',
      fileName: () => 'preload.js',
    },
  },
});

// 3. WebKit ignores `-webkit-app-region`: the app is told which elements are drag regions
const dragRegions = new Set();

for (const file of fs.readdirSync(path.join(renderer, 'out', 'assets'))) {
  if (file.endsWith('.css')) {
    const css = fs.readFileSync(path.join(renderer, 'out', 'assets', file), 'utf8');

    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/-webkit-app-region:\s*drag/.test(body)) {
        dragRegions.add(selectors.trim());
      } else if (/-webkit-app-region:\s*no-drag/.test(body)) {
        throw new Error(`“${selectors.trim()}” is a no-drag region, which the app does not handle`);
      }
    }
  }
}

// 4. The bundle
fs.rmSync(app, {recursive: true, force: true});
fs.mkdirSync(path.dirname(executable), {recursive: true});
fs.mkdirSync(path.join(resources, 'bin'), {recursive: true});

fs.copyFileSync(path.join(products, 'reKap'), executable);
run('strip', ['-x', executable]);

// The `rekap` command for agents (docs/agents.md) is built as `rekap-cli`: next to `reKap`, a
// product named `rekap` would be the same file on a file system that ignores case
const binaries = [
  [path.join(products, 'rekap-helper'), 'rekap-helper'],
  [path.join(products, 'rekap-cli'), 'rekap'],
  ...tools.map(tool => [tool, path.basename(tool)]),
];

for (const [binary, name] of binaries) {
  fs.copyFileSync(binary, path.join(resources, 'bin', name));
}

run('strip', ['-x', path.join(resources, 'bin', 'rekap')]);

fs.cpSync(path.join(renderer, 'out'), path.join(resources, 'renderer'), {recursive: true});
fs.copyFileSync(path.join(work, 'preload.js'), path.join(resources, 'preload.js'));
fs.writeFileSync(path.join(resources, 'drag-regions.txt'), [...dragRegions].join(','));
fs.cpSync(path.join(root, 'static'), path.join(resources, 'static'), {recursive: true});
fs.copyFileSync(path.join(root, 'build', 'icon.icns'), path.join(resources, 'icon.icns'));

// Licence texts: reKap (GPL 3), Kap (MIT) and the bundled tools
for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
  fs.copyFileSync(path.join(root, file), path.join(resources, file));
}

const {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// macOS ties permissions (Screen Recording) and links to the identifier
const bundleId = process.env.REKAP_BUNDLE_ID ?? (isDev ? 'com.kippmr.rekap.dev' : 'com.kippmr.rekap');
const urlTypes = isDev
  ? ''
  : `<key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>reKap</string>
    <key>CFBundleURLSchemes</key><array><string>rekap</string><string>kap</string></array>
  </dict></array>`;

fs.writeFileSync(
  path.join(contents, 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${appName}</string>
  <key>CFBundleDisplayName</key><string>${appName}</string>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleExecutable</key><string>${appName}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key><string>27.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>${appName} needs access to the microphone to be able to record audio for screen recordings.</string>
  <key>NSAudioCaptureUsageDescription</key><string>${appName} needs access to system audio to be able to record the sound of your computer in screen recordings.</string>
  <key>CFBundleDocumentTypes</key>
  <array><dict>
    <key>CFBundleTypeName</key><string>Video</string>
    <key>CFBundleTypeRole</key><string>Viewer</string>
    <key>LSHandlerRank</key><string>Alternate</string>
    <key>LSItemContentTypes</key><array><string>public.mpeg-4</string><string>com.apple.quicktime-movie</string><string>com.apple.m4v-video</string></array>
  </dict></array>
  ${urlTypes}
</dict>
</plist>
`,
);

// 5. Signing. There is no Developer ID certificate, and an ad hoc signature is different for every
// build: macOS then treats each build as a new app, and the Screen Recording permission has to be
// granted again. A self-signed certificate gives every build the same identity.
//
// Create one in Keychain Access (Certificate Assistant > Create a Certificate, type "Code Signing")
// named "reKap Local Signing", or set REKAP_SIGN_IDENTITY to the name or hash of another one.
// Without it the build is signed ad hoc.
const identityName = process.env.REKAP_SIGN_IDENTITY ?? 'reKap Local Signing';
const identities = execFileSync('security', ['find-identity', '-p', 'codesigning'], {encoding: 'utf8'});
let identity = '-';

for (const line of identities.split('\n')) {
  const match = /^\s*\d+\) ([\dA-F]{40}) "(.+)"/.exec(line);

  if (match && (match[1] === identityName.toUpperCase() || match[2] === identityName)) {
    identity = match[1];
  }
}

for (const [, name] of binaries) {
  run('codesign', ['--force', '--sign', identity, path.join(resources, 'bin', name)]);
}

run('codesign', ['--force', '--sign', identity, app]);
console.log(`built ${path.relative(root, app)}${identity === '-' ? ' (signed ad hoc)' : ''}`);

if (process.argv.includes('--dmg')) {
  const image = path.join(root, 'dist', `reKap-${version}-arm64.dmg`);
  const staging = path.join(work, 'dmg');
  fs.rmSync(staging, {recursive: true, force: true});
  fs.mkdirSync(staging, {recursive: true});
  fs.cpSync(app, path.join(staging, path.basename(app)), {recursive: true, verbatimSymlinks: true});
  fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
  run('hdiutil', ['create', '-volname', 'reKap', '-srcfolder', staging, '-ov', '-format', 'UDZO', image]);
  fs.rmSync(staging, {recursive: true, force: true});
  console.log(`built ${path.relative(root, image)}`);
}

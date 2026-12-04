// electron-builder `afterSign` hook: signs the app with a self-signed certificate from the keychain.
//
// There is no Developer ID certificate, so electron-builder signs ad hoc. An ad hoc signature is
// different for every build, and macOS then treats each build as a new app: the Screen Recording
// permission has to be granted again. A certificate gives every build the same identity.
//
// Create one in Keychain Access (Certificate Assistant > Create a Certificate, type "Code Signing")
// named "reKap Local Signing", or set REKAP_SIGN_IDENTITY to the name or hash of another one.
// Without it the build keeps its ad hoc signature.
import {execFileSync} from 'node:child_process';
import {closeSync, openSync, readdirSync, readSync} from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const identityName = process.env.REKAP_SIGN_IDENTITY ?? 'reKap Local Signing';
const entitlements = path.join(import.meta.dirname, '..', 'build', 'entitlements.mac.inherit.plist');

// Self-signed certificates are not "valid" identities, so electron-builder cannot use them itself
const findIdentity = () => {
  const identities = execFileSync('security', ['find-identity', '-p', 'codesigning'], {encoding: 'utf8'});

  for (const line of identities.split('\n')) {
    const match = /^\s*\d+\) ([\dA-F]{40}) "(.+)"/.exec(line);

    if (match && (match[1] === identityName.toUpperCase() || match[2] === identityName)) {
      return match[1];
    }
  }

  return undefined;
};

const isMachO = filePath => {
  const header = Buffer.alloc(4);
  const file = openSync(filePath, 'r');

  try {
    readSync(file, header, 0, 4, 0);
  } finally {
    closeSync(file);
  }

  // Thin 64-bit, or universal
  return ['cffaedfe', 'cafebabe'].includes(header.toString('hex'));
};

// Every bundle and loose executable in the app, deepest first, so that whatever contains code is
// signed after that code
const findCode = directory => {
  const found = [];

  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      found.push(...findCode(entryPath));

      if (/\.(app|framework)$/.test(entry.name)) {
        found.push(entryPath);
      }
    } else if (entry.isFile() && isMachO(entryPath)) {
      found.push(entryPath);
    }
  }

  return found;
};

const afterSign = async context => {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  const identity = findIdentity();

  if (!identity) {
    console.log(`  • no "${identityName}" certificate in the keychain, keeping the ad hoc signature`);
    return;
  }

  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);

  for (const target of [...findCode(app), app]) {
    const isLibrary = /\.(framework|dylib|node)$/.test(target);

    execFileSync(
      'codesign',
      [
        '--force',
        '--sign',
        identity,
        '--options',
        'runtime',
        '--timestamp=none',
        ...(isLibrary ? [] : ['--entitlements', entitlements]),
        target,
      ],
      {stdio: 'pipe'},
    );
  }

  execFileSync('codesign', ['--verify', '--deep', '--strict', app], {stdio: 'inherit'});
  console.log(`  • signed          identity=${identityName}`);
};

export default afterSign;

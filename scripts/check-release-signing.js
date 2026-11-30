#!/usr/bin/env node
/**
 * Fails fast before a release build if the signing key isn't configured. Without these
 * properties Gradle silently signs "release" with the debug key, which then can't update an
 * install signed with your real key. Reads the same places Gradle does; never prints secrets.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const KEYS = [
  'GIFMAGIC_UPLOAD_STORE_FILE',
  'GIFMAGIC_UPLOAD_STORE_PASSWORD',
  'GIFMAGIC_UPLOAD_KEY_ALIAS',
  'GIFMAGIC_UPLOAD_KEY_PASSWORD',
];
const sources = [
  path.join(
    process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle'),
    'gradle.properties',
  ),
  path.join(__dirname, '..', 'android', 'gradle.properties'),
];

const props = {};
for (const file of sources) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*[=:]\s*(.*?)\s*$/);
    if (m && KEYS.includes(m[1]) && !(m[1] in props)) props[m[1]] = m[2];
  }
}

const missing = KEYS.filter(k => !props[k]);
if (missing.length) {
  console.error(
    `Release signing isn't set up (missing ${missing.join(', ')}).\n` +
      'Add them to ~/.gradle/gradle.properties — see "Personal release APK" in README.md.',
  );
  process.exit(1);
}
const store = props.GIFMAGIC_UPLOAD_STORE_FILE.replace(
  /^~(?=\/)/,
  os.homedir(),
);
if (!fs.existsSync(store)) {
  console.error(`Keystore not found: ${store}`);
  process.exit(1);
}
console.log(`Release signing: ${props.GIFMAGIC_UPLOAD_KEY_ALIAS} @ ${store}`);

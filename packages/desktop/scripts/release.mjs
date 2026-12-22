#!/usr/bin/env node

/**
 * What a release needs besides `tauri build`:
 *
 *   release.mjs config <file>                Writes the configuration that turns updates on. Uses UPDATER_PUBKEY.
 *   release.mjs collect <from> <to> <version>  Copies the installers, with the names that earlier versions had.
 *   release.mjs latest <dir> <version>       Writes latest.json, where the installed apps look for updates.
 */

import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const RELEASES = 'https://github.com/fillipeags/table-tamer/releases';

/** The end of the name that Tauri gives, the published name, and the platforms that update from it. */
const FILES = [
  { end: '_aarch64.dmg', name: (version) => `Table-Tamer-${version}-arm64-mac.dmg`, platforms: [] },
  { end: '.app.tar.gz', name: (version) => `Table-Tamer-${version}-arm64-mac.app.tar.gz`, platforms: ['darwin-aarch64'] },
  { end: '_x64-setup.exe', name: (version) => `Table-Tamer-Setup-${version}.exe`, platforms: ['windows-x86_64'] },
  { end: '_amd64.deb', name: (version) => `table-tamer-${version}-amd64.deb`, platforms: ['linux-x86_64-deb'] },
  { end: '_amd64.AppImage', name: (version) => `table-tamer-${version}-x86_64.AppImage`, platforms: ['linux-x86_64'] },
];

/** Without a key the app is built all the same, but does not look for updates. */
export function updaterConfig(pubkey) {
  if (!pubkey) return {};
  return {
    bundle: { createUpdaterArtifacts: true },
    plugins: { updater: { pubkey, endpoints: [`${RELEASES}/latest/download/latest.json`] } },
  };
}

export function collect(from, to, version) {
  mkdirSync(to, { recursive: true });
  let count = 0;
  for (const path of readdirSync(from, { recursive: true })) {
    const signature = path.endsWith('.sig') ? '.sig' : '';
    const file = FILES.find(({ end }) => path.endsWith(end + signature));
    if (!file) continue;
    copyFileSync(join(from, path), join(to, file.name(version) + signature));
    count += 1;
  }
  if (count === 0) throw new Error(`No installer in ${from}`);
}

export function latest(dir, version, date) {
  const names = readdirSync(dir);
  const signed = FILES.filter(({ name }) => names.includes(`${name(version)}.sig`));
  const platforms = Object.fromEntries(
    signed.flatMap(({ name, platforms: list }) => {
      const signature = readFileSync(join(dir, `${name(version)}.sig`), 'utf8');
      return list.map((platform) => [platform, { signature, url: `${RELEASES}/download/v${version}/${name(version)}` }]);
    }),
  );
  if (signed.length === 0) throw new Error(`No signed installer in ${dir}`);
  return { version, pub_date: date.toISOString(), platforms };
}

function main([command, ...args]) {
  if (command === 'config') {
    const config = updaterConfig(process.env.UPDATER_PUBKEY);
    if (!config.plugins) console.warn('UPDATER_PUBKEY is empty: this build will not update itself');
    writeFileSync(args[0], JSON.stringify(config));
  } else if (command === 'collect') {
    collect(args[0], args[1], args[2]);
  } else if (command === 'latest') {
    writeFileSync(join(args[0], 'latest.json'), JSON.stringify(latest(args[0], args[1], new Date()), null, 2));
  } else {
    throw new Error('Use config, collect or latest');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));

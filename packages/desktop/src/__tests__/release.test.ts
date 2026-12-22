import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { collect, latest, updaterConfig } from '../../scripts/release.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'release-'));

function put(dir: string, files: string[]) {
  for (const file of files) {
    const path = join(dir, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, file.endsWith('.sig') ? `signature of ${file}` : 'x');
  }
}

const BUILT = [
  'dmg/Table Tamer_0.8.0_aarch64.dmg', 'macos/Table Tamer.app.tar.gz', 'macos/Table Tamer.app.tar.gz.sig',
  'nsis/Table Tamer_0.8.0_x64-setup.exe', 'nsis/Table Tamer_0.8.0_x64-setup.exe.sig',
  'deb/Table Tamer_0.8.0_amd64.deb', 'deb/Table Tamer_0.8.0_amd64.deb.sig',
  'appimage/Table Tamer_0.8.0_amd64.AppImage', 'appimage/Table Tamer_0.8.0_amd64.AppImage.sig',
];
const PUBLISHED = [
  'Table-Tamer-0.8.0-arm64-mac.app.tar.gz', 'Table-Tamer-0.8.0-arm64-mac.app.tar.gz.sig', 'Table-Tamer-0.8.0-arm64-mac.dmg',
  'Table-Tamer-Setup-0.8.0.exe', 'Table-Tamer-Setup-0.8.0.exe.sig',
  'table-tamer-0.8.0-amd64.deb', 'table-tamer-0.8.0-amd64.deb.sig',
  'table-tamer-0.8.0-x86_64.AppImage', 'table-tamer-0.8.0-x86_64.AppImage.sig',
];

describe('release files', () => {
  it('keep the names of the earlier versions', () => {
    const [from, to] = [folder(), folder()];
    put(from, [...BUILT, 'deb/Table Tamer_0.8.0_amd64/control', 'dmg/bundle_dmg.sh']);
    collect(from, to, '0.8.0');
    expect(readdirSync(to).sort()).toEqual([...PUBLISHED].sort());
  });

  it('fail loudly when nothing was built', () => {
    expect(() => collect(folder(), folder(), '0.8.0')).toThrow('No installer');
  });

  it('are listed for the updater, each with its signature', () => {
    const dir = folder();
    put(dir, PUBLISHED);
    const list = latest(dir, '0.8.0', new Date(0));
    expect(list).toMatchObject({ version: '0.8.0', pub_date: '1970-01-01T00:00:00.000Z' });
    expect(Object.keys(list.platforms).sort()).toEqual(['darwin-aarch64', 'linux-x86_64', 'linux-x86_64-deb', 'windows-x86_64']);
    expect(list.platforms['windows-x86_64']).toEqual({
      url: 'https://github.com/fillipeags/table-tamer/releases/download/v0.8.0/Table-Tamer-Setup-0.8.0.exe',
      signature: readFileSync(join(dir, 'Table-Tamer-Setup-0.8.0.exe.sig'), 'utf8'),
    });
  });

  it('are not listed when they are not signed', () => {
    const dir = folder();
    put(dir, PUBLISHED.filter((name) => !name.endsWith('.sig')));
    expect(() => latest(dir, '0.8.0', new Date(0))).toThrow('No signed installer');
  });
});

describe('the configuration of a release', () => {
  it('turns updates on only when there is a key', () => {
    expect(updaterConfig('')).toEqual({});
    expect(updaterConfig('KEY')).toMatchObject({
      bundle: { createUpdaterArtifacts: true },
      plugins: { updater: { pubkey: 'KEY', endpoints: [expect.stringMatching(/latest\/download\/latest\.json$/)] } },
    });
  });
});

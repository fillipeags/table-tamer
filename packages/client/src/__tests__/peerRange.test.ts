import { describe, it, expect } from 'vitest';
import semver from 'semver';
import clientPackage from '../../package.json';
import wrapperPackage from '../../../table-tamer/package.json';

describe.each([
  ['client', clientPackage],
  ['react-native', wrapperPackage],
])('WatermelonDB versions accepted by %s', (_name, { peerDependencies }) => {
  const range = peerDependencies['@nozbe/watermelondb'];

  it.each(['0.26.0', '0.28.1', '0.28.1-0', '0.28.1-fork.21'])('accepts %s', (version) => {
    expect(semver.satisfies(version, range)).toBe(true);
  });

  it('refuses 0.25.5', () => {
    expect(semver.satisfies('0.25.5', range)).toBe(false);
  });
});

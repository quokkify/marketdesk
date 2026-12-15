import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readEmbeddedApplicationVersion,
  resolveApplicationVersion,
} from './applicationVersion';

describe('resolveApplicationVersion', () => {
  it('shows the version of a canonical release tag', () => {
    expect(resolveApplicationVersion('v0.22.0')).toBe('v0.22.0');
    expect(resolveApplicationVersion('v1.0.0')).toBe('v1.0.0');
  });

  it('normalizes an exact historical backend release tag for display', () => {
    expect(resolveApplicationVersion('backend-v0.10.0')).toBe('v0.10.0');
  });

  it('continues to recognize historical MarketDesk release tags', () => {
    expect(resolveApplicationVersion('marketdesk-v0.10.0')).toBe('v0.10.0');
  });

  it.each([undefined, ''])('shows Development when release metadata is absent: %p', (value) => {
    expect(resolveApplicationVersion(value)).toBe('Development');
  });

  it.each([
    'hermes-marketdesk-v0.10.0',
    'assets-v0.10.0',
    'frontend-v0.10.0',
    'V0.10.0',
    'v0.10',
    'v0.10.0-rc.1',
    'v01.10.0',
    'v0.10.0\n',
    ' v0.10.0',
    'marketdesk-v0.10',
    'backend-v0.10.0-rc.1',
    'backend-v0.10.0 dirty',
    'backend-v01.10.0',
    ' backend-v0.10.0 ',
    'backend-v0.10.0\n',
    '   ',
  ])('does not invent a production version from malformed metadata: %s', (value) => {
    expect(resolveApplicationVersion(value)).toBe('Version unavailable');
  });
});

describe('readEmbeddedApplicationVersion', () => {
  const directory = mkdtempSync(join(tmpdir(), 'marketdesk-version-test-'));
  const releaseFile = join(directory, '.marketdesk-release-tag');

  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it('reads the version from the immutable artifact metadata file', () => {
    writeFileSync(releaseFile, 'v0.22.0');
    expect(readEmbeddedApplicationVersion(releaseFile)).toBe('v0.22.0');
    writeFileSync(releaseFile, 'backend-v0.10.0');
    expect(readEmbeddedApplicationVersion(releaseFile)).toBe('v0.10.0');
  });

  it('uses Development when the artifact metadata file is absent', () => {
    expect(readEmbeddedApplicationVersion(join(directory, 'missing'))).toBe('Development');
  });

  it('does not normalize malformed artifact file content', () => {
    writeFileSync(releaseFile, 'backend-v0.10.0\n');
    expect(readEmbeddedApplicationVersion(releaseFile)).toBe('Version unavailable');
  });
});

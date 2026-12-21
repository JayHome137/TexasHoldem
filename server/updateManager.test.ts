import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareSemver,
  formatShortVersion,
  isUpdateNewer,
  isVersionNewer,
  normalizeSemver,
} from '../src/shared/buildInfo';
import { UpdateManager } from './updateManager';

test('semver helpers, isUpdateNewer, and formatShortVersion behave accurately', () => {
  assert.equal(normalizeSemver('v1.2.5'), '1.2.5');
  assert.equal(normalizeSemver('1.2'), '1.2.0');
  assert.equal(normalizeSemver('invalid'), null);
  assert.equal(compareSemver('1.2.5', '1.2.4'), 1);
  assert.equal(compareSemver('1.10.0', '1.2.9'), 1);
  assert.equal(compareSemver('v1.2.5', '1.2.5'), 0);
  assert.equal(isVersionNewer('1.2.4', 'v1.2.5'), true);
  assert.equal(isVersionNewer('1.2.5', 'v1.2.5'), false);
  assert.equal(isVersionNewer('1.2.5', 'v1.2.4'), false);

  assert.equal(isUpdateNewer('d45d7a58d0d6', 'd45d7a58d0d6'), false);
  assert.equal(isUpdateNewer('d45d7a5', 'd45d7a58d0d6bf5fc09b95'), false);
  assert.equal(isUpdateNewer('d45d7a58d0d6', 'a9d1e1a99999'), true);
  assert.equal(isUpdateNewer('unknown', 'a9d1e1a99999'), false);
  assert.equal(formatShortVersion({ version: '1.2.0' }), 'v1.2.0');
  assert.equal(formatShortVersion({ version: 'v1.2.0' }), 'v1.2.0');
});

test('UpdateManager tracks GitHub Releases, handles 404/same-version/offline, and writes trigger file cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'holdem-update-test-'));
  const triggerFile = path.join(tmpDir, 'update-request.json');
  const statusFile = path.join(tmpDir, 'update-status.json');

  const buildInfo = {
    version: '1.2.4',
    commitSha: '111111122222223333333',
    shortSha: '1111111',
    commitSubject: 'old commit',
    committedAt: '2026-12-20T00:00:00Z',
    builtAt: '2026-12-20T00:05:00Z',
    repo: 'JayHome137/TexasHoldem',
    branch: 'main',
  };

  try {
    let seenUrl = '';
    const manager = new UpdateManager({
      buildInfo,
      dataDir: tmpDir,
      triggerFilePath: triggerFile,
      statusFilePath: statusFile,
      fetchImpl: (async (input: Parameters<typeof fetch>[0]) => {
        seenUrl = String(input);
        return new Response(
          JSON.stringify({
            tag_name: 'v1.2.5',
            html_url: 'https://github.com/JayHome137/TexasHoldem/releases/tag/v1.2.5',
            published_at: '2026-12-20T09:00:00Z',
            draft: false,
            prerelease: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch,
    });

    const payload = await manager.getVersionPayload({ refresh: true, activeTablesCount: 0 });
    assert.ok(seenUrl.endsWith('/releases/latest'));
    assert.equal(payload.remote.status, 'update_available');
    assert.equal(payload.remote.latestVersion, '1.2.5');
    assert.equal(payload.remote.latestTag, 'v1.2.5');
    assert.equal(payload.updateCapability.canRemoteTrigger, true);
    assert.equal(payload.updateCapability.mode, 'trigger_file');

    const triggered = manager.triggerManualUpdate({
      requestedBy: 'tester',
      targetTag: 'v1.2.5',
    });
    assert.equal(triggered.ok, true);
    assert.equal(triggered.job.status, 'running');
    assert.equal(triggered.job.targetTag, 'v1.2.5');
    assert.equal(fs.existsSync(triggerFile), true);
    assert.equal(fs.existsSync(statusFile), true);

    const reqJson = JSON.parse(fs.readFileSync(triggerFile, 'utf8'));
    assert.equal(reqJson.targetTag, 'v1.2.5');
    assert.equal(reqJson.requestedBy, 'tester');

    // Duplicate trigger while running is rejected cleanly
    const dup = manager.triggerManualUpdate({ requestedBy: 'tester2' });
    assert.equal(dup.ok, false);

    // Same release version => up_to_date
    const sameManager = new UpdateManager({
      buildInfo: { ...buildInfo, version: '1.2.5' },
      dataDir: tmpDir,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ tag_name: 'v1.2.5', draft: false, prerelease: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });
    const samePayload = await sameManager.getVersionPayload({ refresh: true, activeTablesCount: 0 });
    assert.equal(samePayload.remote.status, 'up_to_date');

    // 404 (no releases published yet) => up_to_date
    const noReleaseManager = new UpdateManager({
      buildInfo,
      dataDir: tmpDir,
      fetchImpl: (async () => new Response('Not Found', { status: 404 })) as typeof fetch,
    });
    const noReleasePayload = await noReleaseManager.getVersionPayload({
      refresh: true,
      activeTablesCount: 0,
    });
    assert.equal(noReleasePayload.remote.status, 'up_to_date');

    // Offline fallback with host release cache file (LAN-sandboxed server reads latest-release.json)
    const cacheFile = path.join(tmpDir, 'latest-release.json');
    fs.writeFileSync(
      cacheFile,
      JSON.stringify({
        tagName: 'v1.2.7',
        checkedAt: Date.now(),
        releaseUrl: 'https://github.com/JayHome137/TexasHoldem/releases/tag/v1.2.7',
      })
    );
    const cachedHostManager = new UpdateManager({
      buildInfo,
      dataDir: tmpDir,
      triggerFilePath: triggerFile,
      statusFilePath: statusFile,
      fetchImpl: (async () => {
        throw new Error('EHOSTUNREACH');
      }) as typeof fetch,
    });
    const cachedPayload = await cachedHostManager.getVersionPayload({
      refresh: true,
      activeTablesCount: 0,
    });
    assert.equal(cachedPayload.remote.status, 'update_available');
    assert.equal(cachedPayload.remote.latestVersion, '1.2.7');
    assert.equal(cachedPayload.remote.latestTag, 'v1.2.7');

    // Web redirect zero-rate-limit check
    const redirectManager = new UpdateManager({
      buildInfo,
      dataDir: tmpDir,
      fetchImpl: (async () =>
        new Response(null, {
          status: 302,
          headers: {
            Location: 'https://github.com/JayHome137/TexasHoldem/releases/tag/v1.2.7',
          },
        })) as typeof fetch,
    });
    const redirectPayload = await redirectManager.getVersionPayload({
      refresh: true,
      activeTablesCount: 0,
    });
    assert.equal(redirectPayload.remote.status, 'update_available');
    assert.equal(redirectPayload.remote.latestVersion, '1.2.7');
    assert.equal(redirectPayload.remote.latestTag, 'v1.2.7');

    // Pure offline fallback (no host cache file)
    const offlineManager = new UpdateManager({
      buildInfo,
      dataDir: tmpDir,
      fetchImpl: (async () => {
        throw new Error('EHOSTUNREACH');
      }) as typeof fetch,
    });
    const offlinePayload = await offlineManager.getVersionPayload({
      refresh: true,
      activeTablesCount: 1,
    });
    assert.equal(offlinePayload.remote.status, 'offline');
    assert.equal(offlinePayload.updateCapability.canRemoteTrigger, false);
    assert.equal(offlinePayload.updateCapability.mode, 'manual_cli');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

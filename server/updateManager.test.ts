import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatShortVersion, isUpdateNewer } from '../src/shared/buildInfo';
import { UpdateManager } from './updateManager';

test('isUpdateNewer and formatShortVersion handle SHA prefixes and unknown values', () => {
  assert.equal(isUpdateNewer('d45d7a58d0d6', 'd45d7a58d0d6'), false);
  assert.equal(isUpdateNewer('d45d7a5', 'd45d7a58d0d6bf5fc09b95'), false);
  assert.equal(isUpdateNewer('d45d7a58d0d6', 'a9d1e1a99999'), true);
  assert.equal(isUpdateNewer('unknown', 'a9d1e1a99999'), false);
  assert.equal(formatShortVersion({ version: '1.2.0', shortSha: 'd45d7a5' }), 'v1.2.0 · d45d7a5');
  assert.equal(formatShortVersion({ version: '1.2.0', shortSha: 'dev' }), 'v1.2.0');
});

test('UpdateManager detects remote update, handles offline fallback, and writes trigger file cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'holdem-update-test-'));
  const triggerFile = path.join(tmpDir, 'update-request.json');
  const statusFile = path.join(tmpDir, 'update-status.json');

  const buildInfo = {
    version: '1.2.0',
    commitSha: '111111122222223333333',
    shortSha: '1111111',
    commitSubject: 'old commit',
    committedAt: '2026-12-20T00:00:00Z',
    builtAt: '2026-12-20T00:05:00Z',
    repo: 'JayHome137/TexasHoldem',
    branch: 'main',
  };

  try {
    const manager = new UpdateManager({
      buildInfo,
      dataDir: tmpDir,
      triggerFilePath: triggerFile,
      statusFilePath: statusFile,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            sha: '9999999aaaaaaa8888888',
            commit: {
              message: 'feat: shiny update\ndetails',
              committer: { date: '2026-12-20T06:00:00Z' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });

    const payload = await manager.getVersionPayload({ refresh: true, activeTablesCount: 0 });
    assert.equal(payload.remote.status, 'update_available');
    assert.equal(payload.remote.latestShortSha, '9999999');
    assert.equal(payload.remote.latestMessage, 'feat: shiny update');
    assert.equal(payload.updateCapability.canRemoteTrigger, true);
    assert.equal(payload.updateCapability.mode, 'trigger_file');

    const triggered = manager.triggerManualUpdate({
      requestedBy: 'tester',
      targetSha: '9999999aaaaaaa8888888',
    });
    assert.equal(triggered.ok, true);
    assert.equal(triggered.job.status, 'running');
    assert.equal(fs.existsSync(triggerFile), true);
    assert.equal(fs.existsSync(statusFile), true);

    const reqJson = JSON.parse(fs.readFileSync(triggerFile, 'utf8'));
    assert.equal(reqJson.targetSha, '9999999aaaaaaa8888888');
    assert.equal(reqJson.requestedBy, 'tester');

    // Duplicate trigger while running is rejected cleanly
    const dup = manager.triggerManualUpdate({ requestedBy: 'tester2' });
    assert.equal(dup.ok, false);

    // Offline fallback test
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

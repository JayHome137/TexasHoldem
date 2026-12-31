import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addPlayerToTable, createTableState } from '../src/shared/pokerEngine';
import { HoldemDatabase } from './db';
import { DeviceHandoffManager } from './deviceHandoff';
import {
  DISCONNECT_GRACE_MS,
  getDisconnectGraceMs,
  isRestorableRoomSnapshot,
  parseRoomSnapshot,
  prepareRestoredTableState,
  resolveOrPersistHandoffSecret,
  saveRoomSnapshotToDb,
  type PersistedRoomSnapshot,
} from './roomPersistence';

test('getDisconnectGraceMs retains PIN-protected seats permanently and keeps 10m grace otherwise', () => {
  assert.equal(getDisconnectGraceMs(false), DISCONNECT_GRACE_MS);
  assert.equal(getDisconnectGraceMs(true), null);
  assert.equal(DISCONNECT_GRACE_MS, 10 * 60 * 1000);
});

test('room snapshots and 4-digit seat PINs survive SQLite close & restart with persisted HMAC secret', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velvet-room-persist-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const now = 1_750_000_000_000;

  try {
    // Boot #1: create room + seat + PIN + save snapshot
    const db1 = new HoldemDatabase({ dbPath });
    const secret1 = resolveOrPersistHandoffSecret(db1, undefined);
    assert.ok(secret1.length >= 32);
    const handoff1 = new DeviceHandoffManager(secret1);
    assert.equal(handoff1.setSeatPin('Z8K2Q1', 'p_alice', '2580', now).ok, true);

    const state = createTableState('Z8K2Q1', 10, 20, 2000);
    addPlayerToTable(state, { id: 'p_alice', name: 'Alice', avatar: 'spade', isBot: false });
    state.hostId = 'p_alice';
    state.phase = 'preflop';
    state.currentTurnPlayerId = 'p_alice';
    state.turnTimeoutSec = 30;
    state.turnDeadline = now - 5_000; // stale deadline before shutdown
    const alice = state.players.find((p) => p.id === 'p_alice')!;
    alice.connected = true;
    alice.chips = 1850;

    const snapshot: PersistedRoomSnapshot = {
      version: 1,
      roomId: 'Z8K2Q1',
      tableName: '周末私局',
      createdAt: now - 60_000,
      lastActivityAt: now,
      isDefault: false,
      creatorId: 'p_alice',
      creatorSecret: 'sec_creator_123',
      creatorUid: 'uid_alice',
      state,
      chatHistory: [],
      seatSecrets: { p_alice: 'sec_alice_456' },
      playerUids: { p_alice: 'uid_alice' },
      departedChips: { p_old: 900 },
      departedContributors: [],
      consecutiveTimeouts: { p_alice: 1 },
      botStats: {},
      handRecordedForHandNumber: 3,
      seatPins: handoff1.exportRoomPins('Z8K2Q1'),
    };
    saveRoomSnapshotToDb(db1, snapshot, now);
    db1.close();

    // Boot #2: reopen SQLite, verify persisted HMAC secret & PIN & restored TableState
    const db2 = new HoldemDatabase({ dbPath });
    const secret2 = resolveOrPersistHandoffSecret(db2, undefined);
    assert.equal(secret2, secret1, 'Persisted HMAC secret must stay identical across restarts');
    const handoff2 = new DeviceHandoffManager(secret2);

    const rows = db2.listRoomSnapshots();
    assert.equal(rows.length, 1);
    const restored = parseRoomSnapshot(rows[0].snapshotJson);
    assert.ok(restored);
    assert.equal(restored.roomId, 'Z8K2Q1');
    assert.equal(restored.tableName, '周末私局');
    assert.equal(restored.creatorSecret, 'sec_creator_123');
    assert.equal(restored.creatorUid, 'uid_alice');
    assert.equal(restored.seatSecrets.p_alice, 'sec_alice_456');
    assert.equal(restored.departedChips.p_old, 900);
    assert.equal(restored.handRecordedForHandNumber, 3);
    assert.equal(isRestorableRoomSnapshot(restored, now + 60_000), true);
    assert.equal(
      isRestorableRoomSnapshot(restored, now + 365 * 24 * 60 * 60 * 1000),
      true,
      'Custom room snapshots must be retained permanently until explicitly deleted'
    );

    // Prepare restored state: human disconnected, stale turn deadline refreshed cleanly
    const bootNow = now + 30_000;
    prepareRestoredTableState(restored.state, bootNow);
    const restoredAlice = restored.state.players.find((p) => p.id === 'p_alice')!;
    assert.equal(restoredAlice.connected, false);
    assert.equal(restoredAlice.chips, 1850);
    assert.equal(restored.state.turnDeadline, bootNow + 30_000);

    // PIN hash verifies identically after restart
    handoff2.importRoomPins(restored.roomId, restored.seatPins);
    assert.equal(handoff2.hasSeatPin('Z8K2Q1', 'p_alice'), true);
    assert.equal(handoff2.verifySeatPin('Z8K2Q1', 'p_alice', '2580', bootNow).ok, true);
    assert.equal(handoff2.verifySeatPin('Z8K2Q1', 'p_alice', '9999', bootNow).ok, false);

    // Deleting snapshot removes it permanently
    db2.deleteRoomSnapshot('Z8K2Q1');
    assert.equal(db2.listRoomSnapshots().length, 0);
    db2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('default CLUB01 snapshot remains restorable even past idle TTL and malformed JSON returns null', () => {
  const club = parseRoomSnapshot(
    JSON.stringify({
      version: 1,
      roomId: 'CLUB01',
      tableName: '俱乐部大厅桌',
      createdAt: 1,
      lastActivityAt: 1,
      isDefault: true,
      state: createTableState('CLUB01', 10, 20, 2000),
    })
  );
  assert.ok(club);
  assert.equal(isRestorableRoomSnapshot(club, Date.now()), true);
  assert.equal(parseRoomSnapshot('{not-json'), null);

  // Opponent profiler snapshot survives PersistedRoomSnapshot serialize/parse round-trip
  const withProfiler = parseRoomSnapshot(
    JSON.stringify({
      version: 1,
      roomId: 'PROF01',
      tableName: '读牌持久化测试',
      createdAt: 1000,
      lastActivityAt: 2000,
      isDefault: false,
      state: createTableState('PROF01', 10, 20, 2000),
      opponentProfiler: {
        stats: {
          hero: {
            playerId: 'hero',
            handsObserved: 12,
            vpipHands: 7,
            pfrHands: 4,
            limpHands: 1,
            threeBetOpps: 5,
            threeBetCount: 2,
            foldTo3BetOpps: 1,
            foldTo3BetCount: 0,
            cbetOpps: 4,
            cbetCount: 4,
            foldToCbetOpps: 0,
            foldToCbetCount: 0,
            foldToBetOpps: 2,
            foldToBetCount: 0,
            postflopBetsRaises: 10,
            postflopCalls: 2,
            checkRaises: 1,
            overbets: 5,
            riverBets: 3,
            riverFaceBetOpps: 1,
            riverCallCount: 1,
            riverFoldCount: 0,
            riverBigBetFaceOpps: 0,
            riverBigBetCallCount: 0,
            showdownHeroCalls: 0,
            botBluffsCaughtByPlayer: 0,
            sawFlopHands: 7,
            showdownBluffsCaught: 0,
            showdownValueBets: 1,
            showdownHands: 2,
            wonAtShowdownHands: 1,
            turnBarrelOpps: 2,
            turnBarrelCount: 2,
            nonShowdownWins: 5,
          },
        },
        recentWindows: {},
      },
    })
  );
  assert.ok(withProfiler?.opponentProfiler);
  assert.equal(withProfiler?.opponentProfiler?.stats.hero.nonShowdownWins, 5);
});

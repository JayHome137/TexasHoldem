import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyIncomingTableState,
  clientSupportsHandHistorySync,
  planHandHistorySync,
  withHandHistorySyncParam,
} from './handHistorySync';
import {
  addPlayerToTable,
  createTableState,
  sanitizeHandReplayRecord,
  sanitizeTableForPlayer,
} from './pokerEngine';
import type { ClientTableView, HandReplayRecord } from './types';

function makeHand(
  handNumber: number,
  options: { p2Revealed?: boolean; pot?: number } = {}
): HandReplayRecord {
  return {
    handNumber,
    timestamp: 1_700_000_000_000 + handNumber * 10_000,
    smallBlind: 10,
    bigBlind: 20,
    pot: options.pot ?? 100,
    dealerSeatIndex: 0,
    smallBlindSeatIndex: 0,
    bigBlindSeatIndex: 1,
    communityCards: [],
    winners: [
      {
        playerId: 'p1',
        playerName: 'Alice',
        amount: options.pot ?? 100,
        handName: '高牌',
        bestCards: [],
        netChange: (options.pot ?? 100) / 2,
      },
    ],
    players: [
      {
        id: 'p1',
        name: 'Alice',
        seatIndex: 0,
        chipsAfter: 2050,
        netChange: 50,
        folded: false,
        allIn: false,
        revealed: false,
        holeCards: [
          { rank: 14, suit: 'spades' },
          { rank: 13, suit: 'spades' },
        ],
      },
      {
        id: 'p2',
        name: 'Bob',
        seatIndex: 1,
        chipsAfter: 1950,
        netChange: -50,
        folded: true,
        allIn: false,
        revealed: Boolean(options.p2Revealed),
        holeCards: [
          { rank: 7, suit: 'clubs' },
          { rank: 2, suit: 'diamonds' },
        ],
      },
    ],
    actions: [],
    potTimeline: [],
  };
}

function makeView(roomId: string, handHistory: HandReplayRecord[]): ClientTableView {
  const state = createTableState(roomId, 10, 20, 2000);
  state.handHistory = handHistory;
  return sanitizeTableForPlayer(state, 'p1');
}

test('query param negotiation helpers', () => {
  assert.equal(withHandHistorySyncParam('wss://poker.example.com/ws'), 'wss://poker.example.com/ws?historySync=1');
  assert.equal(withHandHistorySyncParam('ws://localhost:3000/ws?foo=bar'), 'ws://localhost:3000/ws?foo=bar&historySync=1');
  assert.equal(withHandHistorySyncParam('ws://localhost:3000/ws?historySync=0'), 'ws://localhost:3000/ws?historySync=1');

  assert.equal(clientSupportsHandHistorySync('/ws?historySync=1'), true);
  assert.equal(clientSupportsHandHistorySync('/ws?foo=1&historySync=1'), true);
  assert.equal(clientSupportsHandHistorySync('/ws?historySync=0'), false);
  assert.equal(clientSupportsHandHistorySync('/ws'), false);
  assert.equal(clientSupportsHandHistorySync(undefined), false);
});

test('planHandHistorySync handles initial, unchanged, append, reveal, and sliding window', () => {
  const max = 3;
  const h1 = makeHand(1);
  const h2 = makeHand(2);
  const h3 = makeHand(3);
  const h4 = makeHand(4);

  const p0 = planHandHistorySync(null, 1, 'p1', [], max);
  assert.equal(p0.kind, 'full');

  const pEmptySame = planHandHistorySync(p0.nextCursor, 1, 'p1', [], max);
  assert.equal(pEmptySame.kind, 'unchanged');

  const pFirst = planHandHistorySync(pEmptySame.nextCursor, 1, 'p1', [h1], max);
  // Sending 1 of 1 changed records falls back to full.
  assert.equal(pFirst.kind, 'full');

  const pSame = planHandHistorySync(pFirst.nextCursor, 1, 'p1', [h1], max);
  assert.equal(pSame.kind, 'unchanged');

  const pAppend2 = planHandHistorySync(pSame.nextCursor, 1, 'p1', [h1, h2], max);
  assert.equal(pAppend2.kind, 'patch');
  assert.deepEqual(pAppend2.changedRecords.map((r) => r.handNumber), [2]);

  const h2Revealed = makeHand(2, { p2Revealed: true });
  const pReveal = planHandHistorySync(pAppend2.nextCursor, 1, 'p1', [h1, h2Revealed], max);
  assert.equal(pReveal.kind, 'patch');
  assert.deepEqual(pReveal.changedRecords.map((r) => r.handNumber), [2]);
  assert.equal(pReveal.changedRecords[0].players[1].revealed, true);

  const pAppend3 = planHandHistorySync(pReveal.nextCursor, 1, 'p1', [h1, h2Revealed, h3], max);
  assert.equal(pAppend3.kind, 'patch');
  assert.deepEqual(pAppend3.changedRecords.map((r) => r.handNumber), [3]);

  // Sliding window at cap: [1, 2, 3] -> [2, 3, 4] patches only hand 4.
  const pSlide = planHandHistorySync(pAppend3.nextCursor, 1, 'p1', [h2Revealed, h3, h4], max);
  assert.equal(pSlide.kind, 'patch');
  assert.deepEqual(pSlide.changedRecords.map((r) => r.handNumber), [4]);
});

test('planHandHistorySync falls back to full on room/viewer change or unexpected removals', () => {
  const max = 5;
  const records = [makeHand(1), makeHand(2), makeHand(3)];
  const initial = planHandHistorySync(null, 10, 'p1', records, max);

  assert.equal(planHandHistorySync(initial.nextCursor, 11, 'p1', records, max).kind, 'full');
  assert.equal(planHandHistorySync(initial.nextCursor, 10, 'p2', records, max).kind, 'full');
  // Leading drop while below maxRecords
  assert.equal(planHandHistorySync(initial.nextCursor, 10, 'p1', [records[1], records[2]], max).kind, 'full');
  // Gap deletion
  assert.equal(planHandHistorySync(initial.nextCursor, 10, 'p1', [records[0], records[2]], max).kind, 'full');
  // Cleared history
  assert.equal(planHandHistorySync(initial.nextCursor, 10, 'p1', [], max).kind, 'full');
  // Oversized input
  assert.equal(
    planHandHistorySync(initial.nextCursor, 10, 'p1', [makeHand(1), makeHand(2), makeHand(3), makeHand(4), makeHand(5), makeHand(6)], max).kind,
    'full'
  );
  // Non-ascending order
  assert.equal(planHandHistorySync(initial.nextCursor, 10, 'p1', [records[1], records[0]], max).kind, 'full');
});

test('applyIncomingTableState preserves reference on unchanged and rehydrates patches accurately', () => {
  const h1 = sanitizeHandReplayRecord(makeHand(1), 'p1');
  const h2 = sanitizeHandReplayRecord(makeHand(2), 'p1');
  const h2Revealed = sanitizeHandReplayRecord(makeHand(2, { p2Revealed: true }), 'p1');
  const h3 = sanitizeHandReplayRecord(makeHand(3), 'p1');

  const v1 = applyIncomingTableState(null, makeView('ROOM1', [h1]));
  assert.deepEqual(v1.analytics.handHistory, [h1]);

  const vUnchanged = applyIncomingTableState(v1, makeView('ROOM1', []), { mode: 'unchanged' });
  assert.equal(vUnchanged.analytics.handHistory, v1.analytics.handHistory);

  // Different room never inherits previous room history.
  const vOtherRoom = applyIncomingTableState(v1, makeView('ROOM2', []), { mode: 'unchanged' });
  assert.deepEqual(vOtherRoom.analytics.handHistory, []);

  // Append + replace + sliding window trim (cap = 2).
  const v2 = applyIncomingTableState(vUnchanged, makeView('ROOM1', []), {
    mode: 'patch',
    records: [h2],
    maxRecords: 2,
  });
  assert.deepEqual(v2.analytics.handHistory.map((r) => r.handNumber), [1, 2]);
  assert.equal(v2.analytics.handHistory[1].players[1].holeCards, null);

  const v2Reveal = applyIncomingTableState(v2, makeView('ROOM1', []), {
    mode: 'patch',
    records: [h2Revealed],
    maxRecords: 2,
  });
  assert.equal(v2Reveal.analytics.handHistory.length, 2);
  assert.equal(v2Reveal.analytics.handHistory[1].players[1].revealed, true);
  assert.deepEqual(v2Reveal.analytics.handHistory[1].players[1].holeCards, [
    { rank: 7, suit: 'clubs' },
    { rank: 2, suit: 'diamonds' },
  ]);

  const v3 = applyIncomingTableState(v2Reveal, makeView('ROOM1', []), {
    mode: 'patch',
    records: [h3],
    maxRecords: 2,
  });
  assert.deepEqual(v3.analytics.handHistory.map((r) => r.handNumber), [2, 3]);
});

test('sanitizeHandReplayRecord and includeHandHistory option preserve privacy and view parity', () => {
  const state = createTableState('PRIV01', 10, 20, 2000);
  addPlayerToTable(state, { id: 'p1', name: 'Alice' });
  addPlayerToTable(state, { id: 'p2', name: 'Bob' });
  state.handHistory = [makeHand(1), makeHand(2, { p2Revealed: true })];

  const fullForP1 = sanitizeTableForPlayer(state, 'p1');
  const slimForP1 = sanitizeTableForPlayer(state, 'p1', { includeHandHistory: false });

  assert.equal(slimForP1.analytics.handHistory.length, 0);
  assert.equal(fullForP1.analytics.handHistory[0].players[1].holeCards, null);
  assert.notEqual(fullForP1.analytics.handHistory[0].players[0].holeCards, null);
  assert.notEqual(fullForP1.analytics.handHistory[1].players[1].holeCards, null);

  assert.deepEqual(
    { ...slimForP1, analytics: { ...slimForP1.analytics, handHistory: fullForP1.analytics.handHistory } },
    fullForP1
  );
});

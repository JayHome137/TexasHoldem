import assert from 'node:assert/strict';
import test from 'node:test';
import { EmailAuthStore } from './authStore';
import {
  HoldemDatabase,
  MAX_STORED_ACCOUNT_HANDS,
  MAX_STORED_HANDS_PER_ROOM,
} from './db';
import { evaluateGtoSpot } from './gtoCoach';
import { persistCompletedHandRecord, resolveCompletedHandRecord } from './handPersistence';
import { backfillLegacyHandArchives } from './handArchiveBackfill';
import { computeNormalizedPointsDelta, LeaderboardStore } from './leaderboard';
import { SlidingWindowRateLimiter } from './rateLimiter';
import {
  addPlayerToTable,
  applyPlayerAction,
  computeSidePots,
  createTableState,
  removePlayerFromTable,
  startNewHand,
} from '../src/shared/pokerEngine';

test('SQLite EmailAuthStore persists accounts, revokes tokens on logout, and blocks client stat spoofing', async () => {
  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    const store = new EmailAuthStore({
      database: db,
      sessionSecret: 'test-sqlite-session-secret-0123456789',
      emailSender: async () => ({ delivered: false, mode: 'preview' }),
    });

    const t0 = 1_750_000_000_000;
    const req = await store.requestOtp('gto@velvet.club', t0);
    assert.equal(req.ok, true);

    const verified = store.verifyOtp(
      'gto@velvet.club',
      req.previewCode!,
      { displayName: '牌桌高手', avatar: 'crown' },
      t0 + 1000
    );
    assert.equal(verified.ok, true);
    const token = verified.token!;
    const uid = verified.profile!.uid;

    // Attempt to spoof 99,999,999 points via syncMatchOutcome -> MUST be ignored
    const afterSpoof = store.syncMatchOutcome(
      uid,
      {
        playerName: '牌桌高手',
        points: 99_999_999,
        netChips: 99_999_999,
        handsPlayed: 500,
        handsWon: 500,
        bestHandName: '皇家同花顺',
        bestHandScore: 99_999_999,
        updatedAt: t0 + 2000,
        achievements: ['royal_legend', 'mega_pot'],
      },
      'spade',
      t0 + 2000
    );
    assert.equal(afterSpoof?.points, 1000);
    assert.equal(afterSpoof?.handsPlayed, 0);
    assert.deepEqual(afterSpoof?.achievements, []);
    assert.equal(afterSpoof?.avatar, 'spade');

    // Authoritative server-side recording DOES update stats & persists to SQLite
    const authUpdate = store.recordAuthoritativeHandOutcome(
      uid,
      {
        netChips: 400,
        normalizedPointsDelta: 220,
        won: true,
        potWon: 800,
        wasAllIn: true,
        handName: '同花',
        handScore: 5 * Math.pow(15, 5),
        handCategory: 5,
        currentChips: 2400,
        startingChips: 2000,
        bigBlind: 20,
      },
      t0 + 3000
    );
    assert.equal(authUpdate?.profile.points, 1220);
    assert.equal(authUpdate?.profile.handsWon, 1);
    assert.ok(authUpdate?.profile.achievements.includes('first_blood'));

    // Reload a fresh EmailAuthStore instance against the same SQLite DB to verify persistence
    const reloaded = new EmailAuthStore({
      database: db,
      sessionSecret: 'test-sqlite-session-secret-0123456789',
    });
    const sessionBeforeLogout = reloaded.verifySessionToken(token, t0 + 5000);
    assert.equal(sessionBeforeLogout?.points, 1220);
    assert.equal(sessionBeforeLogout?.handsWon, 1);

    // Revoke token on logout -> token must immediately become invalid
    assert.equal(reloaded.revokeSessionToken(token, t0 + 6000), true);
    assert.equal(reloaded.verifySessionToken(token, t0 + 6001), null);
  } finally {
    db.close();
  }
});

test('SQLite reload preserves a legitimate zero point balance for accounts and leaderboard entries', async () => {
  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    const store = new EmailAuthStore({
      database: db,
      sessionSecret: 'test-sqlite-session-secret-0123456789',
      emailSender: async () => ({ delivered: false, mode: 'preview' }),
    });

    const t0 = 1_760_000_000_000;
    const req = await store.requestOtp('zero@velvet.club', t0);
    assert.equal(req.ok, true);
    const verified = store.verifyOtp(
      'zero@velvet.club',
      req.previewCode!,
      { displayName: '归零选手' },
      t0 + 1000
    );
    assert.equal(verified.ok, true);
    const uid = verified.profile!.uid;

    const zeroed = store.recordAuthoritativeHandOutcome(
      uid,
      {
        netChips: -5000,
        normalizedPointsDelta: -5000,
        won: false,
        currentChips: 0,
        startingChips: 2000,
        bigBlind: 20,
      },
      t0 + 2000
    );
    assert.equal(zeroed?.profile.points, 0);

    // A legitimate 0 balance must survive a reload instead of resetting to 1000.
    const reloaded = new EmailAuthStore({
      database: db,
      sessionSecret: 'test-sqlite-session-secret-0123456789',
    });
    assert.equal(reloaded.getProfileByUid(uid)?.points, 0);

    const lb = new LeaderboardStore({ database: db });
    lb.recordHandOutcome({
      playerName: '归零选手',
      uid: 'u_zero_lb',
      netChips: -5000,
      won: false,
      bigBlind: 20,
    });
    assert.equal(lb.getPlayerProfile('归零选手', 'u_zero_lb').points, 0);

    const lbReloaded = new LeaderboardStore({ database: db });
    assert.equal(lbReloaded.getPlayerProfile('归零选手', 'u_zero_lb').points, 0);
  } finally {
    db.close();
  }
});

test('SQLite LeaderboardStore normalizes bot-practice farming and separates ranked vs practice entries', () => {
  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    const lb = new LeaderboardStore({ database: db });

    // High-stake bot farming (10,000 BB room, winning 200,000 chips vs bot) should be heavily capped/normalized
    const botFarmDelta = computeNormalizedPointsDelta({
      netChips: 200_000,
      bigBlind: 10_000,
      won: true,
      isPracticeWithBots: true,
    });
    const humanWinDelta = computeNormalizedPointsDelta({
      netChips: 400,
      bigBlind: 20,
      won: true,
      isPracticeWithBots: false,
    });
    // Both won 20 BB, so human ranked win must yield strictly more points than bot practice
    assert.ok(
      humanWinDelta > botFarmDelta,
      `Expected human 20BB win (${humanWinDelta}) > bot 20BB win (${botFarmDelta})`
    );
    assert.ok(botFarmDelta <= 100, `Bot farm 20BB delta (${botFarmDelta}) must stay bounded`);

    lb.runBatch(() => {
      lb.recordHandOutcome({
        playerName: '真人冠军',
        uid: 'u_ranked_1',
        isPracticeWithBots: false,
        netChips: 1600,
        won: true,
        bigBlind: 20,
      });
      lb.recordHandOutcome({
        playerName: '陪练玩家',
        uid: 'u_practice_1',
        isPracticeWithBots: true,
        netChips: 1600,
        won: true,
        bigBlind: 20,
      });
    });

    const ranked = lb.getRankedList(30, 'ranked');
    const practice = lb.getRankedList(30, 'practice');
    assert.ok(ranked.some((e) => e.playerName === '真人冠军'));
    assert.ok(!ranked.some((e) => e.playerName === '陪练玩家'));
    assert.ok(practice.some((e) => e.playerName === '陪练玩家'));

    // Verify persistence across reload
    const lb2 = new LeaderboardStore({ database: db });
    assert.ok(lb2.getRankedList(30, 'ranked').some((e) => e.playerName === '真人冠军'));
  } finally {
    db.close();
  }
});

test('SlidingWindowRateLimiter enforces window cap and releases after expiry', () => {
  const limiter = new SlidingWindowRateLimiter({ maxRequests: 3, windowMs: 10_000 });
  const t0 = 1_000_000;

  assert.equal(limiter.consume('1.2.3.4', t0).allowed, true);
  assert.equal(limiter.consume('1.2.3.4', t0 + 1000).allowed, true);
  assert.equal(limiter.consume('1.2.3.4', t0 + 2000).allowed, true);

  const blocked = limiter.consume('1.2.3.4', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 7);

  // Different IP is unaffected
  assert.equal(limiter.consume('5.6.7.8', t0 + 3000).allowed, true);

  // After window expires, IP is allowed again
  assert.equal(limiter.consume('1.2.3.4', t0 + 11_000).allowed, true);
});

test('computeSidePots itemizes main pot and side pot accurately for multiway all-ins', () => {
  const table = createTableState('SIDE_POTS', 10, 20, 2000);
  addPlayerToTable(table, { id: 'short', name: 'Short', chips: 100 });
  addPlayerToTable(table, { id: 'mid', name: 'Mid', chips: 300 });
  addPlayerToTable(table, { id: 'deep', name: 'Deep', chips: 600 });

  startNewHand(table, () => 0.4, 1000);
  // Short jams 100, Mid jams 300, Deep calls 300 -> Main pot = 300 (3 players), Side pot = 400 (mid + deep)
  while (table.phase === 'preflop' && table.currentTurnPlayerId) {
    const actor = table.players.find((p) => p.id === table.currentTurnPlayerId)!;
    if (actor.id === 'short') {
      applyPlayerAction(table, 'short', { type: 'raise', amount: 100 }, 1100, { stepAllIn: true });
    } else if (actor.id === 'mid') {
      applyPlayerAction(table, 'mid', { type: 'raise', amount: 300 }, 1200, { stepAllIn: true });
    } else {
      applyPlayerAction(table, 'deep', { type: 'call' }, 1300, { stepAllIn: true });
    }
  }

  const pots = computeSidePots(table);
  assert.equal(pots.length, 2);
  assert.equal(pots[0].isMain, true);
  assert.equal(pots[0].amount, 300);
  assert.equal(pots[0].eligiblePlayerIds.length, 3);
  assert.equal(pots[1].isMain, false);
  assert.equal(pots[1].amount, 400);
  assert.equal(pots[1].eligiblePlayerIds.length, 2);
});

test('passive fold via removePlayerFromTable advances directly into stepped all-in runout when <2 able-to-act remain', () => {
  const table = createTableState('PASSIVE_ALLIN', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'P1', chips: 100 });
  addPlayerToTable(table, { id: 'p2', name: 'P2', chips: 500 });
  addPlayerToTable(table, { id: 'p3', name: 'P3', chips: 500 });

  startNewHand(table, () => 0.4, 1000);
  // p1 (seat 0, BTN) jams 100, p2 calls 100, p3 calls 100 -> advances to flop
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 100 }, 1100, { stepAllIn: true });
  applyPlayerAction(table, 'p2', { type: 'call' }, 1200, { stepAllIn: true });
  applyPlayerAction(table, 'p3', { type: 'call' }, 1300, { stepAllIn: true });
  assert.equal(table.phase, 'flop');
  // p2 acts first on flop; p2 checks -> now p3's turn. If p2 leaves? Wait: if p3 (non-turn? no, p2 already acted)
  // Let's have p2 check (so p2.actedThisRound = true, currentBet = 0), now it's p3's turn -> p3 leaves!
  applyPlayerAction(table, 'p2', { type: 'check' }, 1400, { stepAllIn: true });
  assert.equal(table.currentTurnPlayerId, 'p3');
  removePlayerFromTable(table, 'p3');
  // Because removePlayerFromTable now passes { stepAllIn: true }, hand enters stepped allInRunout instead of skipping straight to showdown
  assert.equal(table.allInRunout, true);
  assert.equal(table.phase, 'flop');
});

test('SQLite hand_history persists replays, redacts unrevealed hole cards, and passes ping()', () => {
  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    assert.equal(db.ping(), true);
    db.recordHandHistory('CLUB01', {
      handNumber: 7,
      timestamp: 1_750_000_000_000,
      smallBlind: 10,
      bigBlind: 20,
      pot: 460,
      communityCards: [
        { suit: 'spades', rank: 14 },
        { suit: 'hearts', rank: 12 },
        { suit: 'clubs', rank: 7 },
        { suit: 'diamonds', rank: 3 },
        { suit: 'spades', rank: 2 },
      ],
      winners: [],
      players: [
        {
          id: 'p1',
          name: 'Hero',
          seatIndex: 0,
          chipsAfter: 2230,
          netChange: 230,
          folded: false,
          allIn: false,
          revealed: true,
          holeCards: [
            { suit: 'spades', rank: 14 },
            { suit: 'diamonds', rank: 13 },
          ],
        },
        {
          id: 'p2',
          name: 'Folder',
          seatIndex: 1,
          chipsAfter: 1770,
          netChange: -230,
          folded: true,
          allIn: false,
          revealed: false,
          holeCards: [
            { suit: 'clubs', rank: 9 },
            { suit: 'hearts', rank: 8 },
          ],
        },
      ],
      actions: [],
      potTimeline: [],
    });

    const rows = db.getRoomHandHistory('CLUB01', 10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].handNumber, 7);
    assert.equal(rows[0].pot, 460);
    assert.ok(rows[0].players[0].holeCards !== null);
    assert.equal(rows[0].players[1].holeCards, null); // Unrevealed folded cards redacted
  } finally {
    db.close();
  }
});

test('evaluateGtoSpot validates duplicate cards and produces accurate preflop & postflop GTO advice', () => {
  const dup = evaluateGtoSpot({
    holeCards: [
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 14 },
    ],
  });
  assert.equal(dup.ok, false);

  const pre = evaluateGtoSpot({
    holeCards: [
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 13 },
    ],
    position: 'UTG',
    pot: 30,
    toCall: 20,
    effectiveStack: 2000,
    bigBlind: 20,
    opponents: 5,
    facingRaises: 0,
  });
  assert.equal(pre.ok, true);
  if (pre.ok) {
    assert.equal(pre.canonicalHand, 'AKs');
    assert.equal(pre.recommendedAction, 'raise');
  }

  const post = evaluateGtoSpot({
    holeCards: [
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 12 },
    ],
    communityCards: [
      { suit: 'spades', rank: 13 },
      { suit: 'spades', rank: 9 },
      { suit: 'spades', rank: 4 },
    ],
    position: 'BTN',
    pot: 120,
    toCall: 0,
    effectiveStack: 1800,
    bigBlind: 20,
    opponents: 1,
  });
  assert.equal(post.ok, true);
  if (post.ok) {
    assert.equal(post.street, 'flop');
    assert.ok((post.equity ?? 0) > 0.85);
    assert.equal(post.recommendedAction, 'raise');
  }
});

test('multi-hand persistence in the same room saves hand #1 through #4 without skipping (Issue #2 regression)', () => {
  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    const table = createTableState('MULTI_HAND', 10, 20, 2000);
    addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
    addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });

    for (let handIdx = 1; handIdx <= 4; handIdx++) {
      startNewHand(table, () => 0.25 + handIdx * 0.1, 10_000 + handIdx * 1000);
      assert.equal(table.handNumber, handIdx);
      const actorId = table.currentTurnPlayerId!;
      const foldRes = applyPlayerAction(table, actorId, { type: 'fold' }, 10_100 + handIdx * 1000);
      assert.equal(foldRes.ok, true);
      assert.equal(table.phase, 'showdown');

      const matched = resolveCompletedHandRecord(table.handHistory, table.handNumber);
      assert.ok(matched, `Expected hand #${handIdx} to resolve from handHistory`);
      assert.equal(matched!.handNumber, handIdx);

      const persisted = persistCompletedHandRecord(
        db,
        table.roomId,
        table.handHistory,
        table.handNumber
      );
      assert.ok(persisted);
    }

    const saved = db.getRoomHandHistory('MULTI_HAND', 10);
    assert.equal(saved.length, 4, `Expected all 4 consecutive hands saved, got ${saved.length}`);
    assert.deepEqual(
      saved.map((h) => h.handNumber),
      [4, 3, 2, 1]
    );

    // Re-recording hand #4 after a voluntary reveal updates in place without creating duplicates
    const latest = resolveCompletedHandRecord(table.handHistory, 4)!;
    latest.players[0].revealed = true;
    persistCompletedHandRecord(db, table.roomId, table.handHistory, 4);
    const afterUpdate = db.getRoomHandHistory('MULTI_HAND', 10);
    assert.equal(afterUpdate.length, 4);
    assert.equal(afterUpdate[0].handNumber, 4);
    assert.equal(afterUpdate[0].players[0].revealed, true);
  } finally {
    db.close();
  }
});

test('long-term archive retains >2000 cap, paginates with beforeHand, isolates private hole cards, caches reviews, and tracks cross-room account history', () => {
  assert.ok(MAX_STORED_HANDS_PER_ROOM >= 2000, `Expected room retention >= 2000, got ${MAX_STORED_HANDS_PER_ROOM}`);
  assert.ok(MAX_STORED_ACCOUNT_HANDS >= 5000, `Expected account retention >= 5000, got ${MAX_STORED_ACCOUNT_HANDS}`);

  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    const roomId = 'LONG_TERM_1';
    for (let handNumber = 1; handNumber <= 160; handNumber++) {
      const rec = {
        handNumber,
        timestamp: 1_800_000_000_000 + handNumber * 1000,
        smallBlind: 100,
        bigBlind: 200,
        dealerSeatIndex: 0,
        smallBlindSeatIndex: 0,
        bigBlindSeatIndex: 1,
        pot: 400 + handNumber,
        communityCards: [],
        winners: [
          {
            playerId: 'p1',
            playerName: 'Hero',
            amount: 400 + handNumber,
            handName: '高牌',
            bestCards: [],
            netChange: 200,
          },
        ],
        players: [
          {
            id: 'p1',
            name: 'Hero',
            seatIndex: 0,
            chipsAfter: 20000 + handNumber * 10,
            netChange: 200,
            folded: false,
            allIn: false,
            revealed: false,
            holeCards: [
              { rank: 14 as const, suit: 'spades' as const },
              { rank: 13 as const, suit: 'spades' as const },
            ],
          },
          {
            id: 'p2',
            name: 'Villain',
            seatIndex: 1,
            chipsAfter: 20000 - handNumber * 10,
            netChange: -200,
            folded: true,
            allIn: false,
            revealed: false,
            holeCards: [
              { rank: 7 as const, suit: 'clubs' as const },
              { rank: 2 as const, suit: 'diamonds' as const },
            ],
          },
        ],
        actions: [],
        potTimeline: [],
      };
      persistCompletedHandRecord(
        db,
        roomId,
        [rec],
        handNumber,
        MAX_STORED_HANDS_PER_ROOM,
        {
          playerUids: { p1: 'uid_hero' },
          context: { squidEnabled: handNumber > 100, bounty27Enabled: false, bounty68Enabled: false },
        }
      );
    }

    assert.equal(db.countRoomHandHistory(roomId), 160);
    const page1 = db.getRoomHandHistory(roomId, 50);
    assert.equal(page1.length, 50);
    assert.equal(page1[0].handNumber, 160);
    assert.equal(page1[49].handNumber, 111);
    // Public replay strips unrevealed hole cards
    assert.equal(page1[0].players[0].holeCards, null);
    assert.equal(page1[0].players[1].holeCards, null);

    const page2 = db.getRoomHandHistory(roomId, 50, page1[49].handNumber);
    assert.equal(page2.length, 50);
    assert.equal(page2[0].handNumber, 110);
    assert.equal(page2[49].handNumber, 61);

    // Private archive retains Hero's unrevealed hole cards & context flags
    const priv105 = db.getPrivateRoomHand(roomId, 105, { uid: 'uid_hero' });
    assert.ok(priv105);
    assert.equal(priv105!.matchedHeroId, 'p1');
    assert.equal(priv105!.context.squidEnabled, true);
    assert.equal(priv105!.record.players[0].holeCards?.length, 2);

    const priv50 = db.getPrivateRoomHand(roomId, 50, { playerId: 'p1' });
    assert.equal(priv50?.context.squidEnabled, false);

    // Review cache stores and retrieves per-hand reports cleanly (even via uid match)
    const mockReport = {
      handNumber: 105,
      timestamp: 1_800_000_105_000,
      smallBlind: 100,
      bigBlind: 200,
      pot: 505,
      heroId: 'p1',
      heroName: 'Hero',
      heroPosition: 'BTN',
      heroHoleCards: null,
      canonicalHand: 'AKs',
      communityCards: [],
      showdownOpponents: [],
      netChips: 200,
      netBB: 1,
      outcome: 'win' as const,
      wonByFold: true,
      heroFinalHandName: null,
      headline: 'Mock review',
      overallSummary: 'Cached report summary',
      streets: [],
      strengthsFound: [],
      lessonsLearned: [],
      teaching: {
        topic: 'Mock teaching',
        principle: 'Principle',
        formulaOrRule: 'Rule',
        nextHandDrill: 'Drill',
      },
    };
    db.saveCachedHandReview(roomId, 105, 'p1', 'uid_hero', mockReport.timestamp, mockReport);
    const cachedByUid = db.getCachedHandReview(roomId, 105, 'different_device_id', 'uid_hero');
    assert.equal(cachedByUid?.headline, 'Mock review');
    const roomCache = db.getCachedHandReviewsForRoom(roomId, 'different_device_id', 'uid_hero');
    assert.equal(roomCache.size, 1);

    // Account hand history accumulates across multiple rooms independently of room deletion
    for (let i = 1; i <= 3; i++) {
      db.recordAccountHandHistory({
        uid: 'uid_hero',
        roomId: i <= 2 ? 'RM_A' : 'RM_B',
        handNumber: i,
        timestamp: 1_900_000_000_000 + i * 1000,
        bigBlind: i === 3 ? 400 : 200,
        smallBlind: i === 3 ? 200 : 100,
        vpip: i !== 2,
        pfr: i === 1,
        limp: false,
        threeBetOpp: i === 3,
        threeBet: false,
        cbetOpp: false,
        cbet: false,
        foldToBetOpp: false,
        foldToBet: false,
        sawFlop: i === 1,
        wtsd: false,
        wonAtShowdown: false,
        won: i === 1,
        allIn: false,
        allInWon: false,
        postflopBetsRaises: i === 1 ? 1 : 0,
        postflopCalls: 0,
        earlyPos: false,
        latePos: true,
        netChips: i === 1 ? 600 : -200,
        netBB: i === 1 ? 3 : -1,
        optimalDecisions: 1,
        acceptableDecisions: 0,
        inaccuracies: 0,
        mistakes: i === 3 ? 1 : 0,
        detectedPattern: 'balanced',
        squidEnabled: i === 3,
        bounty27Enabled: false,
        bounty68Enabled: i === 3,
      });
    }
    const summary = db.getAccountHandArchiveSummary('uid_hero');
    assert.equal(summary.totalHands, 3);
    assert.equal(summary.roomCount, 2);
    const pts = db.getAccountHandPoints('uid_hero', 100);
    assert.equal(pts.length, 3);
    assert.equal(pts[0].roomId, 'RM_A');
    assert.equal(pts[2].roomId, 'RM_B');
    assert.equal(pts[2].squidEnabled, true);
    assert.equal(pts[2].bounty68Enabled, true);
    assert.equal(pts[2].mistakeDecisions, 1);
  } finally {
    db.close();
  }
});

test('backfillLegacyHandArchives copies legacy hand_history, upgrades from snapshot full cards, stays idempotent, and maps only verified playerUids', () => {
  const db = new HoldemDatabase({ dbPath: ':memory:' });
  try {
    const table = createTableState('BF01', 100, 200, 20000);
    addPlayerToTable(table, { id: 'p_hero', name: 'Hero', chips: 20000 });
    addPlayerToTable(table, { id: 'p_bot', name: 'Bot', chips: 20000 });

    // Hand 1 saved only to legacy public `hand_history` (stripped hole cards)
    startNewHand(table, () => 0.31, 1000);
    applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'fold' }, 1100);
    const h1 = resolveCompletedHandRecord(table.handHistory, 1)!;
    db.recordHandHistory('BF01', h1);

    // Hand 2 saved to legacy public `hand_history` AND still present in live room snapshot with unrevealed hole cards
    startNewHand(table, () => 0.42, 2000);
    applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'fold' }, 2100);
    const h2 = resolveCompletedHandRecord(table.handHistory, 2)!;
    db.recordHandHistory('BF01', h2);

    const first = backfillLegacyHandArchives(db, [
      {
        roomId: 'BF01',
        startingChips: 20000,
        playerUids: { p_hero: 'uid_verified' },
        context: { squidEnabled: true, bounty27Enabled: false, bounty68Enabled: true },
        handHistory: table.handHistory,
      },
    ]);
    assert.equal(first.skipped, false);
    assert.equal(first.privateInserted, 2);
    assert.equal(first.privateUpgraded, 2);
    assert.equal(first.accountInserted, 2);
    assert.ok(first.reviewsCached >= 1);

    // Private archive got upgraded with Hero's unrevealed cards
    const p2 = db.getPrivateRoomHand('BF01', 2, { uid: 'uid_verified' });
    assert.ok(p2);
    assert.equal(p2!.context.squidEnabled, true);
    assert.equal(p2!.context.bounty68Enabled, true);
    const heroSnap = p2!.record.players.find((pl) => pl.id === 'p_hero');
    assert.equal(heroSnap?.holeCards?.length, 2);

    // Account archive strictly contains verified uid only (no unmapped bot row)
    const accSummary = db.getAccountHandArchiveSummary('uid_verified');
    assert.equal(accSummary.totalHands, 2);
    assert.equal(db.getAccountHandArchiveSummary('p_bot').totalHands, 0);

    // Running backfill again is a strict no-op
    const second = backfillLegacyHandArchives(db, [
      {
        roomId: 'BF01',
        startingChips: 20000,
        playerUids: { p_hero: 'uid_verified' },
        context: { squidEnabled: true },
        handHistory: table.handHistory,
      },
    ]);
    assert.equal(second.skipped, true);
    assert.equal(second.privateInserted, 0);
    assert.equal(second.accountInserted, 0);
  } finally {
    db.close();
  }
});

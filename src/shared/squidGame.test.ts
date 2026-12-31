import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addPlayerToTable,
  applyPlayerAction,
  createTableState,
  rebindPlayerIdInTable,
  removePlayerFromTable,
  sanitizeTableForPlayer,
  startNewHand,
} from './pokerEngine';
import {
  computeSquidUnitChipValue,
  getSquidTierMultiplier,
  processSquidGameOnHandEnd,
  sanitizeSquidGameConfig,
  settleSquidRound,
  updateSquidGameSettings,
} from './squidGame';
import type { TableState } from './types';

function createSeatedTable(
  count: number,
  extra?: Parameters<typeof createTableState>[7],
  startingChips = 2000
): TableState {
  const state = createTableState('SQ01', 10, 20, startingChips, 30, true, false, extra);
  for (let i = 0; i < count; i++) {
    addPlayerToTable(state, { id: `p${i + 1}`, name: `Player${i + 1}` });
  }
  return state;
}

/** Plays a hand where every actor except `winnerId` folds, guaranteeing `winnerId` wins uncontested. */
function playHandToSoleWinner(state: TableState, winnerId: string, now = Date.now()): void {
  const started = startNewHand(state, () => 0.42, now);
  assert.equal(started.ok, true, `startNewHand failed: ${started.error}`);
  let guard = 0;
  while (state.phase !== 'showdown' && guard < 40) {
    guard++;
    const actorId = state.currentTurnPlayerId;
    assert.ok(actorId, 'expected an active turn player');
    if (actorId === winnerId) {
      const res = applyPlayerAction(state, actorId, { type: 'raise', amount: state.bigBlind * 3 }, now + guard * 10);
      if (!res.ok) {
        const callRes = applyPlayerAction(state, actorId, { type: 'call' }, now + guard * 10);
        assert.equal(callRes.ok, true, `winner action failed: ${callRes.error}`);
      }
    } else {
      const res = applyPlayerAction(state, actorId, { type: 'fold' }, now + guard * 10);
      assert.equal(res.ok, true, `fold failed: ${res.error}`);
    }
  }
  assert.equal(state.phase, 'showdown');
  assert.equal(state.winners.length, 1);
  assert.equal(state.winners[0].playerId, winnerId);
}

function totalTableChips(state: TableState): number {
  return state.players.reduce((s, p) => s + p.chips, 0);
}

test('Squid Game defaults to OFF and leaves normal Holdem untouched', () => {
  const state = createSeatedTable(4);
  assert.equal(state.squidGame, null);
  const before = totalTableChips(state);
  playHandToSoleWinner(state, 'p1');
  assert.equal(state.squidGame, null);
  assert.equal(totalTableChips(state), before);
  const view = sanitizeTableForPlayer(state, 'p1');
  assert.equal(view.squidGame, null);
  assert.equal(view.players[0].squidParticipant, undefined);
});

test('sanitizeSquidGameConfig clamps extraSquidsK (3..4), bountyValue, baseMultiplier, and sorts tiers', () => {
  const cfg = sanitizeSquidGameConfig({
    enabled: true,
    mode: 'multi_n_plus_k',
    extraSquidsK: 99,
    bountyUnit: 'bb',
    bountyValue: 2.3,
    baseMultiplier: 2,
    tiers: [
      { minSquids: 7, multiplier: 8 },
      { minSquids: 3, multiplier: 2 },
      { minSquids: 5, multiplier: 4 },
      { minSquids: 6, multiplier: 3 }, // non-increasing vs 4x -> dropped
    ],
  });
  assert.equal(cfg.extraSquidsK, 4);
  assert.equal(cfg.bountyValue, 2.5);
  assert.equal(cfg.baseMultiplier, 2);
  assert.equal(computeSquidUnitChipValue(cfg, 20), 100); // 2.5 * 20 * 2
  assert.deepEqual(
    cfg.tiers.map((t) => [t.minSquids, t.multiplier]),
    [
      [3, 2],
      [5, 4],
      [7, 8],
    ]
  );

  // Switching to N+4 with default preset auto-loads 3/5/7/9 -> 2/4/8/16x
  const n4Default = sanitizeSquidGameConfig({
    enabled: true,
    mode: 'multi_n_plus_k',
    extraSquidsK: 4,
  });
  assert.deepEqual(
    n4Default.tiers.map((t) => [t.minSquids, t.multiplier]),
    [
      [3, 2],
      [5, 4],
      [7, 8],
      [9, 16],
    ]
  );

  const lowK = sanitizeSquidGameConfig({ enabled: true, extraSquidsK: -3 });
  assert.equal(lowK.extraSquidsK, 3);
});

test('Classic N-1 single squid: max 1 per player, already-safe win deals 0, last 0-squid pays all winners with chip conservation', () => {
  const state = createSeatedTable(4, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 2, // unit = 100
    },
  });
  const totalBefore = totalTableChips(state);

  // Hand 1: p1 wins -> gets squid #1 (remaining 2/3)
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.totalSquids, 3);
  assert.equal(state.squidGame?.remainingSquids, 2);
  assert.equal(state.squidGame?.counts.p1, 1);

  // Hand 2: p1 wins again -> already has 1 squid, NO new squid dealt!
  playHandToSoleWinner(state, 'p1', 2000);
  assert.equal(state.squidGame?.remainingSquids, 2);
  assert.equal(state.squidGame?.counts.p1, 1);
  assert.equal(state.squidGame?.lastAward?.awarded, false);
  assert.equal(state.squidGame?.lastAward?.reason, 'already_safe');
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);
  assert.equal(state.players.find((p) => p.id === 'p1')!.revealed, true);

  // Hand 3: p2 wins -> gets squid #2 (remaining 1/3)
  playHandToSoleWinner(state, 'p2', 3000);
  assert.equal(state.squidGame?.remainingSquids, 1);
  assert.equal(state.squidGame?.counts.p2, 1);

  // Hand 4: p3 wins -> gets squid #3 (remaining 0/3) -> triggers settlement!
  // p4 (0 squids) pays 100 each to p1, p2, p3 (total -300)
  playHandToSoleWinner(state, 'p3', 4000);
  assert.equal(state.squidGame?.roundActive, false);
  const report = state.squidGame?.lastSettlement;
  if (!report) throw new Error('expected settlement report');
  assert.equal(report.roundNumber, 1);
  assert.equal(report.unitChipValue, 100);
  assert.equal(report.loserCount, 1);
  assert.equal(report.winnerCount, 3);
  assert.equal(report.totalTransferred, 300);
  assert.equal(report.allSafe, false);
  assert.equal(report.anyTruncated, false);

  const p4Summary = report.players.find((p) => p.playerId === 'p4')!;
  assert.equal(p4Summary.role, 'loser');
  assert.equal(p4Summary.actualNet, -300);
  for (const wId of ['p1', 'p2', 'p3']) {
    const summary: (typeof report.players)[number] | undefined = report.players.find(
      (p) => p.playerId === wId
    );
    if (!summary) throw new Error(`missing summary for ${wId}`);
    assert.equal(summary.role, 'winner');
    assert.equal(summary.actualNet, 100);
  }
  assert.equal(totalTableChips(state), totalBefore);
});

test('Multi-Squid N+k tiered edition: must deal all N+k squids and applies whole-stack 3/5/7 doubling (2x/4x/8x)', () => {
  // 4 players, N+3 = 7 squids, unit = 1BB * 1 = 20 chips
  const state = createSeatedTable(4, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3,
      bountyUnit: 'bb',
      bountyValue: 1,
      baseMultiplier: 1,
      tiers: [
        { minSquids: 3, multiplier: 2 },
        { minSquids: 5, multiplier: 4 },
        { minSquids: 7, multiplier: 8 },
      ],
    },
  });
  const totalBefore = totalTableChips(state);

  // Hand 1 (first pot double in N+3): p1 gets 2 squids, remaining 5/7
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.counts.p1, 2);
  assert.equal(state.squidGame?.lastAward?.firstPotDouble, true);
  assert.equal(state.squidGame?.lastAward?.awardedCount, 2);
  // 0 -> 2 crosses 1st squid -> mandatory reveal!
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);
  assert.equal(state.players.find((p) => p.id === 'p1')!.revealed, true);

  // Give p1 3 more squids -> total 5 (4x -> 5 * 4 * 20 = 400 per loser)
  // Give p2 2 squids (1x -> 2 * 1 * 20 = 40 per loser)
  // p3 and p4 have 0 squids (both are losers!)
  for (let i = 0; i < 3; i++) {
    playHandToSoleWinner(state, 'p1', 2000 + i * 1000);
  }
  // Still 2 squids left -> MUST NOT settle yet!
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.remainingSquids, 2);
  assert.equal(state.squidGame?.counts.p1, 5);
  assert.equal(getSquidTierMultiplier(5, state.squidGame!.config), 4);

  // Verify client view exposes multiplier badge
  const clientView = sanitizeTableForPlayer(state, 'p1');
  const p1View = clientView.players.find((p) => p.id === 'p1')!;
  assert.equal(p1View.squidCount, 5);
  assert.equal(p1View.squidMultiplier, 4);
  assert.equal(p1View.squidParticipant, true);

  // Hand 6: p2 wins -> 1 squid, remaining 1 -> still active!
  playHandToSoleWinner(state, 'p2', 7000);
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.remainingSquids, 1);

  // Hand 7: p2 wins -> 2nd squid, remaining 0 -> SETTLEMENT!
  playHandToSoleWinner(state, 'p2', 8000);
  assert.equal(state.squidGame?.roundActive, false);
  const report = state.squidGame?.lastSettlement;
  assert.ok(report);
  assert.equal(report.totalSquids, 7);
  assert.equal(report.loserCount, 2);
  assert.equal(report.winnerCount, 2);
  // Each loser (p3, p4) owes p1 5*4*20=400 and p2 2*1*20=40 -> 440 each -> total 880
  assert.equal(report.totalTransferred, 880);
  assert.equal(report.players.find((p) => p.playerId === 'p1')!.actualNet, 800);
  assert.equal(report.players.find((p) => p.playerId === 'p2')!.actualNet, 80);
  assert.equal(report.players.find((p) => p.playerId === 'p3')!.actualNet, -440);
  assert.equal(report.players.find((p) => p.playerId === 'p4')!.actualNet, -440);
  assert.equal(totalTableChips(state), totalBefore);
});

test('Multi-Squid N+4 7-squid sweep awards 2 on first & last pot (badge count = billable count, 8x tier)', () => {
  const state = createSeatedTable(
    3,
    {
      squidGame: {
        enabled: true,
        mode: 'multi_n_plus_k',
        extraSquidsK: 4, // N+4 = 7 squids
        bountyUnit: 'chips',
        bountyValue: 10,
        baseMultiplier: 1,
      },
    },
    5000
  );
  const totalBefore = totalTableChips(state);

  // Hand 1: p1 wins first pot -> gets 2 squids directly (remaining 5/7), forced reveal (0 -> 2 crosses 1st)
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.counts.p1, 2);
  assert.equal(state.squidGame?.remainingSquids, 5);
  assert.equal(state.squidGame?.firstSquidHolderId, 'p1');
  assert.equal(state.squidGame?.lastAward?.firstPotDouble, true);
  assert.equal(state.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);
  assert.equal(state.players.find((p) => p.id === 'p1')!.revealed, true);

  // Hand 2: p1 gets 1 more -> 3 squids (2 -> 3 crosses 3rd -> forced reveal + 2x tier!)
  playHandToSoleWinner(state, 'p1', 2000);
  assert.equal(state.squidGame?.counts.p1, 3);
  assert.equal(state.squidGame?.remainingSquids, 4);
  assert.equal(state.squidGame?.lastAward?.tierMultiplier, 2);
  assert.equal(state.squidGame?.lastAward?.tierUnlocked, true);
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);
  assert.equal(state.players.find((p) => p.id === 'p1')!.revealed, true);

  // Hand 3: p1 gets 1 more -> 4 squids -> default rule forces reveal for every Squid pot winner
  playHandToSoleWinner(state, 'p1', 3000);
  assert.equal(state.squidGame?.counts.p1, 4);
  assert.equal(state.squidGame?.remainingSquids, 3);
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);
  assert.equal(state.players.find((p) => p.id === 'p1')!.revealed, true);

  // Hand 4: p1 gets 1 more -> 5 squids (remaining 2/7) -> 4x tier
  playHandToSoleWinner(state, 'p1', 4000);
  assert.equal(state.squidGame?.counts.p1, 5);
  assert.equal(state.squidGame?.remainingSquids, 2);
  assert.equal(state.squidGame?.lastAward?.tierMultiplier, 4);

  // Hand 5: closing pot (remaining === 2) -> gets 2 squids directly (5 -> 7, 8x tier) & settles!
  playHandToSoleWinner(state, 'p1', 5000);
  assert.equal(state.squidGame?.lastAward?.lastPotDouble, true);
  assert.equal(state.squidGame?.lastAward?.awardedCount, 2);

  const report = state.squidGame?.lastSettlement;
  assert.ok(report);
  assert.equal(report.loserCount, 2);
  assert.equal(report.winnerCount, 1);
  // Strictly quantity-based: 7 actual squids * 8x * 10 = 560 per loser -> 1120 total (no bonusUnits!)
  const p1Sum = report.players.find((p) => p.playerId === 'p1')!;
  assert.equal(p1Sum.squidCount, 7);
  assert.equal(p1Sum.bonusUnits, undefined);
  assert.equal(p1Sum.effectiveUnits, 7);
  assert.equal(p1Sum.isFirstSquidHolder, true);
  assert.equal(p1Sum.isLastSquidHolder, true);
  assert.equal(p1Sum.tierMultiplier, 8);
  assert.equal(p1Sum.actualNet, 1120);
  assert.equal(report.players.find((p) => p.playerId === 'p2')!.actualNet, -560);
  assert.equal(report.players.find((p) => p.playerId === 'p3')!.actualNet, -560);
  assert.equal(totalTableChips(state), totalBefore);
});

test('N+4 quantity double: first pot (2) + 1 normal = 3 squids @ 2x = 6x unit value, last pot takes remaining 2, and 9 squids hits 16x', () => {
  const state = createSeatedTable(
    6,
    {
      squidGame: {
        enabled: true,
        mode: 'multi_n_plus_k',
        extraSquidsK: 4, // N+4 = 10 squids
        bountyUnit: 'chips',
        bountyValue: 10,
        baseMultiplier: 1,
      },
    },
    10_000
  );
  const totalBefore = totalTableChips(state);

  // p1 wins Hand 1 (first pot -> 2 squids) + Hand 2 (1 squid) = 3 squids @ 2x = 60 per loser
  playHandToSoleWinner(state, 'p1', 1000);
  playHandToSoleWinner(state, 'p1', 2000);
  assert.equal(state.squidGame?.counts.p1, 3);
  assert.equal(state.squidGame?.remainingSquids, 7);

  // p2 wins remaining 7 squids: 5 hands x 1 + closing pot (remaining === 2) x 2 = 7 @ 8x = 560 per loser
  for (let i = 0; i < 6; i++) {
    playHandToSoleWinner(state, 'p2', 3000 + i * 1000);
  }
  const report = state.squidGame?.lastSettlement;
  assert.ok(report);
  const p1 = report.players.find((p) => p.playerId === 'p1')!;
  const p2 = report.players.find((p) => p.playerId === 'p2')!;
  assert.equal(p1.squidCount, 3);
  assert.equal(p1.effectiveUnits, 3);
  assert.equal(p1.tierMultiplier, 2);
  assert.equal(p1.actualNet, 60 * 4); // 4 losers (p3..p6)
  assert.equal(p2.squidCount, 7);
  assert.equal(p2.effectiveUnits, 7);
  assert.equal(p2.tierMultiplier, 8);
  assert.equal(p2.actualNet, 560 * 4);
  assert.equal(totalTableChips(state), totalBefore);

  // 9-squid tier check -> 16x
  assert.equal(getSquidTierMultiplier(9, state.squidGame!.config), 16);
});

test('N+4 settlement ignores stale legacy bonusUnits so billable units strictly match squidCount', () => {
  const state = createSeatedTable(
    3,
    {
      squidGame: {
        enabled: true,
        mode: 'multi_n_plus_k',
        extraSquidsK: 4,
        bountyUnit: 'chips',
        bountyValue: 100,
        baseMultiplier: 1,
      },
    },
    5000
  );
  startNewHand(state, () => 0.4, 1000);
  state.phase = 'showdown';
  state.squidGame!.counts = { p1: 2, p2: 5, p3: 0 };
  state.squidGame!.bonusUnits = { p1: 1, p2: 1 }; // simulate stale pre-change snapshot
  state.squidGame!.squidsDealt = 7;
  state.squidGame!.remainingSquids = 0;

  const report = settleSquidRound(state, 2000);
  assert.ok(report);
  assert.equal(report.players.find((p) => p.playerId === 'p1')!.actualNet, 200);
  assert.equal(report.players.find((p) => p.playerId === 'p2')!.actualNet, 2000); // 5 * 4x * 100
  assert.equal(report.players.find((p) => p.playerId === 'p3')!.actualNet, -2200);
});

test('N+4 split carryover protects the closing 2-squid tail pack (never shrinks tail pot to 1)', () => {
  const makeSplit = (state: TableState, now: number) => {
    startNewHand(state, () => 0.3, now);
    state.phase = 'showdown';
    state.winners = [
      { playerId: 'p1', playerName: 'Player1', amount: 50, handName: '顺子', bestCards: [], netChange: 0 },
      { playerId: 'p2', playerName: 'Player2', amount: 50, handName: '顺子', bestCards: [], netChange: 0 },
    ];
    processSquidGameOnHandEnd(state, now + 500);
  };

  // Case A: 3 players (N+4 = 7), remaining = 4 -> 2 consecutive splits cap carryover at 1 -> win 2 -> leaves 2 -> tail pot gets 2!
  const s1 = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 4,
      bountyUnit: 'chips',
      bountyValue: 20,
      baseMultiplier: 1,
      endOnAllSafe: false,
    },
  });
  playHandToSoleWinner(s1, 'p1', 1000); // 2 dealt, 5 left
  playHandToSoleWinner(s1, 'p2', 2000); // 3 dealt, 4 left
  assert.equal(s1.squidGame?.remainingSquids, 4);
  makeSplit(s1, 3000);
  assert.equal(s1.squidGame?.carryoverSquids, 1);
  makeSplit(s1, 4000);
  assert.equal(s1.squidGame?.carryoverSquids, 1); // capped so next win leaves 2!
  playHandToSoleWinner(s1, 'p3', 5000);
  assert.equal(s1.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(s1.squidGame?.remainingSquids, 2);
  makeSplit(s1, 6000);
  assert.equal(s1.squidGame?.carryoverSquids, 0);
  playHandToSoleWinner(s1, 'p3', 7000);
  assert.equal(s1.squidGame?.lastAward?.lastPotDouble, true);
  assert.equal(s1.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(s1.squidGame?.roundActive, false);

  // Case B: remaining = 3 -> split does NOT increase carryover -> win 1 -> leaves 2 -> tail pot gets 2!
  const s2 = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 4,
      bountyUnit: 'chips',
      bountyValue: 20,
      baseMultiplier: 1,
      endOnAllSafe: false,
    },
  });
  playHandToSoleWinner(s2, 'p1', 1000); // 5 left
  playHandToSoleWinner(s2, 'p2', 2000); // 4 left
  playHandToSoleWinner(s2, 'p1', 3000); // 3 left
  assert.equal(s2.squidGame?.remainingSquids, 3);
  makeSplit(s2, 4000);
  assert.equal(s2.squidGame?.carryoverSquids, 0);
  playHandToSoleWinner(s2, 'p3', 5000);
  assert.equal(s2.squidGame?.lastAward?.awardedCount, 1);
  assert.equal(s2.squidGame?.remainingSquids, 2);
  playHandToSoleWinner(s2, 'p3', 6000);
  assert.equal(s2.squidGame?.lastAward?.lastPotDouble, true);
  assert.equal(s2.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(s2.squidGame?.roundActive, false);

  // Case C: 2-player N+4 (total 6) Hand 1 split x3 -> carryover capped at 2 -> winner gets 4, leaving 2 -> tail pot gets 2!
  const s3 = createSeatedTable(2, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 4,
      bountyUnit: 'chips',
      bountyValue: 20,
      baseMultiplier: 1,
      endOnAllSafe: false,
    },
  });
  makeSplit(s3, 1000);
  assert.equal(s3.squidGame?.carryoverSquids, 1);
  makeSplit(s3, 2000);
  assert.equal(s3.squidGame?.carryoverSquids, 2);
  makeSplit(s3, 3000);
  assert.equal(s3.squidGame?.carryoverSquids, 2); // capped: 6 - 2(first) - 2(tail) = 2!
  playHandToSoleWinner(s3, 'p1', 4000);
  assert.equal(s3.squidGame?.lastAward?.firstPotDouble, true);
  assert.equal(s3.squidGame?.lastAward?.awardedCount, 4);
  assert.equal(s3.squidGame?.remainingSquids, 2);
  playHandToSoleWinner(s3, 'p2', 5000);
  assert.equal(s3.squidGame?.lastAward?.lastPotDouble, true);
  assert.equal(s3.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(s3.squidGame?.roundActive, false);
});

test('Multi-Squid N+k all-safe round (0 losers after all N+k dealt) settles cleanly with 0 transfers', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3, // N+3 = 6 squids
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 1,
      endOnAllSafe: false,
    },
  });
  const totalBefore = totalTableChips(state);

  playHandToSoleWinner(state, 'p1', 1000); // N+3 first pot double -> 2 squids
  playHandToSoleWinner(state, 'p2', 2000);
  playHandToSoleWinner(state, 'p3', 3000);
  // All 3 players already have >=1 squid, yet endOnAllSafe=false & remainingSquids = 2 -> MUST NOT settle early!
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.remainingSquids, 2);

  playHandToSoleWinner(state, 'p2', 4000);
  playHandToSoleWinner(state, 'p3', 5000);
  assert.equal(state.squidGame?.roundActive, false);
  const report = state.squidGame?.lastSettlement;
  assert.ok(report);
  assert.equal(report.allSafe, true);
  assert.equal(report.loserCount, 0);
  assert.equal(report.totalTransferred, 0);
  assert.equal(report.transfers.length, 0);
  assert.equal(totalTableChips(state), totalBefore);
});

test('Split pot awards NO squid and rolls over to stack next hand (2, 3...) capped by remainingSquids', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3, // N+3 = 6 squids
      bountyUnit: 'bb',
      bountyValue: 2,
      baseMultiplier: 1,
    },
  });
  // Hand 1 (N+3 first pot double): p1 wins 2 squids (remaining 4/6)
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.counts.p1, 2);
  assert.equal(state.squidGame?.remainingSquids, 4);
  assert.equal(state.squidGame?.carryoverSquids, 0);

  // Hand 2: split pot -> awards 0 squids, carryover becomes 1 (next hand worth 2 squids!)
  startNewHand(state, () => 0.3, 2000);
  state.phase = 'showdown';
  state.winners = [
    { playerId: 'p1', playerName: 'Player1', amount: 100, handName: '顺子', bestCards: [], netChange: 0 },
    { playerId: 'p2', playerName: 'Player2', amount: 100, handName: '顺子', bestCards: [], netChange: 0 },
  ];
  assert.equal(processSquidGameOnHandEnd(state, 2500), null);
  assert.equal(state.squidGame?.remainingSquids, 4);
  assert.equal(state.squidGame?.carryoverSquids, 1);
  assert.equal(state.squidGame?.lastAward?.awarded, false);
  assert.equal(state.squidGame?.lastAward?.reason, 'split_pot');
  assert.equal(state.squidGame?.lastAward?.carryoverAfter, 1);

  // Hand 3: p1 wins sole pot -> receives 2 squids at once! Jumps 2 -> 4 squids and unlocks 2x tier immediately!
  playHandToSoleWinner(state, 'p1', 3000);
  assert.equal(state.squidGame?.counts.p1, 4);
  assert.equal(state.squidGame?.remainingSquids, 2);
  assert.equal(state.squidGame?.carryoverSquids, 0);
  assert.equal(state.squidGame?.lastAward?.awarded, true);
  assert.equal(state.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(state.squidGame?.lastAward?.tierMultiplier, 2);
  assert.equal(state.squidGame?.lastAward?.tierUnlocked, true);
  // Crossing 3rd squid (2 -> 4) triggers mandatory reveal!
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);

  // Consecutive splits while remainingSquids = 2 -> carryover caps at 1 (cannot exceed remaining 2 squids)
  for (let i = 0; i < 3; i++) {
    startNewHand(state, () => 0.3, 4000 + i * 1000);
    state.phase = 'showdown';
    state.winners = [
      { playerId: 'p2', playerName: 'Player2', amount: 50, handName: '两对', bestCards: [], netChange: 0 },
      { playerId: 'p3', playerName: 'Player3', amount: 50, handName: '两对', bestCards: [], netChange: 0 },
    ];
    processSquidGameOnHandEnd(state, 4500 + i * 1000);
  }
  assert.equal(state.squidGame?.carryoverSquids, 1);

  // Next sole win by p2 takes all 2 remaining squids and settles the round!
  const chipsBefore = totalTableChips(state);
  playHandToSoleWinner(state, 'p2', 8000);
  assert.equal(state.squidGame?.roundActive, false);
  assert.equal(state.squidGame?.carryoverSquids, 0);
  assert.equal(state.squidGame?.lastAward?.awardedCount, 2);
  assert.equal(state.squidGame?.lastSettlement?.players.find((p) => p.playerId === 'p2')?.squidCount, 2);
  assert.equal(state.squidGame?.lastSettlement?.players.find((p) => p.playerId === 'p2')?.tierMultiplier, 1);
  assert.equal(totalTableChips(state), chipsBefore);
});

test('N+3 Hand 1 split pot + Hand 2 sole win grants 3 squids (2 first-pot double + 1 carryover) and forces reveal', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3, // N+3 = 6 squids
      bountyUnit: 'chips',
      bountyValue: 20,
      baseMultiplier: 1,
    },
  });
  startNewHand(state, () => 0.3, 1000);
  state.phase = 'showdown';
  state.winners = [
    { playerId: 'p1', playerName: 'Player1', amount: 100, handName: '顺子', bestCards: [], netChange: 0 },
    { playerId: 'p2', playerName: 'Player2', amount: 100, handName: '顺子', bestCards: [], netChange: 0 },
  ];
  processSquidGameOnHandEnd(state, 1500);
  assert.equal(state.squidGame?.squidsDealt, 0);
  assert.equal(state.squidGame?.carryoverSquids, 1);

  playHandToSoleWinner(state, 'p1', 2000);
  assert.equal(state.squidGame?.counts.p1, 3);
  assert.equal(state.squidGame?.lastAward?.firstPotDouble, true);
  assert.equal(state.squidGame?.lastAward?.awardedCount, 3);
  assert.equal(state.squidGame?.lastAward?.tierMultiplier, 2);
  assert.equal(state.squidGame?.lastAward?.forcedReveal, true);
  assert.equal(state.players.find((p) => p.id === 'p1')!.revealed, true);
});

test('Classic N-1 split pot awards NO squid and does not exceed max 1 squid per player', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 1,
    },
  });
  startNewHand(state, () => 0.3, 1000);
  state.phase = 'showdown';
  state.winners = [
    { playerId: 'p1', playerName: 'Player1', amount: 100, handName: '顺子', bestCards: [], netChange: 0 },
    { playerId: 'p2', playerName: 'Player2', amount: 100, handName: '顺子', bestCards: [], netChange: 0 },
  ];
  processSquidGameOnHandEnd(state, 1500);
  assert.equal(state.squidGame?.carryoverSquids, 0);
  assert.equal(state.squidGame?.remainingSquids, 2);

  playHandToSoleWinner(state, 'p1', 2000);
  assert.equal(state.squidGame?.counts.p1, 1);
  assert.equal(state.squidGame?.remainingSquids, 1);
});

test('Short-stack loser pro-rata truncation strictly conserves total table chips with Largest Remainder rounding', () => {
  const state = createSeatedTable(4, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3, // N+3 = 7
      bountyUnit: 'chips',
      bountyValue: 100,
      baseMultiplier: 1,
    },
  });
  // Initialize round
  startNewHand(state, () => 0.4, 1000);
  state.phase = 'showdown';
  // Force counts: p1=3 (2x -> owed 600), p2=2 (1x -> owed 200), p3=2 (1x -> owed 200), p4=0 (loser, owes 1000 total)
  state.squidGame!.counts = { p1: 3, p2: 2, p3: 2, p4: 0 };
  state.squidGame!.squidsDealt = 7;
  state.squidGame!.remainingSquids = 0;

  // Give p4 only 101 chips (indivisible across 600:200:200 = 3:1:1!)
  // Exact pro-rata: p1 = 60.6, p2 = 20.2, p3 = 20.2 -> base = 60, 20, 20 (sum 100), rem = 1 -> p1 gets +1 = 61!
  state.players.find((p) => p.id === 'p1')!.chips = 2000;
  state.players.find((p) => p.id === 'p2')!.chips = 2000;
  state.players.find((p) => p.id === 'p3')!.chips = 2000;
  state.players.find((p) => p.id === 'p4')!.chips = 101;
  const totalBefore = totalTableChips(state);

  const report = settleSquidRound(state, 2000);
  assert.ok(report);
  assert.equal(report.anyTruncated, true);
  assert.equal(report.totalTransferred, 101);
  assert.equal(state.players.find((p) => p.id === 'p4')!.chips, 0);
  assert.equal(report.players.find((p) => p.playerId === 'p1')!.actualNet, 61);
  assert.equal(report.players.find((p) => p.playerId === 'p2')!.actualNet, 20);
  assert.equal(report.players.find((p) => p.playerId === 'p3')!.actualNet, 20);
  assert.equal(report.players.find((p) => p.playerId === 'p4')!.actualNet, -101);
  assert.equal(report.players.find((p) => p.playerId === 'p4')!.shortfall, 899);
  assert.equal(
    report.players.reduce((s, p) => s + p.actualNet, 0),
    0
  );
  assert.equal(totalTableChips(state), totalBefore);
});

test('Mid-round settings changes queue into pendingConfig and take effect only on the next round', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'chips',
      bountyValue: 40,
      baseMultiplier: 1,
    },
  });

  // Hand 1 starts Round 1 (classic N-1, total 2 squids, unit 40)
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.remainingSquids, 1);

  // Host switches mid-round to multi N+4 with unit 100
  const upd = updateSquidGameSettings(state, {
    enabled: true,
    mode: 'multi_n_plus_k',
    extraSquidsK: 4,
    bountyUnit: 'chips',
    bountyValue: 100,
    baseMultiplier: 1,
  });
  assert.equal(upd.ok, true);
  assert.equal(upd.queued, true);
  // Active round config MUST remain unchanged!
  assert.equal(state.squidGame?.config.mode, 'classic_n_minus_1');
  assert.equal(state.squidGame?.unitChipValue, 40);
  assert.equal(state.squidGame?.pendingConfig?.mode, 'multi_n_plus_k');

  // Hand 2 completes Round 1 -> settles at old unit 40, then promotes pendingConfig!
  playHandToSoleWinner(state, 'p2', 2000);
  assert.equal(state.squidGame?.roundActive, false);
  assert.equal(state.squidGame?.lastSettlement?.unitChipValue, 40);
  assert.equal(state.squidGame?.config.mode, 'multi_n_plus_k');
  assert.equal(state.squidGame?.config.extraSquidsK, 4);
  assert.equal(state.squidGame?.pendingConfig, null);

  // Hand 3 starts Round 2 with the new N+4 = 7 squids & unit 100!
  playHandToSoleWinner(state, 'p1', 3000);
  assert.equal(state.squidGame?.roundNumber, 2);
  assert.equal(state.squidGame?.totalSquids, 7);
  assert.equal(state.squidGame?.unitChipValue, 100);
});

test('rebindPlayerIdInTable migrates Squid Game participantIds, counts, and settlement history', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 2,
      bountyUnit: 'chips',
      bountyValue: 20,
      baseMultiplier: 1,
    },
  });
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.counts.p1, 2);

  const ok = rebindPlayerIdInTable(state, 'p1', 'p1_reconnected');
  assert.equal(ok, true);
  assert.equal(state.squidGame?.counts.p1, undefined);
  assert.equal(state.squidGame?.counts.p1_reconnected, 2);
  assert.equal(state.squidGame?.participantIds.includes('p1_reconnected'), true);
  assert.equal(state.squidGame?.lastAward?.awardedPlayerId, 'p1_reconnected');
});

test('Mid-round player leave adjusts Classic N-1 cleanly and cancels round when fewer than 2 remain', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 1,
    },
  });
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.remainingSquids, 1);

  // p2 (0 squids) leaves while p1 has 1 squid and p3 has 0 squids -> N-1 settles immediately (p3 pays p1 50)!
  const p1Before = state.players.find((p) => p.id === 'p1')!.chips;
  const p3Before = state.players.find((p) => p.id === 'p3')!.chips;
  removePlayerFromTable(state, 'p2');
  assert.equal(state.squidGame?.roundActive, false);
  assert.equal(state.players.find((p) => p.id === 'p1')!.chips, p1Before + 50);
  assert.equal(state.players.find((p) => p.id === 'p3')!.chips, p3Before - 50);
});

test('Mid-hand leave detaches departing player before fold-win settlement (no chip leak/duplication)', () => {
  const state = createSeatedTable(2, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'chips',
      bountyValue: 100,
      baseMultiplier: 1,
    },
  });
  startNewHand(state, () => 0.4, 1000);
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.remainingSquids, 1);

  const p1Before = state.players.find((p) => p.id === 'p1')!.chips;
  const p2Before = state.players.find((p) => p.id === 'p2')!.chips;
  const potBefore = state.pot;

  // p2 leaves mid-hand in a 2-player N-1 round -> must cancel round, NOT settle 100 chips against p2
  removePlayerFromTable(state, 'p2');
  assert.equal(state.squidGame?.roundActive, false);
  assert.equal(state.squidGame?.lastSettlement, null);
  // p1 gets pot win only, p2's departed chips were never touched by squid settlement
  assert.equal(state.players.find((p) => p.id === 'p1')!.chips, p1Before + potBefore);
  assert.equal(p2Before + p1Before + potBefore, 4000);
});

test('Deadlock guard settles/cancels round when all original participants bust while newcomers keep playing', () => {
  const state = createSeatedTable(2, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3, // total 5
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 1,
    },
  });
  playHandToSoleWinner(state, 'p1', 1000);
  assert.equal(state.squidGame?.roundActive, true);
  assert.equal(state.squidGame?.counts.p1, 2); // N+3 first pot double

  // Two newcomers join mid-round; original participants p1 and p2 both bust to 0 chips
  addPlayerToTable(state, { id: 'p3', name: 'Newcomer3' });
  addPlayerToTable(state, { id: 'p4', name: 'Newcomer4' });
  state.players.find((p) => p.id === 'p1')!.chips = 0;
  state.players.find((p) => p.id === 'p2')!.chips = 0;

  // Next hand starts with p3 & p4 -> deadlock guard settles Round 1 (0 chips paid since p2 has 0) and starts Round 2!
  startNewHand(state, () => 0.4, 2000);
  assert.equal(state.squidGame?.roundNumber, 2);
  assert.equal(state.squidGame?.roundActive, true);
  assert.deepEqual(state.squidGame?.participantIds, ['p3', 'p4']);
});

test('Submitting unchanged Squid config mid-round does not log spurious cancel message', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'chips',
      bountyValue: 40,
      baseMultiplier: 1,
    },
  });
  playHandToSoleWinner(state, 'p1', 1000);
  const logCountBefore = state.actionLog.length;
  const topLogBefore = state.actionLog[0];

  const res = updateSquidGameSettings(state, {
    enabled: true,
    mode: 'classic_n_minus_1',
    bountyUnit: 'chips',
    bountyValue: 40,
    baseMultiplier: 1,
  });
  assert.equal(res.ok, true);
  assert.equal(res.queued, false);
  assert.equal(state.actionLog.length, logCountBefore);
  assert.equal(state.actionLog[0], topLogBefore);
});

test('Multi-Squid N+k with default endOnAllSafe=true settles immediately once all players have >=1 squid', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3, // N+3 = 6 squids
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 1,
    },
  });
  playHandToSoleWinner(state, 'p1', 1000);
  playHandToSoleWinner(state, 'p2', 2000);
  assert.equal(state.squidGame?.roundActive, true);
  // Hand 3: p3 gets 1st squid -> all 3 participants are now safe -> early wash!
  playHandToSoleWinner(state, 'p3', 3000);
  assert.equal(state.squidGame?.roundActive, false);
  assert.equal(state.squidGame?.lastSettlement?.allSafe, true);
  assert.equal(state.squidGame?.lastSettlement?.totalTransferred, 0);
});

test('N+4 early all-safe wash does NOT grant fake last-squid bonus when remaining squids were not dealt', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 4, // N+4 = 7 squids
      bountyUnit: 'chips',
      bountyValue: 50,
      baseMultiplier: 1,
      endOnAllSafe: true,
    },
  });
  playHandToSoleWinner(state, 'p1', 1000); // 1st squid bonus
  playHandToSoleWinner(state, 'p2', 2000);
  playHandToSoleWinner(state, 'p3', 3000); // triggers early wash with 4 undealt
  const report = state.squidGame?.lastSettlement;
  assert.ok(report);
  assert.equal(report.allSafe, true);
  assert.equal(report.totalTransferred, 0);
  assert.equal(report.players.find((p) => p.playerId === 'p1')?.isFirstSquidHolder, true);
  assert.equal(report.players.find((p) => p.playerId === 'p3')?.isLastSquidHolder, false);
});

test('Side-pot multi-winner awards squid to the sole Main-Pot strongest-hand winner instead of treating as split pot', () => {
  const state = createSeatedTable(3, {
    squidGame: {
      enabled: true,
      mode: 'multi_n_plus_k',
      extraSquidsK: 3,
      bountyUnit: 'bb',
      bountyValue: 2,
      baseMultiplier: 1,
    },
  });
  startNewHand(state, () => 0.3, 1000);
  state.phase = 'showdown';
  // p1 (short stack) won Main Pot with Flush; p2 (deep stack) won Side Pot with Two Pair
  state.winners = [
    {
      playerId: 'p1',
      playerName: 'Player1',
      amount: 600,
      handName: '同花',
      bestCards: [
        { suit: 'clubs', rank: 14 },
        { suit: 'clubs', rank: 11 },
        { suit: 'clubs', rank: 9 },
        { suit: 'clubs', rank: 6 },
        { suit: 'clubs', rank: 3 },
      ],
      netChange: 400,
    },
    {
      playerId: 'p2',
      playerName: 'Player2',
      amount: 500,
      handName: '两对',
      bestCards: [
        { suit: 'clubs', rank: 14 },
        { suit: 'hearts', rank: 14 },
        { suit: 'clubs', rank: 6 },
        { suit: 'diamonds', rank: 6 },
        { suit: 'spades', rank: 13 },
      ],
      netChange: 100,
    },
  ];
  processSquidGameOnHandEnd(state, 1500);
  assert.equal(state.squidGame?.counts.p1, 2); // N+3 first pot double -> 2 squids
  assert.equal(state.squidGame?.counts.p2, 0);
  assert.equal(state.squidGame?.carryoverSquids, 0);
  assert.equal(state.squidGame?.lastAward?.awarded, true);
  assert.equal(state.squidGame?.lastAward?.awardedPlayerId, 'p1');
  assert.equal(state.squidGame?.lastAward?.firstPotDouble, true);
});

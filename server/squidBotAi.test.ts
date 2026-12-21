import test from 'node:test';
import assert from 'node:assert/strict';
import { addPlayerToTable, createTableState, startNewHand } from '../src/shared/pokerEngine';
import { chooseBotAction, computeSquidBotPressure } from './botAi';
import type { TableState } from '../src/shared/types';

function makeSquidTable(params: {
  mode: 'classic_n_minus_1' | 'multi_n_plus_k';
  counts: Record<string, number>;
  remainingSquids: number;
  totalSquids: number;
  unitChipValue?: number;
}): TableState {
  const state = createTableState('SQBOT', 10, 20, 2000, 30, true, false, {
    squidGame: {
      enabled: true,
      mode: params.mode,
      extraSquidsK: 3,
      bountyUnit: 'bb',
      bountyValue: 2,
      baseMultiplier: 1,
    },
  });
  for (const id of Object.keys(params.counts)) {
    addPlayerToTable(state, { id, name: id, isBot: true, botPersonality: 'balanced' });
  }
  startNewHand(state, () => 0.35, 1000);
  state.squidGame!.roundActive = true;
  state.squidGame!.participantIds = Object.keys(params.counts);
  state.squidGame!.counts = { ...params.counts };
  state.squidGame!.totalSquids = params.totalSquids;
  state.squidGame!.squidsDealt = params.totalSquids - params.remainingSquids;
  state.squidGame!.remainingSquids = params.remainingSquids;
  state.squidGame!.unitChipValue = params.unitChipValue ?? 40;
  return state;
}

test('computeSquidBotPressure returns neutral when Squid Game is off', () => {
  const state = createTableState('NORM', 10, 20, 2000);
  addPlayerToTable(state, { id: 'b1', name: 'B1', isBot: true });
  addPlayerToTable(state, { id: 'b2', name: 'B2', isBot: true });
  startNewHand(state, () => 0.5, 1000);

  const p = computeSquidBotPressure(state, 'b1', 'b2');
  assert.equal(p.active, false);
  assert.equal(p.regime, 'neutral');
  assert.equal(p.preflopRaiseDelta, 0);
  assert.equal(p.bluffFreqMult, 1);
  assert.equal(p.bluffCatchDelta, 0);
});

test('Desperate 0-squid bot intensifies pot-stealing pressure as remaining squids run out', () => {
  const early = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 0, b2: 1, b3: 0, b4: 1 },
    totalSquids: 7,
    remainingSquids: 5,
  });
  const critical = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 0, b2: 3, b3: 2, b4: 1 },
    totalSquids: 7,
    remainingSquids: 1,
  });

  const pEarly = computeSquidBotPressure(early, 'b1', 'b2');
  const pCrit = computeSquidBotPressure(critical, 'b1', 'b2');

  assert.equal(pEarly.regime, 'desperate_zero');
  assert.equal(pCrit.regime, 'desperate_zero');
  assert.ok(pCrit.preflopRaiseDelta > pEarly.preflopRaiseDelta);
  assert.ok(pCrit.bluffFreqMult > 1.45);
  assert.ok(pCrit.trapBonus < 0);
});

test('2/4/6-squid bot in N+k mode enters sprint_tier and scales urgency with tier jump', () => {
  const twoSquids = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 2, b2: 0, b3: 1, b4: 1 },
    totalSquids: 7,
    remainingSquids: 3,
  });
  const sixSquids = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 6, b2: 0, b3: 0, b4: 0 },
    totalSquids: 7,
    remainingSquids: 1,
  });

  const p2 = computeSquidBotPressure(twoSquids, 'b1', 'b2');
  const p6 = computeSquidBotPressure(sixSquids, 'b1', 'b2');

  assert.equal(p2.regime, 'sprint_tier');
  assert.equal(p6.regime, 'sprint_tier');
  assert.ok(p6.preflopRaiseDelta > p2.preflopRaiseDelta);
  assert.ok(p6.bluffFreqMult > 1.35);
});

test('Safe bot facing desperate 0-squid opponent shifts into safe_trap bluff-catching with air range tilt', () => {
  const state = makeSquidTable({
    mode: 'classic_n_minus_1',
    counts: { b1: 1, b2: 0, b3: 1, b4: 0 },
    totalSquids: 3,
    remainingSquids: 1,
  });

  const pSafeVsZero = computeSquidBotPressure(state, 'b1', 'b2');
  assert.equal(pSafeVsZero.regime, 'safe_trap');
  assert.ok(pSafeVsZero.bluffCatchDelta >= 0.18);
  assert.ok(pSafeVsZero.trapBonus >= 0.12);
  assert.ok(pSafeVsZero.bluffFreqMult < 0.8);
  assert.ok((pSafeVsZero.villainRangeTilt?.air ?? 1) >= 1.25);
});

test('Desperate 0-squid bot opens marginal preflop hands wider than normal Holdem', () => {
  const makeSpot = (withSquid: boolean) => {
    const state = createTableState(
      'PRE',
      10,
      20,
      2000,
      30,
      true,
      false,
      withSquid
        ? {
            squidGame: {
              enabled: true,
              mode: 'classic_n_minus_1',
              bountyUnit: 'bb',
              bountyValue: 5,
              baseMultiplier: 1,
            },
          }
        : undefined
    );
    addPlayerToTable(state, { id: 'b1', name: 'B1', isBot: true, botPersonality: 'tag' });
    addPlayerToTable(state, { id: 'b2', name: 'B2', isBot: true, botPersonality: 'tag' });
    addPlayerToTable(state, { id: 'b3', name: 'B3', isBot: true, botPersonality: 'tag' });
    addPlayerToTable(state, { id: 'b4', name: 'B4', isBot: true, botPersonality: 'tag' });
    startNewHand(state, () => 0.4, 1000);
    const actor = state.players.find((p) => p.id === state.currentTurnPlayerId)!;
    // Marginal hand (K9o) from UTG
    actor.holeCards = [
      { suit: 'spades', rank: 13 },
      { suit: 'hearts', rank: 9 },
    ];
    if (withSquid && state.squidGame) {
      state.squidGame.counts = { b1: 1, b2: 1, b3: 1, b4: 1 };
      state.squidGame.counts[actor.id] = 0;
      state.squidGame.squidsDealt = 2;
      state.squidGame.remainingSquids = 1;
    }
    return { state, actorId: actor.id };
  };

  const normal = makeSpot(false);
  const squid = makeSpot(true);

  let normalRaises = 0;
  let squidRaises = 0;
  for (let i = 1; i <= 20; i++) {
    const roll = i / 21;
    if (chooseBotAction(normal.state, normal.actorId, () => roll).type === 'raise') normalRaises++;
    if (chooseBotAction(squid.state, squid.actorId, () => roll).type === 'raise') squidRaises++;
  }
  assert.ok(
    squidRaises > normalRaises,
    `Expected desperate 0-squid bot to open wider (${squidRaises} > ${normalRaises})`
  );
});

test('Desperate 0-squid bot still folds 72o facing a 100BB preflop all-in jam', () => {
  const state = makeSquidTable({
    mode: 'classic_n_minus_1',
    counts: { b1: 0, b2: 1 },
    totalSquids: 1,
    remainingSquids: 1,
    unitChipValue: 100,
  });
  // Force b2 to jam 2000 (100BB) so b1 cannot raise and must call 1980 with 72o
  const b1 = state.players.find((p) => p.id === 'b1')!;
  const b2 = state.players.find((p) => p.id === 'b2')!;
  b1.holeCards = [
    { suit: 'spades', rank: 7 },
    { suit: 'hearts', rank: 2 },
  ];
  b2.chips = 0;
  b2.allIn = true;
  b2.currentBet = 2000;
  b2.totalContributed = 2000;
  b1.chips = 1980;
  b1.currentBet = 20;
  b1.totalContributed = 20;
  state.currentBet = 2000;
  state.pot = 2020;
  state.currentTurnPlayerId = 'b1';

  for (let i = 1; i <= 20; i++) {
    const act = chooseBotAction(state, 'b1', () => i / 21);
    assert.equal(act.type, 'fold', `72o should fold vs 100BB jam even under squid pressure`);
  }
});

test('Rollover hand (2 squids at stake) triggers sprint_tier for a 1-squid bot aiming for 3-squid 2x cliff', () => {
  const state = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 1, b2: 0, b3: 1, b4: 0 },
    totalSquids: 7,
    remainingSquids: 5,
  });
  state.squidGame!.carryoverSquids = 0;
  const normal = computeSquidBotPressure(state, 'b1', 'b2');
  assert.equal(normal.regime, 'safe_trap');

  // After a split pot, carryoverSquids = 1 -> winning this hand gives 2 squids (1 -> 3 = 2x!)
  state.squidGame!.carryoverSquids = 1;
  const rollover = computeSquidBotPressure(state, 'b1', 'b2');
  assert.equal(rollover.regime, 'sprint_tier');
  assert.ok(rollover.preflopRaiseDelta > 0.15);
  assert.ok(rollover.bluffFreqMult > 1.3);
});

test('Zero-loser Squid table (all players safe) returns completely neutral pressure', () => {
  const state = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 1, b2: 2, b3: 1, b4: 1 },
    totalSquids: 7,
    remainingSquids: 2,
  });
  const pressure = computeSquidBotPressure(state, 'b1', 'b2');
  assert.equal(pressure.active, false);
  assert.equal(pressure.regime, 'neutral');
  assert.equal(pressure.bluffFreqMult, 1);
});

test('Last-hand 0-squid player facing massive guaranteed penalty defends cheap open instead of open-folding to die', () => {
  const state = makeSquidTable({
    mode: 'multi_n_plus_k',
    counts: { b1: 0, b2: 3, b3: 3, b4: 1 },
    totalSquids: 8,
    remainingSquids: 1,
    unitChipValue: 200, // 10BB unit -> 0-squid faces ~140BB+ guaranteed penalty!
  });
  const b1 = state.players.find((p) => p.id === 'b1')!;
  const b2 = state.players.find((p) => p.id === 'b2')!;
  b1.holeCards = [{ suit: 'clubs', rank: 9 }, { suit: 'diamonds', rank: 5 }];
  b2.currentBet = 50; // 2.5BB open
  b2.totalContributed = 50;
  b2.chips = 1950;
  b1.currentBet = 20;
  b1.totalContributed = 20;
  b1.chips = 1980;
  state.currentBet = 50;
  state.pot = 70;
  state.currentTurnPlayerId = 'b1';

  let continues = 0;
  for (let i = 1; i <= 20; i++) {
    const act = chooseBotAction(state, 'b1', () => i / 21);
    if (act.type === 'call' || act.type === 'raise') continues++;
  }
  assert.ok(
    continues >= 18,
    `Expected last-hand 0-squid player to defend >=90% facing 2.5BB open vs massive penalty, got ${continues}/20`
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { addPlayerToTable, applyPlayerAction, createTableState, startNewHand } from '../src/shared/pokerEngine';
import { chooseBotAction, computeBonusHandBountyPressure, computePreflopSqueezeOrThreeBetTarget } from './botAi';
import type { Card } from '../src/shared/types';

function c(rank: Card['rank'], suit: Card['suit']): Card {
  return { rank, suit };
}

test('computeBonusHandBountyPressure stays neutral when off and scales smoothly for 72/68 when enabled', () => {
  const state = createTableState('BAI1', 50, 100, 10000, 30, true, false, {
    bonusGames: { enable27: true, bounty27Value: 5, enable68: true, bounty68Value: 5, bountyUnit: 'bb' },
  });
  addPlayerToTable(state, { id: 'b1', name: 'Bot1', isBot: true, botPersonality: 'balanced' });
  addPlayerToTable(state, { id: 'b2', name: 'Bot2', isBot: true, botPersonality: 'nit' });
  addPlayerToTable(state, { id: 'b3', name: 'Bot3', isBot: true, botPersonality: 'maniac' });
  startNewHand(state, () => 0.1);

  state.players[0].holeCards = [c(7, 'spades'), c(2, 'hearts')];
  state.players[1].holeCards = [c(6, 'clubs'), c(8, 'diamonds')];
  state.players[2].holeCards = [c(14, 'hearts'), c(9, 'spades')];

  const p72 = computeBonusHandBountyPressure(state, 'b1', 'balanced');
  assert.equal(p72.active, true);
  assert.equal(p72.kind, '27');
  assert.ok(p72.preflopOpenDelta > 0 && p72.preflopOpenDelta < 0.35);

  const p68Nit = computeBonusHandBountyPressure(state, 'b2', 'nit');
  assert.equal(p68Nit.active, true);
  assert.equal(p68Nit.kind, '68');
  assert.ok(p68Nit.preflopOpenDelta < p72.preflopOpenDelta);

  const pNormal = computeBonusHandBountyPressure(state, 'b3', 'maniac');
  assert.equal(pNormal.active, false);
});

test('Bot AI opens 72o modestly on BTN when 27 bounty is active without spewing 100%', () => {
  const makeTable = (enable27: boolean) => {
    const t = createTableState('BAI2', 50, 100, 10000, 30, true, false, {
      bonusGames: enable27 ? { enable27: true, bounty27Value: 5, bountyUnit: 'bb' } : null,
    });
    addPlayerToTable(t, { id: 'btn', name: 'BTN', isBot: true, botPersonality: 'lag' });
    addPlayerToTable(t, { id: 'sb', name: 'SB', isBot: true, botPersonality: 'balanced' });
    addPlayerToTable(t, { id: 'bb', name: 'BB', isBot: true, botPersonality: 'balanced' });
    t.dealerSeatIndex = 2; // next hand dealer -> 0 (BTN)
    startNewHand(t, () => 0.1);
    t.dealerSeatIndex = 0;
    t.smallBlindSeatIndex = 1;
    t.bigBlindSeatIndex = 2;
    t.currentTurnPlayerId = 'btn';
    t.players.find((p) => p.id === 'btn')!.holeCards = [c(7, 'spades'), c(2, 'hearts')];
    return t;
  };

  let raisesOff = 0;
  let raisesOn = 0;
  const offTable = makeTable(false);
  const onTable = makeTable(true);

  for (let i = 0; i < 100; i++) {
    const roll = (i + 0.5) / 100;
    if (chooseBotAction(offTable, 'btn', () => roll).type === 'raise') raisesOff++;
    if (chooseBotAction(onTable, 'btn', () => roll).type === 'raise') raisesOn++;
  }

  assert.ok(raisesOn > raisesOff, `Expected 72o open rate with bounty (${raisesOn}%) > without (${raisesOff}%)`);
  assert.ok(raisesOn <= 55, `Expected balanced 72o open rate <= 55%, got ${raisesOn}%`);
});

test('Deep stack facing a short-stack all-in uses compact isolation raise instead of over-shoving 50+ BB', () => {
  const res = computePreflopSqueezeOrThreeBetTarget({
    currentBet: 20000, // 10 BB jam
    bigBlind: 2000,
    position: 'CO',
    callersCount: 0,
    deadLimpersCount: 0,
    effectiveStack: 100000,
    botChips: 115000,
    botCurrentBet: 0,
    minRaiseTo: 40000,
    maxRaiseTo: 115000,
    facingAllIn: true,
  });
  assert.equal(res.isCommitShove, false);
  assert.ok(res.target >= 40000 && res.target <= 52000, `Expected compact isolation ~43k, got ${res.target}`);
});

test('Short-stack 10BB bots do not shove 72o solely for 27 bounty or jam 24o UTG in Squid desperation', () => {
  const t = createTableState('BAI_SHORT', 1000, 2000, 20000, 30, true, false, {
    squidGame: { enabled: true, mode: 'multi_n_plus_k', extraSquidsK: 3, bountyUnit: 'bb', bountyValue: 2 },
    bonusGames: { enable27: true, bounty27Value: 5, bountyUnit: 'bb' },
  });
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(t, { id: `b${i}`, name: `B${i}`, isBot: true, botPersonality: 'balanced' });
  }
  startNewHand(t, () => 0.2);
  t.dealerSeatIndex = 5;
  t.smallBlindSeatIndex = 0;
  t.bigBlindSeatIndex = 1;
  t.currentTurnPlayerId = 'b2'; // UTG with 3 opponents behind + blinds
  const utg = t.players.find((p) => p.id === 'b2')!;
  utg.holeCards = [c(7, 'spades'), c(2, 'hearts')];
  if (t.squidGame) {
    t.squidGame.roundActive = true;
    t.squidGame.participantIds = t.players.map((p) => p.id);
    t.squidGame.counts = { b0: 1, b1: 1, b2: 0, b3: 1, b4: 1, b5: 1 };
    t.squidGame.remainingSquids = 1;
    t.squidGame.totalSquids = 9;
    t.squidGame.squidsDealt = 8;
    t.squidGame.unitChipValue = 4000;
  }

  let shoves = 0;
  for (let i = 0; i < 100; i++) {
    const act = chooseBotAction(t, 'b2', () => (i + 0.5) / 100);
    if (act.type === 'raise' && (act.amount ?? 0) >= utg.chips + utg.currentBet) {
      shoves++;
    }
  }
  assert.ok(shoves <= 15, `Expected very few UTG 10BB 72o shoves (<=15%), got ${shoves}%`);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { addPlayerToTable, applyPlayerAction, createTableState, startNewHand } from '../src/shared/pokerEngine';
import { chooseBotAction, computeBonusHandBountyPressure } from './botAi';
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

test('Bomb Pot multiway flop executes cleanly through chooseBotAction with zero crashes', () => {
  const t = createTableState('BAI3', 50, 100, 10000, 30, true, false, {
    bonusGames: {
      bombPotEnabled: true,
      bombPotEveryHands: 2,
      bombPotUnit: 'bb',
      bombPotValue: 3,
      enable27: true,
      enable68: true,
    },
  });
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(t, { id: `b${i}`, name: `B${i}`, isBot: true, botPersonality: 'balanced' });
  }
  const initialTotal = t.players.reduce((s, p) => s + p.chips, 0);

  // Hand 1 normal, Hand 2 bomb pot
  startNewHand(t, () => 0.11);
  while (t.phase !== 'showdown' && t.currentTurnPlayerId) {
    applyPlayerAction(t, t.currentTurnPlayerId, { type: 'fold' });
  }

  startNewHand(t, () => 0.22);
  assert.equal(t.bonusGames?.isBombPotHand, true);
  assert.equal(t.phase, 'flop');
  assert.equal(t.communityCards.length, 3);

  let steps = 0;
  while ((t.phase as string) !== 'showdown' && t.currentTurnPlayerId && steps < 120) {
    const actor = t.currentTurnPlayerId;
    const action = chooseBotAction(t, actor, () => ((steps * 37) % 100) / 100);
    const res = applyPlayerAction(t, actor, action);
    assert.equal(res.ok, true);
    steps++;
  }
  assert.equal(t.phase, 'showdown');
  assert.equal(
    t.players.reduce((s, p) => s + p.chips, 0),
    initialTotal
  );
});

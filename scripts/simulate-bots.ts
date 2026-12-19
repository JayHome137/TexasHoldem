import assert from 'node:assert/strict';
import { chooseBotAction, resolveGtoPosition } from '../server/botAi';
import { postflopStrategy } from '../server/postflopStrategy';
import { toCanonicalHandKey } from '../src/shared/gtoPreflopRanges';
import { replayHand } from '../src/shared/handReplay';
import {
  addPlayerToTable, applyPlayerAction, createDeck, createTableState, getAvailableActions, startNewHand,
} from '../src/shared/pokerEngine';

// Keep deal and action streams independent. A changed decision in one hand
// must not change any subsequent deal. No session reads or outside services.
function random(seed: number) {
  // Mix each counter independently, so adjacent hands don't share rollouts.
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(seats: number, depth: number, hands: number) {
  const stats = {
    seats, depth, hands, decisions: 0, flops: 0, rivers: 0, openPremium: 0, foldedPremium: 0,
    bbVsSmallOpen: 0, bbFolds: 0, highFlopLeadSpots: 0, highFlopLeads: 0,
    checkRaiseSpots: 0, checkRaises: 0, cfrNodes: 0, gapSumBps: 0, gapsAboveFivePct: 0,
  };
  const dealSeeds = random(9800);
  const actionSeeds = random(600000);
  for (let n = 0; n < hands; n++) {
    const t = createTableState('simulation', 10, 20, depth * 20);
    for (let i = 0; i < seats; i++) {
      assert.ok(addPlayerToTable(t, { id: 'p' + i, name: 'test' + i, isBot: true, chips: depth * 20 }).ok);
    }
    t.dealerSeatIndex = n % seats;
    const rng = random(Math.floor(actionSeeds() * 4294967296));
    assert.ok(startNewHand(t, random(Math.floor(dealSeeds() * 4294967296)), 1000).ok);
    const trace: Array<[string, number, boolean]> = [];
    let raises = 0;
    while (t.currentTurnPlayerId) {
      const id = t.currentTurnPlayerId;
      const player = t.players.find(p => p.id === id)!;
      const a = getAvailableActions(t, id)!;
      const move = chooseBotAction(t, id, rng, undefined, strategy => {
        if (!strategy.cfr) return;
        const { gapPctPot, actions } = strategy.cfr;
        stats.cfrNodes++;
        assert.ok(Number.isFinite(gapPctPot) && gapPctPot >= 0);
        assert.ok(actions.every(a => Number.isFinite(a.evChips) && a.frequency >= 0));
        assert.equal(actions.reduce((s, a) => s + a.frequency, 0), 100);
        stats.gapSumBps += Math.round(100 * gapPctPot);
        if (gapPctPot > 5) stats.gapsAboveFivePct++;
      });
      const label = seats + ' seats, ' + depth + 'BB, deal ' + n + ', step ' + trace.length;
      trace.push([id, a.callAmount, a.canRaise]);
      stats.decisions++;
      if (move.type === 'raise') {
        assert.ok(a.canRaise && move.amount! >= a.minRaiseTo && move.amount! <= a.maxRaiseTo, label);
      }
      if (t.phase === 'preflop') {
        const key = toCanonicalHandKey(player.holeCards);
        if (!raises && !a.canCheck && ['AA', 'KK', 'QQ', 'AKs', 'AKo'].includes(key)) {
          stats.openPremium++;
          if (move.type === 'fold') stats.foldedPremium++;
        }
        if (raises === 1 && t.currentBet <= 3 * t.bigBlind && resolveGtoPosition(t, player.seatIndex) === 'BB') {
          stats.bbVsSmallOpen++;
          if (move.type === 'fold') stats.bbFolds++;
        }
        if (move.type === 'raise') raises++;
      }
      assert.ok(applyPlayerAction(t, id, move).ok, label);
    }

    const hand = t.handHistory[0];
    assert.ok(hand);
    assert.equal(hand.players.reduce((sum, p) => sum + p.netChange, 0), 0);
    assert.equal(hand.winners.reduce((sum, w) => sum + w.amount, 0), hand.pot);
    if (hand.communityCards.length >= 3) stats.flops++;
    if (hand.communityCards.length === 5) stats.rivers++;
    const replay = replayHand(hand).filter(s => !['blind', 'refund'].includes(s.pt.actionType));
    assert.deepEqual(replay.map(s => [s.pt.actorId, s.toCall, s.context.canRaise]), trace);
    const highFlop = hand.communityCards.slice(0, 3).some(c => c.rank >= 12);
    for (const { pt, context } of replay) {
      if (pt.street !== 'flop' || !context.canRaise) continue;
      if (context.isDonkSpot && highFlop) {
        stats.highFlopLeadSpots++;
        if (pt.amountAdded > 0) stats.highFlopLeads++;
      }
      if (context.checkedBeforeBet) {
        stats.checkRaiseSpots++;
        if (pt.actionType === 'raise' || pt.actionType === 'allin') stats.checkRaises++;
      }
    }
  }
  assert.equal(stats.foldedPremium, 0);
  return stats;
}

function checkCardOrder(count: number) {
  const rng = random(1218);
  for (let i = 0; i < count; i++) {
    const deck = createDeck(rng);
    const spot = {
      holeCards: deck.slice(0, 2), board: deck.slice(2, 5 + i % 2),
      pot: 150, toCall: 50, heroIsPfa: false, stackBehind: 900,
      raises: 1, canRaise: true, inPosition: false, activeOpponents: 1,
    };
    const a = postflopStrategy(spot);
    const b = postflopStrategy({ ...spot, holeCards: [...spot.holeCards].reverse() });
    assert.equal(a.equity, b.equity, 'Equity changed on deal ' + i);
    assert.deepEqual(a.mix, b.mix, 'Strategy changed on deal ' + i);
  }
}

const count = Number(process.argv[2] ?? 1000);
assert.ok(Number.isSafeInteger(count) && count > 0, 'Expected a positive hand count per table');
console.table([[2, 100], [6, 100], [6, 12]].map(([seats, depth]) => simulate(seats, depth, count)));
const orderChecks = Math.min(1000, count);
checkCardOrder(orderChecks);
console.log('Card order checks passed for ' + orderChecks + ' flop/turn spots.');

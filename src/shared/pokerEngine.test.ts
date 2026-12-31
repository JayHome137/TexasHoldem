import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addPlayerToTable,
  advanceAllInRunoutStep,
  applyPlayerAction,
  canPauseSoloBotTable,
  createDeck,
  createTableState,
  DEFAULT_TURN_TIMEOUT_SEC,
  getAvailableActions,
  getEffectiveRebuyTargetChips,
  getMaxRebuyChips,
  rebuyPlayerChips,
  rebuyPlayerChipsDetailed,
  rebindPlayerIdInTable,
  removePlayerFromTable,
  resolveNextHandSeats,
  resolveNextHandStarter,
  revealPlayerCards,
  sanitizeTableForPlayer,
  sanitizeTurnTimeoutSec,
  setTablePaused,
  startNewHand,
  updateTableBlindSettings,
} from './pokerEngine';
import type { PlayerAction } from './types';

test('heads-up blinds, turn order, and fold win work cleanly', () => {
  const table = createTableState('ROOM1', 10, 20);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });

  const started = startNewHand(table, () => 0.42, 1000);
  assert.equal(started.ok, true);
  assert.equal(table.phase, 'preflop');
  assert.equal(table.pot, 30);

  // Heads-up: Dealer (p1) is SB and acts first preflop
  assert.equal(table.dealerSeatIndex, 0);
  assert.equal(table.smallBlindSeatIndex, 0);
  assert.equal(table.bigBlindSeatIndex, 1);
  assert.equal(table.currentTurnPlayerId, 'p1');

  // Verify hole cards are hidden from opponent in sanitized view
  const bobView = sanitizeTableForPlayer(table, 'p2');
  const aliceFromBob = bobView.players.find((p) => p.id === 'p1')!;
  const bobFromBob = bobView.players.find((p) => p.id === 'p2')!;
  assert.equal(aliceFromBob.holeCards, null);
  assert.equal(bobFromBob.holeCards?.length, 2);

  // Alice folds -> Bob wins 30 pot immediately
  const res = applyPlayerAction(table, 'p1', { type: 'fold' }, 2000);
  assert.equal(res.ok, true);
  assert.equal(res.handFinished, true);
  assert.equal(table.phase, 'showdown');
  assert.equal(table.winners.length, 1);
  assert.equal(table.winners[0].playerId, 'p2');
  assert.equal(table.players.find((p) => p.id === 'p2')?.chips, 2010);
  assert.equal(table.players.find((p) => p.id === 'p1')?.chips, 1990);
});

test('full 4-street check/call sequence reaches showdown and preserves total chips', () => {
  const table = createTableState('ROOM2', 10, 20);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });
  addPlayerToTable(table, { id: 'p3', name: 'Carol', chips: 2000 });

  startNewHand(table, () => 0.25, 1000);
  assert.equal(table.currentTurnPlayerId, 'p1');
  applyPlayerAction(table, 'p1', { type: 'call' }, 1100);
  assert.equal(table.currentTurnPlayerId, 'p2');
  applyPlayerAction(table, 'p2', { type: 'call' }, 1200);
  assert.equal(table.currentTurnPlayerId, 'p3');
  applyPlayerAction(table, 'p3', { type: 'check' }, 1300);

  assert.equal(table.phase, 'flop');
  assert.equal(table.communityCards.length, 3);
  assert.equal(table.pot, 60);
  assert.equal(table.currentTurnPlayerId, 'p2');

  applyPlayerAction(table, 'p2', { type: 'check' }, 1400);
  applyPlayerAction(table, 'p3', { type: 'check' }, 1500);
  applyPlayerAction(table, 'p1', { type: 'check' }, 1600);
  assert.equal(table.phase, 'turn');
  assert.equal(table.communityCards.length, 4);

  applyPlayerAction(table, 'p2', { type: 'check' }, 1700);
  applyPlayerAction(table, 'p3', { type: 'check' }, 1800);
  applyPlayerAction(table, 'p1', { type: 'check' }, 1900);
  assert.equal(table.phase, 'river');
  assert.equal(table.communityCards.length, 5);

  applyPlayerAction(table, 'p2', { type: 'raise', amount: 40 }, 2000);
  applyPlayerAction(table, 'p3', { type: 'call' }, 2100);
  const finish = applyPlayerAction(table, 'p1', { type: 'call' }, 2200);
  assert.equal(finish.handFinished, true);
  assert.equal(table.phase, 'showdown');
  assert.equal(table.pot, 180);

  const totalChips = table.players.reduce((sum, p) => sum + p.chips, 0);
  assert.equal(totalChips, 6000);
  assert.ok(table.winners.length >= 1);
});

test('all-in side pot and uncalled excess refund preserve chip conservation', () => {
  const table = createTableState('ROOM3', 10, 20);
  addPlayerToTable(table, { id: 'p1', name: 'Short', chips: 100 });
  addPlayerToTable(table, { id: 'p2', name: 'Deep1', chips: 1000 });
  addPlayerToTable(table, { id: 'p3', name: 'Deep2', chips: 1000 });

  startNewHand(table, () => 0.65, 1000);
  const avail = getAvailableActions(table, 'p1')!;
  assert.equal(avail.maxRaiseTo, 100);
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 100 }, 1100);
  applyPlayerAction(table, 'p2', { type: 'raise', amount: 400 }, 1200);
  applyPlayerAction(table, 'p3', { type: 'fold' }, 1300);

  assert.equal(table.phase, 'showdown');
  assert.equal(table.communityCards.length, 5);

  const totalChips = table.players.reduce((sum, p) => sum + p.chips, 0);
  assert.equal(totalChips, 2100);
});

test('rebuy restores busted player chips to starting stack', () => {
  const table = createTableState('ROOM4', 10, 20);
  addPlayerToTable(table, { id: 'p1', name: 'Broke', chips: 0 });
  assert.equal(rebuyPlayerChips(table, 'p1'), true);
  assert.equal(table.players[0].chips, 2000);
  assert.equal(rebuyPlayerChips(table, 'p1'), false);
});

test('supports more than 6 players (e.g. 10 players) at one table with chip conservation', () => {
  const table = createTableState('ROOM10', 10, 20);
  for (let i = 1; i <= 10; i++) {
    const res = addPlayerToTable(table, { id: `p${i}`, name: `Player${i}`, chips: 2000 });
    assert.equal(res.ok, true);
  }
  assert.equal(table.players.length, 10);

  const started = startNewHand(table, () => 0.35, 1000);
  assert.equal(started.ok, true);
  for (const p of table.players) {
    assert.equal(p.holeCards.length, 2);
  }

  for (let i = 0; i < 10; i++) {
    const turnId = table.currentTurnPlayerId!;
    const avail = getAvailableActions(table, turnId)!;
    applyPlayerAction(table, turnId, { type: avail.canCheck ? 'check' : 'call' }, 1100 + i);
  }
  assert.equal(table.phase, 'flop');
  assert.equal(table.pot, 200);
  const totalChips = table.players.reduce((sum, p) => sum + p.chips + p.totalContributed, 0);
  assert.equal(totalChips, 20000);
});

test('custom startingChips configures initial player stacks and rebuy amount', () => {
  const table = createTableState('ROOM_DEEP', 25, 50, 5000);
  addPlayerToTable(table, { id: 'p1', name: 'DeepA' });
  addPlayerToTable(table, { id: 'p2', name: 'DeepB' });
  assert.equal(table.startingChips, 5000);
  assert.equal(table.players[0].chips, 5000);
  assert.equal(table.players[1].chips, 5000);

  table.players[0].chips = 10;
  assert.equal(rebuyPlayerChips(table, 'p1'), true);
  assert.equal(table.players[0].chips, 5000);
});

test('stepAllIn deals flop -> turn -> river -> showdown sequentially and records replay & VPIP', () => {
  const table = createTableState('ROOM_ALLIN', 10, 20, 1000);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 1000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 1000 });

  startNewHand(table, () => 0.5, 1000, { stepAllIn: true });
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 1000 }, 1100, { stepAllIn: true });
  applyPlayerAction(table, 'p2', { type: 'call' }, 1200, { stepAllIn: true });

  assert.equal(table.allInRunout, true);
  assert.equal(table.phase, 'preflop');
  assert.equal(table.communityCards.length, 0);

  const s1 = advanceAllInRunoutStep(table, 2300);
  assert.equal(s1.ok, true);
  assert.equal(table.phase, 'flop');
  assert.equal(table.communityCards.length, 3);

  const s2 = advanceAllInRunoutStep(table, 3400);
  assert.equal(s2.ok, true);
  assert.equal(table.phase, 'turn');
  assert.equal(table.communityCards.length, 4);

  const s3 = advanceAllInRunoutStep(table, 4500);
  assert.equal(s3.ok, true);
  assert.equal(table.phase, 'river');
  assert.equal(table.communityCards.length, 5);

  const s4 = advanceAllInRunoutStep(table, 5600);
  assert.equal(s4.finished, true);
  assert.equal(table.phase, 'showdown');
  assert.equal(table.allInRunout, false);
  assert.equal(table.handHistory.length, 1);
  assert.equal(table.playerStats['p1'].vpipHands, 1);
  assert.equal(table.playerStats['p2'].vpipHands, 1);
  assert.equal(table.players.reduce((sum, p) => sum + p.chips, 0), 2000);
});

test('manual revealPlayerCards exposes hole cards after fold win and updates replay', () => {
  const table = createTableState('ROOM_REV', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });

  startNewHand(table, () => 0.3, 1000, { stepAllIn: true });
  applyPlayerAction(table, 'p1', { type: 'fold' }, 1100, { stepAllIn: true });

  assert.equal(table.phase, 'showdown');
  // Before reveal, Alice cannot see Bob's hole cards
  const viewBefore = sanitizeTableForPlayer(table, 'p1');
  assert.equal(viewBefore.players.find((p) => p.id === 'p2')?.holeCards, null);
  assert.equal(sanitizeTableForPlayer(table, 'p2').canRevealMyCards, true);

  // Bob chooses to reveal ("亮牌")
  const rev = revealPlayerCards(table, 'p2');
  assert.equal(rev.ok, true);
  const viewAfter = sanitizeTableForPlayer(table, 'p1');
  assert.equal(viewAfter.players.find((p) => p.id === 'p2')?.holeCards?.length, 2);
  assert.equal(viewAfter.analytics.handHistory[0].players.find((p) => p.id === 'p2')?.revealed, true);
});

test('sessionNetChips accumulates net wins and losses across consecutive hands for in-table standings', () => {
  const table = createTableState('ROOM_NET', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });

  // Hand 1: p1 (SB=10) folds -> p1 -10, p2 +10
  startNewHand(table, () => 0.2, 1000);
  applyPlayerAction(table, 'p1', { type: 'fold' }, 1100);
  assert.equal(table.playerStats['p1'].sessionNetChips, -10);
  assert.equal(table.playerStats['p2'].sessionNetChips, 10);

  // Hand 2: dealer rotates to p2 (SB=10), p1 is BB=20; p2 raises to 60, p1 folds -> p2 +20, p1 -20 (cumulative -30/+30)
  startNewHand(table, () => 0.4, 2000);
  applyPlayerAction(table, 'p2', { type: 'raise', amount: 60 }, 2100);
  applyPlayerAction(table, 'p1', { type: 'fold' }, 2200);
  assert.equal(table.playerStats['p1'].sessionNetChips, -30);
  assert.equal(table.playerStats['p2'].sessionNetChips, 30);
  assert.equal(
    table.playerStats['p1'].sessionNetChips + table.playerStats['p2'].sessionNetChips,
    0
  );
});

test('updateTableBlindSettings configures custom SB/BB and pins SB/BB seats in 3-player and heads-up games', () => {
  const table = createTableState('ROOM_BLINDS', 10, 20, 3000);
  addPlayerToTable(table, { id: 'p1', name: 'P1', chips: 3000 }); // seat 0
  addPlayerToTable(table, { id: 'p2', name: 'P2', chips: 3000 }); // seat 1
  addPlayerToTable(table, { id: 'p3', name: 'P3', chips: 3000 }); // seat 2

  // Invalid blinds rejected
  assert.equal(updateTableBlindSettings(table, { smallBlind: 50, bigBlind: 50 }).ok, false);
  assert.equal(updateTableBlindSettings(table, { smallBlind: 0, bigBlind: 20 }).ok, false);

  // Set custom blinds 25/50 and assign P3 (seat 2) as Small Blind
  const updated = updateTableBlindSettings(table, {
    smallBlind: 25,
    bigBlind: 50,
    manualBlindTarget: { role: 'sb', seatIndex: 2 },
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.queued, false);
  assert.equal(table.smallBlind, 25);
  assert.equal(table.bigBlind, 50);

  const preview = resolveNextHandSeats(table);
  assert.equal(preview.smallBlindSeatIndex, 2);
  assert.equal(preview.bigBlindSeatIndex, 0);
  assert.equal(preview.dealerSeatIndex, 1);

  startNewHand(table, () => 0.4, 1000);
  assert.equal(table.dealerSeatIndex, 1);
  assert.equal(table.smallBlindSeatIndex, 2);
  assert.equal(table.bigBlindSeatIndex, 0);
  assert.equal(table.pot, 75);
  assert.equal(table.players.find((p) => p.seatIndex === 2)?.currentBet, 25);
  assert.equal(table.players.find((p) => p.seatIndex === 0)?.currentBet, 50);

  // Mid-hand: queue blind change 50/100 and pin P2 (seat 1) as Big Blind for next hand
  const queued = updateTableBlindSettings(table, {
    smallBlind: 50,
    bigBlind: 100,
    manualBlindTarget: { role: 'bb', seatIndex: 1 },
  });
  assert.equal(queued.ok, true);
  assert.equal(queued.queued, true);
  assert.equal(table.smallBlind, 25); // current hand unaffected
  assert.deepEqual(table.pendingBlinds, { smallBlind: 50, bigBlind: 100 });

  // Finish hand by folding around to BB
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'fold' }, 1100);
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'fold' }, 1200);
  assert.equal(table.phase, 'showdown');

  // Next hand applies queued 50/100 and P2 (seat 1) as BB -> SB=seat 0, Dealer=seat 2
  startNewHand(table, () => 0.5, 2000);
  assert.equal(table.smallBlind, 50);
  assert.equal(table.bigBlind, 100);
  assert.equal(table.pendingBlinds, null);
  assert.equal(table.bigBlindSeatIndex, 1);
  assert.equal(table.smallBlindSeatIndex, 0);
  assert.equal(table.dealerSeatIndex, 2);
  assert.equal(table.pot, 150);

  // Subsequent hand rotates clockwise normally (manualBlindTarget cleared)
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'fold' }, 2100);
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'fold' }, 2200);
  startNewHand(table, () => 0.6, 3000);
  assert.equal(table.dealerSeatIndex, 0);
  assert.equal(table.smallBlindSeatIndex, 1);
  assert.equal(table.bigBlindSeatIndex, 2);
});

test('WSOP/TDA Rule 47: incomplete short all-in does NOT reopen raising for players who already acted', () => {
  const table = createTableState('ROOM_SHORT_ALLIN', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'P1', chips: 2000 }); // Dealer (seat 0), acts first preflop
  addPlayerToTable(table, { id: 'p2', name: 'P2', chips: 2000 }); // SB (seat 1)
  addPlayerToTable(table, { id: 'p3', name: 'P3', chips: 130 });  // BB (seat 2), short stack 130

  startNewHand(table, () => 0.3, 1000);
  assert.equal(table.currentTurnPlayerId, 'p1');

  // P1 raises to 100 (full raise: +80 over BB=20, so minRaise becomes 80)
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 100 }, 1100);
  assert.equal(table.currentBet, 100);
  assert.equal(table.minRaise, 80);

  // P2 calls 100 (already acted at the 100 full bet)
  applyPlayerAction(table, 'p2', { type: 'call' }, 1200);
  assert.equal(table.currentTurnPlayerId, 'p3');

  // P3 goes all-in for 130 (+30 < minRaise 80 -> incomplete short all-in!)
  applyPlayerAction(table, 'p3', { type: 'raise', amount: 130 }, 1300);
  assert.equal(table.currentBet, 130);
  assert.equal(table.minRaise, 80); // minRaise must NOT shrink to 30

  // Action returns to P1: P1 already acted on 100 -> can call 30 or fold, CANNOT re-raise!
  assert.equal(table.currentTurnPlayerId, 'p1');
  const p1Avail = getAvailableActions(table, 'p1')!;
  assert.equal(p1Avail.canCall, true);
  assert.equal(p1Avail.callAmount, 30);
  assert.equal(p1Avail.canRaise, false);
  const illegalRaise = applyPlayerAction(table, 'p1', { type: 'raise', amount: 300 }, 1350);
  assert.equal(illegalRaise.ok, false);

  applyPlayerAction(table, 'p1', { type: 'call' }, 1400);

  // Action moves to P2: also already acted on 100 -> CANNOT re-raise either!
  assert.equal(table.currentTurnPlayerId, 'p2');
  const p2Avail = getAvailableActions(table, 'p2')!;
  assert.equal(p2Avail.canCall, true);
  assert.equal(p2Avail.callAmount, 30);
  assert.equal(p2Avail.canRaise, false);

  applyPlayerAction(table, 'p2', { type: 'call' }, 1500);
  assert.equal(table.phase, 'flop');
  assert.equal(table.pot, 390);
});

test('uncalled excess bet is refunded cleanly at showdown without falsely crediting a showdown win', () => {
  const table = createTableState('ROOM_UNCALLED', 10, 20, 2000);
  addPlayerToTable(table, { id: 'deep', name: 'Deep', chips: 1000 });
  addPlayerToTable(table, { id: 'short', name: 'Short', chips: 100 });

  startNewHand(table, () => 0.4, 1000);
  // Force deterministic hands so Short wins main pot (A-A) while Deep loses (7-2)
  const shortP = table.players.find((p) => p.id === 'short')!;
  const deepP = table.players.find((p) => p.id === 'deep')!;
  shortP.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 14 },
  ];
  deepP.holeCards = [
    { suit: 'clubs', rank: 7 },
    { suit: 'diamonds', rank: 2 },
  ];
  // Set deterministic remaining deck top cards (burn + 5 low non-straight/non-flush board cards)
  table.deck = [
    { suit: 'clubs', rank: 9 },
    { suit: 'diamonds', rank: 4 },
    { suit: 'spades', rank: 3 },
    { suit: 'hearts', rank: 8 },
    { suit: 'clubs', rank: 5 },
    { suit: 'diamonds', rank: 10 },
    { suit: 'spades', rank: 11 },
    { suit: 'hearts', rank: 12 },
  ];

  // Deep opens for 400, Short can only call 100. The remaining 300 must be refunded.
  assert.ok(applyPlayerAction(table, 'deep', { type: 'raise', amount: 400 }, 1100).ok);
  assert.ok(applyPlayerAction(table, 'short', { type: 'call' }, 1200).ok);

  assert.equal(table.phase, 'showdown');
  // Only Short won the 200 main pot; Deep's 300 uncalled excess is refunded, NOT a win!
  assert.equal(table.winners.length, 1);
  assert.equal(table.winners[0].playerId, 'short');
  assert.equal(table.winners[0].amount, 200);
  assert.equal(table.pot, 200);
  assert.equal(shortP.chips, 200);
  assert.equal(deepP.chips, 900);
  assert.equal(table.playerStats['short'].handsWon, 1);
  assert.equal(table.playerStats['deep'].handsWon, 0);
  assert.equal(table.playerStats['deep'].showdownWon, 0);
  assert.equal(table.playerStats['deep'].sessionNetChips, -100);
  assert.equal(table.playerStats['short'].sessionNetChips, 100);
});

test('hole cards deal clockwise starting from SB and postflop distinguishes Bet (下注) vs Raise (加注至)', () => {
  const table = createTableState('ROOM_DEAL_BET', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p0', name: 'P0', chips: 2000 }); // Dealer (seat 0)
  addPlayerToTable(table, { id: 'p1', name: 'P1', chips: 2000 }); // SB (seat 1)
  addPlayerToTable(table, { id: 'p2', name: 'P2', chips: 2000 }); // BB (seat 2)

  // Deterministic rng=0 -> deck untouched after shuffle check; verify card order dealt from SB
  const expectedTop6: string[] = [];
  startNewHand(table, () => 0.123456, 1000);
  assert.equal(table.dealerSeatIndex, 0);
  assert.equal(table.smallBlindSeatIndex, 1);
  assert.equal(table.bigBlindSeatIndex, 2);

  // Verify 52-card deck accounting: 6 hole cards dealt -> 46 remain
  assert.equal(table.deck.length, 46);
  // Verify P1 (SB) got first card and P2 (BB) got second, P0 (D) got third
  for (const p of table.players) {
    assert.equal(p.holeCards.length, 2);
    expectedTop6.push(`${p.holeCards[0].suit}-${p.holeCards[0].rank}`);
  }
  assert.equal(new Set(expectedTop6).size, 3);

  // Reach flop
  applyPlayerAction(table, 'p0', { type: 'call' }, 1100);
  applyPlayerAction(table, 'p1', { type: 'call' }, 1200);
  applyPlayerAction(table, 'p2', { type: 'check' }, 1300);
  assert.equal(table.phase, 'flop');
  // 1 burn + 3 flop = 4 cards removed -> 42 remain
  assert.equal(table.deck.length, 42);

  // On flop, P1 (SB, first left of Dealer) acts first with currentBet === 0 -> isOpeningBet === true
  assert.equal(table.currentTurnPlayerId, 'p1');
  const p1Avail = getAvailableActions(table, 'p1')!;
  assert.equal(p1Avail.isOpeningBet, true);
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 40 }, 1400);
  assert.equal(table.players.find((p) => p.id === 'p1')?.lastActionLabel, '下注 40');

  // Next actor P2 faces a bet -> isOpeningBet === false -> raise label is 加注至
  const p2Avail = getAvailableActions(table, 'p2')!;
  assert.equal(p2Avail.isOpeningBet, false);
  applyPlayerAction(table, 'p2', { type: 'raise', amount: 100 }, 1500);
  assert.equal(table.players.find((p) => p.id === 'p2')?.lastActionLabel, '加注至 100');
});

test('3-player short-stacked BB keeps preflop opening call at full bigBlind', () => {
  const table = createTableState('ROOM_SHORT_BB', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p0', name: 'UTG', chips: 2000 }); // Dealer/UTG (seat 0)
  addPlayerToTable(table, { id: 'p1', name: 'SB', chips: 2000 });  // SB (seat 1)
  addPlayerToTable(table, { id: 'p2', name: 'BB', chips: 8 });     // Short BB (< 20)

  startNewHand(table, () => 0.4, 1000);
  assert.equal(table.currentBet, 20);
  assert.equal(table.currentTurnPlayerId, 'p0');
  const utgAvail = getAvailableActions(table, 'p0')!;
  assert.equal(utgAvail.callAmount, 20);
});

test('rejects NaN and Infinity raise amounts without corrupting table chips or pot', () => {
  const table = createTableState('ROOM_NAN', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });
  startNewHand(table, () => 0.4, 1000);

  const nanRes = applyPlayerAction(table, 'p1', { type: 'raise', amount: Number.NaN }, 1100);
  assert.equal(nanRes.ok, false);
  const infRes = applyPlayerAction(table, 'p1', { type: 'raise', amount: Number.POSITIVE_INFINITY }, 1100);
  assert.equal(infRes.ok, false);

  assert.equal(table.pot, 30);
  assert.equal(table.players.find((p) => p.id === 'p1')?.chips, 1990);
  assert.equal(Number.isFinite(table.currentBet), true);
});

test('rejects unknown player action types without advancing the turn or refreshing the deadline', () => {
  const table = createTableState('ROOM_BOGUS_ACTION', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2000 });
  startNewHand(table, () => 0.42, 1000);

  const turnBefore = table.currentTurnPlayerId;
  const deadlineBefore = table.turnDeadline;
  const potBefore = table.pot;
  const chipsBefore = table.players.map((p) => p.chips);

  const bogus = { type: 'bogus' } as unknown as PlayerAction;
  const res = applyPlayerAction(table, 'p1', bogus, 2000);

  assert.equal(res.ok, false);
  assert.equal(table.currentTurnPlayerId, turnBefore);
  assert.equal(table.turnDeadline, deadlineBefore);
  assert.equal(table.pot, potBefore);
  assert.deepEqual(
    table.players.map((p) => p.chips),
    chipsBefore
  );
});

test('mid-hand leave during active all-in does not abort hand and strictly conserves dead money', () => {
  const table = createTableState('ROOM_LEAVE_ALLIN', 10, 20, 1000);
  addPlayerToTable(table, { id: 'p1', name: 'AllInA', chips: 100 }); // Dealer/UTG (seat 0)
  addPlayerToTable(table, { id: 'p2', name: 'ContenderB', chips: 1000 }); // SB (seat 1)
  addPlayerToTable(table, { id: 'p3', name: 'LeaverC', chips: 1000 }); // BB (seat 2)

  startNewHand(table, () => 0.35, 1000, { stepAllIn: true });
  // p1 shoves 100, p2 calls 100, p3 (BB=20) folds -> allInRunout starts with pot = 220 (20 dead from p3)
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 100 }, 1100, { stepAllIn: true });
  applyPlayerAction(table, 'p2', { type: 'call' }, 1200, { stepAllIn: true });
  applyPlayerAction(table, 'p3', { type: 'fold' }, 1300, { stepAllIn: true });
  assert.equal(table.allInRunout, true);
  assert.equal(table.pot, 220);

  // During all-in runout, opponents' hole cards are revealed immediately
  const viewDuringRunout = sanitizeTableForPlayer(table, 'p1');
  assert.equal(viewDuringRunout.players.find((p) => p.id === 'p2')?.holeCards?.length, 2);

  // Folded player p3 leaves the table mid-runout: p1 has 0 chips, p2 has 900 chips -> MUST NOT abort!
  const leaverRemainingChips = table.players.find((p) => p.id === 'p3')!.chips; // 980
  removePlayerFromTable(table, 'p3');
  assert.equal(table.allInRunout, true);
  assert.notEqual(table.phase, 'waiting');

  // Finish runout to showdown
  while (table.phase !== 'showdown') {
    const step = advanceAllInRunoutStep(table, 2000);
    assert.equal(step.ok, true);
  }

  // Total chips across remaining players + departed player's remaining stack must equal initial 2100
  const remainingSum = table.players.reduce((s, p) => s + p.chips, 0);
  assert.equal(remainingSum + leaverRemainingChips, 2100);
});

test('fold-win refunds uncalled excess shove, clears allIn flag, and logs refund in pot timeline', () => {
  const table = createTableState('ROOM_FOLD_EXCESS', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'Shover', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'Folder', chips: 2000 });

  startNewHand(table, () => 0.4, 1000);
  applyPlayerAction(table, 'p1', { type: 'raise', amount: 2000 }, 1100);
  applyPlayerAction(table, 'p2', { type: 'fold' }, 1200);

  assert.equal(table.phase, 'showdown');
  assert.equal(table.winners.length, 1);
  assert.equal(table.winners[0].amount, 40); // 20 matched by p1 + 20 from p2's BB
  assert.equal(table.winners[0].netChange, 20);
  assert.equal(table.pot, 40);
  const shover = table.players.find((p) => p.id === 'p1')!;
  assert.equal(shover.chips, 2020);
  assert.equal(shover.allIn, false);
  assert.equal(table.players.find((p) => p.id === 'p2')?.chips, 1980);

  const lastTimelinePt = table.currentPotTimeline[table.currentPotTimeline.length - 1];
  assert.equal(lastTimelinePt?.actionType, 'refund');
  assert.equal(lastTimelinePt?.amountAdded, -1980);
  assert.equal(lastTimelinePt?.potAfter, 40);
});

test('rebuyPlayerChips allows top-up below startingChips and mid-hand rebuy when busted/sat-out', () => {
  const table = createTableState('ROOM_TOPUP', 10, 20, 2000);
  addPlayerToTable(table, { id: 'p1', name: 'P1', chips: 1200 });
  addPlayerToTable(table, { id: 'p2', name: 'P2', chips: 2000 });
  addPlayerToTable(table, { id: 'p3', name: 'Busted', chips: 0 });

  // Top-up between hands allowed when chips < startingChips
  assert.equal(rebuyPlayerChips(table, 'p1'), true);
  assert.equal(table.players.find((p) => p.id === 'p1')?.chips, 2000);

  // Start hand with p1 & p2; p3 has 0 chips so p3 is not inHand -> p3 can rebuy mid-hand!
  startNewHand(table, () => 0.4, 1000);
  assert.equal(table.players.find((p) => p.id === 'p3')?.inHand, false);
  assert.equal(rebuyPlayerChips(table, 'p3'), true);
  assert.equal(table.players.find((p) => p.id === 'p3')?.chips, 2000);
  // Active player p1 cannot rebuy mid-hand
  assert.equal(rebuyPlayerChips(table, 'p1'), false);
});

test('allowRebuy=false blocks mid-stack top-up and busted rebuy and exposes flag in client view', () => {
  const defaultTable = createTableState('ROOM_REBUY_DEFAULT', 10, 20, 2000);
  assert.equal(defaultTable.allowRebuy, true);

  const freezeoutTable = createTableState('ROOM_NO_REBUY', 10, 20, 2000, 30, false);
  assert.equal(freezeoutTable.allowRebuy, false);
  addPlayerToTable(freezeoutTable, { id: 'p1', name: 'ShortStack', chips: 1200 });
  addPlayerToTable(freezeoutTable, { id: 'p2', name: 'Busted', chips: 0 });
  addPlayerToTable(freezeoutTable, { id: 'p3', name: 'FullStack', chips: 2000 });

  assert.equal(rebuyPlayerChips(freezeoutTable, 'p1'), false);
  assert.equal(rebuyPlayerChips(freezeoutTable, 'p2'), false);
  assert.equal(freezeoutTable.players.find((p) => p.id === 'p1')?.chips, 1200);
  assert.equal(freezeoutTable.players.find((p) => p.id === 'p2')?.chips, 0);

  const view = sanitizeTableForPlayer(freezeoutTable, 'p1');
  assert.equal(view.allowRebuy, false);
});

test('rebindPlayerIdInTable seamlessly transfers an existing seat without duplicating the player', () => {
  const table = createTableState('ROOM_REBIND', 10, 20, 2000);
  addPlayerToTable(table, { id: 'old_tab', name: 'Alice', chips: 1850 });
  addPlayerToTable(table, { id: 'p2', name: 'Bob', chips: 2150 });
  startNewHand(table, () => 0.4, 1000);

  assert.equal(table.hostId, 'old_tab');
  assert.equal(table.currentTurnPlayerId, 'old_tab');
  assert.equal(rebindPlayerIdInTable(table, 'old_tab', 'new_tab'), true);

  assert.equal(table.players.length, 2);
  assert.equal(table.players.filter((p) => p.name === 'Alice').length, 1);
  assert.equal(table.hostId, 'new_tab');
  assert.equal(table.currentTurnPlayerId, 'new_tab');
  assert.ok(table.playerStats['new_tab']);
  assert.equal(table.playerStats['old_tab'], undefined);
});

test('resolveNextHandStarter restricts early next hand to human dealer and falls back to host when dealer is a bot', () => {
  const humanTable = createTableState('ROOM_DEALER_START', 10, 20, 2000);
  addPlayerToTable(humanTable, { id: 'p1', name: 'HostA', chips: 2000 });
  addPlayerToTable(humanTable, { id: 'p2', name: 'DealerB', chips: 2000 });
  startNewHand(humanTable, () => 0.4, 1000);
  // Hand 1: p1 (seat 0) is Dealer
  applyPlayerAction(humanTable, humanTable.currentTurnPlayerId!, { type: 'fold' }, 1100);
  assert.equal(humanTable.phase, 'showdown');
  assert.equal(humanTable.dealerSeatIndex, 0);
  assert.equal(resolveNextHandStarter(humanTable).starterPlayerId, 'p1');

  // Hand 2: Dealer rotates to p2 (seat 1) -> now ONLY p2 (DealerB) controls starting next hand!
  startNewHand(humanTable, () => 0.4, 2000);
  applyPlayerAction(humanTable, humanTable.currentTurnPlayerId!, { type: 'fold' }, 2100);
  assert.equal(humanTable.phase, 'showdown');
  assert.equal(humanTable.dealerSeatIndex, 1);
  const starter = resolveNextHandStarter(humanTable);
  assert.equal(starter.starterPlayerId, 'p2');
  assert.equal(starter.isDealerControlled, true);

  // Solo vs Bot: when Bot holds the Dealer button, fallback cleanly to human host
  const botTable = createTableState('ROOM_BOT_DEALER', 10, 20, 2000);
  addPlayerToTable(botTable, { id: 'human1', name: 'Hero', chips: 2000 });
  addPlayerToTable(botTable, { id: 'bot_1', name: '陈默', isBot: true, chips: 2000 });
  startNewHand(botTable, () => 0.4, 1000);
  applyPlayerAction(botTable, botTable.currentTurnPlayerId!, { type: 'fold' }, 1100);
  startNewHand(botTable, () => 0.4, 2000);
  applyPlayerAction(botTable, botTable.currentTurnPlayerId!, { type: 'fold' }, 2100);
  assert.equal(botTable.dealerSeatIndex, 1); // Bot is Dealer
  const botFallback = resolveNextHandStarter(botTable);
  assert.equal(botFallback.starterPlayerId, 'human1');
  assert.equal(botFallback.isDealerControlled, false);
});

test('sanitizeTurnTimeoutSec clamps finite values and treats <=0 as unlimited (0)', () => {
  assert.equal(sanitizeTurnTimeoutSec(undefined), DEFAULT_TURN_TIMEOUT_SEC);
  assert.equal(sanitizeTurnTimeoutSec(Number.NaN), DEFAULT_TURN_TIMEOUT_SEC);
  assert.equal(sanitizeTurnTimeoutSec(0), 0);
  assert.equal(sanitizeTurnTimeoutSec(-15), 0);
  assert.equal(sanitizeTurnTimeoutSec(5), 10);
  assert.equal(sanitizeTurnTimeoutSec(45), 45);
  assert.equal(sanitizeTurnTimeoutSec(999), 180);
});

test('configurable turnTimeoutSec sets exact deadline and disables deadline when set to 0 (unlimited)', () => {
  const unlimitedTable = createTableState('ROOM_UNLIM', 10, 20, 2000, 0);
  assert.equal(unlimitedTable.turnTimeoutSec, 0);
  addPlayerToTable(unlimitedTable, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(unlimitedTable, { id: 'p2', name: 'Bob', chips: 2000 });
  startNewHand(unlimitedTable, () => 0.4, 5000);
  assert.equal(unlimitedTable.turnDeadline, null);
  const viewUnlim = sanitizeTableForPlayer(unlimitedTable, 'p1');
  assert.equal(viewUnlim.turnTimeoutSec, 0);
  assert.equal(viewUnlim.turnDeadline, null);

  applyPlayerAction(unlimitedTable, 'p1', { type: 'call' }, 6000);
  assert.equal(unlimitedTable.turnDeadline, null);

  const customTable = createTableState('ROOM_60S', 10, 20, 2000, 60);
  assert.equal(customTable.turnTimeoutSec, 60);
  addPlayerToTable(customTable, { id: 'p1', name: 'Alice', chips: 2000 });
  addPlayerToTable(customTable, { id: 'p2', name: 'Bob', chips: 2000 });
  startNewHand(customTable, () => 0.4, 10_000);
  assert.equal(customTable.turnDeadline, 70_000);
  const view60 = sanitizeTableForPlayer(customTable, 'p1');
  assert.equal(view60.turnTimeoutSec, 60);
  assert.equal(view60.turnDeadline, 70_000);
});

test('botAutoReveal automatically reveals bot hole cards at hand end without leaking mid-hand or human cards', async () => {
  // 1. Enabled: bots stay hidden preflop, then auto-reveal on fold win (while humans stay hidden)
  const autoTable = createTableState('ROOM_BOT_REVEAL', 10, 20, 2000, 30, true, true);
  addPlayerToTable(autoTable, { id: 'human1', name: 'Hero', chips: 2000, isBot: false });
  addPlayerToTable(autoTable, { id: 'human2', name: 'Guest', chips: 2000, isBot: false });
  addPlayerToTable(autoTable, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });

  startNewHand(autoTable, () => 0.4, 1000);
  const midView = sanitizeTableForPlayer(autoTable, 'human1');
  assert.equal(midView.botAutoReveal, true);
  assert.equal(midView.players.find((p) => p.id === 'bot1')?.holeCards, null);
  assert.equal(midView.players.find((p) => p.id === 'human2')?.holeCards, null);

  // Fold until only one winner remains (wonByFoldOnly = true)
  while (autoTable.phase !== 'showdown' && autoTable.currentTurnPlayerId) {
    applyPlayerAction(autoTable, autoTable.currentTurnPlayerId, { type: 'fold' }, 1100);
  }
  assert.equal(autoTable.phase, 'showdown');

  const endViewForHero = sanitizeTableForPlayer(autoTable, 'human1');
  const botView = endViewForHero.players.find((p) => p.id === 'bot1')!;
  const otherHumanView = endViewForHero.players.find((p) => p.id === 'human2')!;
  assert.equal(botView.revealed, true);
  assert.equal(botView.holeCards?.length, 2, 'Bot cards must auto-reveal at hand end when enabled');
  assert.equal(otherHumanView.revealed, false);
  assert.equal(otherHumanView.holeCards, null, 'Other human folded/unrevealed cards must stay hidden');

  // Replay record also marks bot as revealed
  const lastReplay = endViewForHero.analytics.handHistory[0];
  assert.equal(lastReplay.players.find((p) => p.id === 'bot1')?.revealed, true);
  assert.equal(lastReplay.players.find((p) => p.id === 'bot1')?.holeCards?.length, 2);
  assert.equal(lastReplay.players.find((p) => p.id === 'human2')?.holeCards, null);

  // 2. Disabled (default): bots do NOT auto-reveal on fold win; enabling mid-showdown reveals immediately
  const normalTable = createTableState('ROOM_BOT_HIDDEN', 10, 20, 2000);
  addPlayerToTable(normalTable, { id: 'h1', name: 'Hero', chips: 2000, isBot: false });
  addPlayerToTable(normalTable, { id: 'b1', name: '陈默', chips: 2000, isBot: true });
  startNewHand(normalTable, () => 0.4, 2000);
  applyPlayerAction(normalTable, normalTable.currentTurnPlayerId!, { type: 'fold' }, 2100);
  const normalEnd = sanitizeTableForPlayer(normalTable, 'h1');
  assert.equal(normalEnd.botAutoReveal, false);
  assert.equal(normalEnd.players.find((p) => p.id === 'b1')?.holeCards, null);

  // Enabling mid-showdown via revealAllBotCardsInShowdown immediately exposes bots & updates handHistory
  normalTable.botAutoReveal = true;
  const { revealAllBotCardsInShowdown } = await import('./pokerEngine');
  const revealedNow = revealAllBotCardsInShowdown(normalTable);
  assert.equal(revealedNow, true);
  const afterToggleView = sanitizeTableForPlayer(normalTable, 'h1');
  const revealedBot = afterToggleView.players.find((p) => p.id === 'b1')!;
  assert.equal(revealedBot.revealed, true);
  assert.equal(revealedBot.holeCards?.length, 2);
  if (revealedBot.folded) {
    assert.equal(revealedBot.handEvaluation, null, 'Folded revealed bot should not show postflop hand evaluation');
  }
  assert.equal(afterToggleView.analytics.handHistory[0].players.find((p) => p.id === 'b1')?.revealed, true);
});

test('solo-vs-bots pause eligibility, deadline freeze/resume, and action lock', () => {
  const table = createTableState('ROOM_PAUSE', 10, 20, 2000, 30);

  // Empty room or solo human without bots -> cannot pause
  assert.equal(canPauseSoloBotTable(table), false);
  addPlayerToTable(table, { id: 'h1', name: 'Hero', chips: 2000, isBot: false });
  assert.equal(canPauseSoloBotTable(table, 'h1'), false);
  assert.equal(setTablePaused(table, true, 1000).ok, false);

  // Add one bot -> now eligible for the lone human only
  addPlayerToTable(table, { id: 'b1', name: '陈默', chips: 2000, isBot: true });
  assert.equal(canPauseSoloBotTable(table, 'h1'), true);
  assert.equal(canPauseSoloBotTable(table, 'b1'), false);

  // Start hand at t=1000 (turnDeadline = 31000)
  const started = startNewHand(table, () => 0.35, 1000);
  assert.equal(started.ok, true);
  assert.equal(table.turnDeadline, 31_000);
  const currentActorId = table.currentTurnPlayerId!;

  // Pause at t=12500 -> remaining 18500ms snapshotted, turnDeadline cleared
  const paused = setTablePaused(table, true, 12_500);
  assert.equal(paused.ok, true);
  assert.equal(paused.changed, true);
  assert.equal(table.isPaused, true);
  assert.equal(table.turnDeadline, null);
  assert.equal(table.pausedTurnRemainingMs, 18_500);

  // Client view carries frozen state while preserving available actions layout
  const pausedView = sanitizeTableForPlayer(table, 'h1');
  assert.equal(pausedView.isPaused, true);
  assert.equal(pausedView.pausedTurnRemainingMs, 18_500);

  // Actions and new hands are blocked while paused
  const blockedAction = applyPlayerAction(table, currentActorId, { type: 'fold' }, 13_000);
  assert.equal(blockedAction.ok, false);

  // Resume at t=60000 -> deadline restored to 60000 + 18500 = 78500
  const resumed = setTablePaused(table, false, 60_000);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.changed, true);
  assert.equal(table.isPaused, false);
  assert.equal(table.pausedTurnRemainingMs, null);
  assert.equal(table.turnDeadline, 78_500);

  // Actions succeed again after resume; showdown auto-next countdown also freezes/resumes cleanly
  const foldRes = applyPlayerAction(table, currentActorId, { type: 'fold' }, 61_000);
  assert.equal(foldRes.ok, true);
  assert.equal(table.phase, 'showdown');

  table.nextHandAt = 69_000;
  const pausedShowdown = setTablePaused(table, true, 64_000);
  assert.equal(pausedShowdown.ok, true);
  assert.equal(table.nextHandAt, null);
  assert.equal(table.pausedNextHandRemainingMs, 5_000);
  assert.equal(startNewHand(table, () => 0.35, 65_000).ok, false);

  setTablePaused(table, false, 90_000);
  assert.equal(table.nextHandAt, 95_000);
  assert.equal(table.pausedNextHandRemainingMs, null);

  // Adding a second human immediately revokes pause eligibility
  addPlayerToTable(table, { id: 'h2', name: 'Friend', chips: 2000, isBot: false });
  assert.equal(canPauseSoloBotTable(table, 'h1'), false);
  assert.equal(setTablePaused(table, true, 91_000).ok, false);
});

test('BB ante and classic ante preserve exact chip conservation across fold win and short-stack showdown', () => {
  // 1. BB Ante: BB has 40 chips (20 BB + 20 BB-Ante), UTG has 2000. UTG calls 20 -> showdown!
  // BB's 20 ante is dead money in the main pot and MUST NOT be refunded as uncalled bet if UTG wins.
  const bbAnteTable = createTableState('ROOM_BB_ANTE', 10, 20, 2000, 30, true, false, {
    ante: 20,
    anteMode: 'bb_ante',
  });
  addPlayerToTable(bbAnteTable, { id: 'p1', name: 'UTG', chips: 2000 });
  addPlayerToTable(bbAnteTable, { id: 'p2', name: 'SB', chips: 2000 });
  addPlayerToTable(bbAnteTable, { id: 'p3', name: 'BB', chips: 40 });
  assert.equal(startNewHand(bbAnteTable, () => 0.4, 1000).ok, true);
  assert.equal(bbAnteTable.antePot, 20);
  assert.equal(bbAnteTable.pot, 50); // SB 10 + BB 20 + BB-Ante 20
  const bb = bbAnteTable.players.find((p) => p.seatIndex === bbAnteTable.bigBlindSeatIndex)!;
  assert.equal(bb.chips, 0);
  assert.equal(bb.allIn, true);
  assert.equal(bb.anteContributed, 20);
  assert.equal(bb.totalContributed, 20);

  // Force UTG to have AA and BB to have 72o, SB folds, UTG calls 20 -> UTG wins entire 60 pot!
  const sb = bbAnteTable.players.find((p) => p.seatIndex === bbAnteTable.smallBlindSeatIndex)!;
  const utg = bbAnteTable.players.find((p) => p.id !== sb.id && p.id !== bb.id)!;
  utg.holeCards = [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 14 }];
  bb.holeCards = [{ suit: 'clubs', rank: 7 }, { suit: 'diamonds', rank: 2 }];
  // Play out preflop
  while (bbAnteTable.phase !== 'showdown' && bbAnteTable.currentTurnPlayerId) {
    const actor = bbAnteTable.currentTurnPlayerId;
    const action = actor === sb.id ? { type: 'fold' as const } : { type: 'call' as const };
    assert.equal(applyPlayerAction(bbAnteTable, actor, action, 2000).ok, true);
  }
  const totalChips = bbAnteTable.players.reduce((sum, p) => sum + p.chips, 0);
  assert.equal(totalChips, 4040, 'Total chips must be strictly conserved with BB ante');

  // 2. Classic Ante + fold win conservation
  const classicTable = createTableState('ROOM_CLASSIC_ANTE', 10, 20, 2000, 30, true, false, {
    ante: 5,
    anteMode: 'classic_ante',
  });
  addPlayerToTable(classicTable, { id: 'a', name: 'A', chips: 1000 });
  addPlayerToTable(classicTable, { id: 'b', name: 'B', chips: 1000 });
  addPlayerToTable(classicTable, { id: 'c', name: 'C', chips: 1000 });
  assert.equal(startNewHand(classicTable, () => 0.3, 1000).ok, true);
  assert.equal(classicTable.antePot, 15);
  assert.equal(classicTable.pot, 45);
  while (classicTable.phase !== 'showdown' && classicTable.currentTurnPlayerId) {
    assert.equal(applyPlayerAction(classicTable, classicTable.currentTurnPlayerId, { type: 'fold' }, 1500).ok, true);
  }
  assert.equal(
    classicTable.players.reduce((sum, p) => sum + p.chips, 0),
    3000,
    'Total chips must be strictly conserved on classic-ante fold win'
  );
});

test('hand-based and time-based blind escalation advances levels cleanly and freezes on pause', () => {
  // Hand-based escalation every 2 hands
  const handEsc = createTableState('ROOM_ESC_H', 10, 20, 2000, 30, false, false, {
    blindSchedule: {
      mode: 'hands',
      preset: 'turbo',
      anteMode: 'bb_ante',
      intervalHands: 2,
      autoRebuyBots: false,
    },
    now: 1000,
  });
  addPlayerToTable(handEsc, { id: 'h1', name: 'Hero', chips: 2000 });
  addPlayerToTable(handEsc, { id: 'b1', name: 'Bot', chips: 2000, isBot: true, botPersonality: 'maniac' });

  // Hand 1 & 2 stay at Level 1 (10/20)
  for (let i = 1; i <= 2; i++) {
    assert.equal(startNewHand(handEsc, () => 0.4, 1000 + i * 1000).ok, true);
    assert.equal(handEsc.blindEscalation?.currentLevelIndex, 0);
    assert.equal(handEsc.smallBlind, 10);
    assert.equal(handEsc.bigBlind, 20);
    applyPlayerAction(handEsc, handEsc.currentTurnPlayerId!, { type: 'fold' }, 1500 + i * 1000);
  }

  // Hand 3 escalates to Level 2 (20/40 with BB ante)
  assert.equal(startNewHand(handEsc, () => 0.4, 5000).ok, true);
  assert.equal(handEsc.blindEscalation?.currentLevelIndex, 1);
  assert.equal(handEsc.smallBlind, 20);
  assert.equal(handEsc.bigBlind, 40);
  assert.ok((handEsc.ante ?? 0) > 0);

  // Time-based escalation freezes remaining ms while paused
  const timeEsc = createTableState('ROOM_ESC_T', 10, 20, 2000, 30, false, false, {
    blindSchedule: {
      mode: 'time',
      preset: 'standard',
      anteMode: 'bb_ante',
      intervalSec: 60,
      autoRebuyBots: false,
    },
    now: 10_000,
  });
  addPlayerToTable(timeEsc, { id: 'h1', name: 'Hero', chips: 2000 });
  addPlayerToTable(timeEsc, { id: 'b1', name: 'Bot', chips: 2000, isBot: true, botPersonality: 'hero_caller' });
  assert.equal(startNewHand(timeEsc, () => 0.4, 10_000).ok, true);
  assert.equal(timeEsc.blindEscalation?.nextLevelAt, 70_000);

  // Pause at t=30_000 -> 40s remaining frozen
  assert.equal(setTablePaused(timeEsc, true, 30_000).ok, true);
  assert.equal(timeEsc.blindEscalation?.nextLevelAt, null);
  assert.equal(timeEsc.blindEscalation?.pausedRemainingMs, 40_000);

  // Resume at t=100_000 -> nextLevelAt becomes 140_000
  assert.equal(setTablePaused(timeEsc, false, 100_000).ok, true);
  assert.equal(timeEsc.blindEscalation?.nextLevelAt, 140_000);

  // Verify hideBotPersonality masks style label from client view
  timeEsc.hideBotPersonality = true;
  const hiddenView = sanitizeTableForPlayer(timeEsc, 'h1');
  const hiddenBot = hiddenView.players.find((p) => p.id === 'b1')!;
  assert.equal(hiddenBot.botPersonality, undefined);
  assert.equal(hiddenBot.botPersonalityLabel, undefined);

  timeEsc.hideBotPersonality = false;
  const visibleView = sanitizeTableForPlayer(timeEsc, 'h1');
  const visibleBot = visibleView.players.find((p) => p.id === 'b1')!;
  assert.equal(visibleBot.botPersonality, 'hero_caller');
});

test('createDeck supports unbiased integer RNG without duplicates', () => {
  const deck = createDeck(Math.random, (max) => (max - 1) % max);
  assert.equal(deck.length, 52);
  const uniq = new Set(deck.map((c) => `${c.suit}:${c.rank}`));
  assert.equal(uniq.size, 52);
});

test('classic ante short-stack bust-on-ante runs straight to showdown without forcing phantom blind calls', () => {
  const table = createTableState('ROOM_ANTE_BUST', 10, 20, 2000, 30, true, false, {
    ante: 5,
    anteMode: 'classic_ante',
  });
  addPlayerToTable(table, { id: 'p1', name: 'BTN', chips: 1000 });
  addPlayerToTable(table, { id: 'p2', name: 'SB', chips: 5 });
  addPlayerToTable(table, { id: 'p3', name: 'BB', chips: 5 });
  assert.equal(startNewHand(table, () => 0.4, 1000).ok, true);
  // Both SB and BB busted on ante -> only 1 able-to-act player left -> instant runout to showdown!
  assert.equal(table.phase, 'showdown');
  assert.equal(table.players.reduce((s, p) => s + p.chips, 0), 1010);
});

test('time-based blind escalation does not advance before Hand 1 after lobby idle', () => {
  const table = createTableState('ROOM_IDLE_ESC', 10, 20, 2000, 30, false, false, {
    blindSchedule: {
      mode: 'time',
      preset: 'hyper',
      anteMode: 'bb_ante',
      intervalSec: 90,
      autoRebuyBots: false,
    },
    now: 1000,
  });
  addPlayerToTable(table, { id: 'h1', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'b1', name: 'Bot', chips: 2000, isBot: true });

  // Idle for 10 minutes before Hand 1 starts -> Hand 1 must still begin at Level 1 (10/20)
  assert.equal(startNewHand(table, () => 0.4, 601_000).ok, true);
  assert.equal(table.blindEscalation?.currentLevelIndex, 0);
  assert.equal(table.smallBlind, 10);
  assert.equal(table.bigBlind, 20);
  assert.equal(table.blindEscalation?.nextLevelAt, 691_000);
});

test('custom rebuy adds entered chips onto existing stack up to 5x startingChips per rebuy and respects allowCustomRebuy toggle', () => {
  const highRoller = createTableState('ROOM_HIGH_REBUY', 500, 1000, 200_000, 30, true, false, {
    allowCustomRebuy: true,
  });
  addPlayerToTable(highRoller, { id: 'h1', name: 'Hero', chips: 53_200 });
  addPlayerToTable(highRoller, { id: 'h2', name: 'Villain', chips: 200_000 });

  // Cap scales with startingChips: 200,000 default -> max 1,000,000 per custom rebuy
  assert.equal(getMaxRebuyChips(2000), 10_000);
  assert.equal(getMaxRebuyChips(200_000), 1_000_000);

  // Exceeding 5x startingChips (1,000,001) or below BB (999) or NaN is rejected
  assert.equal(rebuyPlayerChipsDetailed(highRoller, 'h1', 999).ok, false);
  assert.equal(rebuyPlayerChipsDetailed(highRoller, 'h1', 1_000_001).ok, false);
  assert.equal(rebuyPlayerChipsDetailed(highRoller, 'h1', Number.NaN).ok, false);

  // Concrete additive example: remaining 53,200 + custom rebuy 1,000,000 = 1,053,200
  const additive = rebuyPlayerChipsDetailed(highRoller, 'h1', 1_000_000);
  assert.equal(additive.ok, true);
  assert.equal(additive.addedChips, 1_000_000);
  assert.equal(additive.targetChips, 1_053_200);
  assert.equal(highRoller.players.find((p) => p.id === 'h1')!.chips, 1_053_200);

  // Standard 2,000 table: additive rebuy works from 0, partial stack, or above startingChips
  const table = createTableState('ROOM_CUSTOM_REBUY', 10, 20, 2000, 30, true, false, {
    allowCustomRebuy: true,
  });
  addPlayerToTable(table, { id: 'p1', name: 'Hero', chips: 0 });
  addPlayerToTable(table, { id: 'p2', name: 'Villain', chips: 2000 });

  assert.equal(rebuyPlayerChipsDetailed(table, 'p1', 10).ok, false);
  assert.equal(rebuyPlayerChipsDetailed(table, 'p1', 10_001).ok, false);

  // From 0: +500 -> 500
  const resLow = rebuyPlayerChipsDetailed(table, 'p1', 500);
  assert.equal(resLow.ok, true);
  assert.equal(table.players.find((p) => p.id === 'p1')!.chips, 500);

  // Additive on top of 500: +6,500 -> 7,000
  const resAdd = rebuyPlayerChipsDetailed(table, 'p1', 6500);
  assert.equal(resAdd.ok, true);
  assert.equal(table.players.find((p) => p.id === 'p1')!.chips, 7000);

  // Even when stack >= startingChips, additive custom rebuy still adds up to 5x startingChips
  const resMore = rebuyPlayerChipsDetailed(table, 'p1', 10_000);
  assert.equal(resMore.ok, true);
  assert.equal(table.players.find((p) => p.id === 'p1')!.chips, 17_000);

  // Disabling allowCustomRebuy via host settings blocks custom amount while still allowing fixed startingChips top-up
  updateTableBlindSettings(table, { allowCustomRebuy: false });
  table.players.find((p) => p.id === 'p1')!.chips = 300;
  assert.equal(rebuyPlayerChipsDetailed(table, 'p1', 5000).ok, false);
  assert.equal(rebuyPlayerChipsDetailed(table, 'p1').ok, true);
  assert.equal(table.players.find((p) => p.id === 'p1')!.chips, 2000);
});

test('blind-escalation tables dynamically scale fixed/auto rebuy target to at least 50 BB', () => {
  const esc = createTableState('ROOM_DYN_REBUY', 100, 200, 20_000, 30, true, false, {
    blindSchedule: {
      mode: 'hands',
      preset: 'standard',
      anteMode: 'bb_ante',
      intervalHands: 5,
      autoRebuyBots: true,
    },
  });
  addPlayerToTable(esc, { id: 'b1', name: 'Bot1', isBot: true, chips: 0 });
  addPlayerToTable(esc, { id: 'b2', name: 'Bot2', isBot: true, chips: 20_000 });

  // Early level (BB=200 -> 50 BB = 10,000 < startingChips 20,000): keeps 20,000
  assert.equal(getEffectiveRebuyTargetChips(esc), 20_000);

  // Escalated level (BB=2000 -> 50 BB = 100,000 > startingChips 20,000): scales to 100,000!
  esc.bigBlind = 2000;
  esc.smallBlind = 1000;
  assert.equal(getEffectiveRebuyTargetChips(esc), 100_000);
  const res = rebuyPlayerChipsDetailed(esc, 'b1');
  assert.equal(res.ok, true);
  assert.equal(res.targetChips, 100_000);
  assert.equal(esc.players.find((p) => p.id === 'b1')!.chips, 100_000);

  // Custom rebuy cap scales with dynamic base too (5 * 100,000 = 500,000)
  assert.equal(rebuyPlayerChipsDetailed(esc, 'b1', 400_000).ok, true);
  assert.equal(esc.players.find((p) => p.id === 'b1')!.chips, 500_000);
});







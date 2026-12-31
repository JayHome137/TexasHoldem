import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addPlayerToTable,
  applyPlayerAction,
  createTableState,
  rebindPlayerIdInTable,
  startNewHand,
} from './pokerEngine';
import {
  is68HoleCards,
  is72HoleCards,
  processBonusGamesOnHandEnd,
  updateBonusGamesSettings,
} from './bonusGames';
import type { Card } from './types';

function c(rank: Card['rank'], suit: Card['suit']): Card {
  return { rank, suit };
}

function totalTableChips(state: ReturnType<typeof createTableState>): number {
  const playerChips = state.players.reduce((s, p) => s + p.chips, 0);
  // Between hands pot is 0; during active hands include pot.
  const activePot = state.phase === 'waiting' || state.phase === 'showdown' ? 0 : state.pot;
  return playerChips + activePot;
}

test('is72HoleCards and is68HoleCards match both suited and offsuit hands', () => {
  assert.equal(is72HoleCards([c(7, 'spades'), c(2, 'hearts')]), true);
  assert.equal(is72HoleCards([c(2, 'clubs'), c(7, 'clubs')]), true);
  assert.equal(is72HoleCards([c(7, 'spades'), c(3, 'hearts')]), false);

  assert.equal(is68HoleCards([c(6, 'diamonds'), c(8, 'spades')]), true);
  assert.equal(is68HoleCards([c(8, 'hearts'), c(6, 'hearts')]), true);
  assert.equal(is68HoleCards([c(6, 'diamonds'), c(9, 'spades')]), false);
});

test('27 offsuit sole main-pot fold win forces reveal, pays bounty, and truncates short stacks strictly conserving chips', () => {
  const state = createTableState('B27', 100, 200, 10000, 30, true, false, {
    bonusGames: {
      enable27: true,
      bounty27Value: 5, // 5 BB = 1000 chips
      bountyUnit: 'bb',
    },
  });
  addPlayerToTable(state, { id: 'p1', name: 'Alice', isBot: false });
  addPlayerToTable(state, { id: 'p2', name: 'Bob', isBot: false });
  addPlayerToTable(state, { id: 'p3', name: 'Carol', isBot: false });

  // Give Carol a short stack smaller than 1000 BB bounty
  state.players[2].chips = 600;
  const startTotal = totalTableChips(state);

  assert.equal(startNewHand(state, () => 0.1).ok, true);
  state.players.find((p) => p.id === 'p1')!.holeCards = [c(7, 'spades'), c(2, 'hearts')];
  state.players.find((p) => p.id === 'p2')!.holeCards = [c(14, 'clubs'), c(13, 'diamonds')];
  state.players.find((p) => p.id === 'p3')!.holeCards = [c(4, 'clubs'), c(5, 'diamonds')];

  // Force folds until only p1 remains
  while (state.phase !== 'showdown' && state.currentTurnPlayerId) {
    const actorId = state.currentTurnPlayerId;
    if (actorId === 'p1') {
      assert.equal(applyPlayerAction(state, actorId, { type: 'raise', amount: 600 }).ok, true);
    } else {
      assert.equal(applyPlayerAction(state, actorId, { type: 'fold' }).ok, true);
    }
  }

  assert.equal(state.phase, 'showdown');
  assert.equal(state.winners.length, 1);
  assert.equal(state.winners[0].playerId, 'p1');

  const p1 = state.players.find((p) => p.id === 'p1')!;
  const p3 = state.players.find((p) => p.id === 'p3')!;
  assert.equal(p1.revealed, true);
  assert.equal(totalTableChips(state), startTotal);

  const awards = state.bonusGames?.lastAwards ?? [];
  assert.equal(awards.length, 1);
  assert.equal(awards[0].kind, '27');
  assert.equal(awards[0].forcedReveal, true);
  assert.equal(awards[0].anyTruncated, true);
  assert.equal(awards[0].unitChipValue, 1000);
  // Bob paid full 1000; Carol paid whatever remained after posting any blind
  const carolTransfer = awards[0].transfers.find((t) => t.fromPlayerId === 'p3')!;
  assert.equal(carolTransfer.truncated, true);
  assert.ok(p3.chips >= 0);

  // Verify hand history snapshot also reflects forced reveal & updated chipsAfter
  const lastHist = state.handHistory[state.handHistory.length - 1];
  const histP1 = lastHist.players.find((p) => p.id === 'p1')!;
  assert.equal(histP1.revealed, true);
  assert.equal(histP1.chipsAfter, p1.chips);
});

test('68 suited and offsuit bounties work in fixed chips mode and split pots award zero bounty', () => {
  const state = createTableState('B68', 50, 100, 5000, 30, true, false, {
    bonusGames: {
      enable68: true,
      bounty68Value: 450,
      bountyUnit: 'chips',
    },
  });
  addPlayerToTable(state, { id: 'p1', name: 'A', isBot: false });
  addPlayerToTable(state, { id: 'p2', name: 'B', isBot: false });
  const initialTotal = totalTableChips(state);

  assert.equal(startNewHand(state, () => 0.2).ok, true);
  state.players[0].holeCards = [c(6, 'spades'), c(8, 'clubs')];
  state.players[1].holeCards = [c(12, 'hearts'), c(11, 'hearts')];
  // Force split main pot
  state.winners = [
    {
      playerId: 'p1',
      playerName: 'A',
      amount: 100,
      handName: '高牌',
      bestCards: [c(14, 'spades'), c(13, 'spades'), c(12, 'hearts'), c(10, 'clubs'), c(9, 'diamonds')],
      netChange: 0,
    },
    {
      playerId: 'p2',
      playerName: 'B',
      amount: 100,
      handName: '高牌',
      bestCards: [c(14, 'hearts'), c(13, 'clubs'), c(12, 'diamonds'), c(10, 'spades'), c(9, 'hearts')],
      netChange: 0,
    },
  ];
  state.phase = 'showdown';
  const splitAwards = processBonusGamesOnHandEnd(state, Date.now());
  assert.equal(splitAwards.length, 0);

  // Sole showdown winner with 68 offsuit pays exact fixed chips
  state.winners = [
    {
      playerId: 'p1',
      playerName: 'A',
      amount: 200,
      handName: '一对',
      bestCards: [c(8, 'clubs'), c(8, 'diamonds'), c(14, 'spades'), c(13, 'spades'), c(6, 'spades')],
      netChange: 100,
    },
  ];
  const preBountyChips = state.players.reduce((s, p) => s + p.chips, 0);
  const wonAwards = processBonusGamesOnHandEnd(state, Date.now());
  assert.equal(wonAwards.length, 1);
  assert.equal(wonAwards[0].kind, '68');
  assert.equal(wonAwards[0].unitChipValue, 450);
  assert.equal(wonAwards[0].totalPaid, 450);
  assert.equal(state.players[0].revealed, true);
  assert.equal(state.players.reduce((s, p) => s + p.chips, 0), preBountyChips);
});

test('Bomb Pot triggers every N hands, skips preflop to 3-card flop, handles short stacks and conserves chips', () => {
  const state = createTableState('BP1', 50, 100, 1000, 30, true, false, {
    bonusGames: {
      bombPotEnabled: true,
      bombPotEveryHands: 2,
      bombPotUnit: 'bb',
      bombPotValue: 4, // 400 chips
    },
  });
  addPlayerToTable(state, { id: 'p1', name: 'P1', isBot: false });
  addPlayerToTable(state, { id: 'p2', name: 'P2', isBot: false });
  addPlayerToTable(state, { id: 'p3', name: 'P3', isBot: false });
  const initialTotal = totalTableChips(state);

  // Hand 1: normal preflop
  assert.equal(startNewHand(state, () => 0.3).ok, true);
  assert.equal(state.phase, 'preflop');
  assert.equal(state.bonusGames?.isBombPotHand, false);
  assert.equal(state.communityCards.length, 0);
  while ((state.phase as string) !== 'showdown' && state.currentTurnPlayerId) {
    applyPlayerAction(state, state.currentTurnPlayerId, { type: 'fold' });
  }
  assert.equal(totalTableChips(state), initialTotal);

  // Hand 2: Bomb Pot! Short-stack P3 capped at 250 chips
  const p3 = state.players.find((p) => p.id === 'p3')!;
  const beforeShortAdjust = totalTableChips(state);
  const diff = p3.chips - 250;
  p3.chips = 250;
  const expectedTotal = beforeShortAdjust - diff;

  assert.equal(startNewHand(state, () => 0.4).ok, true);
  assert.equal(state.bonusGames?.isBombPotHand, true);
  assert.equal(state.phase, 'flop');
  assert.equal(state.communityCards.length, 3);
  assert.equal(state.currentBet, 0);
  assert.equal(p3.allIn, true);
  assert.equal(p3.chips, 0);
  assert.equal(p3.totalContributed, 250);
  // Check pot = 400 + 400 + 250 = 1050 and zero fake VPIP from forced bomb ante
  assert.equal(state.pot, 1050);
  assert.equal(state.currentHandVpipIds.length, 0);
  assert.equal(totalTableChips(state), expectedTotal);

  // Complete the hand by checking down
  while (state.phase !== 'showdown' && state.currentTurnPlayerId) {
    applyPlayerAction(state, state.currentTurnPlayerId, { type: 'check' });
  }
  assert.equal(state.phase, 'showdown');
  assert.equal(totalTableChips(state), expectedTotal);
});

test('Special-hand bomb bounties pay Quads, Straight Flush, and ONLY Royal tier for Royal Flush, ignoring board quads', () => {
  const state = createTableState('BH1', 50, 100, 10000, 30, true, false, {
    bonusGames: {
      bombHandEnabled: true,
      bombHandUnit: 'bb',
      quadsValue: 5,
      straightFlushValue: 10,
      royalFlushValue: 20,
    },
  });
  addPlayerToTable(state, { id: 'p1', name: 'Hero', isBot: false });
  addPlayerToTable(state, { id: 'p2', name: 'V1', isBot: false });
  addPlayerToTable(state, { id: 'p3', name: 'V2', isBot: false });
  const initialTotal = totalTableChips(state);

  assert.equal(startNewHand(state, () => 0.5).ok, true);
  state.phase = 'showdown';
  state.players[0].inHand = true;
  state.players[0].folded = false;
  state.players[1].inHand = true;
  state.players[1].folded = false;
  state.players[2].inHand = true;
  state.players[2].folded = false;

  // Royal Flush: must pay ONLY royal_flush (20 BB = 2000 * 2 = 4000), NOT stack straight_flush
  state.communityCards = [
    c(10, 'spades'),
    c(11, 'spades'),
    c(12, 'spades'),
    c(2, 'clubs'),
    c(5, 'diamonds'),
  ];
  state.players[0].holeCards = [c(13, 'spades'), c(14, 'spades')];
  state.winners = [
    {
      playerId: 'p1',
      playerName: 'Hero',
      amount: 300,
      handName: '皇家同花顺',
      bestCards: [c(14, 'spades'), c(13, 'spades'), c(12, 'spades'), c(11, 'spades'), c(10, 'spades')],
      netChange: 200,
    },
  ];
  const preBountyChips = state.players.reduce((s, p) => s + p.chips, 0);
  let awards = processBonusGamesOnHandEnd(state, Date.now());
  assert.equal(awards.length, 1);
  assert.equal(awards[0].kind, 'royal_flush');
  assert.equal(awards[0].totalPaid, 4000);
  assert.equal(state.players.reduce((s, p) => s + p.chips, 0), preBountyChips);

  // Straight Flush: 10 BB = 1000 * 2 = 2000
  state.communityCards = [
    c(6, 'hearts'),
    c(7, 'hearts'),
    c(8, 'hearts'),
    c(2, 'clubs'),
    c(14, 'diamonds'),
  ];
  state.players[0].holeCards = [c(9, 'hearts'), c(10, 'hearts')];
  awards = processBonusGamesOnHandEnd(state, Date.now());
  assert.equal(awards.length, 1);
  assert.equal(awards[0].kind, 'straight_flush');
  assert.equal(awards[0].totalPaid, 2000);

  // Board Quads won by kicker: must NOT trigger Quads bomb bounty!
  state.communityCards = [
    c(9, 'spades'),
    c(9, 'hearts'),
    c(9, 'diamonds'),
    c(9, 'clubs'),
    c(2, 'clubs'),
  ];
  state.players[0].holeCards = [c(14, 'spades'), c(3, 'hearts')];
  awards = processBonusGamesOnHandEnd(state, Date.now());
  assert.equal(awards.length, 0);

  // True hole-card Quads: 5 BB = 500 * 2 = 1000
  state.communityCards = [
    c(9, 'spades'),
    c(9, 'hearts'),
    c(3, 'diamonds'),
    c(4, 'clubs'),
    c(2, 'clubs'),
  ];
  state.players[0].holeCards = [c(9, 'diamonds'), c(9, 'clubs')];
  awards = processBonusGamesOnHandEnd(state, Date.now());
  assert.equal(awards.length, 1);
  assert.equal(awards[0].kind, 'quads');
  assert.equal(awards[0].totalPaid, 1000);
  assert.equal(state.players.reduce((s, p) => s + p.chips, 0), preBountyChips);
});

test('Mid-hand bonus config updates queue until next hand and rebindPlayerIdInTable updates bonus history', () => {
  const state = createTableState('BQ1', 50, 100, 5000, 30, true, false, {
    bonusGames: { enable27: true, bounty27Value: 5, bountyUnit: 'bb' },
  });
  addPlayerToTable(state, { id: 'p1', name: 'P1', isBot: false });
  addPlayerToTable(state, { id: 'p2', name: 'P2', isBot: false });

  assert.equal(startNewHand(state, () => 0.1).ok, true);
  assert.equal(state.phase, 'preflop');

  const queued = updateBonusGamesSettings(state, {
    enable27: true,
    enable68: true,
    bounty68Value: 8,
    bountyUnit: 'bb',
  });
  assert.equal(queued.queued, true);
  assert.equal(state.bonusGames?.config.enable68, false);
  assert.equal(state.bonusGames?.pendingConfig?.enable68, true);

  while ((state.phase as string) !== 'showdown' && state.currentTurnPlayerId) {
    applyPlayerAction(state, state.currentTurnPlayerId, { type: 'fold' });
  }
  // Next hand applies pending config
  assert.equal(startNewHand(state, () => 0.2).ok, true);
  assert.equal(state.bonusGames?.config.enable68, true);
  assert.equal(state.bonusGames?.config.bounty68Value, 8);
  assert.equal(state.bonusGames?.pendingConfig, null);

  // Record a bonus report and verify rebindPlayerIdInTable updates winner & transfer IDs
  state.bonusGames!.recentAwards = [
    {
      id: 'a1',
      handNumber: 2,
      timestamp: Date.now(),
      kind: '27',
      label: '27',
      winnerId: 'p1',
      winnerName: 'P1',
      unitChipValue: 500,
      totalPaid: 500,
      anyTruncated: false,
      transfers: [
        {
          fromPlayerId: 'p2',
          fromPlayerName: 'P2',
          toPlayerId: 'p1',
          toPlayerName: 'P1',
          owedAmount: 500,
          paidAmount: 500,
          truncated: false,
        },
      ],
    },
  ];
  assert.equal(rebindPlayerIdInTable(state, 'p1', 'p1_new'), true);
  assert.equal(state.bonusGames!.recentAwards[0].winnerId, 'p1_new');
  assert.equal(state.bonusGames!.recentAwards[0].transfers[0].toPlayerId, 'p1_new');
});

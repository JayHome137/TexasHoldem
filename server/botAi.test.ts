import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseBotAction,
  computePositionRatio,
  countPreflopCallersAndLimpers,
  countStraightDrawCompletionRanks,
  evaluatePostflopStrength,
  evaluatePreflopStrength,
  resolveGtoPosition,
} from './botAi';
import {
  analyzeBoardTexture,
  computeGeometricBetFraction,
  computeMdf,
  computeOptimalBluffRatio,
  encodeCardInt,
  estimatePostflopEquity,
  evaluateBlockers,
  evaluateCardsFast,
  getGtoPreflopMix,
  toCanonicalHandKey,
} from './gtoRanges';
import { evaluateBestHand } from '../src/shared/handEvaluator';
import {
  addPlayerToTable,
  applyPlayerAction,
  createTableState,
  startNewHand,
} from '../src/shared/pokerEngine';
import type { Card, Rank, Suit } from '../src/shared/types';

test('evaluatePreflopStrength orders premium hands well above weak offsuit rags', () => {
  const aa = evaluatePreflopStrength([
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 14 },
  ]);
  const kk = evaluatePreflopStrength([
    { suit: 'spades', rank: 13 },
    { suit: 'hearts', rank: 13 },
  ]);
  const qq = evaluatePreflopStrength([
    { suit: 'spades', rank: 12 },
    { suit: 'hearts', rank: 12 },
  ]);
  const aks = evaluatePreflopStrength([
    { suit: 'spades', rank: 14 },
    { suit: 'spades', rank: 13 },
  ]);
  const rags = evaluatePreflopStrength([
    { suit: 'clubs', rank: 7 },
    { suit: 'diamonds', rank: 2 },
  ]);

  assert.ok(aa > kk && kk > qq, `Expected AA (${aa}) > KK (${kk}) > QQ (${qq})`);
  assert.ok(aks >= 0.8, `Expected AKs (${aks}) >= 0.80`);
  assert.ok(aks > rags + 0.5, `Expected AKs (${aks}) >> 72o (${rags})`);
});

test('evaluatePostflopStrength recognizes top pair with overcard kicker (AQ on Q-8-4) decisively above middle pair', () => {
  const board: Card[] = [
    { suit: 'hearts', rank: 12 },
    { suit: 'clubs', rank: 8 },
    { suit: 'diamonds', rank: 4 },
  ];
  const topPairAceKicker = evaluatePostflopStrength(
    [
      { suit: 'spades', rank: 14 },
      { suit: 'diamonds', rank: 12 },
    ],
    board
  );
  const middlePair = evaluatePostflopStrength(
    [
      { suit: 'spades', rank: 11 },
      { suit: 'hearts', rank: 8 },
    ],
    board
  );

  assert.ok(
    topPairAceKicker >= 0.72,
    `Expected AQ on Q-8-4 to score >= 0.72, got ${topPairAceKicker}`
  );
  assert.ok(
    topPairAceKicker - middlePair >= 0.18,
    `Expected Top Pair Ace kicker (${topPairAceKicker}) >> Middle Pair (${middlePair})`
  );
});

test('countStraightDrawCompletionRanks distinguishes 4-out AKQJ/A234 gutshots from 8-out OESD', () => {
  const broadwayTop = countStraightDrawCompletionRanks(
    [
      { suit: 'spades', rank: 14 },
      { suit: 'hearts', rank: 13 },
    ],
    [
      { suit: 'clubs', rank: 12 },
      { suit: 'diamonds', rank: 11 },
      { suit: 'spades', rank: 2 },
    ]
  );
  assert.equal(broadwayTop, 1);

  const wheelDraw = countStraightDrawCompletionRanks(
    [
      { suit: 'spades', rank: 14 },
      { suit: 'hearts', rank: 2 },
    ],
    [
      { suit: 'clubs', rank: 3 },
      { suit: 'diamonds', rank: 4 },
      { suit: 'spades', rank: 9 },
    ]
  );
  assert.equal(wheelDraw, 1);

  const oesd = countStraightDrawCompletionRanks(
    [
      { suit: 'spades', rank: 11 },
      { suit: 'hearts', rank: 10 },
    ],
    [
      { suit: 'clubs', rank: 9 },
      { suit: 'diamonds', rank: 8 },
      { suit: 'spades', rank: 2 },
    ]
  );
  assert.equal(oesd, 2);
});

test('computePositionRatio places UTG earliest (0), OOP blinds SB/BB low, CO/BTN late, and maps 6-max GTO positions', () => {
  const table = createTableState('BOT_POS', 10, 20, 2000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(table, { id: `p${i}`, name: `P${i}`, chips: 2000, isBot: i > 0 });
  }
  startNewHand(table, () => 0.4, 1000);

  // Seat 0 = Dealer/BTN, Seat 1 = SB, Seat 2 = BB, Seat 3 = UTG, Seat 4 = HJ, Seat 5 = CO
  assert.equal(table.dealerSeatIndex, 0);
  assert.equal(table.smallBlindSeatIndex, 1);
  assert.equal(table.bigBlindSeatIndex, 2);
  assert.equal(table.currentTurnPlayerId, 'p3');

  assert.equal(resolveGtoPosition(table, 0), 'BTN');
  assert.equal(resolveGtoPosition(table, 1), 'SB');
  assert.equal(resolveGtoPosition(table, 2), 'BB');
  assert.equal(resolveGtoPosition(table, 3), 'UTG');
  assert.equal(resolveGtoPosition(table, 4), 'HJ');
  assert.equal(resolveGtoPosition(table, 5), 'CO');

  const utgRatio = computePositionRatio(table, 3);
  const sbRatio = computePositionRatio(table, 1);
  const bbRatio = computePositionRatio(table, 2);
  const coRatio = computePositionRatio(table, 5);
  const btnRatio = computePositionRatio(table, 0);

  assert.equal(utgRatio, 0);
  assert.ok(sbRatio < 0.3 && bbRatio < 0.3, `Expected OOP blinds low, got SB=${sbRatio}, BB=${bbRatio}`);
  assert.ok(coRatio >= 0.65, `Expected CO ratio (${coRatio}) >= 0.65`);
  assert.equal(btnRatio, 1);
});

test('GTO preflop matrix enforces position discipline (BTN opens much wider than UTG, 72o always folds)', () => {
  assert.equal(
    toCanonicalHandKey([
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 13 },
    ]),
    'AKs'
  );
  assert.equal(
    toCanonicalHandKey([
      { suit: 'hearts', rank: 7 },
      { suit: 'clubs', rank: 2 },
    ]),
    '72o'
  );

  const k8o: Card[] = [
    { suit: 'spades', rank: 13 },
    { suit: 'hearts', rank: 8 },
  ];
  const utgK8o = getGtoPreflopMix({
    holeCards: k8o,
    position: 'UTG',
    facingRaises: 0,
    facingBetBB: 1,
    effectiveStackBB: 100,
    isHeadsUp: false,
    canCheck: false,
  });
  const btnK8o = getGtoPreflopMix({
    holeCards: k8o,
    position: 'BTN',
    facingRaises: 0,
    facingBetBB: 1,
    effectiveStackBB: 100,
    isHeadsUp: false,
    canCheck: false,
  });
  assert.equal(utgK8o.raise, 0);
  assert.ok(btnK8o.raise >= 0.8, `Expected BTN to open K8o, got raise=${btnK8o.raise}`);

  // Short-stack Nash shove (< 10BB): BTN jams A7o
  const shortA7o = getGtoPreflopMix({
    holeCards: [
      { suit: 'spades', rank: 14 },
      { suit: 'clubs', rank: 7 },
    ],
    position: 'BTN',
    facingRaises: 0,
    facingBetBB: 1,
    effectiveStackBB: 8,
    isHeadsUp: false,
    canCheck: false,
  });
  assert.ok(shortA7o.raise >= 0.9, `Expected 8BB BTN Nash jam with A7o, got ${shortA7o.raise}`);
});

test('6-max UTG opens with raise (never limps/folds) holding KK, QQ, or AKs', () => {
  const hands: Array<
    [{ suit: 'spades'; rank: 13 | 12 | 14 }, { suit: 'hearts' | 'spades'; rank: 13 | 12 }]
  > = [
    [
      { suit: 'spades', rank: 13 },
      { suit: 'hearts', rank: 13 },
    ],
    [
      { suit: 'spades', rank: 12 },
      { suit: 'hearts', rank: 12 },
    ],
    [
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 13 },
    ],
  ];

  for (const holeCards of hands) {
    const table = createTableState('BOT_6MAX_OPEN', 10, 20, 2000);
    for (let i = 0; i < 6; i++) {
      addPlayerToTable(table, { id: `bot_${i}`, name: `Bot${i}`, chips: 2000, isBot: true });
    }
    startNewHand(table, () => 0.4, 1000);
    const utgId = table.currentTurnPlayerId!;
    const utg = table.players.find((p) => p.id === utgId)!;
    utg.holeCards = holeCards;

    const decision = chooseBotAction(table, utgId, () => 0.5);
    assert.equal(
      decision.type,
      'raise',
      `Expected 6-max UTG to open-raise with ${holeCards[0].rank}-${holeCards[1].rank}, got ${decision.type}`
    );
  }
});

test('bot folds weak 72o facing a full-stack preflop shove', () => {
  const table = createTableState('BOT_72O', 10, 20, 2000);
  addPlayerToTable(table, { id: 'human', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });

  startNewHand(table, () => 0.4, 1000);
  const bot = table.players.find((p) => p.id === 'bot1')!;
  bot.holeCards = [
    { suit: 'clubs', rank: 7 },
    { suit: 'diamonds', rank: 2 },
  ];

  applyPlayerAction(table, 'human', { type: 'raise', amount: 2000 }, 1100);
  const decision = chooseBotAction(table, 'bot1', () => 0.5);
  assert.equal(decision.type, 'fold');
});

test('bot calls facing a preflop shove with AA, KK, QQ, and AKs', () => {
  const premiums = [
    [
      { suit: 'spades' as const, rank: 14 as const },
      { suit: 'hearts' as const, rank: 14 as const },
    ],
    [
      { suit: 'spades' as const, rank: 13 as const },
      { suit: 'hearts' as const, rank: 13 as const },
    ],
    [
      { suit: 'spades' as const, rank: 12 as const },
      { suit: 'hearts' as const, rank: 12 as const },
    ],
    [
      { suit: 'spades' as const, rank: 14 as const },
      { suit: 'spades' as const, rank: 13 as const },
    ],
  ];

  for (const holeCards of premiums) {
    const table = createTableState('BOT_PREMIUM_CALL', 10, 20, 2000);
    addPlayerToTable(table, { id: 'human', name: 'Hero', chips: 2000 });
    addPlayerToTable(table, { id: 'bot1', name: '林澈', chips: 2000, isBot: true });

    startNewHand(table, () => 0.4, 1000);
    const bot = table.players.find((p) => p.id === 'bot1')!;
    bot.holeCards = holeCards;

    applyPlayerAction(table, 'human', { type: 'raise', amount: 2000 }, 1100);
    const decision = chooseBotAction(table, 'bot1', () => 0.5);
    assert.equal(
      decision.type,
      'call',
      `Expected bot to call shove with ${holeCards[0].rank}-${holeCards[1].rank}, got ${decision.type}`
    );
  }
});

test('bot stops re-raising mediocre hands when street raise cap is reached', () => {
  const table = createTableState('BOT_CAP', 10, 20, 2000);
  addPlayerToTable(table, { id: 'human', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '林澈', chips: 2000, isBot: true });

  startNewHand(table, () => 0.4, 1000);
  const bot = table.players.find((p) => p.id === 'bot1')!;
  bot.holeCards = [
    { suit: 'spades', rank: 11 },
    { suit: 'hearts', rank: 11 },
  ];

  applyPlayerAction(table, 'human', { type: 'raise', amount: 60 }, 1050);
  applyPlayerAction(table, 'bot1', { type: 'raise', amount: 140 }, 1100);
  applyPlayerAction(table, 'human', { type: 'raise', amount: 260 }, 1150);
  applyPlayerAction(table, 'bot1', { type: 'raise', amount: 420 }, 1200);
  applyPlayerAction(table, 'human', { type: 'raise', amount: 600 }, 1250);

  const decision = chooseBotAction(table, 'bot1', () => 0.1);
  assert.notEqual(decision.type, 'raise');
});

test('evaluateCardsFast is 100% order-equivalent to evaluateBestHand across 1,500 random 7-card matchups', () => {
  const suits: Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];
  const ranks: Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const deck: Card[] = [];
  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ suit, rank });
    }
  }

  let seed = 0x12345678;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let trial = 0; trial < 1500; trial++) {
    // Draw 9 cards: 5 board + 2 handA + 2 handB
    for (let i = 0; i < 9; i++) {
      const j = i + Math.floor(rand() * (52 - i));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }
    const board = deck.slice(0, 5);
    const handA = [...deck.slice(5, 7), ...board];
    const handB = [...deck.slice(7, 9), ...board];

    const slowA = evaluateBestHand(handA).score;
    const slowB = evaluateBestHand(handB).score;
    const fastA = evaluateCardsFast(handA.map(encodeCardInt), 7);
    const fastB = evaluateCardsFast(handB.map(encodeCardInt), 7);

    const slowCmp = Math.sign(slowA - slowB);
    const fastCmp = Math.sign(fastA - fastB);
    assert.equal(fastCmp, slowCmp, `Mismatch on trial ${trial}: slow=${slowCmp}, fast=${fastCmp}`);
  }
});

test('GTO math helpers (MDF, optimal bluff ratio, geometric sizing, blockers, Monte Carlo equity) are accurate', () => {
  // Half-pot bet -> MDF = 1 / 1.5 = 66.7%; river optimal bluff ratio = 0.5 / 2 = 25%
  assert.ok(Math.abs(computeMdf(100, 50) - 2 / 3) < 1e-6);
  assert.ok(Math.abs(computeOptimalBluffRatio(50, 100) - 0.25) < 1e-6);
  // Pot-sized river bet -> optimal bluff ratio = 1 / 3 = 33.3%
  assert.ok(Math.abs(computeOptimalBluffRatio(100, 100) - 1 / 3) < 1e-6);

  // Geometric bet sizing: pot=100, stack=300, 2 streets -> exact 100% pot per street (100 -> 300 -> 900 -> stack=0)
  // Wait: pot=100, bet 100 called -> pot=300, remaining stack=200 -> need ~73.2% pot:
  // ((100 + 600)/100)^(1/2) - 1) / 2 = (sqrt(7) - 1) / 2 ≈ 0.8229
  const geo = computeGeometricBetFraction(100, 300, 2);
  assert.ok(Math.abs(geo - (Math.sqrt(7) - 1) / 2) < 1e-4);

  // Board texture + nut flush blocker detection
  const monotoneFlop: Card[] = [
    { suit: 'spades', rank: 13 },
    { suit: 'spades', rank: 9 },
    { suit: 'spades', rank: 4 },
  ];
  const tex = analyzeBoardTexture(monotoneFlop);
  assert.equal(tex.isMonotone, true);
  assert.equal(tex.flushSuit, 'spades');

  const blockers = evaluateBlockers(
    [
      { suit: 'spades', rank: 14 },
      { suit: 'hearts', rank: 6 },
    ],
    monotoneFlop,
    tex
  );
  assert.equal(blockers.hasNutFlushBlocker, true);
  assert.ok(blockers.bluffScore >= 0.65);

  // Monte Carlo equity: Flopped nut flush >> air on dry board
  const nutFlushEq = estimatePostflopEquity({
    holeCards: [
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 12 },
    ],
    board: monotoneFlop,
    opponentCount: 1,
    iterations: 200,
    rng: (() => {
      let s = 42;
      return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
      };
    })(),
  });
  assert.ok(nutFlushEq > 0.85, `Expected nut flush equity > 0.85, got ${nutFlushEq}`);
});

test('postflop GTO bot value-bets nuts on river and folds pure air facing large river bet', () => {
  const table = createTableState('BOT_POSTFLOP_RIVER', 10, 20, 2000);
  addPlayerToTable(table, { id: 'human', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });

  startNewHand(table, () => 0.4, 1000);
  // Check down to river
  applyPlayerAction(table, 'human', { type: 'call' }, 1050);
  applyPlayerAction(table, 'bot1', { type: 'check' }, 1100);
  // Flop
  applyPlayerAction(table, 'bot1', { type: 'check' }, 1150);
  applyPlayerAction(table, 'human', { type: 'check' }, 1200);
  // Turn
  applyPlayerAction(table, 'bot1', { type: 'check' }, 1250);
  applyPlayerAction(table, 'human', { type: 'check' }, 1300);

  assert.equal(table.phase, 'river');
  table.communityCards = [
    { suit: 'spades', rank: 13 },
    { suit: 'spades', rank: 10 },
    { suit: 'spades', rank: 5 },
    { suit: 'hearts', rank: 2 },
    { suit: 'diamonds', rank: 7 },
  ];

  // Bot holding Ace-high nut flush checks first -> must value bet!
  const bot = table.players.find((p) => p.id === 'bot1')!;
  bot.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'spades', rank: 9 },
  ];
  const valueAct = chooseBotAction(table, 'bot1', () => 0.5);
  assert.equal(valueAct.type, 'raise');

  // Now test pure air facing a big river bet: bot checks, human bets 200 into 40 pot
  bot.holeCards = [
    { suit: 'clubs', rank: 4 },
    { suit: 'diamonds', rank: 3 },
  ];
  applyPlayerAction(table, 'bot1', { type: 'check' }, 1350);
  applyPlayerAction(table, 'human', { type: 'raise', amount: 200 }, 1400);
  const foldAct = chooseBotAction(table, 'bot1', () => 0.5);
  assert.equal(foldAct.type, 'fold');
});

test('exploitative bot adapts sizing & bluffing vs calling_station and hero-calls wider vs maniac_bluffer using session profiler', async () => {
  const { SessionOpponentProfiler } = await import('./opponentProfiler');

  // Build a calling_station session profile on 'human'
  const stationProfiler = new SessionOpponentProfiler();
  for (let i = 0; i < 6; i++) {
    const t = createTableState('EXPLOIT_ST', 10, 20, 2000);
    addPlayerToTable(t, { id: 'human', name: 'Hero', chips: 2000 });
    addPlayerToTable(t, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });
    t.handNumber = i;
    startNewHand(t, () => 0.4, 1000 + i * 100);
    const step = (id: string, a: { type: 'call' | 'raise' | 'check' | 'fold'; amount?: number }) => {
      stationProfiler.observeAction(t, id, a);
      applyPlayerAction(t, id, a, 1100 + i * 100);
    };
    step('human', { type: 'call' });
    step('bot1', { type: 'raise', amount: 60 });
    step('human', { type: 'call' });
    step('bot1', { type: 'raise', amount: 60 });
    step('human', { type: 'call' });
    step('bot1', { type: 'raise', amount: 80 });
    step('human', { type: 'call' });
    step('bot1', { type: 'raise', amount: 100 });
    step('human', { type: 'call' });
    stationProfiler.observeHandEnd(t);
  }
  assert.equal(stationProfiler.getOpponentRead('human').archetype, 'calling_station');

  // On river with nut flush, bot should size LARGER for value vs calling_station than neutral baseline
  const riverTable = createTableState('EXPLOIT_VAL', 10, 20, 2000);
  addPlayerToTable(riverTable, { id: 'human', name: 'Hero', chips: 2000 });
  addPlayerToTable(riverTable, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });
  startNewHand(riverTable, () => 0.4, 1000);
  applyPlayerAction(riverTable, 'human', { type: 'call' }, 1050);
  applyPlayerAction(riverTable, 'bot1', { type: 'raise', amount: 80 }, 1100);
  applyPlayerAction(riverTable, 'human', { type: 'call' }, 1150);
  applyPlayerAction(riverTable, 'bot1', { type: 'check' }, 1200);
  applyPlayerAction(riverTable, 'human', { type: 'check' }, 1250);
  applyPlayerAction(riverTable, 'bot1', { type: 'check' }, 1300);
  applyPlayerAction(riverTable, 'human', { type: 'check' }, 1350);
  riverTable.communityCards = [
    { suit: 'spades', rank: 13 },
    { suit: 'spades', rank: 10 },
    { suit: 'spades', rank: 5 },
    { suit: 'hearts', rank: 2 },
    { suit: 'diamonds', rank: 7 },
  ];
  const bot = riverTable.players.find((p) => p.id === 'bot1')!;
  bot.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'spades', rank: 9 },
  ];

  const neutralAct = chooseBotAction(riverTable, 'bot1', () => 0.5);
  const exploitAct = chooseBotAction(riverTable, 'bot1', () => 0.5, stationProfiler);
  assert.equal(neutralAct.type, 'raise');
  assert.equal(exploitAct.type, 'raise');
  assert.ok(
    (exploitAct.amount ?? 0) >= (neutralAct.amount ?? 0),
    `Expected exploit value bet (${exploitAct.amount}) >= neutral (${neutralAct.amount}) vs calling_station`
  );
});

test('6-max preflop opens are range-uniform at GTO scale and iso-raises scale cleanly with limpers', () => {
  const table = createTableState('BOT_AK_OPEN', 10, 20, 4000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(table, { id: `bot_${i}`, name: `Bot${i}`, chips: 4000, isBot: true });
  }
  startNewHand(table, () => 0.4, 1000);

  const utgId = table.currentTurnPlayerId!;
  const utg = table.players.find((p) => p.id === utgId)!;
  utg.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 13 },
  ];
  const akOpen = chooseBotAction(table, utgId, () => 0.5);
  assert.equal(akOpen.type, 'raise');
  assert.ok(
    (akOpen.amount ?? 0) >= 50 && (akOpen.amount ?? 0) <= 70,
    `Expected 200BB deep 6-max UTG open in GTO range [2.5BB..3.5BB] (50..70), got ${akOpen.amount}`
  );

  // Verify range-uniform sizing (no sizing tell between AKo and 77 from same UTG seat)
  utg.holeCards = [
    { suit: 'clubs', rank: 7 },
    { suit: 'diamonds', rank: 7 },
  ];
  const pairOpen = chooseBotAction(table, utgId, () => 0.5);
  assert.equal(pairOpen.type, 'raise');
  assert.equal(
    pairOpen.amount,
    akOpen.amount,
    `UTG open size should be range-uniform (AKo=${akOpen.amount}, 77=${pairOpen.amount}) without sizing tell`
  );
  utg.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 13 },
  ];

  // Two limpers before CO acts with AQs -> iso-raise should scale cleanly (>= 5BB / 100)
  applyPlayerAction(table, utgId, { type: 'call' }, 1050);
  const hjId = table.currentTurnPlayerId!;
  applyPlayerAction(table, hjId, { type: 'call' }, 1100);
  const coId = table.currentTurnPlayerId!;
  const co = table.players.find((p) => p.id === coId)!;
  co.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'spades', rank: 12 },
  ];
  const isoAct = chooseBotAction(table, coId, () => 0.2);
  assert.equal(isoAct.type, 'raise');
  assert.ok(
    (isoAct.amount ?? 0) >= 100 && (isoAct.amount ?? 0) <= 130,
    `Expected iso-raise vs 2 limpers in [5BB..6.5BB] (100..130), got ${isoAct.amount}`
  );
});

test('bot executes proper multiway preflop squeeze instead of passive flatting behind open + callers', () => {
  const table = createTableState('BOT_SQUEEZE', 10, 20, 4000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(table, { id: `p${i}`, name: `Player${i}`, chips: 4000, isBot: i === 4 || i === 5 });
  }
  startNewHand(table, () => 0.4, 1000);

  // Seat 3 (UTG) opens 3BB (60), Seat 4 (HJ) calls 60, Seat 5 (CO) calls 60 -> Seat 0 (BTN)
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'raise', amount: 60 }, 1050);
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'call' }, 1100);
  applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'call' }, 1150);

  // Seat 0 (BTN) holding JJ facing UTG open + 2 callers -> should squeeze!
  const btnId = table.currentTurnPlayerId!;
  const btn = table.players.find((p) => p.id === btnId)!;
  btn.holeCards = [
    { suit: 'spades', rank: 11 },
    { suit: 'hearts', rank: 11 },
  ];
  const btnSqueeze = chooseBotAction(table, btnId, () => 0.5);
  assert.equal(btnSqueeze.type, 'raise', `Expected BTN JJ to squeeze vs open+2 callers, got ${btnSqueeze.type}`);
  assert.ok(
    (btnSqueeze.amount ?? 0) >= 280 && (btnSqueeze.amount ?? 0) <= 360,
    `Expected BTN squeeze vs 3BB open + 2 callers in [14BB..18BB] (280..360), got ${btnSqueeze.amount}`
  );

  // Also test OOP SB holding AKo facing open + 1 caller -> squeeze in [13BB..16BB] (260..320)
  const sbTable = createTableState('BOT_SQUEEZE_OOP', 10, 20, 4000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(sbTable, { id: `q${i}`, name: `Q${i}`, chips: 4000, isBot: i === 1 });
  }
  startNewHand(sbTable, () => 0.4, 2000);
  applyPlayerAction(sbTable, sbTable.currentTurnPlayerId!, { type: 'raise', amount: 60 }, 2050);
  applyPlayerAction(sbTable, sbTable.currentTurnPlayerId!, { type: 'call' }, 2100);
  applyPlayerAction(sbTable, sbTable.currentTurnPlayerId!, { type: 'fold' }, 2150);
  applyPlayerAction(sbTable, sbTable.currentTurnPlayerId!, { type: 'fold' }, 2200);

  const sbId = sbTable.currentTurnPlayerId!;
  const sb = sbTable.players.find((p) => p.id === sbId)!;
  sb.holeCards = [
    { suit: 'clubs', rank: 14 },
    { suit: 'diamonds', rank: 13 },
  ];
  const sbSqueeze = chooseBotAction(sbTable, sbId, () => 0.5);
  assert.equal(sbSqueeze.type, 'raise');
  assert.ok(
    (sbSqueeze.amount ?? 0) >= 260 && (sbSqueeze.amount ?? 0) <= 330,
    `Expected OOP SB AKo squeeze vs 3BB open + 1 caller in [13BB..16.5BB] (260..330), got ${sbSqueeze.amount}`
  );
});

test('heads-up 3-bet is never miscounted as a cold-caller and 50BB blocker bluffs never blind-shove', () => {
  // 1. UTG opens 60, CO 3-bets to 200, folds back to UTG -> callersCount must be 0
  const t3b = createTableState('BOT_HU_3BET', 10, 20, 2000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(t3b, { id: `p${i}`, name: `P${i}`, chips: 2000, isBot: true });
  }
  startNewHand(t3b, () => 0.4, 1000);
  applyPlayerAction(t3b, 'p3', { type: 'raise', amount: 60 }, 1010);
  applyPlayerAction(t3b, 'p4', { type: 'fold' }, 1020);
  applyPlayerAction(t3b, 'p5', { type: 'raise', amount: 200 }, 1030);
  applyPlayerAction(t3b, 'p0', { type: 'fold' }, 1040);
  applyPlayerAction(t3b, 'p1', { type: 'fold' }, 1050);
  applyPlayerAction(t3b, 'p2', { type: 'fold' }, 1060);

  assert.equal(t3b.currentTurnPlayerId, 'p3');
  const counts = countPreflopCallersAndLimpers(t3b, 'p3');
  assert.equal(counts.callersCount, 0, '3-bettor must not be miscounted as a cold-caller');
  assert.equal(counts.preflopRaisesCount, 2);

  t3b.players.find((p) => p.id === 'p3')!.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 14 },
  ];
  const fourBet = chooseBotAction(t3b, 'p3', () => 0.1);
  assert.equal(fourBet.type, 'raise');
  assert.ok(
    (fourBet.amount ?? 0) >= 440 && (fourBet.amount ?? 0) <= 560,
    `Expected standard HU 4-bet vs 10BB 3-bet in [22BB..28BB] (440..560), got ${fourBet.amount}`
  );

  // 2. 50BB effective stack facing 4BB open + 1 caller: SB A2s / 76s must not blind-shove 50BB
  const t50 = createTableState('BOT_50BB_BLUFF_GUARD', 10, 20, 1000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(t50, { id: `q${i}`, name: `Q${i}`, chips: 1000, isBot: true });
  }
  startNewHand(t50, () => 0.4, 2000);
  applyPlayerAction(t50, 'q3', { type: 'raise', amount: 80 }, 2010);
  applyPlayerAction(t50, 'q4', { type: 'call' }, 2020);
  applyPlayerAction(t50, 'q5', { type: 'fold' }, 2030);
  applyPlayerAction(t50, 'q0', { type: 'fold' }, 2040);

  const sb = t50.players.find((p) => p.id === 'q1')!;
  for (const bluffHand of [
    [
      { suit: 'spades' as const, rank: 14 as const },
      { suit: 'spades' as const, rank: 2 as const },
    ],
    [
      { suit: 'hearts' as const, rank: 7 as const },
      { suit: 'hearts' as const, rank: 6 as const },
    ],
  ]) {
    sb.holeCards = bluffHand;
    const act = chooseBotAction(t50, 'q1', () => 0.15);
    assert.notEqual(
      act.type === 'raise' && (act.amount ?? 0) >= 1000,
      true,
      `50BB SB bluff hand must not blind-shove all-in facing open+caller, got ${JSON.stringify(act)}`
    );
  }
});

test('short-stack all-in caller scales squeeze cleanly and 200 random legal game states never produce illegal actions (T-14)', async () => {
  const { getAvailableActions } = await import('../src/shared/pokerEngine');

  // Short-stack all-in caller behind 3BB open (40 chips all-in behind 60 open)
  const sqTable = createTableState('SHORT_SQZ', 10, 20, 4000);
  addPlayerToTable(sqTable, { id: 'p0', name: 'BTN', chips: 4000, isBot: true });
  addPlayerToTable(sqTable, { id: 'p1', name: 'SB', chips: 4000, isBot: true });
  addPlayerToTable(sqTable, { id: 'p2', name: 'BB', chips: 4000, isBot: true });
  addPlayerToTable(sqTable, { id: 'p3', name: 'UTG', chips: 4000, isBot: false });
  addPlayerToTable(sqTable, { id: 'p4', name: 'HJ', chips: 40, isBot: false }); // short stack
  addPlayerToTable(sqTable, { id: 'p5', name: 'CO', chips: 4000, isBot: true });

  startNewHand(sqTable, () => 0.4, 1000);
  applyPlayerAction(sqTable, 'p3', { type: 'raise', amount: 60 }, 1050);
  const shortCall = applyPlayerAction(sqTable, 'p4', { type: 'call' }, 1100); // short all-in 40
  assert.equal(shortCall.ok, true);
  assert.equal(sqTable.currentTurnPlayerId, 'p5');

  const shortCounts = countPreflopCallersAndLimpers(sqTable, 'p5');
  assert.equal(shortCounts.preflopRaisesCount, 1, 'Short-stack all-in call must not count as a 3-bet');
  assert.ok(shortCounts.callersCount > 0.5 && shortCounts.callersCount < 1);

  const co = sqTable.players.find((p) => p.id === 'p5')!;
  co.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 13 },
  ];
  const act = chooseBotAction(sqTable, 'p5', () => 0.5);
  assert.equal(act.type, 'raise');
  const avail = getAvailableActions(sqTable, 'p5')!;
  assert.ok(
    (act.amount ?? 0) >= avail.minRaiseTo && (act.amount ?? 0) <= avail.maxRaiseTo,
    `Squeeze amount ${act.amount} must stay in legal range [${avail.minRaiseTo}, ${avail.maxRaiseTo}]`
  );

  // 200-trial randomized legality & squeeze distribution check
  let seed = 0x99887766;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let trial = 0; trial < 200; trial++) {
    const nPlayers = 3 + Math.floor(rand() * 6);
    const t = createTableState(`BOT_FUZZ_${trial}`, 10, 20, 3000, 30, true);
    for (let i = 0; i < nPlayers; i++) {
      addPlayerToTable(t, {
        id: `b${i}`,
        name: `Bot${i}`,
        chips: 200 + Math.floor(rand() * 4000),
        isBot: true,
      });
    }
    startNewHand(t, rand, 10_000 + trial * 100);
    let steps = 0;
    while (t.phase !== 'showdown' && t.currentTurnPlayerId && steps < 12) {
      const actorId = t.currentTurnPlayerId;
      const decision = chooseBotAction(t, actorId, rand);
      const res = applyPlayerAction(t, actorId, decision, 10_000 + trial * 100 + steps);
      assert.equal(
        res.ok,
        true,
        `Trial ${trial} step ${steps}: bot action ${JSON.stringify(decision)} illegal: ${res.error}`
      );
      steps += 1;
    }
  }
});


test('100BB cold action is distinct from BB defense and calling a 3-bet after opening', () => {
  const btn = { position: 'BTN' as const, effectiveStackBB: 100, isHeadsUp: false, canCheck: false };
  const holeCards: Card[] = [{ rank: 8, suit: 'clubs' }, { rank: 5, suit: 'clubs' }];
  assert.equal(getGtoPreflopMix({ ...btn, holeCards, facingRaises: 0, facingBetBB: 1 }).fold, 1);
  const vsOpen = { ...btn, holeCards, facingRaises: 1, facingBetBB: 2.5 };
  assert.ok(getGtoPreflopMix({ ...vsOpen, position: 'BB' }).call > 0);
  const broadway: Card[] = [{ rank: 13, suit: 'hearts' }, { rank: 11, suit: 'hearts' }];
  assert.ok(getGtoPreflopMix({ ...vsOpen, holeCards: broadway }).call <= 0.2);
  const pair: Card[] = [{ rank: 10, suit: 'spades' }, { rank: 10, suit: 'hearts' }];
  const vsThreeBet = { ...btn, holeCards: pair, facingRaises: 2, facingBetBB: 9 };
  assert.equal(getGtoPreflopMix({ ...vsThreeBet, coldFacingThreeBet: true }).call, 0);
  assert.ok(getGtoPreflopMix({ ...vsThreeBet, coldFacingThreeBet: false }).call > 0.5);
});

test('heads-up river equity enumerates every opponent combo without sampling noise', () => {
  const board: Card[] = [
    { rank: 14, suit: 'spades' }, { rank: 13, suit: 'spades' }, { rank: 12, suit: 'spades' },
    { rank: 11, suit: 'spades' }, { rank: 2, suit: 'diamonds' },
  ];
  const holeCards: Card[] = [{ rank: 9, suit: 'spades' }, { rank: 8, suit: 'clubs' }];
  // Only Ts beats the hero. 44 of the 990 remaining combinations contain it.
  const equity = estimatePostflopEquity({ board, holeCards, opponentCount: 1, villainTightness: 0, rng: () => 0 });
  assert.ok(Math.abs(equity - 946 / 990) < 1e-10);
});

test('short-stack premiums always open, while marginal shoves depend on position', () => {
  const table = createTableState('SHORT_UTG', 10, 20, 240);
  for (let i = 0; i < 6; i++) addPlayerToTable(table, { id: String(i), name: 'Bot' + i, chips: 240, isBot: true });
  assert.ok(startNewHand(table, () => 0.4, 1000).ok);
  const utg = table.players.find(p => p.id === table.currentTurnPlayerId)!;
  utg.holeCards = [{ rank: 14, suit: 'hearts' }, { rank: 14, suit: 'clubs' }];
  assert.deepEqual(chooseBotAction(table, utg.id, () => 0.9999), { type: 'raise', amount: 240 });

  const base = { facingRaises: 0, facingBetBB: 1, isHeadsUp: false, canCheck: false };
  for (const effectiveStackBB of [8, 12, 15]) {
    for (const position of ['UTG', 'HJ', 'CO', 'BTN', 'SB'] as const) {
      for (const [high, low] of [[14, 14], [13, 13], [12, 12], [14, 13]] as const) {
        const holeCards: Card[] = [{ rank: high, suit: 'hearts' }, { rank: low, suit: 'clubs' }];
        assert.equal(getGtoPreflopMix({ ...base, position, effectiveStackBB, holeCards }).raise, 1);
      }
    }
  }
  const marginal = { ...base, effectiveStackBB: 12, holeCards: [
    { rank: 14, suit: 'clubs' }, { rank: 5, suit: 'hearts' },
  ] as Card[] };
  assert.ok(getGtoPreflopMix({ ...marginal, position: 'UTG' }).raise <
    getGtoPreflopMix({ ...marginal, position: 'BTN' }).raise);
});

test('heads-up turn equity counts all river cards and split pots without sampling', () => {
  const board: Card[] = (['clubs', 'diamonds', 'hearts', 'spades'] as const).map(suit => ({ rank: 2, suit }));
  const holeCards: Card[] = [{ rank: 14, suit: 'hearts' }, { rank: 5, suit: 'spades' }];
  // With quads on board we win unless any of the two villain cards or river is an ace.
  const win = (43 * 42 * 41) / (46 * 45 * 44);
  const equity = estimatePostflopEquity({ board, holeCards, opponentCount: 1, villainTightness: 0,
    rng: () => assert.fail('Unexpected sample') });
  assert.ok(Math.abs(equity - (win + (1 - win) / 2)) < 1e-10);
});

test('heads-up BB defends more against small opens, without loosening full-ring calls or big jams', () => {
  const base = { position: 'BB' as const, facingRaises: 1, effectiveStackBB: 100, canCheck: false,
    isHeadsUp: true, facingBetBB: 2, holeCards: [
      { rank: 12, suit: 'clubs' }, { rank: 8, suit: 'hearts' },
    ] as Card[] };
  const small = getGtoPreflopMix(base);
  const medium = getGtoPreflopMix({ ...base, facingBetBB: 2.5 });
  const large = getGtoPreflopMix({ ...base, facingBetBB: 4 });
  assert.equal(small.call, 1);
  assert.ok(medium.call < small.call && medium.call > large.call);
  assert.equal(getGtoPreflopMix({ ...base, isHeadsUp: false }).call, 0);
  assert.equal(getGtoPreflopMix({ ...base, facingBetBB: 100, canRaise: false }).call, 0);
});

test('preflop defense tightens against UTG open vs BTN open and widens with ante dead money', () => {
  const hand: Card[] = [{ rank: 10, suit: 'hearts' }, { rank: 9, suit: 'hearts' }];
  const vsUtg = getGtoPreflopMix({
    position: 'SB',
    openerPosition: 'UTG',
    facingRaises: 1,
    facingBetBB: 2.5,
    effectiveStackBB: 100,
    isHeadsUp: false,
    canCheck: false,
    holeCards: hand,
  });
  const vsBtn = getGtoPreflopMix({
    position: 'SB',
    openerPosition: 'BTN',
    facingRaises: 1,
    facingBetBB: 2.5,
    effectiveStackBB: 100,
    isHeadsUp: false,
    canCheck: false,
    holeCards: hand,
  });
  assert.ok(
    vsUtg.raise < vsBtn.raise,
    `Expected tighter SB 3-bet vs UTG (${vsUtg.raise}) than vs BTN (${vsBtn.raise})`
  );

  // Ante dead money widens marginal BTN open
  const marginalBtn: Card[] = [{ rank: 13, suit: 'spades' }, { rank: 7, suit: 'clubs' }];
  const noAnte = getGtoPreflopMix({
    position: 'BTN',
    facingRaises: 0,
    facingBetBB: 1,
    effectiveStackBB: 100,
    isHeadsUp: false,
    canCheck: false,
    deadMoneyBB: 0,
    holeCards: marginalBtn,
  });
  const withAnte = getGtoPreflopMix({
    position: 'BTN',
    facingRaises: 0,
    facingBetBB: 1,
    effectiveStackBB: 100,
    isHeadsUp: false,
    canCheck: false,
    deadMoneyBB: 1,
    holeCards: marginalBtn,
  });
  assert.ok(
    withAnte.raise > noAnte.raise,
    `Expected ante dead money to widen BTN open (${withAnte.raise} > ${noAnte.raise})`
  );
});

test('heads-up river CFR+ respects explicit bot personality (hero_caller calls marginal bluff-catchers more than nit)', () => {
  const makeRiverSpot = (personality: 'hero_caller' | 'nit') => {
    const state = createTableState(`CFR_P_${personality}`, 10, 20, 2000);
    addPlayerToTable(state, { id: 'villain', name: 'Villain', chips: 1800 });
    addPlayerToTable(state, {
      id: 'bot',
      name: 'CustomBot',
      chips: 1800,
      isBot: true,
      botPersonality: personality,
    });
    state.phase = 'river';
    state.dealerSeatIndex = 0;
    state.smallBlindSeatIndex = 0;
    state.bigBlindSeatIndex = 1;
    state.pot = 360;
    state.currentBet = 140;
    state.lastFullBet = 140;
    state.minRaise = 140;
    state.currentTurnPlayerId = 'bot';
    state.communityCards = [
      { suit: 'spades', rank: 14 },
      { suit: 'spades', rank: 11 },
      { suit: 'hearts', rank: 8 },
      { suit: 'diamonds', rank: 4 },
      { suit: 'clubs', rank: 2 },
    ];
    const v = state.players[0];
    const b = state.players[1];
    v.inHand = true;
    v.currentBet = 140;
    v.totalContributed = 250;
    v.actedThisRound = true;
    b.inHand = true;
    b.currentBet = 0;
    b.totalContributed = 110;
    b.actedThisRound = false;
    // Marginal second pair bluff-catcher (J9o on A-J-8-4-2)
    b.holeCards = [{ suit: 'hearts', rank: 11 }, { suit: 'diamonds', rank: 9 }];
    return state;
  };

  let heroCallerCalls = 0;
  let nitCalls = 0;
  const hcState = makeRiverSpot('hero_caller');
  const nitState = makeRiverSpot('nit');
  for (let i = 0; i < 20; i++) {
    const r = (i + 0.5) / 20;
    if (chooseBotAction(hcState, 'bot', () => r).type === 'call') heroCallerCalls++;
    if (chooseBotAction(nitState, 'bot', () => r).type === 'call') nitCalls++;
  }
  assert.ok(
    heroCallerCalls > nitCalls,
    `Expected hero_caller (${heroCallerCalls}/20) to bluff-catch more often than nit (${nitCalls}/20) in heads-up CFR+`
  );
});

test('playing-the-board partial splits check back when checked to and fold huge overbet all-ins', () => {
  const buildBoardSplitState = (facingBet: number) => {
    const state = createTableState('BOARD_SPLIT_TEST', 10, 20, 2000);
    addPlayerToTable(state, { id: 'villain', name: 'Villain', chips: 2000 - facingBet });
    addPlayerToTable(state, {
      id: 'bot',
      name: 'GtoBot',
      chips: 2000,
      isBot: true,
      botPersonality: 'gto_pro',
    });
    state.phase = 'river';
    state.dealerSeatIndex = 0;
    state.smallBlindSeatIndex = 0;
    state.bigBlindSeatIndex = 1;
    state.pot = 200 + facingBet;
    state.currentBet = facingBet;
    state.lastFullBet = facingBet;
    state.minRaise = Math.max(20, facingBet);
    state.currentTurnPlayerId = 'bot';
    // Quads 7s with K kicker on board; bot holds 3h 4d (beats 0 hands, loses to any Ace!)
    state.communityCards = [
      { suit: 'spades', rank: 7 },
      { suit: 'hearts', rank: 7 },
      { suit: 'diamonds', rank: 7 },
      { suit: 'clubs', rank: 7 },
      { suit: 'spades', rank: 13 },
    ];
    state.players[0].inHand = true;
    state.players[0].currentBet = facingBet;
    state.players[0].totalContributed = 100 + facingBet;
    state.players[0].actedThisRound = true;
    state.players[1].inHand = true;
    state.players[1].currentBet = 0;
    state.players[1].totalContributed = 100;
    state.players[1].actedThisRound = false;
    state.players[1].holeCards = [
      { suit: 'hearts', rank: 3 },
      { suit: 'diamonds', rank: 4 },
    ];
    return state;
  };

  const checkedTo = buildBoardSplitState(0);
  for (let i = 0; i < 10; i++) {
    const act = chooseBotAction(checkedTo, 'bot', () => (i + 0.5) / 10);
    assert.equal(act.type, 'check', `Expected 100% check when playing beatable board, got ${act.type}`);
  }

  const facingHugeOverbet = buildBoardSplitState(900);
  for (let i = 0; i < 10; i++) {
    const act = chooseBotAction(facingHugeOverbet, 'bot', () => (i + 0.5) / 10);
    assert.equal(act.type, 'fold', `Expected 100% fold vs 4.5x overbet playing beatable board, got ${act.type}`);
  }
});

test('deep-stack 200BB QQ/JJ facing a 4-bet prefer calling over 5-bet jamming', () => {
  const jjMix = getGtoPreflopMix({
    position: 'CO',
    openerPosition: 'BTN',
    facingRaises: 3,
    facingBetBB: 24,
    effectiveStackBB: 200,
    isHeadsUp: false,
    canCheck: false,
    holeCards: [
      { suit: 'spades', rank: 11 },
      { suit: 'hearts', rank: 11 },
    ],
  });
  assert.equal(jjMix.raise, 0, `Expected 200BB JJ vs 4-bet not to 5-bet jam, got raise=${jjMix.raise}`);
  assert.ok(jjMix.call >= 0.3, `Expected 200BB JJ vs 4-bet to defend via call, got call=${jjMix.call}`);

  const qqMix = getGtoPreflopMix({
    position: 'CO',
    openerPosition: 'BTN',
    facingRaises: 3,
    facingBetBB: 24,
    effectiveStackBB: 200,
    isHeadsUp: false,
    canCheck: false,
    holeCards: [
      { suit: 'spades', rank: 12 },
      { suit: 'hearts', rank: 12 },
    ],
  });
  assert.ok(qqMix.call >= 0.7, `Expected 200BB QQ vs 4-bet to primarily call, got call=${qqMix.call}`);
  assert.ok(qqMix.raise <= 0.25, `Expected 200BB QQ vs 4-bet to keep 5-bet low, got raise=${qqMix.raise}`);
});

test('Squid Game pressure does not override pure GTO bots or make trash call 20BB 3-bets preflop', () => {
  const table = createTableState('SQUID_GUARD_TEST', 10, 20, 2000, 30, true, false, {
    squidGame: {
      enabled: true,
      mode: 'classic_n_minus_1',
      bountyUnit: 'bb',
      bountyValue: 10,
      baseMultiplier: 1,
    },
  });
  addPlayerToTable(table, { id: 'p1', name: 'P1', chips: 2000 });
  addPlayerToTable(table, { id: 'p2', name: 'P2', chips: 2000, isBot: true, botPersonality: 'tag' });
  addPlayerToTable(table, { id: 'p3', name: 'P3', chips: 2000, isBot: true, botPersonality: 'lag' });
  assert.ok(startNewHand(table, () => 0.42, 1000).ok);

  // Force squid desperate state: p1 & p3 have 1 squid, p2 has 0 squids with 1 remaining
  if (table.squidGame) {
    table.squidGame.roundActive = true;
    table.squidGame.participantIds = ['p1', 'p2', 'p3'];
    table.squidGame.counts = { p1: 1, p2: 0, p3: 1 };
    table.squidGame.totalSquids = 2;
    table.squidGame.squidsDealt = 1;
    table.squidGame.remainingSquids = 1;
  }

  // Simulate facing a 20BB 3-bet preflop with 32o
  const p2 = table.players.find((p) => p.id === 'p2')!;
  p2.holeCards = [
    { suit: 'clubs', rank: 3 },
    { suit: 'diamonds', rank: 2 },
  ];
  table.currentTurnPlayerId = 'p2';
  table.currentBet = 400; // 20BB
  table.lastFullBet = 400;
  table.minRaise = 200;
  table.pot = 500;
  table.currentHandActions = [
    { street: 'preflop', playerId: 'p1', playerName: 'P1', actionType: 'raise', actionLabel: '加注 60', amountAdded: 60, potAfter: 90, timestamp: 1001 },
    { street: 'preflop', playerId: 'p3', playerName: 'P3', actionType: 'raise', actionLabel: '加注 400', amountAdded: 400, potAfter: 490, timestamp: 1002 },
  ];

  for (let i = 0; i < 10; i++) {
    const act = chooseBotAction(table, 'p2', () => (i + 0.5) / 10);
    assert.equal(act.type, 'fold', `Expected desperate 0-squid bot with 32o facing 20BB 3-bet to fold, got ${act.type}`);
  }
});

test('deep-stacked non-GTO bots see cheap flops with playable high+low hands instead of pure-folding', () => {
  const buildSpot = (botChips: number, openBet: number, squid: boolean) => {
    const table = createTableState('DEEP_HL', 10, 20, botChips, 30, true, false, squid ? {
      squidGame: {
        enabled: true,
        mode: 'multi_n_plus_k',
        extraSquidsK: 3,
        bountyUnit: 'bb',
        bountyValue: 5,
        baseMultiplier: 1,
      },
    } : undefined);
    addPlayerToTable(table, { id: 'opener', name: 'Opener', chips: botChips });
    addPlayerToTable(table, { id: 'bot', name: 'Bot', chips: botChips, isBot: true, botPersonality: 'lag' });
    addPlayerToTable(table, { id: 'p3', name: 'P3', chips: botChips, isBot: true, botPersonality: 'tag' });
    addPlayerToTable(table, { id: 'p4', name: 'P4', chips: botChips, isBot: true, botPersonality: 'balanced' });
    assert.ok(startNewHand(table, () => 0.42, 1000).ok);

    const bot = table.players.find((p) => p.id === 'bot')!;
    const opener = table.players.find((p) => p.id === 'opener')!;
    bot.holeCards = [
      { suit: 'spades', rank: 13 },
      { suit: 'hearts', rank: 8 },
    ]; // K8o (high+low)
    bot.currentBet = 0;
    bot.chips = botChips;
    opener.currentBet = openBet;
    opener.chips = Math.max(0, botChips - openBet);
    table.currentTurnPlayerId = 'bot';
    table.currentBet = openBet;
    table.lastFullBet = openBet;
    table.minRaise = openBet;
    table.pot = openBet + 30;
    table.currentHandActions = [
      { street: 'preflop', playerId: 'opener', playerName: 'Opener', actionType: 'raise', actionLabel: `加注 ${openBet}`, amountAdded: openBet, potAfter: openBet + 30, timestamp: 1001 },
    ];
    return table;
  };

  // Deep stack (20,000 chips vs 50 chip 2.5BB open = 0.25% of stack): LAG should call/defend K8o at a real frequency
  const cheapNormal = buildSpot(20000, 50, false);
  const cheapSquid = buildSpot(20000, 50, true);
  let normalDefends = 0;
  let squidDefends = 0;
  for (let i = 0; i < 20; i++) {
    const r = (i + 0.5) / 20;
    if (chooseBotAction(cheapNormal, 'bot', () => r).type !== 'fold') normalDefends++;
    if (chooseBotAction(cheapSquid, 'bot', () => r).type !== 'fold') squidDefends++;
  }
  assert.ok(normalDefends >= 4, `Expected deep-stack LAG to see cheap flop with K8o at least 20% of the time, got ${normalDefends}/20`);
  assert.ok(squidDefends > normalDefends, `Expected Squid bounty to further increase K8o defense (${squidDefends}/20 > ${normalDefends}/20)`);
});

test('B1 guardrail fallback never resurrects a zeroed-out illegal/banned river bluff-raise and SPR commitment snaps to all-in', () => {
  // 1. River spot facing a big bet with Top Pair (J9 on A-J-8-4-2) or pure air as nit:
  //    banned river check-raise bluffs must return check/fold/call, NEVER resurrect as raise!
  const state = createTableState('B1_GUARD', 10, 20, 2000);
  addPlayerToTable(state, { id: 'v', name: 'Villain', chips: 1600 });
  addPlayerToTable(state, { id: 'b', name: 'NitBot', chips: 1600, isBot: true, botPersonality: 'nit' });
  state.phase = 'river';
  state.dealerSeatIndex = 0;
  state.smallBlindSeatIndex = 0;
  state.bigBlindSeatIndex = 1;
  state.pot = 560;
  state.currentBet = 280;
  state.lastFullBet = 280;
  state.minRaise = 280;
  state.currentTurnPlayerId = 'b';
  state.communityCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 11 },
    { suit: 'clubs', rank: 8 },
    { suit: 'diamonds', rank: 4 },
    { suit: 'spades', rank: 2 },
  ];
  state.players[0].inHand = true;
  state.players[0].currentBet = 280;
  state.players[0].totalContributed = 420;
  state.players[0].actedThisRound = true;
  state.players[1].inHand = true;
  state.players[1].currentBet = 0;
  state.players[1].totalContributed = 140;
  state.players[1].actedThisRound = false;
  // Pure non-blocker air facing 100% pot river bet as nit
  state.players[1].holeCards = [{ suit: 'clubs', rank: 6 }, { suit: 'diamonds', rank: 3 }];

  for (let i = 0; i < 20; i++) {
    const act = chooseBotAction(state, 'b', () => (i + 0.5) / 20);
    assert.notEqual(act.type, 'raise', 'Nit with pure non-blocker air facing river bet must never bluff-raise');
  }

  // 2. Low-SPR river value bet commits cleanly to all-in instead of leaving an awkward small stub
  const sprState = createTableState('SPR_SNAP', 10, 20, 2000);
  addPlayerToTable(sprState, { id: 'v', name: 'Villain', chips: 460 });
  addPlayerToTable(sprState, { id: 'b', name: 'ProBot', chips: 460, isBot: true, botPersonality: 'tag' });
  sprState.phase = 'river';
  sprState.dealerSeatIndex = 0;
  sprState.smallBlindSeatIndex = 0;
  sprState.bigBlindSeatIndex = 1;
  sprState.pot = 1000; // SPR = 0.46 -> even 33% pot (330) commits 72% of stack -> snaps cleanly to All-in 460!
  sprState.currentBet = 0;
  sprState.lastFullBet = 0;
  sprState.minRaise = 20;
  sprState.currentTurnPlayerId = 'b';
  sprState.communityCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'spades', rank: 13 },
    { suit: 'spades', rank: 10 },
    { suit: 'hearts', rank: 4 },
    { suit: 'clubs', rank: 2 },
  ];
  sprState.players[0].inHand = true;
  sprState.players[0].totalContributed = 500;
  sprState.players[1].inHand = true;
  sprState.players[1].totalContributed = 500;
  // Nut flush on river
  sprState.players[1].holeCards = [{ suit: 'spades', rank: 12 }, { suit: 'spades', rank: 9 }];
  const sprAct = chooseBotAction(sprState, 'b', () => 0.5);
  assert.equal(sprAct.type, 'raise');
  assert.equal(sprAct.amount, 460, `Expected low-SPR nut flush bet to snap cleanly to All-in 460, got ${sprAct.amount}`);
});

test('global strategy modes (gto / balanced / exploit) genuinely differentiate bot behavior against an exploitable profiler read', () => {
  const makeModeSpot = (mode: 'gto' | 'balanced' | 'exploit') => {
    const state = createTableState(`MODE_${mode}`, 10, 20, 2000);
    for (let i = 0; i < 6; i++) {
      addPlayerToTable(state, {
        id: `p${i}`,
        name: `P${i}`,
        chips: 2000,
        isBot: i === 3,
        botPersonality: i === 3 ? 'tag' : undefined,
        botStrategyMode: i === 3 ? mode : undefined,
      });
    }
    assert.ok(startNewHand(state, () => 0.4, 1000).ok);
    assert.equal(state.currentTurnPlayerId, 'p3');
    const utg = state.players.find((p) => p.id === 'p3')!;
    // Mixed UTG hand (87s: GTO mix=0.55, preStrength=0.54 >= 0.34)
    utg.holeCards = [{ suit: 'spades', rank: 8 }, { suit: 'spades', rank: 7 }];
    return state;
  };

  const fakeNitProfiler = {
    buildExploitPlan: () => ({
      targetPlayerId: 'p2',
      targetArchetype: 'overfolder_nit' as const,
      confidence: 0.85,
      rnrWeight: 0.72,
      preflopOpenDelta: 0.16,
      isoLimpBonus: 0.1,
      threeBetBluffDelta: 0.12,
      bluffFreqMult: 1.45,
      riverBluffFreqMult: 1.5,
      valueThresholdDelta: 0.04,
      valueSizeMult: 0.92,
      callRequiredEquityDelta: 0.05,
      riverCallBonus: -0.08,
      trapSlowplayBonus: 0,
      floatCheckRaiseBonus: 0,
      counterSummary: 'overfolder_nit',
    }),
  };

  let gtoRaises = 0;
  let balRaises = 0;
  let expRaises = 0;
  const sGto = makeModeSpot('gto');
  const sBal = makeModeSpot('balanced');
  const sExp = makeModeSpot('exploit');
  for (let i = 0; i < 40; i++) {
    const roll = (i + 0.5) / 40;
    if (chooseBotAction(sGto, 'p3', () => roll, fakeNitProfiler).type === 'raise') gtoRaises++;
    if (chooseBotAction(sBal, 'p3', () => roll, fakeNitProfiler).type === 'raise') balRaises++;
    if (chooseBotAction(sExp, 'p3', () => roll, fakeNitProfiler).type === 'raise') expRaises++;
  }
  assert.ok(
    expRaises > balRaises && balRaises > gtoRaises,
    `Expected exploit (${expRaises}) > balanced (${balRaises}) > gto (${gtoRaises}) steal frequency vs overfolder_nit`
  );
});

test('Item 1: playersLeftToActBehind triggers multiway protection/isolation raises with TPTK/overpair on wet boards', async () => {
  const { postflopStrategy } = await import('./postflopStrategy');
  const { countPlayersLeftToActBehind } = await import('./botAi');

  // Wet two-tone flop (Th 9h 4c); hero holds Ah Ad (overpair) facing a 33% pot weak lead bet
  const baseSpot = {
    holeCards: [{ suit: 'spades' as const, rank: 14 as const }, { suit: 'hearts' as const, rank: 14 as const }],
    board: [
      { suit: 'hearts' as const, rank: 10 as const },
      { suit: 'hearts' as const, rank: 9 as const },
      { suit: 'clubs' as const, rank: 4 as const },
    ],
    pot: 400,
    toCall: 100,
    raises: 1,
    heroIsPfa: false,
    stackBehind: 1900,
    activeOpponents: 3,
    inPosition: false,
  };
  const closingAction = postflopStrategy({ ...baseSpot, playersLeftToActBehind: 0 });
  const twoBehind = postflopStrategy({ ...baseSpot, playersLeftToActBehind: 2 });
  assert.ok(
    twoBehind.mix.raise > closingAction.mix.raise,
    `Expected protection/iso raise freq with 2 players behind (${twoBehind.mix.raise}%) > closing action (${closingAction.mix.raise}%)`
  );

  // Verify countPlayersLeftToActBehind counts earlier checkers AND unacted players behind
  const t = createTableState('BEHIND_CNT', 10, 20, 2000);
  for (const id of ['btn', 'sb', 'bb', 'utg']) addPlayerToTable(t, { id, name: id, chips: 2000, isBot: true });
  t.phase = 'flop';
  t.dealerSeatIndex = 0;
  t.currentBet = 60;
  t.players[0].inHand = true; t.players[0].currentBet = 0; t.players[0].actedThisRound = false; // btn behind
  t.players[1].inHand = true; t.players[1].currentBet = 0; t.players[1].actedThisRound = true;  // sb checked
  t.players[2].inHand = true; t.players[2].currentBet = 60; t.players[2].actedThisRound = true; // bb bet
  t.players[3].inHand = true; t.players[3].currentBet = 0; t.players[3].actedThisRound = false; // utg acting
  assert.equal(countPlayersLeftToActBehind(t, 'utg', 'bb', 60), 2); // btn + sb both still react if utg calls!
  t.players[3].folded = true; // utg folds -> only sb remains left to act if btn calls
  assert.equal(countPlayersLeftToActBehind(t, 'btn', 'bb', 60), 1); // sb still reacts if btn calls!
});

test('Item 2: busted flush draw bluffs river and IP flop float stabs checked turn', () => {
  // 2A. Busted flush draw on river (7s 6s on Ks 9s 4d 2c Qh -> pure high card air after calling flop & turn)
  const bust = createTableState('BUSTED_FD', 10, 20, 2000);
  addPlayerToTable(bust, { id: 'v', name: 'Villain', chips: 1600 });
  addPlayerToTable(bust, { id: 'b', name: 'LagBot', chips: 1600, isBot: true, botPersonality: 'lag' });
  bust.phase = 'river';
  bust.dealerSeatIndex = 1;
  bust.smallBlindSeatIndex = 1;
  bust.bigBlindSeatIndex = 0;
  bust.pot = 600;
  bust.currentBet = 0;
  bust.minRaise = 20;
  bust.currentTurnPlayerId = 'b';
  bust.communityCards = [
    { suit: 'spades', rank: 13 },
    { suit: 'spades', rank: 9 },
    { suit: 'diamonds', rank: 4 },
    { suit: 'clubs', rank: 2 },
    { suit: 'hearts', rank: 12 },
  ];
  bust.players[0].inHand = true; bust.players[0].totalContributed = 300; bust.players[0].actedThisRound = true;
  bust.players[1].inHand = true; bust.players[1].totalContributed = 300; bust.players[1].actedThisRound = false;
  bust.players[1].holeCards = [{ suit: 'spades', rank: 7 }, { suit: 'spades', rank: 6 }];
  bust.currentHandActions = [
    { street: 'preflop', playerId: 'b', playerName: 'LagBot', actionType: 'raise', actionLabel: '加注 50', amountAdded: 40, potAfter: 70, timestamp: 1 },
    { street: 'preflop', playerId: 'v', playerName: 'Villain', actionType: 'call', actionLabel: '跟注 30', amountAdded: 30, potAfter: 100, timestamp: 2 },
    { street: 'flop', playerId: 'v', playerName: 'Villain', actionType: 'raise', actionLabel: '下注 60', amountAdded: 60, potAfter: 160, timestamp: 3 },
    { street: 'flop', playerId: 'b', playerName: 'LagBot', actionType: 'call', actionLabel: '跟注 60', amountAdded: 60, potAfter: 220, timestamp: 4 },
    { street: 'turn', playerId: 'v', playerName: 'Villain', actionType: 'raise', actionLabel: '下注 190', amountAdded: 190, potAfter: 410, timestamp: 5 },
    { street: 'turn', playerId: 'b', playerName: 'LagBot', actionType: 'call', actionLabel: '跟注 190', amountAdded: 190, potAfter: 600, timestamp: 6 },
    { street: 'river', playerId: 'v', playerName: 'Villain', actionType: 'check', actionLabel: '过牌', amountAdded: 0, potAfter: 600, timestamp: 7 },
  ];
  let riverBluffs = 0;
  for (let i = 0; i < 20; i++) {
    if (chooseBotAction(bust, 'b', () => (i + 0.5) / 20).type === 'raise') riverBluffs++;
  }
  assert.ok(riverBluffs >= 4, `Expected LAG with busted flush draw on river to bluff >=20% of the time, got ${riverBluffs}/20`);

  // 2B. IP Float -> Turn Stab (called flop bet IP, villain checked turn)
  const flt = createTableState('IP_FLOAT', 10, 20, 2000);
  addPlayerToTable(flt, { id: 'v', name: 'Villain', chips: 1850 });
  addPlayerToTable(flt, { id: 'b', name: 'LagBot', chips: 1850, isBot: true, botPersonality: 'lag' });
  flt.phase = 'turn';
  flt.dealerSeatIndex = 1;
  flt.smallBlindSeatIndex = 1;
  flt.bigBlindSeatIndex = 0;
  flt.pot = 260;
  flt.currentBet = 0;
  flt.minRaise = 20;
  flt.currentTurnPlayerId = 'b';
  flt.communityCards = [
    { suit: 'spades', rank: 13 },
    { suit: 'hearts', rank: 8 },
    { suit: 'diamonds', rank: 4 },
    { suit: 'clubs', rank: 2 },
  ];
  flt.players[0].inHand = true; flt.players[0].totalContributed = 130; flt.players[0].actedThisRound = true;
  flt.players[1].inHand = true; flt.players[1].totalContributed = 130; flt.players[1].actedThisRound = false;
  flt.players[1].holeCards = [{ suit: 'clubs', rank: 10 }, { suit: 'clubs', rank: 9 }];
  flt.currentHandActions = [
    { street: 'preflop', playerId: 'v', playerName: 'Villain', actionType: 'raise', actionLabel: '加注 50', amountAdded: 40, potAfter: 70, timestamp: 1 },
    { street: 'preflop', playerId: 'b', playerName: 'LagBot', actionType: 'call', actionLabel: '跟注 40', amountAdded: 40, potAfter: 110, timestamp: 2 },
    { street: 'flop', playerId: 'v', playerName: 'Villain', actionType: 'raise', actionLabel: '下注 75', amountAdded: 75, potAfter: 185, timestamp: 3 },
    { street: 'flop', playerId: 'b', playerName: 'LagBot', actionType: 'call', actionLabel: '跟注 75', amountAdded: 75, potAfter: 260, timestamp: 4 },
    { street: 'turn', playerId: 'v', playerName: 'Villain', actionType: 'check', actionLabel: '过牌', amountAdded: 0, potAfter: 260, timestamp: 5 },
  ];
  let floatStabs = 0;
  for (let i = 0; i < 20; i++) {
    if (chooseBotAction(flt, 'b', () => (i + 0.5) / 20).type === 'raise') floatStabs++;
  }
  assert.ok(floatStabs >= 5, `Expected IP float LAG to stab checked turn >=25% of the time, got ${floatStabs}/20`);
});

test('Item 3: stack-tiered facing-jam ranges split 22BB vs 100BB and closed-jam allows personality looseness without calling trash', () => {
  // 22BB open shove should call much wider than 100BB open shove (e.g., 88 & AJo)
  const call22_88 = getGtoPreflopMix({
    holeCards: [{ suit: 'spades', rank: 8 }, { suit: 'hearts', rank: 8 }],
    position: 'BB', facingRaises: 1, facingBetBB: 22, effectiveStackBB: 22,
    isHeadsUp: false, canCheck: false, canRaise: false,
  });
  const call100_88 = getGtoPreflopMix({
    holeCards: [{ suit: 'spades', rank: 8 }, { suit: 'hearts', rank: 8 }],
    position: 'BB', facingRaises: 1, facingBetBB: 100, effectiveStackBB: 100,
    isHeadsUp: false, canCheck: false, canRaise: false,
  });
  assert.ok(call22_88.call >= 0.9, `Expected 88 to call 22BB shove, got ${call22_88.call}`);
  assert.equal(call100_88.call, 0, 'Expected 88 to fold 100BB pure GTO open-shove');

  // KQs should fold 100BB open-shove in tightened DEEP_OPEN_SHOVE_CALL_60PLUS
  const call100_KQs = getGtoPreflopMix({
    holeCards: [{ suit: 'spades', rank: 13 }, { suit: 'spades', rank: 12 }],
    position: 'BB', facingRaises: 1, facingBetBB: 100, effectiveStackBB: 100,
    isHeadsUp: false, canCheck: false, canRaise: false,
  });
  assert.equal(call100_KQs.call, 0);

  // Non-GTO calling_station calls closed 22BB shove with 55 more than nit, yet still folds 72o
  const makeClosed = (personality: 'calling_station' | 'nit', hc: Card[]) => {
    const t = createTableState(`CLOSED_${personality}`, 10, 20, 440);
    addPlayerToTable(t, { id: 'v', name: 'Villain', chips: 0 });
    addPlayerToTable(t, { id: 'b', name: 'Bot', chips: 420, isBot: true, botPersonality: personality });
    t.phase = 'preflop'; t.dealerSeatIndex = 0; t.smallBlindSeatIndex = 0; t.bigBlindSeatIndex = 1;
    t.currentBet = 440; t.lastFullBet = 440; t.minRaise = 440; t.pot = 460; t.currentTurnPlayerId = 'b';
    t.players[0].inHand = true; t.players[0].allIn = true; t.players[0].currentBet = 440; t.players[0].totalContributed = 440;
    t.players[1].inHand = true; t.players[1].currentBet = 20; t.players[1].totalContributed = 20; t.players[1].holeCards = hc;
    t.currentPotTimeline = [{ step: 1, street: 'preflop', actorId: 'v', actorName: 'Villain', actionType: 'allin', actionLabel: '全下 440', amountAdded: 440, potAfter: 460, timestamp: 1 }];
    return t;
  };
  let stationCalls = 0, nitCalls = 0;
  const tSt = makeClosed('calling_station', [{ suit: 'spades', rank: 5 }, { suit: 'hearts', rank: 5 }]);
  const tNi = makeClosed('nit', [{ suit: 'spades', rank: 5 }, { suit: 'hearts', rank: 5 }]);
  const tTrash = makeClosed('calling_station', [{ suit: 'spades', rank: 7 }, { suit: 'hearts', rank: 2 }]);
  for (let i = 0; i < 20; i++) {
    const roll = (i + 0.5) / 20;
    if (chooseBotAction(tSt, 'b', () => roll).type === 'call') stationCalls++;
    if (chooseBotAction(tNi, 'b', () => roll).type === 'call') nitCalls++;
    assert.equal(chooseBotAction(tTrash, 'b', () => roll).type, 'fold', 'calling_station must still fold 72o vs 22BB jam');
  }
  assert.ok(stationCalls > nitCalls, `Expected calling_station (${stationCalls}) > nit (${nitCalls}) calling 22BB shove with 55`);
});

test('Item 4: deep-stack pocket pairs set-mine heavier 7BB opens based on implied odds while short stacks fold', () => {
  const buildSetMineSpot = (stackChips: number) => {
    const t = createTableState(`SM_${stackChips}`, 10, 20, stackChips);
    addPlayerToTable(t, { id: 'op', name: 'Opener', chips: stackChips - 140 });
    addPlayerToTable(t, { id: 'b', name: 'Bot', chips: stackChips - 20, isBot: true, botPersonality: 'balanced' });
    addPlayerToTable(t, { id: 'p2', name: 'P2', chips: stackChips });
    t.phase = 'preflop'; t.dealerSeatIndex = 0; t.smallBlindSeatIndex = 2; t.bigBlindSeatIndex = 1;
    t.currentBet = 140; t.lastFullBet = 140; t.minRaise = 120; t.pot = 170; t.currentTurnPlayerId = 'b';
    t.players[0].inHand = true; t.players[0].currentBet = 140; t.players[0].totalContributed = 140; t.players[0].actedThisRound = true;
    t.players[1].inHand = true; t.players[1].currentBet = 20; t.players[1].totalContributed = 20;
    t.players[1].holeCards = [{ suit: 'spades', rank: 4 }, { suit: 'hearts', rank: 4 }];
    t.players[2].inHand = true; t.players[2].folded = true;
    t.currentPotTimeline = [{ step: 1, street: 'preflop', actorId: 'op', actorName: 'Opener', actionType: 'raise', actionLabel: '加注 140', amountAdded: 140, potAfter: 170, timestamp: 1 }];
    return t;
  };
  let deepCalls = 0, shortCalls = 0;
  const deep = buildSetMineSpot(4000); // 200BB deep -> ~32x callAmt (great set-mining!)
  const short = buildSetMineSpot(700); // 35BB -> ~4.7x callAmt (poor implied odds!)
  for (let i = 0; i < 20; i++) {
    const roll = (i + 0.5) / 20;
    if (chooseBotAction(deep, 'b', () => roll).type === 'call') deepCalls++;
    if (chooseBotAction(short, 'b', () => roll).type === 'call') shortCalls++;
  }
  assert.ok(deepCalls > shortCalls, `Expected deep-stack 44 set-mining vs 7BB open (${deepCalls}/20) > short stack (${shortCalls}/20)`);
});

test('P0/P1 regressions: 25BB 3-bet jam calls AQo (never T9s), 100% jam calls stay 100%, monochrome AA never iso-raises, and 200BB folds K8o vs 7BB open', async () => {
  const { postflopStrategy } = await import('./postflopStrategy');

  // 1. H63 regression: facing 25BB 3-bet jam (facingRaises=2, eff=25), AQo must continue while T9s folds
  const aqo25 = getGtoPreflopMix({
    holeCards: [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 12 }],
    position: 'BTN', facingRaises: 2, facingBetBB: 25, effectiveStackBB: 25,
    isHeadsUp: false, canCheck: false, canRaise: false, facingAllIn: true,
  });
  const t9s25 = getGtoPreflopMix({
    holeCards: [{ suit: 'hearts', rank: 10 }, { suit: 'hearts', rank: 9 }],
    position: 'BTN', facingRaises: 2, facingBetBB: 25, effectiveStackBB: 25,
    isHeadsUp: false, canCheck: false, canRaise: false, facingAllIn: true,
  });
  assert.equal(aqo25.call, 1, `AQo must call 25BB 3-bet jam, got ${aqo25.call}`);
  assert.equal(t9s25.call, 0, `T9s must fold 25BB 3-bet jam, got ${t9s25.call}`);

  // 2. Smooth 40->50->60BB curve (no sudden cliff to 3.48% at 45BB)
  const totalFor = (eff: number) => {
    const hands: Card[][] = [
      [{ suit: 'spades', rank: 8 }, { suit: 'hearts', rank: 8 }],
      [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 11 }],
    ];
    return hands.reduce((s, hc) => s + getGtoPreflopMix({
      holeCards: hc, position: 'BB', facingRaises: 1, facingBetBB: eff, effectiveStackBB: eff,
      isHeadsUp: false, canCheck: false, canRaise: false, facingAllIn: true,
    }).call, 0);
  };
  assert.ok(totalFor(40) >= totalFor(50) && totalFor(50) >= totalFor(60));
  assert.ok(totalFor(50) > 0, 'Expected smooth blend at 50BB between 40BB and 60BB+ tiers');

  // 3. Closed-jam Math.min(0.95) regression: calling_station holding JJ vs 22BB jam must call 20/20 (100%)
  const tJJ = createTableState('CLOSED_JJ_100', 10, 20, 440);
  addPlayerToTable(tJJ, { id: 'v', name: 'Villain', chips: 0 });
  addPlayerToTable(tJJ, { id: 'b', name: 'Station', chips: 420, isBot: true, botPersonality: 'calling_station' });
  tJJ.phase = 'preflop'; tJJ.dealerSeatIndex = 0; tJJ.smallBlindSeatIndex = 0; tJJ.bigBlindSeatIndex = 1;
  tJJ.currentBet = 440; tJJ.lastFullBet = 440; tJJ.minRaise = 440; tJJ.pot = 460; tJJ.currentTurnPlayerId = 'b';
  tJJ.players[0].inHand = true; tJJ.players[0].allIn = true; tJJ.players[0].currentBet = 440; tJJ.players[0].totalContributed = 440;
  tJJ.players[1].inHand = true; tJJ.players[1].currentBet = 20; tJJ.players[1].totalContributed = 20;
  tJJ.players[1].holeCards = [{ suit: 'spades', rank: 11 }, { suit: 'hearts', rank: 11 }];
  tJJ.currentPotTimeline = [{ step: 1, street: 'preflop', actorId: 'v', actorName: 'Villain', actionType: 'allin', actionLabel: '全下 440', amountAdded: 440, potAfter: 460, timestamp: 1 }];
  for (let i = 0; i < 20; i++) {
    assert.equal(chooseBotAction(tJJ, 'b', () => (i + 0.5) / 20).type, 'call', '100% pure call JJ vs 22BB jam must never be clamped to 95%');
  }

  // 4. Monochrome board AA without flush blocker must NEVER trigger tiny-bet protection/isolation raise
  const monoAA = postflopStrategy({
    holeCards: [{ suit: 'spades', rank: 14 }, { suit: 'clubs', rank: 14 }],
    board: [
      { suit: 'hearts', rank: 10 },
      { suit: 'hearts', rank: 9 },
      { suit: 'hearts', rank: 8 },
    ],
    pot: 400, toCall: 80, rawBetFrac: 0.25, raises: 1, heroIsPfa: false, stackBehind: 1920,
    activeOpponents: 3, playersLeftToActBehind: 2, inPosition: false,
  });
  assert.equal(monoAA.mix.raise, 0, `AA without heart on monochrome Th9h8h must never raise, got ${monoAA.mix.raise}%`);

  // 5. 200BB deep BTN must NOT cold-call K8o vs 7BB heavy open
  const tK8 = createTableState('DEEP_K8O', 10, 20, 4000);
  for (let i = 0; i < 6; i++) {
    addPlayerToTable(tK8, { id: `p${i}`, name: `P${i}`, chips: 4000, isBot: true, botPersonality: 'balanced' });
  }
  assert.ok(startNewHand(tK8, () => 0.4, 1000).ok);
  applyPlayerAction(tK8, 'p3', { type: 'fold' }, 1001);
  applyPlayerAction(tK8, 'p4', { type: 'raise', amount: 140 }, 1002); // 7BB open from HJ
  applyPlayerAction(tK8, 'p5', { type: 'fold' }, 1003);
  const btn = tK8.players.find((p) => p.id === tK8.currentTurnPlayerId)!;
  btn.holeCards = [{ suit: 'spades', rank: 13 }, { suit: 'hearts', rank: 8 }];
  for (let i = 0; i < 20; i++) {
    assert.equal(chooseBotAction(tK8, btn.id, () => (i + 0.5) / 20).type, 'fold', '200BB BTN balanced must not cold-call K8o vs 7BB open');
  }

  // 6. Polish check: diluted 120% overbet (rawBetFrac=1.2, diluted size=0.55) with 1 behind must NOT trigger AA protection raise
  const dilutedAA = postflopStrategy({
    holeCards: [{ suit: 'spades', rank: 14 }, { suit: 'clubs', rank: 14 }],
    board: [
      { suit: 'hearts', rank: 10 },
      { suit: 'hearts', rank: 9 },
      { suit: 'clubs', rank: 4 },
    ],
    pot: 580, toCall: 205, rawBetFrac: 1.2, raises: 1, heroIsPfa: false, stackBehind: 1800,
    activeOpponents: 3, playersLeftToActBehind: 1, inPosition: false,
  });
  assert.equal(dilutedAA.mix.raise, 0, `Diluted 120% overbet (rawBetFrac=1.2) must never trigger AA protection raise, got ${dilutedAA.mix.raise}%`);

  // 7. Polish check: 25BB BB facing 7BB open compresses weak offsuit K8o cleanly (no longer >> 22/44!)
  const make25BBHeavy = (hc: Card[]) => {
    const t = createTableState('BB_25_HEAVY', 10, 20, 500);
    addPlayerToTable(t, { id: 'op', name: 'Opener', chips: 360 });
    addPlayerToTable(t, { id: 'b', name: 'BB', chips: 480, isBot: true, botPersonality: 'balanced' });
    t.phase = 'preflop'; t.dealerSeatIndex = 0; t.smallBlindSeatIndex = 0; t.bigBlindSeatIndex = 1;
    t.currentBet = 140; t.lastFullBet = 140; t.minRaise = 120; t.pot = 160; t.currentTurnPlayerId = 'b';
    t.players[0].inHand = true; t.players[0].currentBet = 140; t.players[0].totalContributed = 140; t.players[0].actedThisRound = true;
    t.players[1].inHand = true; t.players[1].currentBet = 20; t.players[1].totalContributed = 20; t.players[1].holeCards = hc;
    t.currentPotTimeline = [{ step: 1, street: 'preflop', actorId: 'op', actorName: 'Opener', actionType: 'raise', actionLabel: '加注 140', amountAdded: 140, potAfter: 160, timestamp: 1 }];
    return t;
  };
  let k8Calls = 0, p44Calls = 0;
  const tK8s = make25BBHeavy([{ suit: 'spades', rank: 13 }, { suit: 'hearts', rank: 8 }]);
  const t44s = make25BBHeavy([{ suit: 'spades', rank: 4 }, { suit: 'hearts', rank: 4 }]);
  for (let i = 0; i < 20; i++) {
    const roll = (i + 0.5) / 20;
    if (chooseBotAction(tK8s, 'b', () => roll).type === 'call') k8Calls++;
    if (chooseBotAction(t44s, 'b', () => roll).type === 'call') p44Calls++;
  }
  assert.ok(k8Calls <= p44Calls, `Expected 25BB BB K8o calls (${k8Calls}/20) <= pocket 44 calls (${p44Calls}/20) vs 7BB open`);
});

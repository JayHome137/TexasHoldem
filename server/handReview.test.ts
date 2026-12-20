import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGtoSpotWorkbench, buildSpotAnalysisRequestPayload } from '../src/shared/gtoWorkbench';
import { solveGtoSpotServer, solveNodeLockServer } from './gtoSolver';
import { chooseBotAction } from './botAi';
import { generateHandReview } from './handReview';
import { SessionOpponentProfiler } from './opponentProfiler';
import {
  addPlayerToTable,
  applyPlayerAction,
  createTableState,
  getAvailableActions,
  startNewHand,
} from '../src/shared/pokerEngine';

test('generateHandReview produces objective street evidence, verdicts, lessons, teaching, and profiler linkage', () => {
  const profiler = new SessionOpponentProfiler();
  const table = createTableState('REV_TEST', 10, 20, 2000);
  addPlayerToTable(table, { id: 'hero', name: '林深', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });

  const act = (actorId: string, action: { type: 'fold' | 'check' | 'call' | 'raise'; amount?: number }) => {
    profiler.observeAction(table, actorId, action);
    const res = applyPlayerAction(table, actorId, action, Date.now());
    assert.equal(res.ok, true, `Action failed: ${res.error}`);
  };

  // Play 3 hands so profiler builds live session reads on both Hero and Bot
  for (let h = 0; h < 3; h++) {
    startNewHand(table, () => 0.4 + h * 0.05, 1000 + h * 200);
    const hero = table.players.find((p) => p.id === 'hero')!;
    const bot = table.players.find((p) => p.id === 'bot1')!;

    if (h < 2) {
      // Establish a calling-station read on hero in this session
      const firstId = table.currentTurnPlayerId!;
      const secondId = firstId === 'hero' ? 'bot1' : 'hero';
      if (firstId === 'hero') {
        act('hero', { type: 'call' });
        act('bot1', { type: 'raise', amount: 60 });
        act('hero', { type: 'call' });
      } else {
        act('bot1', { type: 'raise', amount: 60 });
        act('hero', { type: 'call' });
      }
      // Flop bet + call
      const flopFirst = table.currentTurnPlayerId!;
      const flopSecond = flopFirst === 'hero' ? 'bot1' : 'hero';
      if (flopFirst === 'bot1') {
        act('bot1', { type: 'raise', amount: 60 });
        act('hero', { type: 'call' });
      } else {
        act('hero', { type: 'check' });
        act('bot1', { type: 'raise', amount: 60 });
        act('hero', { type: 'call' });
      }
      // Turn & river check down
      for (let st = 0; st < 2; st++) {
        if (table.phase === 'showdown') break;
        const a = table.currentTurnPlayerId!;
        const b = a === 'hero' ? 'bot1' : 'hero';
        act(a, { type: 'check' });
        act(b, { type: 'check' });
      }
      profiler.observeHandEnd(table);
    } else {
      // Hand 3: Hero holds AA, raises preflop, bets top set on flop, wins showdown
      hero.holeCards = [
        { suit: 'spades', rank: 14 },
        { suit: 'hearts', rank: 14 },
      ];
      bot.holeCards = [
        { suit: 'clubs', rank: 13 },
        { suit: 'diamonds', rank: 12 },
      ];
      const first = table.currentTurnPlayerId!;
      if (first === 'hero') {
        act('hero', { type: 'raise', amount: 60 });
        act('bot1', { type: 'call' });
      } else {
        act('bot1', { type: 'call' });
        act('hero', { type: 'raise', amount: 60 });
        act('bot1', { type: 'call' });
      }
      table.communityCards = [
        { suit: 'diamonds', rank: 14 },
        { suit: 'clubs', rank: 8 },
        { suit: 'hearts', rank: 3 },
      ];
      const flopActor = table.currentTurnPlayerId!;
      if (flopActor === 'hero') {
        act('hero', { type: 'raise', amount: 80 });
        act('bot1', { type: 'call' });
      } else {
        act('bot1', { type: 'check' });
        act('hero', { type: 'raise', amount: 80 });
        act('bot1', { type: 'call' });
      }
      // Turn & river check/bet to showdown
      const turnActor = table.currentTurnPlayerId!;
      if (turnActor === 'bot1') {
        act('bot1', { type: 'check' });
        act('hero', { type: 'raise', amount: 140 });
        act('bot1', { type: 'call' });
      } else {
        act('hero', { type: 'raise', amount: 140 });
        act('bot1', { type: 'call' });
      }
      if (table.phase === 'river') {
        const r1 = table.currentTurnPlayerId!;
        const r2 = r1 === 'hero' ? 'bot1' : 'hero';
        act(r1, { type: 'check' });
        act(r2, { type: 'check' });
      }
      profiler.observeHandEnd(table);
    }
  }

  assert.equal(table.phase, 'showdown');
  const latestRecord = table.handHistory[table.handHistory.length - 1];
  assert.ok(latestRecord);

  const report = generateHandReview({
    record: latestRecord,
    heroId: 'hero',
    startingChips: table.startingChips,
    profiler,
  });

  assert.ok(report);
  assert.equal(report.outcome, 'win');
  assert.equal(report.canonicalHand, 'AA');
  assert.ok(report.streets.length >= 2);
  assert.ok(report.streets[0].heroDecisions.length >= 1);
  assert.ok(report.streets[0].heroDecisions[0].evidence.preflopMix !== null);
  assert.ok(report.strengthsFound.length >= 1);
  assert.ok(report.lessonsLearned.length >= 1);
  assert.ok(report.teaching.topic.length > 0 && report.teaching.formulaOrRule.length > 0);
  assert.ok(report.sessionProfileContext);
  assert.ok(report.sessionProfileContext.heroTableImage !== null);
  assert.ok(report.sessionProfileContext.opponentReads.length >= 1);
});

test('generateHandReview flags poor preflop call with 72o facing large raise as mistake or inaccuracy', () => {
  const table = createTableState('REV_MISTAKE', 10, 20, 2000);
  addPlayerToTable(table, { id: 'hero', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });
  startNewHand(table, () => 0.4, 1000);

  const hero = table.players.find((p) => p.id === 'hero')!;
  const bot = table.players.find((p) => p.id === 'bot1')!;
  hero.holeCards = [
    { suit: 'clubs', rank: 7 },
    { suit: 'diamonds', rank: 2 },
  ];
  bot.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 13 },
  ];

  // Hero limps 72o, bot raises big to 140, hero calls, then folds on flop
  applyPlayerAction(table, 'hero', { type: 'call' }, 1050);
  applyPlayerAction(table, 'bot1', { type: 'raise', amount: 140 }, 1100);
  applyPlayerAction(table, 'hero', { type: 'call' }, 1150);
  applyPlayerAction(table, 'bot1', { type: 'raise', amount: 200 }, 1200);
  applyPlayerAction(table, 'hero', { type: 'fold' }, 1250);

  const latestRecord = table.handHistory[table.handHistory.length - 1];
  const report = generateHandReview({
    record: latestRecord,
    heroId: 'hero',
    startingChips: 2000,
  });

  assert.ok(report);
  assert.equal(report.outcome, 'loss');
  assert.equal(report.canonicalHand, '72o');
  const preflopDecisions = report.streets[0].heroDecisions;
  assert.ok(
    preflopDecisions.some((d) => d.verdict === 'mistake' || d.verdict === 'inaccuracy'),
    `Expected mistake/inaccuracy for calling large raise with 72o, got ${preflopDecisions.map((d) => d.verdict).join(',')}`
  );
  assert.ok(report.lessonsLearned.length >= 1);
  assert.ok(report.teaching.topic.length > 0);
});

test('generateHandReview preserves check-through streets, fold decisions, and player positions (Issue #11)', () => {
  const table = createTableState('REV_CHECK_FOLD', 10, 20, 2000);
  addPlayerToTable(table, { id: 'hero', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });
  addPlayerToTable(table, { id: 'bot2', name: '林澈', chips: 2000, isBot: true });
  startNewHand(table, () => 0.35, 1000);

  // Everyone checks/calls preflop to reach flop, then checks flop and turn, hero folds river
  const actAll = (fn: (id: string) => { type: 'fold' | 'check' | 'call' | 'raise'; amount?: number }) => {
    let guard = 0;
    while (table.currentTurnPlayerId && guard++ < 40) {
      const id = table.currentTurnPlayerId;
      const res = applyPlayerAction(table, id, fn(id), 1000 + guard * 50);
      assert.equal(res.ok, true, `Action failed for ${id}: ${res.error}`);
    }
  };

  actAll((id) => {
    if (table.phase === 'preflop') {
      const p = table.players.find((x) => x.id === id)!;
      return p.currentBet < table.currentBet ? { type: 'call' } : { type: 'check' };
    }
    if (table.phase === 'flop' || table.phase === 'turn') {
      return { type: 'check' };
    }
    // River: first non-hero bets 40, hero folds, other calls or folds
    if (id === 'hero') {
      return table.currentBet > 0 ? { type: 'fold' } : { type: 'check' };
    }
    if (table.currentBet === 0) {
      return { type: 'raise', amount: 40 };
    }
    return { type: 'fold' };
  });

  assert.equal(table.phase, 'showdown');
  const record = table.handHistory[table.handHistory.length - 1];
  const report = generateHandReview({ record, heroId: 'hero', startingChips: 2000 });
  assert.ok(report);

  // All 4 streets including check-only flop & turn and hero-fold river MUST be present!
  assert.deepEqual(
    report.streets.map((s) => s.street),
    ['preflop', 'flop', 'turn', 'river']
  );
  const flopStreet = report.streets.find((s) => s.street === 'flop')!;
  const turnStreet = report.streets.find((s) => s.street === 'turn')!;
  const riverStreet = report.streets.find((s) => s.street === 'river')!;
  assert.ok(flopStreet.heroDecisions.some((d) => d.actualActionType === 'check'));
  assert.ok(turnStreet.heroDecisions.some((d) => d.actualActionType === 'check'));
  assert.ok(riverStreet.heroDecisions.some((d) => d.actualActionType === 'fold'));

  // Every event & participant carries position tags
  assert.ok(report.participants && report.participants.length === 3);
  assert.ok(flopStreet.events.every((e) => typeof e.actorPosition === 'string' && e.actorPosition.length > 0));
});

test('generateHandReview recognizes postflop nut flush draw semi-bluff rather than penalizing raw equity', () => {
  const table = createTableState('REV_DRAW', 10, 20, 2000);
  addPlayerToTable(table, { id: 'hero', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });
  startNewHand(table, () => 0.4, 1000);

  const hero = table.players.find((p) => p.id === 'hero')!;
  const bot = table.players.find((p) => p.id === 'bot1')!;
  hero.holeCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'spades', rank: 5 },
  ];
  bot.holeCards = [
    { suit: 'hearts', rank: 13 },
    { suit: 'diamonds', rank: 11 },
  ];

  // Hero opens preflop, bot calls
  if (table.currentTurnPlayerId === 'hero') {
    applyPlayerAction(table, 'hero', { type: 'raise', amount: 60 }, 1050);
    applyPlayerAction(table, 'bot1', { type: 'call' }, 1100);
  } else {
    applyPlayerAction(table, 'bot1', { type: 'call' }, 1050);
    applyPlayerAction(table, 'hero', { type: 'raise', amount: 60 }, 1100);
    applyPlayerAction(table, 'bot1', { type: 'call' }, 1150);
  }

  // Force two-spade K-8-2 flop -> Hero holds Nut Flush Draw (As5s)
  table.communityCards = [
    { suit: 'spades', rank: 13 },
    { suit: 'spades', rank: 8 },
    { suit: 'diamonds', rank: 2 },
  ];
  if (table.currentTurnPlayerId === 'bot1') {
    applyPlayerAction(table, 'bot1', { type: 'check' }, 1200);
  }
  applyPlayerAction(table, 'hero', { type: 'raise', amount: 80 }, 1250);
  applyPlayerAction(table, 'bot1', { type: 'fold' }, 1300);

  const record = table.handHistory[table.handHistory.length - 1];
  const report = generateHandReview({ record, heroId: 'hero', startingChips: 2000 });
  assert.ok(report);
  const flopDec = report.streets.find((s) => s.street === 'flop')?.heroDecisions[0];
  assert.ok(flopDec);
  assert.match(flopDec.evidence.drawLabel ?? '', /坚果同花听牌/);
  assert.equal(flopDec.verdict, 'optimal');
  assert.match(flopDec.analysis, /半诈唬/);
});

test('a short jam can only be called or folded, including an all-in call and server / node-lock results', async () => {
  for (const stack of [2000, 240, 180]) {
    const t = createTableState('short', 10, 20, 2000);
    addPlayerToTable(t, { id: 'sb', name: 'SB', chips: 240 });
    addPlayerToTable(t, { id: 'bb', name: 'BB', chips: stack });
    startNewHand(t, () => 0.4, 1000);
    t.players[1].holeCards = [{ suit: 'spades', rank: 14 }, { suit: 'diamonds', rank: 14 }];
    assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 240 }, 1100).ok);
    assert.equal(getAvailableActions(t, 'bb')?.canRaise, false);
    assert.ok(applyPlayerAction(t, 'bb', { type: 'call' }, 1200).ok);
    const report = generateHandReview({ record: t.handHistory[0], heroId: 'bb', startingChips: 2000 })!;
    const decision = report.streets[0].heroDecisions[0];
    assert.equal(decision.actualActionType, 'call');
    assert.equal(decision.recommendedAction, 'call');
    assert.equal(decision.evidence.effectiveStackBB, Math.min(stack, 240) / 20);
    assert.equal(decision.evidence.toCall, Math.min(stack, 240) - 20);
    assert.equal(decision.evidence.potBefore, Math.min(stack, 240) + 20);
    const spotRequest = buildSpotAnalysisRequestPayload(report, decision);
    const server = await solveGtoSpotServer(spotRequest);
    assert.ok(server.ok);
    const local = buildGtoSpotWorkbench({ report, decision });
    assert.equal(local.evBasis, 'range');
    assert.ok(local.heroActionEvBB! > 0);
    assert.equal(local.evLossBB, 0);
    assert.equal(server.data.heroActionEvBB, local.heroActionEvBB);
    for (const wb of [local, server.data]) {
      assert.deepEqual(wb.actionOptions.map(o => o.key), ['call', 'fold']);
      assert.ok(wb.gtoMatrix.every(c => c.mix.raise === 0));
      assert.ok(wb.exploit?.exploitMatrix.every(c => c.mix.raise === 0));
    }
    const lock = await solveNodeLockServer({ spotRequest, presetId: 'over_fold' });
    assert.ok(lock.ok);
    assert.ok(lock.exploit!.exploitMatrix.every(c => c.mix.raise === 0));
  }
});

test('a flop defender checks top pair to the raiser and can check-raise a set or strong draw', async () => {
  for (const hand of ['top pair', 'set', 'draw']) {
    const t = createTableState('defense', 10, 20, 2000);
    addPlayerToTable(t, { id: 'sb', name: 'SB', chips: 2000 });
    addPlayerToTable(t, { id: 'bb', name: 'BB', chips: 2000 });
    startNewHand(t, () => 0.4, 1000);
    t.players[1].holeCards = hand === 'top pair'
      ? [{ rank: 13, suit: 'hearts' }, { rank: 10, suit: 'hearts' }]
      : hand === 'set' ? [{ rank: 8, suit: 'hearts' }, { rank: 8, suit: 'clubs' }]
        : [{ rank: 14, suit: 'spades' }, { rank: 12, suit: 'spades' }];
    assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 60 }).ok);
    assert.ok(applyPlayerAction(t, 'bb', { type: 'call' }).ok);
    t.communityCards = [{ rank: 13, suit: 'spades' }, { rank: 8, suit: 'diamonds' },
      { rank: 3, suit: hand === 'draw' ? 'spades' : 'clubs' }];
    const rolls = Array.from({ length: 20 }, (_, i) => (i + 0.5) / 20);
    const raises = () => rolls.filter(r => chooseBotAction(t, 'bb', () => r).type === 'raise').length;
    assert.ok(raises() <= 2, hand + ' leads too often');
    assert.ok(applyPlayerAction(t, 'bb', { type: 'check' }).ok);
    assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 40 }).ok);
    if (hand === 'top pair') assert.ok(raises() <= 2);
    else assert.ok(raises() > 0 && raises() < 20, hand + ' must mix check-raises');
    assert.ok(applyPlayerAction(t, 'bb', { type: 'raise', amount: 160 }).ok);
    assert.ok(applyPlayerAction(t, 'sb', { type: 'fold' }).ok);
    const report = generateHandReview({ record: t.handHistory[0], heroId: 'bb' })!;
    const [first, second] = report.streets[1].heroDecisions;
    assert.equal(first.recommendedAction, 'check');
    assert.equal(first.verdict, 'optimal');
    if (hand !== 'top pair') assert.match(second.analysis, /过牌加注/);
    const wb = await solveGtoSpotServer(buildSpotAnalysisRequestPayload(report, first));
    assert.ok(wb.ok);
    assert.ok(wb.data.gtoMatrix.every(cell => cell.mix.raise <= 10));
  }
});

test('river reviews distinguish nut removal from missed draws and never suggest future protection', async () => {
  const t = createTableState('river', 10, 20, 2000);
  addPlayerToTable(t, { id: 'sb', name: 'SB', chips: 2000 });
  addPlayerToTable(t, { id: 'bb', name: 'BB', chips: 2000 });
  startNewHand(t, () => 0.4, 1000);
  assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 60 }).ok);
  assert.ok(applyPlayerAction(t, 'bb', { type: 'call' }).ok);
  for (let i = 0; i < 5; i++) assert.ok(applyPlayerAction(t, t.currentTurnPlayerId!, { type: 'check' }).ok);
  t.communityCards = [{ rank: 13, suit: 'hearts' }, { rank: 8, suit: 'hearts' },
    { rank: 3, suit: 'diamonds' }, { rank: 10, suit: 'clubs' }, { rank: 6, suit: 'hearts' }];
  t.players[0].holeCards = [{ rank: 14, suit: 'hearts' }, { rank: 5, suit: 'clubs' }];
  assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 90 }).ok);
  assert.ok(applyPlayerAction(t, 'bb', { type: 'fold' }).ok);
  const record = t.handHistory[0];
  const review = () => generateHandReview({ record, heroId: 'sb' })!;
  const report = review();
  const river = report.streets[3].heroDecisions[0];
  assert.match(river.analysis, /阻断/);
  assert.ok(river.evidence.cfr);
  const request = buildSpotAnalysisRequestPayload(report, river);
  const bluff = await solveGtoSpotServer(request);
  assert.ok(bluff.ok);
  // Measure the benefit of removing nut flushes, without requiring every
  // blocker to bluff when checking still wins at showdown.
  assert.equal(bluff.data.source, 'cfr');
  const noBlocker = await solveGtoSpotServer({ ...request,
    heroHoleCards: [{ rank: 14, suit: 'spades' }, { rank: 5, suit: 'clubs' }] });
  assert.ok(noBlocker.ok);
  assert.equal(noBlocker.data.recommendedAction, 'check');
  const betEV = (options: typeof bluff.data.actionOptions) =>
    options.find(o => o.key === 'raise' && o.sizePctPot === 75)!.evBB!;
  assert.ok(betEV(bluff.data.actionOptions) > betEV(noBlocker.data.actionOptions));
  assert.equal(bluff.data.recommendedAction, river.recommendedAction);
  assert.equal(bluff.data.heroActionEvBB, betEV(bluff.data.actionOptions));
  assert.equal(river.verdict, 'mistake');
  const bet = record.actions!.find(a => a.street === 'river' && a.playerId === 'sb')!;
  bet.amountAdded = 91;
  const offTree = review().streets[3].heroDecisions[0];
  assert.equal(offTree.verdict, 'unpriced');
  assert.match(offTree.analysis, /树外/);
  bet.amountAdded = 90;
  record.players[0].holeCards = [{ rank: 14, suit: 'hearts' }, { rank: 5, suit: 'hearts' }];
  const value = review().streets[3].heroDecisions[0];
  assert.doesNotMatch(value.analysis + value.suggestion, /追牌|听牌|免费看牌|后续街道|反超风险/);
});

test('turn draw facing an overbet jam can fold without MDF or implied odds penalties', () => {
  const t = createTableState('turn', 10, 20, 2000);
  addPlayerToTable(t, { id: 'sb', name: 'SB', chips: 2000 });
  addPlayerToTable(t, { id: 'bb', name: 'BB', chips: 2000 });
  startNewHand(t, () => 0.4, 1000);
  applyPlayerAction(t, 'sb', { type: 'raise', amount: 60 });
  applyPlayerAction(t, 'bb', { type: 'call' });
  applyPlayerAction(t, 'bb', { type: 'check' });
  applyPlayerAction(t, 'sb', { type: 'check' });
  t.communityCards = [{ rank: 13, suit: 'spades' }, { rank: 9, suit: 'spades' },
    { rank: 7, suit: 'hearts' }, { rank: 2, suit: 'diamonds' }];
  applyPlayerAction(t, 'bb', { type: 'check' });
  applyPlayerAction(t, 'sb', { type: 'raise', amount: 1940 });
  for (const rank of [5, 7, 9, 13] as const) {
    t.players[1].holeCards = [{ rank, suit: 'spades' }, { rank: 4, suit: 'spades' }];
    if (rank === 9 || rank === 13) t.players[1].holeCards[0].suit = 'clubs';
    assert.equal(chooseBotAction(t, 'bb', () => 0.5).type, 'fold', String(rank));
  }
  t.players[1].holeCards = [{ rank: 5, suit: 'spades' }, { rank: 4, suit: 'spades' }];
  assert.ok(applyPlayerAction(t, 'bb', { type: 'fold' }).ok);
  const report = generateHandReview({ record: t.handHistory[0], heroId: 'bb' })!;
  const decision = report.streets[2].heroDecisions[1];
  assert.equal(decision.recommendedAction, 'fold');
  assert.equal(decision.verdict, 'optimal');
  assert.doesNotMatch(JSON.stringify(report), /MDF|最低防守|最小防守|过度弃牌/);
});

test('middle pair faces less pressure after two checks than after two barrels, including on the server', async () => {
  const spot = async (barrels: boolean) => {
    const t = createTableState('pressure', 10, 20, 5000);
    addPlayerToTable(t, { id: 'sb', name: 'SB', chips: 5000 });
    addPlayerToTable(t, { id: 'bb', name: 'BB', chips: 5000 });
    startNewHand(t, () => 0.4, 1000);
    t.players[1].holeCards = [{ rank: 8, suit: 'hearts' }, { rank: 9, suit: 'hearts' }];
    applyPlayerAction(t, 'sb', { type: 'raise', amount: 60 });
    applyPlayerAction(t, 'bb', { type: 'call' });
    for (let i = 0; i < 2; i++) {
      applyPlayerAction(t, 'bb', { type: 'check' });
      if (barrels) {
        applyPlayerAction(t, 'sb', { type: 'raise', amount: t.pot / 2 });
        applyPlayerAction(t, 'bb', { type: 'call' });
      } else applyPlayerAction(t, 'sb', { type: 'check' });
    }
    t.communityCards = [{ rank: 13, suit: 'spades' }, { rank: 8, suit: 'diamonds' },
      { rank: 3, suit: 'clubs' }, { rank: 2, suit: 'spades' }, { rank: 6, suit: 'hearts' }];
    applyPlayerAction(t, 'bb', { type: 'check' });
    applyPlayerAction(t, 'sb', { type: 'raise', amount: t.pot * 2 / 3 });
    const action = chooseBotAction(t, 'bb', () => 0.5);
    assert.ok(applyPlayerAction(t, 'bb', { type: 'fold' }).ok);
    const report = generateHandReview({ record: t.handHistory[0], heroId: 'bb' })!;
    const decision = report.streets[3].heroDecisions[1];
    const solved = await solveGtoSpotServer(buildSpotAnalysisRequestPayload(report, decision));
    assert.ok(solved.ok);
    assert.equal(solved.data.recommendedAction, decision.recommendedAction);
    return { action, decision, solved: solved.data };
  };
  assert.equal((await spot(false)).action.type, 'call');
  const triple = await spot(true);
  assert.equal(triple.action.type, 'fold');
  assert.equal(triple.decision.recommendedAction, 'fold');
  // Recheck the concrete EVs after refining river convergence.
  assert.equal(triple.decision.verdict, 'optimal');
  assert.equal(triple.solved.evGrade, 'best');
  assert.equal(triple.solved.heroActionEvBB, 0);
  assert.ok(triple.solved.actionOptions.find(a => a.key === 'call')!.evBB! < 0);
  assert.ok(triple.solved.evLossBB! <= 0.05);
});

test('a real cold 3-bet node excludes calls without suppressing the opener’s defense', async () => {
  const table = createTableState('three-bet', 10, 20, 2000);
  for (const id of ['btn', 'sb', 'bb', 'hj', 'co']) {
    addPlayerToTable(table, { id, name: id, chips: 2000 });
  }
  startNewHand(table, () => 0.4, 1000);
  table.players[0].holeCards = [{ rank: 10, suit: 'clubs' }, { rank: 10, suit: 'spades' }];
  table.players[3].holeCards = [{ rank: 10, suit: 'hearts' }, { rank: 10, suit: 'diamonds' }];
  assert.ok(applyPlayerAction(table, 'hj', { type: 'raise', amount: 50 }).ok);
  assert.ok(applyPlayerAction(table, 'co', { type: 'raise', amount: 180 }).ok);
  assert.equal(chooseBotAction(table, 'btn', () => 0.01).type, 'fold');
  for (const id of ['btn', 'sb', 'bb']) assert.ok(applyPlayerAction(table, id, { type: 'fold' }).ok);
  assert.equal(chooseBotAction(table, 'hj', () => 0.5).type, 'call');
  assert.ok(applyPlayerAction(table, 'hj', { type: 'fold' }).ok);
  for (const heroId of ['btn', 'hj']) {
    const report = generateHandReview({ record: table.handHistory[0], heroId })!;
    const decision = report.streets[0].heroDecisions.at(-1)!;
    const solved = await solveGtoSpotServer(buildSpotAnalysisRequestPayload(report, decision));
    assert.ok(solved.ok);
    if (heroId === 'btn') {
      assert.equal(decision.recommendedAction, 'fold');
      assert.ok(solved.data.gtoMatrix.every(c => c.mix.call === 0));
      assert.match(decision.analysis, /冷接/);
    } else {
      assert.equal(decision.recommendedAction, 'call');
      assert.ok(solved.data.gtoMatrix.find(c => c.hand === 'TT')!.mix.call > 50);
    }
  }
});

test('postflop short all-in does not prevent a legal raise with a live third player', async () => {
  const t = createTableState('side-pot', 10, 20, 2000);
  for (const id of ['btn', 'sb', 'bb']) addPlayerToTable(t, { id, name: id, chips: id === 'sb' ? 140 : 2000 });
  startNewHand(t, () => 0.4, 1000);
  applyPlayerAction(t, 'btn', { type: 'raise', amount: 60 });
  applyPlayerAction(t, 'sb', { type: 'call' });
  applyPlayerAction(t, 'bb', { type: 'call' });
  t.communityCards = [{ rank: 8, suit: 'hearts' }, { rank: 3, suit: 'diamonds' }, { rank: 2, suit: 'clubs' }];
  t.players[0].holeCards = [{ rank: 8, suit: 'diamonds' }, { rank: 8, suit: 'spades' }];
  assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 80 }).ok);
  assert.equal(getAvailableActions(t, 'bb')?.canRaise, true);
  assert.ok(applyPlayerAction(t, 'bb', { type: 'fold' }).ok);
  assert.equal(getAvailableActions(t, 'btn')?.canRaise, false);
  assert.ok(applyPlayerAction(t, 'btn', { type: 'call' }).ok);
  const record = t.handHistory[0];
  const bb = generateHandReview({ record, heroId: 'bb' })!;
  assert.equal(bb.streets[1].heroDecisions[0].evidence.canRaise, true);
  const report = generateHandReview({ record, heroId: 'btn' })!;
  const call = report.streets[1].heroDecisions[0];
  assert.equal(call.recommendedAction, 'call');
  const result = await solveGtoSpotServer(buildSpotAnalysisRequestPayload(report, call));
  assert.ok(result.ok);
  assert.equal(result.data.recommendedAction, 'call');
  assert.deepEqual(result.data.actionOptions.map(o => o.key), ['call', 'fold']);
});

test('a tiny heads-up shove uses the remaining price in bot, review and both matrices', async () => {
  const t = createTableState('tiny', 10, 20, 2000);
  addPlayerToTable(t, { id: 'sb', name: 'SB', chips: 22 });
  addPlayerToTable(t, { id: 'bb', name: 'BB', chips: 2000 });
  startNewHand(t, () => 0.4, 1000);
  t.players[1].holeCards = [{ rank: 7, suit: 'spades' }, { rank: 2, suit: 'hearts' }];
  assert.ok(applyPlayerAction(t, 'sb', { type: 'raise', amount: 22 }).ok);
  assert.equal(chooseBotAction(t, 'bb', () => 0.99).type, 'call');
  assert.ok(applyPlayerAction(t, 'bb', { type: 'call' }).ok);
  const report = generateHandReview({ record: t.handHistory[0], heroId: 'bb', startingChips: 2000 })!;
  const decision = report.streets[0].heroDecisions[0];
  assert.equal(decision.evidence.toCall, 2);
  assert.equal(decision.evidence.potOddsPct, 4.5);
  assert.equal(decision.recommendedAction, 'call');
  const server = await solveGtoSpotServer(buildSpotAnalysisRequestPayload(report, decision));
  assert.ok(server.ok);
  for (const wb of [buildGtoSpotWorkbench({ report, decision }), server.data]) {
    assert.deepEqual(wb.gtoMatrix.find(c => c.hand === '72o')?.mix, { call: 100, raise: 0, fold: 0, check: 0 });
  }
});

test('royal flush on board always calls and the same action keeps its EV across both replays', async () => {
  for (const action of ['call', 'fold'] as const) {
    const t = createTableState('split', 5, 10, 550);
    addPlayerToTable(t, { id: 'hero', name: 'Hero', chips: 550 });
    addPlayerToTable(t, { id: 'villain', name: 'Villain', chips: 550 });
    startNewHand(t, () => 0.4, 1000);
    const play = (type: 'raise' | 'call' | 'fold' | 'check', amount?: number) =>
      assert.ok(applyPlayerAction(t, t.currentTurnPlayerId!, { type, amount }).ok);
    play('raise', 50);
    play('call');
    for (let i = 0; i < 4; i++) play('check');
    t.communityCards = ([10, 11, 12, 13, 14] as const).map(rank => ({ rank, suit: 'spades' }));
    t.players[0].holeCards = [{ rank: 7, suit: 'hearts' }, { rank: 2, suit: 'clubs' }];
    t.players[1].holeCards = [{ rank: 4, suit: 'clubs' }, { rank: 4, suit: 'hearts' }];
    play('raise', 500);
    assert.equal(t.pot, 600);
    assert.equal(t.currentTurnPlayerId, 'hero');
    if (action === 'call') {
      const decisions = Array.from({ length: 1000 }, (_, i) => chooseBotAction(t, 'hero', () => (i + 0.5) / 1000));
      assert.equal(decisions.filter(a => a.type === 'call').length, 1000);
    }
    play(action);
    assert.equal(t.players[0].chips, action === 'call' ? 550 : 500);
    const report = generateHandReview({ record: t.handHistory[0], heroId: 'hero', startingChips: 550 })!;
    const decision = report.streets.find(s => s.street === 'river')!.heroDecisions[0];
    const req = buildSpotAnalysisRequestPayload(report, decision);
    const server = await solveGtoSpotServer(req);
    assert.ok(server.ok);
    for (const wb of [buildGtoSpotWorkbench({ report, decision }), server.data]) {
      assert.equal(wb.actionOptions.find(o => o.key === 'fold')?.evBB, 0);
      assert.equal(wb.actionOptions.find(o => o.key === 'call')?.evBB, 5);
      assert.equal(wb.evLossBB, action === 'fold' ? 5 : 0);
      assert.equal(wb.actionOptions.find(o => o.key === 'call')?.gtoFreqPct, 100);
    }
  }
});

test('BB ante and classic ante are treated as dead money in replay and never graded as voluntary folds in handReview', () => {
  const t = createTableState('ANTE_REV', 10, 20, 2000, 30, true, false, {
    ante: 20,
    anteMode: 'bb_ante',
  });
  addPlayerToTable(t, { id: 'p1', name: 'BTN', chips: 2000 });
  addPlayerToTable(t, { id: 'p2', name: 'HeroBB', chips: 2000 });
  assert.equal(startNewHand(t, () => 0.4, 1000).ok, true);
  const bb = t.players.find((p) => p.seatIndex === t.bigBlindSeatIndex)!;
  const sb = t.players.find((p) => p.seatIndex === t.smallBlindSeatIndex)!;
  bb.holeCards = [{ suit: 'spades', rank: 14 }, { suit: 'hearts', rank: 14 }];
  sb.holeCards = [{ suit: 'clubs', rank: 7 }, { suit: 'diamonds', rank: 2 }];

  // SB folds to BB -> BB made zero voluntary decisions (only forced blind + BB ante)
  assert.equal(applyPlayerAction(t, sb.id, { type: 'fold' }, 1100).ok, true);
  const record = t.handHistory[0];
  const report = generateHandReview({ record, heroId: bb.id, startingChips: 2000 })!;
  assert.ok(report);
  const preflopDecisions = report.streets.find((s) => s.street === 'preflop')?.heroDecisions ?? [];
  assert.equal(
    preflopDecisions.length,
    0,
    'Forced BB ante must never be graded as a voluntary preflop decision or fold mistake'
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionOpponentProfiler, NEUTRAL_EXPLOIT_PLAN } from './opponentProfiler';
import {
  addPlayerToTable,
  applyPlayerAction,
  createTableState,
  startNewHand,
} from '../src/shared/pokerEngine';
import type { PlayerAction } from '../src/shared/types';

function playControlledHand(
  profiler: SessionOpponentProfiler,
  heroStyle: 'station' | 'nit' | 'maniac',
  handIdx: number
) {
  const table = createTableState('PROF_TEST', 10, 20, 2000);
  addPlayerToTable(table, { id: 'hero', name: 'Hero', chips: 2000 });
  addPlayerToTable(table, { id: 'bot1', name: '陈默', chips: 2000, isBot: true });
  table.handNumber = handIdx;
  startNewHand(table, () => 0.35 + (handIdx % 5) * 0.05, 1000 + handIdx * 100);

  const act = (actorId: string, action: { type: 'fold' | 'check' | 'call' | 'raise'; amount?: number }) => {
    profiler.observeAction(table, actorId, action);
    const res = applyPlayerAction(table, actorId, action, 1100 + handIdx * 100);
    assert.equal(res.ok, true, `Action failed: ${res.error}`);
  };

  if (heroStyle === 'station') {
    // Hero limps/calls everything passively to showdown
    act('hero', { type: 'call' });
    act('bot1', { type: 'raise', amount: 60 });
    act('hero', { type: 'call' });
    // Flop
    act('bot1', { type: 'raise', amount: 60 });
    act('hero', { type: 'call' });
    // Turn
    act('bot1', { type: 'raise', amount: 80 });
    act('hero', { type: 'call' });
    // River
    act('bot1', { type: 'raise', amount: 100 });
    act('hero', { type: 'call' });
  } else if (heroStyle === 'nit') {
    // Hero folds facing bot raise every single hand
    act('hero', { type: 'call' });
    act('bot1', { type: 'raise', amount: 60 });
    act('hero', { type: 'fold' });
  } else if (heroStyle === 'maniac') {
    // Hero raises preflop, overbets flop, turn, river
    act('hero', { type: 'raise', amount: 80 });
    act('bot1', { type: 'call' });
    // Flop
    act('bot1', { type: 'check' });
    act('hero', { type: 'raise', amount: 220 });
    act('bot1', { type: 'call' });
    // Turn
    act('bot1', { type: 'check' });
    act('hero', { type: 'raise', amount: 400 });
    act('bot1', { type: 'call' });
    // River
    act('bot1', { type: 'check' });
    act('hero', { type: 'raise', amount: 500 });
    act('bot1', { type: 'call' });
  }

  profiler.observeHandEnd(table);
}

test('SessionOpponentProfiler identifies calling_station and shifts exploit plan to thick value / low bluff', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 6; i++) {
    playControlledHand(profiler, 'station', i);
  }

  const read = profiler.getOpponentRead('hero');
  assert.equal(read.handsObserved, 6);
  assert.equal(read.archetype, 'calling_station');
  assert.ok(read.confidence >= 0.4);

  const plan = profiler.buildExploitPlan('hero');
  assert.equal(plan.targetArchetype, 'calling_station');
  assert.ok(plan.bluffFreqMult < 0.7, `Expected low bluff multiplier vs station, got ${plan.bluffFreqMult}`);
  assert.ok(plan.valueSizeMult > 1.05, `Expected larger value sizing vs station, got ${plan.valueSizeMult}`);
  assert.ok(plan.valueThresholdDelta < 0, `Expected thinner value bets vs station, got ${plan.valueThresholdDelta}`);
});

test('SessionOpponentProfiler identifies overfolder_nit and shifts exploit plan to higher steal & bluff frequency', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 6; i++) {
    playControlledHand(profiler, 'nit', i);
  }

  const read = profiler.getOpponentRead('hero');
  assert.equal(read.handsObserved, 6);
  assert.equal(read.archetype, 'overfolder_nit');

  const plan = profiler.buildExploitPlan('hero');
  assert.equal(plan.targetArchetype, 'overfolder_nit');
  assert.ok(plan.bluffFreqMult > 1.1, `Expected increased bluffs vs nit, got ${plan.bluffFreqMult}`);
  assert.ok(plan.preflopOpenDelta > 0.03, `Expected wider steals vs nit, got ${plan.preflopOpenDelta}`);
});

test('SessionOpponentProfiler identifies maniac_bluffer and shifts exploit plan to wider hero-calls and trapping', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 6; i++) {
    playControlledHand(profiler, 'maniac', i);
  }

  const read = profiler.getOpponentRead('hero');
  assert.equal(read.handsObserved, 6);
  assert.equal(read.archetype, 'maniac_bluffer');

  const plan = profiler.buildExploitPlan('hero');
  assert.equal(plan.targetArchetype, 'maniac_bluffer');
  assert.ok(plan.callRequiredEquityDelta < -0.02, `Expected wider call threshold vs maniac, got ${plan.callRequiredEquityDelta}`);
  assert.ok(plan.trapSlowplayBonus > 0.08, `Expected slowplay trapping vs maniac, got ${plan.trapSlowplayBonus}`);
});

test('SessionOpponentProfiler stays strictly session-scoped via resetPlayer and clearAll', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 5; i++) {
    playControlledHand(profiler, 'station', i);
  }
  assert.equal(profiler.getOpponentRead('hero').archetype, 'calling_station');

  profiler.resetPlayer('hero');
  const afterReset = profiler.getOpponentRead('hero');
  assert.equal(afterReset.handsObserved, 0);
  assert.equal(afterReset.archetype, 'unknown');
  assert.deepEqual(profiler.buildExploitPlan('hero'), NEUTRAL_EXPLOIT_PLAN);

  // Bot stats still exist until clearAll
  assert.ok(profiler.getOpponentRead('bot1').handsObserved > 0);
  profiler.clearAll();
  assert.equal(profiler.getOpponentRead('bot1').handsObserved, 0);
});

test('SessionOpponentProfiler applies Beta-Binomial Bayesian posterior shrinkage and RNR safety margin', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 4; i++) {
    playControlledHand(profiler, 'nit', i);
  }
  const read4 = profiler.getOpponentRead('hero');
  const plan4 = profiler.buildExploitPlan('hero');

  // With only 4 hands, Beta-Binomial shrinkage keeps posterior strictly between GTO prior (0.42) and raw (1.0)
  assert.ok(
    read4.posterior.foldToBetPosterior > 0.45 && read4.posterior.foldToBetPosterior < 0.85,
    `Expected shrunk foldToBet posterior on 4 hands, got ${read4.posterior.foldToBetPosterior}`
  );
  assert.ok(read4.rnrSafetyLambda >= 0.72 && read4.rnrSafetyLambda <= 0.95);
  assert.ok(plan4.rnrWeight > 0 && plan4.rnrWeight <= plan4.confidence);
  assert.ok(read4.leakTags.length >= 1);

  for (let i = 4; i < 14; i++) {
    playControlledHand(profiler, 'nit', i);
  }
  const read14 = profiler.getOpponentRead('hero');
  const plan14 = profiler.buildExploitPlan('hero');
  assert.ok(
    read14.posterior.foldToBetPosterior > read4.posterior.foldToBetPosterior,
    'More observed fold hands should move Bayesian posterior higher'
  );
  assert.ok(
    plan14.rnrWeight > plan4.rnrWeight,
    'More observed hands should increase RNR exploit weight'
  );
});

test('nine hands cannot saturate the profile or establish a read on unseen spots', () => {
  const p = new SessionOpponentProfiler();
  for (let i = 0; i < 9; i++) playControlledHand(p, 'nit', i);
  const read = p.getOpponentRead('hero');
  assert.ok(read.confidence > 0 && read.confidence < 0.7);
  assert.equal(read.metricConfidence.cbet, 0);
  assert.equal(read.metricConfidence.turnBarrel, 0);
  assert.equal(read.metricConfidence.foldTo3Bet, 0);
  assert.ok(read.metricConfidence.foldToBet > 0);
  assert.equal(p.buildExploitPlan('hero').threeBetBluffDelta, 0);
});

test('SessionOpponentProfiler detects river hero_caller and generates counter-bluff-catching exploit plan', () => {
  const profiler = new SessionOpponentProfiler();

  // Play 6 hands where human plays selectively preflop and hero-calls big river bets catching bot bluffs
  for (let i = 0; i < 6; i++) {
    const state = createTableState(`HC_${i}`, 10, 20, 2000);
    addPlayerToTable(state, { id: 'hero', name: 'HeroCaller', chips: 2000 });
    addPlayerToTable(state, { id: 'bot', name: 'Bot', chips: 2000, isBot: true });
    startNewHand(state, () => 0.4, 1000 + i * 100);

    // Fold 2 hands preflop so hero has realistic VPIP (not an all-street calling station)
    if (i < 2) {
      while (state.phase === 'preflop' && state.currentTurnPlayerId) {
        const actor = state.currentTurnPlayerId;
        const act: PlayerAction = actor === 'hero' ? { type: 'fold' } : { type: 'call' };
        profiler.observeAction(state, actor, act);
        applyPlayerAction(state, actor, act, 1100 + i * 100);
      }
      profiler.observeHandEnd(state);
      continue;
    }

    // Preflop: call + check to see flop cleanly
    while (state.phase === 'preflop' && state.currentTurnPlayerId) {
      const actor = state.currentTurnPlayerId;
      const act: PlayerAction =
        state.currentBet > state.players.find((p) => p.id === actor)!.currentBet
          ? { type: 'call' }
          : { type: 'check' };
      profiler.observeAction(state, actor, act);
      applyPlayerAction(state, actor, act, 1100 + i * 100);
    }

    // Check down flop & turn
    while ((state.phase === 'flop' || state.phase === 'turn') && state.currentTurnPlayerId) {
      const actor = state.currentTurnPlayerId;
      profiler.observeAction(state, actor, { type: 'check' });
      applyPlayerAction(state, actor, { type: 'check' }, 1200 + i * 100);
    }

    // River: set controlled board & cards so bot bluffs with air and hero hero-calls with 3rd pair
    if (state.phase === 'river') {
      state.communityCards = [
        { suit: 'spades', rank: 14 },
        { suit: 'hearts', rank: 13 },
        { suit: 'diamonds', rank: 8 },
        { suit: 'clubs', rank: 5 },
        { suit: 'spades', rank: 2 },
      ];
      const botP = state.players.find((p) => p.id === 'bot')!;
      const heroP = state.players.find((p) => p.id === 'hero')!;
      botP.holeCards = [{ suit: 'clubs', rank: 9 }, { suit: 'diamonds', rank: 4 }]; // pure air bluff
      heroP.holeCards = [{ suit: 'hearts', rank: 5 }, { suit: 'diamonds', rank: 3 }]; // weak pair bluff-catcher

      while (state.phase === 'river' && state.currentTurnPlayerId) {
        const actor = state.currentTurnPlayerId;
        const p = state.players.find((pl) => pl.id === actor)!;
        const facingBet = state.currentBet > p.currentBet;
        let act: PlayerAction;
        if (actor === 'bot' && !facingBet) {
          act = { type: 'raise', amount: Math.max(state.minRaise, state.pot) };
        } else if (actor === 'hero' && !facingBet) {
          act = { type: 'check' };
        } else if (actor === 'hero' && facingBet) {
          act = { type: 'call' };
        } else {
          act = { type: 'check' };
        }
        profiler.observeAction(state, actor, act);
        applyPlayerAction(state, actor, act, 1300 + i * 100);
      }
    }
    profiler.observeHandEnd(state);
  }

  const read = profiler.getOpponentRead('hero');
  const plan = profiler.buildExploitPlan('hero');
  assert.equal(read.archetype, 'hero_caller');
  assert.ok(read.riverFoldToBetRate <= 0.1, `Expected low river fold rate, got ${read.riverFoldToBetRate}`);
  assert.ok(read.riverBigBetCallRate >= 0.8, `Expected high big-bet river call rate, got ${read.riverBigBetCallRate}`);
  assert.ok(plan.riverBluffFreqMult < 0.78, `Expected bot to cut river bluffs vs hero_caller, got ${plan.riverBluffFreqMult}`);
  assert.ok(plan.valueThresholdDelta < 0, 'Expected thinner value threshold vs hero_caller');
  assert.ok(plan.valueSizeMult > 1.05, 'Expected larger value bet sizing vs hero_caller');
  assert.equal(plan.trapSlowplayBonus, 0, 'Should not slowplay against a hero-caller');
});

test('SessionOpponentProfiler does not let unplayed 9-max preflop folds pollute foldToBet rate', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 15; i++) {
    const state = createTableState(`RING9_${i}`, 10, 20, 2000);
    addPlayerToTable(state, { id: 'hero', name: 'Hero', chips: 2000 });
    for (let s = 1; s < 9; s++) {
      addPlayerToTable(state, { id: `bot${s}`, name: `Bot${s}`, chips: 2000, isBot: true });
    }
    assert.ok(startNewHand(state, () => 0.37, 1000 + i * 100).ok);

    // Every player simply folds preflop facing the BB or an open without ever investing VPIP chips
    let safety = 0;
    while (state.phase === 'preflop' && state.currentTurnPlayerId && safety < 20) {
      safety++;
      const actor = state.currentTurnPlayerId;
      const p = state.players.find((pl) => pl.id === actor)!;
      const facing = state.currentBet > p.currentBet;
      const act: PlayerAction = facing ? { type: 'fold' } : { type: 'check' };
      profiler.observeAction(state, actor, act);
      applyPlayerAction(state, actor, act, 1100 + i * 100 + safety);
    }
    profiler.observeHandEnd(state);
  }

  const read = profiler.getOpponentRead('hero');
  // Hero never faced a postflop bet or a preflop 3-bet after entering the pot,
  // so foldToBetRate must stay near neutral prior (~0.45), NOT inflate to >=0.85!
  assert.ok(
    read.foldToBetRate < 0.65,
    `Expected unplayed preflop folds NOT to pollute foldToBetRate, got ${read.foldToBetRate}`
  );
});

test('SessionOpponentProfiler counts Top Pair river bets as value (not 100% bluffCaught) and catches Turn all-in air bluffs', () => {
  const profiler = new SessionOpponentProfiler();

  // 4 hands: hero value-bets Top Pair (AK on K-9-4-2-7) on river and gets called
  for (let i = 0; i < 4; i++) {
    const state = createTableState(`TP_VAL_${i}`, 10, 20, 2000);
    addPlayerToTable(state, { id: 'hero', name: 'Hero', chips: 2000 });
    addPlayerToTable(state, { id: 'bot', name: 'Bot', chips: 2000, isBot: true });
    startNewHand(state, () => 0.4, 1000 + i * 100);
    while (state.phase === 'preflop' && state.currentTurnPlayerId) {
      const a = state.currentTurnPlayerId;
      const act: PlayerAction = state.currentBet > state.players.find((p) => p.id === a)!.currentBet ? { type: 'call' } : { type: 'check' };
      profiler.observeAction(state, a, act);
      applyPlayerAction(state, a, act, 1100 + i * 100);
    }
    while ((state.phase === 'flop' || state.phase === 'turn') && state.currentTurnPlayerId) {
      const a = state.currentTurnPlayerId;
      profiler.observeAction(state, a, { type: 'check' });
      applyPlayerAction(state, a, { type: 'check' }, 1200 + i * 100);
    }
    if (state.phase === 'river') {
      state.communityCards = [
        { suit: 'spades', rank: 13 },
        { suit: 'hearts', rank: 9 },
        { suit: 'diamonds', rank: 4 },
        { suit: 'clubs', rank: 2 },
        { suit: 'spades', rank: 7 },
      ];
      state.players.find((p) => p.id === 'hero')!.holeCards = [{ suit: 'hearts', rank: 14 }, { suit: 'clubs', rank: 13 }];
      state.players.find((p) => p.id === 'bot')!.holeCards = [{ suit: 'diamonds', rank: 9 }, { suit: 'clubs', rank: 8 }];
      while (state.phase === 'river' && state.currentTurnPlayerId) {
        const a = state.currentTurnPlayerId;
        const p = state.players.find((pl) => pl.id === a)!;
        const facing = state.currentBet > p.currentBet;
        const act: PlayerAction =
          a === 'hero' && !facing
            ? { type: 'raise', amount: Math.max(state.minRaise, state.pot) }
            : facing
              ? { type: 'call' }
              : { type: 'check' };
        profiler.observeAction(state, a, act);
        applyPlayerAction(state, a, act, 1300 + i * 100);
      }
    }
    profiler.observeHandEnd(state);
  }

  const readVal = profiler.getOpponentRead('hero');
  assert.ok(
    readVal.bluffCaughtRate < 0.25,
    `Top pair river value bets must not be ignored in showdown denominator, got bluffCaughtRate=${readVal.bluffCaughtRate}`
  );

  // Now test Turn all-in air bluff caught at showdown (river has 0 actions because all-in on Turn!)
  const profiler2 = new SessionOpponentProfiler();
  for (let i = 0; i < 4; i++) {
    const state = createTableState(`TURN_JAM_${i}`, 10, 20, 400);
    addPlayerToTable(state, { id: 'hero', name: 'Hero', chips: 400 });
    addPlayerToTable(state, { id: 'bot', name: 'Bot', chips: 400, isBot: true });
    startNewHand(state, () => 0.4, 2000 + i * 100);
    while (state.phase === 'preflop' && state.currentTurnPlayerId) {
      const a = state.currentTurnPlayerId;
      const act: PlayerAction = state.currentBet > state.players.find((p) => p.id === a)!.currentBet ? { type: 'call' } : { type: 'check' };
      profiler2.observeAction(state, a, act);
      applyPlayerAction(state, a, act, 2100 + i * 100);
    }
    while (state.phase === 'flop' && state.currentTurnPlayerId) {
      const a = state.currentTurnPlayerId;
      profiler2.observeAction(state, a, { type: 'check' });
      applyPlayerAction(state, a, { type: 'check' }, 2200 + i * 100);
    }
    if (state.phase === 'turn') {
      state.communityCards = [
        { suit: 'spades', rank: 14 },
        { suit: 'hearts', rank: 13 },
        { suit: 'diamonds', rank: 9 },
        { suit: 'clubs', rank: 4 },
      ];
      state.players.find((p) => p.id === 'hero')!.holeCards = [{ suit: 'clubs', rank: 6 }, { suit: 'diamonds', rank: 2 }]; // pure air
      state.players.find((p) => p.id === 'bot')!.holeCards = [{ suit: 'hearts', rank: 14 }, { suit: 'clubs', rank: 12 }]; // top pair
      while (state.phase === 'turn' && state.currentTurnPlayerId) {
        const a = state.currentTurnPlayerId;
        const p = state.players.find((pl) => pl.id === a)!;
        const facing = state.currentBet > p.currentBet;
        const act: PlayerAction =
          a === 'hero' && !facing
            ? { type: 'raise', amount: p.chips + p.currentBet }
            : facing
              ? { type: 'call' }
              : { type: 'check' };
        profiler2.observeAction(state, a, act);
        applyPlayerAction(state, a, act, 2300 + i * 100);
      }
    }
    profiler2.observeHandEnd(state);
  }
  const readTurnBluff = profiler2.getOpponentRead('hero');
  assert.ok(
    readTurnBluff.bluffCaughtRate >= 0.45,
    `Turn all-in air bluffs caught at showdown must register in bluffCaughtRate, got ${readTurnBluff.bluffCaughtRate}`
  );
});

test('Non-showdown fold-bully is detected as maniac_bluffer without ever showing cards, and survives export/import snapshot', () => {
  const profiler = new SessionOpponentProfiler();
  for (let i = 0; i < 10; i++) {
    const state = createTableState(`BULLY_${i}`, 10, 20, 4000);
    addPlayerToTable(state, { id: 'hero', name: 'Hero', chips: 4000 });
    addPlayerToTable(state, { id: 'bot', name: '林澈', chips: 4000, isBot: true });
    state.handNumber = i + 1;
    startNewHand(state, () => 0.4, 1000 + i * 100);

    const act = (actorId: string, action: PlayerAction) => {
      profiler.observeAction(state, actorId, action);
      const res = applyPlayerAction(state, actorId, action, 1100 + i * 100);
      assert.equal(res.ok, true, `Action failed: ${res.error}`);
    };

    // Hero relentlessly forces folds with 3-bets & postflop overbets (ZERO showdowns!)
    if (i % 2 === 0) {
      act('hero', { type: 'raise', amount: 60 });
      act('bot', { type: 'call' });
      // Flop: bot checks, hero 1.5x overbets, bot folds!
      act('bot', { type: 'check' });
      act('hero', { type: 'raise', amount: 180 });
      act('bot', { type: 'fold' });
    } else {
      // Bot opens (hero calls? no, bot on BTN opens when odd if dealer rotates; let's handle dynamically)
      const first = state.currentTurnPlayerId!;
      if (first === 'hero') {
        act('hero', { type: 'call' });
        act('bot', { type: 'raise', amount: 60 });
        act('hero', { type: 'raise', amount: 220 });
        act('bot', { type: 'fold' });
      } else {
        act('bot', { type: 'raise', amount: 60 });
        act('hero', { type: 'raise', amount: 220 });
        act('bot', { type: 'fold' });
      }
    }
    profiler.observeHandEnd(state);
  }

  const read = profiler.getOpponentRead('hero');
  assert.equal(read.archetype, 'maniac_bluffer', `Expected non-showdown bully to be detected as maniac_bluffer, got ${read.archetype}`);
  const plan = profiler.buildExploitPlan('hero');
  assert.ok((plan.preflopDefendVsAggroDelta ?? 0) >= 0.1, `Expected preflopDefendVsAggroDelta >= 0.1, got ${plan.preflopDefendVsAggroDelta}`);
  assert.ok((plan.overbetFearDiscount ?? 0) >= 0.2, `Expected overbetFearDiscount >= 0.2, got ${plan.overbetFearDiscount}`);

  // Round-trip persistence through exportSnapshot / importSnapshot
  const exported = profiler.exportSnapshot();
  const restored = new SessionOpponentProfiler();
  restored.importSnapshot(exported);
  const restoredRead = restored.getOpponentRead('hero');
  assert.equal(restoredRead.archetype, 'maniac_bluffer');
  assert.equal(restoredRead.handsObserved, read.handsObserved);
  assert.deepEqual(restored.buildExploitPlan('hero'), plan);
});

test('Postflop re-raise merges spot.tilt multiplicatively and overbetFearDiscount widens pair defense vs maniacs only', async () => {
  const { postflopStrategy } = await import('./postflopStrategy');
  const board = [
    { suit: 'spades' as const, rank: 13 as const },
    { suit: 'diamonds' as const, rank: 8 as const },
    { suit: 'clubs' as const, rank: 4 as const },
    { suit: 'hearts' as const, rank: 2 as const },
  ];
  const topPair = [
    { suit: 'hearts' as const, rank: 13 as const },
    { suit: 'clubs' as const, rank: 10 as const },
  ];

  // Facing a 1.5x overbet re-raise on the turn:
  // 1) With tight villain tilt (nit): re-raise tilt multiplies with nit tilt -> low equity & heavy fold!
  const vsNit = postflopStrategy({
    holeCards: topPair,
    board,
    pot: 3000,
    toCall: 1800,
    raises: 2,
    heroIsPfa: false,
    stackBehind: 15000,
    activeOpponents: 1,
    inPosition: true,
    bigBlind: 20,
    tilt: { air: 0.6, strong: 1.3 },
    overbetFearDiscount: 0,
  });

  // 2) With maniac villain tilt + overbetFearDiscount: top pair has noticeably higher equity & continue rate!
  const vsManiac = postflopStrategy({
    holeCards: topPair,
    board,
    pot: 3000,
    toCall: 1800,
    raises: 2,
    heroIsPfa: false,
    stackBehind: 15000,
    activeOpponents: 1,
    inPosition: true,
    bigBlind: 20,
    tilt: { air: 1.55, draws: 1.25, strong: 0.8 },
    overbetFearDiscount: 0.45,
  });

  assert.ok(
    vsManiac.equity > vsNit.equity + 0.08,
    `Expected higher equity vs maniac re-raise (${vsManiac.equity.toFixed(3)}) than nit (${vsNit.equity.toFixed(3)})`
  );
  assert.ok(
    vsManiac.mix.call + vsManiac.mix.raise > vsNit.mix.call + vsNit.mix.raise + 15,
    `Expected substantially wider top-pair defense vs maniac overbet re-raise (${vsManiac.mix.call + vsManiac.mix.raise}%) than nit (${vsNit.mix.call + vsNit.mix.raise}%)`
  );

  // Pure air (7c 5d) must STILL fold 100% even with overbetFearDiscount!
  const airVsManiac = postflopStrategy({
    holeCards: [
      { suit: 'clubs' as const, rank: 7 as const },
      { suit: 'diamonds' as const, rank: 5 as const },
    ],
    board,
    pot: 3000,
    toCall: 1800,
    raises: 2,
    heroIsPfa: false,
    stackBehind: 15000,
    activeOpponents: 1,
    inPosition: true,
    bigBlind: 20,
    tilt: { air: 1.55, draws: 1.25, strong: 0.8 },
    overbetFearDiscount: 0.45,
  });
  assert.equal(airVsManiac.mix.fold, 100);
});

test('Multiway overbet equity keeps passive/unacted opponents at baseline range so AA does not fold on flop', async () => {
  const { postflopStrategy } = await import('./postflopStrategy');
  const board = [
    { suit: 'clubs' as const, rank: 13 as const },
    { suit: 'clubs' as const, rank: 9 as const },
    { suit: 'spades' as const, rank: 4 as const },
  ];
  const aa = [
    { suit: 'hearts' as const, rank: 14 as const },
    { suit: 'diamonds' as const, rank: 14 as const },
  ];
  const res = postflopStrategy({
    holeCards: aa,
    board,
    pot: 5200, // 2000 pot before + 3200 overbet (1.6x)
    toCall: 3200,
    raises: 1,
    heroIsPfa: false,
    stackBehind: 180000,
    activeOpponents: 3,
    inPosition: true,
    bigBlind: 200,
    tilt: { air: 1.55, draws: 1.25, strong: 0.8 },
    overbetFearDiscount: 0.4,
    opponentLines: [
      { position: 'BTN', preflop: ['open'], currentStreetAction: 'bet' },
      { position: 'SB', preflop: ['flat'], currentStreetAction: 'check' },
      { position: 'BB', preflop: ['flat'], currentStreetAction: 'check' },
    ],
  });
  assert.ok(
    res.equity >= 0.48,
    `Expected AA on Kc 9c 4s vs 1 maniac overbet + 2 passive checkers to retain >=48% equity, got ${(res.equity * 100).toFixed(1)}%`
  );
  assert.ok(
    res.mix.call + res.mix.raise >= 80,
    `Expected AA to strongly continue (>=80%), got call=${res.mix.call}% raise=${res.mix.raise}% fold=${res.mix.fold}%`
  );
});

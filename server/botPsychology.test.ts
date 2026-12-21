import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SessionBotPsychology,
  computeHumanThinkDelayMs,
  getPersonalityAdaptationIQ,
} from './botPsychology';
import { SessionOpponentProfiler } from './opponentProfiler';
import { addPlayerToTable, createTableState, startNewHand } from '../src/shared/pokerEngine';

test('getPersonalityAdaptationIQ gives disciplined pros high IQ and fish/maniacs low IQ', () => {
  assert.ok(getPersonalityAdaptationIQ('gto_pro') >= 0.9);
  assert.ok(getPersonalityAdaptationIQ('tag') >= 0.8);
  assert.ok(getPersonalityAdaptationIQ('calling_station') <= 0.2);
  assert.ok(getPersonalityAdaptationIQ('maniac') <= 0.25);
});

test('SessionBotPsychology tracks tilt, confidence, pairwise beef, decays over hands, and exposes recent events', () => {
  const psych = new SessionBotPsychology();
  const state = createTableState('PSYCH_TEST', 10, 20, 2000);
  addPlayerToTable(state, { id: 'hero', name: 'Hero', chips: 2000 });
  addPlayerToTable(state, { id: 'bot1', name: 'Bot1', chips: 2000, isBot: true, botPersonality: 'lag' });
  startNewHand(state, () => 0.4, 1000);
  state.phase = 'showdown';
  state.communityCards = [
    { suit: 'spades', rank: 14 },
    { suit: 'hearts', rank: 10 },
    { suit: 'clubs', rank: 7 },
    { suit: 'diamonds', rank: 4 },
    { suit: 'spades', rank: 2 },
  ];
  state.pot = 2000;
  state.players[0].totalContributed = 1000;
  state.players[1].totalContributed = 1000;
  state.winners = [
    {
      playerId: 'hero',
      playerName: 'Hero',
      amount: 2000,
      netChange: 1000,
      handName: '两对',
      bestCards: state.communityCards,
    },
  ];

  psych.observeHandEnd(state);
  const snap1 = psych.getSnapshot('bot1', 'lag', 'hero');
  assert.ok(snap1.tilt > 0.2, `Expected bot tilt after losing 50BB showdown, got ${snap1.tilt}`);
  assert.ok(snap1.confidence < 0, `Expected confidence drop after big loss, got ${snap1.confidence}`);
  assert.ok(snap1.pairwiseBeef > 0.2, `Expected pairwise beef vs hero, got ${snap1.pairwiseBeef}`);
  assert.equal(psych.getSnapshot('bot1', 'lag', 'stranger').pairwiseBeef, 0);
  assert.ok(psych.getRecentEvents().length >= 1, 'Expected dramatic 100BB showdown to be recorded for chat memory');

  // Observe 4 neutral hands -> tilt & beef should naturally decay
  const neutral = createTableState('PSYCH_DECAY', 10, 20, 2000);
  addPlayerToTable(neutral, { id: 'hero', name: 'Hero', chips: 2000 });
  addPlayerToTable(neutral, { id: 'bot1', name: 'Bot1', chips: 2000, isBot: true, botPersonality: 'lag' });
  for (let i = 0; i < 4; i++) {
    neutral.handNumber = i + 2;
    neutral.winners = [];
    psych.observeHandEnd(neutral);
  }
  const snap2 = psych.getSnapshot('bot1', 'lag', 'hero');
  assert.ok(snap2.tilt < snap1.tilt * 0.6, `Expected tilt decay (${snap2.tilt} < ${snap1.tilt})`);
  assert.ok(snap2.pairwiseBeef < snap1.pairwiseBeef * 0.6);
});

test('SessionBotPsychology activates Level-2 selfImageTightenForValue for high-IQ bots with bluffy table image', () => {
  const psych = new SessionBotPsychology();
  const fakeProfiler = {
    getOpponentRead: (id: string) => ({
      playerId: id,
      handsObserved: 16,
      confidence: 0.7,
      archetype: 'maniac_bluffer' as const,
      vpipRate: 0.48,
      pfrRate: 0.35,
      threeBetRate: 0.14,
      cbetRate: 0.72,
      turnBarrelRate: 0.65,
      foldToBetRate: 0.3,
      foldTo3BetRate: 0.3,
      riverFoldToBetRate: 0.3,
      riverBigBetCallRate: 0.4,
      aggressionFactor: 2.5,
      bluffCaughtRate: 0.55,
      flopDonkRate: 0.1,
      slowplayTrapRate: 0.05,
      metricConfidence: {
        vpip: 0.8,
        pfr: 0.8,
        threeBet: 0.5,
        cbet: 0.5,
        turnBarrel: 0.5,
        foldToBet: 0.5,
        foldTo3Bet: 0.5,
        riverFoldToBet: 0.5,
        riverBigBetCall: 0.5,
        showdownBluff: 0.6,
      },
      posterior: {
        vpipPosterior: 0.48,
        pfrPosterior: 0.35,
        threeBetPosterior: 0.14,
        cbetPosterior: 0.72,
        turnBarrelPosterior: 0.65,
        foldToBetPosterior: 0.3,
        foldTo3BetPosterior: 0.3,
        riverFoldToBetPosterior: 0.3,
        riverBigBetCallPosterior: 0.4,
        bluffCaughtPosterior: 0.55,
      },
      rnrSafetyLambda: 0.6,
      leakTags: [],
      summary: '',
    }),
  } as unknown as Pick<SessionOpponentProfiler, 'getOpponentRead'>;

  assert.equal(psych.getSnapshot('pro', 'tag', 'hero', fakeProfiler).selfImageTightenForValue, true);
  assert.equal(psych.getSnapshot('fish', 'maniac', 'hero', fakeProfiler).selfImageTightenForValue, false);
});

test('computeHumanThinkDelayMs acts briskly on trivial preflop folds and tanks longer on big river bets', () => {
  const preState = createTableState('TIMING_PRE', 10, 20, 2000);
  addPlayerToTable(preState, { id: 'b1', name: 'B1', chips: 2000, isBot: true, botPersonality: 'tag' });
  preState.phase = 'preflop';
  preState.currentBet = 50;
  preState.pot = 80;

  const riverState = createTableState('TIMING_RIV', 10, 20, 2000);
  addPlayerToTable(riverState, { id: 'b1', name: 'B1', chips: 1800, isBot: true, botPersonality: 'tag' });
  riverState.phase = 'river';
  riverState.currentBet = 400;
  riverState.pot = 800;

  const preMs = computeHumanThinkDelayMs({
    state: preState,
    botId: 'b1',
    action: { type: 'fold' },
    budgetMs: 4200,
    rng: () => 0.5,
  });
  const riverMs = computeHumanThinkDelayMs({
    state: riverState,
    botId: 'b1',
    action: { type: 'call' },
    budgetMs: 4200,
    rng: () => 0.5,
  });

  assert.ok(preMs < 900, `Expected quick preflop fold, got ${preMs}ms`);
  assert.ok(riverMs >= 2000, `Expected deliberate river tank on pot-sized bet, got ${riverMs}ms`);
  assert.ok(riverMs > preMs * 2);
});

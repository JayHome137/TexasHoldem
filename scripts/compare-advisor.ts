// Paid, opt-in smoke test. Only synthetic spots are sent to the configured provider.
import 'dotenv/config';
import assert from 'node:assert/strict';
import { SessionOpponentProfiler } from '../server/opponentProfiler';
import { cachedRead, refreshRead } from '../server/botReads';
import { modelConfig } from '../server/botModel';
import { chooseBotAction } from '../server/botAi';
import { chooseBotActionWithAiEnhancement } from '../server/botAiAdvisor';
import { addPlayerToTable, applyPlayerAction, createTableState, startNewHand } from '../src/shared/pokerEngine';
import type { PlayerAction, RiverSolution } from '../src/shared/types';

const count = Number(process.argv[3]);
assert.ok(process.argv[2] === '--live' && Number.isInteger(count) && count >= 1 && count <= 100,
  'Explicitly request 1 to 100 synthetic calls with --live <count>.');
const config = modelConfig();
assert.ok(config, 'Missing provider configuration');
const { provider, model } = config;
const timeoutMs = Number(process.argv[4] ?? 3300);
assert.ok(timeoutMs > 0 && timeoutMs <= 3500);
const profiler = process.argv.includes('--profiles') ? new SessionOpponentProfiler() : undefined;
let profiles = 0;
if (profiler) {
  // Build scorecards only from synthetic play. The two extra profile calls
  // never see the player IDs, underlying hands or the action transcripts.
  let sample = 837;
  for (let i = 0; i < 24; i++) {
    const t = createTableState('synthetic', 10, 20, 2000);
    for (const id of ['sb','bb']) addPlayerToTable(t, { id, name: 'Synthetic', isBot: true, chips: 2000 });
    t.handNumber = i;
    startNewHand(t, () => ((sample = Math.imul(sample, 1664525) + 1013904223 >>> 0) / 4294967296), 1000);
    const act = (action: PlayerAction) => {
      const id = t.currentTurnPlayerId!;
      profiler.observeAction(t, id, action);
      assert.ok(applyPlayerAction(t, id, action).ok);
    };
    act({type:'raise', amount: 60});
    act({type:'call'});
    act({type:'check'});
    act({type:'raise',amount:60});
    act({type:i % 5 === 0 ? 'fold' : 'call'});
    if (t.currentTurnPlayerId) {
      act({type:'check'});
      act({type:'raise',amount:180});
      act({type:i % 3 === 0 ? 'fold' : 'call'});
    }
    while(t.currentTurnPlayerId) act({type:'check'});
    profiler.observeHandEnd(t);
  }
  for (const id of ['sb','bb']) {
    await refreshRead(profiler, id, config);
    if (cachedRead(profiler, id, 24)) profiles++;
  }
}
let seed = 71329;
const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const output = [];
const mixedOnly = process.argv.includes('--mixed');
for (let i = 0; output.length < count && i < count * (mixedOnly ? 80 : 4); i++) {
  const t = createTableState('synthetic', 10, 20, 2000);
  for (const id of ['sb', 'bb']) addPlayerToTable(t, { id, name: 'Synthetic', isBot: true, chips: 2000 });
  assert.ok(startNewHand(t, rng, 1000).ok);
  const act = (type: PlayerAction['type'], amount?: number) =>
    assert.ok(applyPlayerAction(t, t.currentTurnPlayerId!, { type, amount }).ok);
  act('raise', 80);
  act('call');
  const streets = i % 3;
  for (let j = 0; j < streets; j++) {
    act('check');
    if ((i + j) % 2) {
      act('raise', t.pot / 2);
      act('call');
    } else act('check');
  }
  if (i % 2 === 0) {
    act('check');
    act('raise', Math.round(t.pot * 0.75));
  } else if (i % 4 === 1) act('check');
  const street = t.phase;
  const botId = t.currentTurnPlayerId!;
  const roll = rng();
  let tree: RiverSolution | undefined, baseEquity = 0;
  const baseline = chooseBotAction(t, botId, () => roll, profiler, s => { tree = s.cfr; baseEquity = s.equity; });
  // Selection is based on the baseline before any external request.
  if (mixedOnly && (!tree || tree.actions.filter(a => a.frequency >= 10).length < 2)) continue;
  const start = performance.now();
  const result = await chooseBotActionWithAiEnhancement({
    state: t, botId, enableLlm: true, worker: true, profiler, timeoutMs, rng: () => roll,
  });
  assert.ok(!result.emergency);
  if (!result.adviceStatus) continue;
  const ms = Math.round(performance.now() - start);
  const ev = (action: PlayerAction) => tree?.actions.find(a =>
    a.key === action.type && (action.type !== 'raise' || action.amount === a.amount))?.evChips;
  const before = ev(baseline), after = ev(result.action);
  assert.ok(applyPlayerAction(t, botId, result.action).ok);
  output.push({ deal: i, street, status: result.adviceStatus, http: result.httpStatus, ms,
    runouts: tree?.runouts, iterations: tree?.iterations, gapPctPot: tree?.gapPctPot, above5s: ms > 5000,
    frequencyDistancePct: result.frequencyDistancePct, adjustedMaxEvBB: result.adjustedMaxEvBB,
    maxEvBB: tree && Math.max(...tree.actions.map(a => a.evChips)) / t.bigBlind,
    rangeUpdated: result.rangeUpdated, profileUsed: result.profileUsed,
    baseEquityPct: Math.round(baseEquity * 10000)/100, adjustedEquityPct: result.adjustedEquityPct,
    baseline, advised: result.action, changed: result.action.type !== baseline.type || result.action.amount !== baseline.amount,
    evChangeBB: before == null || after == null ? undefined : (after - before) / t.bigBlind });
  if (result.httpStatus && result.httpStatus >= 400) break;
}
console.log(JSON.stringify({provider, model, profiles, timeoutMs, mixedOnly, output}, null, 2));

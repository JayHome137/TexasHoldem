import assert from 'node:assert/strict';
import test from 'node:test';
import { addPlayerToTable, applyPlayerAction, createDeck, createTableState, startNewHand } from '../src/shared/pokerEngine';
import { evaluateBestHand } from '../src/shared/handEvaluator';
import { buildSpotAnalysisRequestPayload, buildGtoSpotWorkbench } from '../src/shared/gtoWorkbench';
import { modelConfig, requestBotJson } from './botModel';
import { cachedRead, checkedTilt, combineReads, forgetRead, refreshRead } from './botReads';
import { SessionOpponentProfiler } from './opponentProfiler';
import { chooseBotActionWithAiEnhancement, legalAction } from './botAiAdvisor';
import { localTask, runLocal } from './localDecision';
import { runWorker } from './decisionPool';
import { generateHandReview } from './handReview';
import { solveGtoSpotServer } from './gtoSolver';
import { encodeCardInt, evaluateCardsFast } from './gtoRanges';

function makeFlop() {
  const t = createTableState('secret-room', 10, 20, 2000);
  for (const id of ['left','right']) addPlayerToTable(t, {id, name:'private-name-'+id, isBot:true, chips:2000});
  assert.ok(startNewHand(t, () => 0.4, 1000).ok);
  assert.ok(applyPlayerAction(t,'left',{type:'raise', amount:80}).ok);
  assert.ok(applyPlayerAction(t,'right',{type:'call'}).ok);
  assert.ok(applyPlayerAction(t,'right',{type:'check'}).ok);
  return t;
}

function makeTurn() {
  const t = makeFlop();
  assert.ok(applyPlayerAction(t,'left',{type:'check'}).ok);
  return t;
}

test('5 to 7 card evaluator matches independent best-of-five scoring', () => {
  let n = 871;
  const rng = () => ((n = (Math.imul(n,1664525)+1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 1600; i++) {
    const cards = createDeck(rng).slice(0,5+i%3);
    const rank = evaluateCardsFast(cards.map(encodeCardInt), cards.length);
    let score = rank >>> 20;
    for (let shift = 16; shift >= 0; shift -= 4) score = 15 * score + ((rank >>> shift) & 15);
    assert.equal(score, evaluateBestHand(cards).score);
  }
});

test('worker redacts private state and returns identical turn solution, with no late jobs after cancellation', async () => {
  const table = makeTurn();
  const job = localTask(table, 'right', .42);
  assert.equal(job.state.deck.length, 0);
  assert.equal(job.state.players[0].holeCards.length, 0);
  assert.equal(table.players[0].holeCards.length, 2);
  assert.deepEqual(await runWorker(job, performance.now()+4300), runLocal(job));
  assert.equal(await runWorker(job, 0), undefined);
  const abort = new AbortController();
  const wait = runWorker(job,performance.now()+3000,abort.signal);
  abort.abort();
  assert.equal(await wait, undefined);
  assert.deepEqual(await runWorker(job,performance.now()+4300), runLocal(job));
});

test('turn actual amount, sampled continuation and EV match both sides of the review API', async () => {
  const t = makeTurn();
  const local = runLocal(localTask(t,'right',.3)).strategy!;
  assert.ok(local.cfr?.runouts);
  for (let i=0;i<4;i++) assert.ok(applyPlayerAction(t,t.currentTurnPlayerId!,{type:'check'}).ok);
  const report = generateHandReview({record:t.handHistory[0], heroId:'right'})!;
  const decision = report.streets.find(s=>s.street==='turn')!.heroDecisions[0];
  const req = buildSpotAnalysisRequestPayload(report,decision);
  const server = await solveGtoSpotServer(req);
  assert.ok(server.ok);
  assert.equal(server.data.solverMeta.runouts,48);
  assert.equal(server.data.evBasis,'cfr');
  assert.deepEqual(decision.evidence.cfr,local.cfr);
  assert.equal(server.data.heroActionEvBB,buildGtoSpotWorkbench({report,decision}).heroActionEvBB);
  const outside = await solveGtoSpotServer({...req,heroActualAction:'raise',heroBetChips:83});
  assert.ok(outside.ok);
  assert.equal(outside.data.evLossBB,null);
  assert.equal(outside.data.actionOptions.find(a=>a.isHeroAction)?.id,'off-tree');
});

test('provider selection keeps keys private and rejects non-local plain HTTP and unknown providers', async t => {
  let endpoints: string[] = [];
  t.mock.method(globalThis,'fetch',async (url: string, init: RequestInit) => {
    endpoints.push(url);
    assert.equal(init.redirect,'error');
    assert.ok(!init.body!.toString().includes('fake-provider-token'));
    return Response.json({choices:[{message:{content: '{"action":"check"}'}}]});
  });
  for (const provider of ['deepseek','gemini','claude','openai','ollama','lmstudio','qwen','custom']) {
    const local = provider === 'ollama' || provider === 'lmstudio';
    const config = modelConfig({}, {BOT_AI_PROVIDER:provider,BOT_AI_MODEL:'unit',
      BOT_AI_BASE_URL:['qwen','custom'].includes(provider)?'https://test.invalid/v1':undefined,
      BOT_AI_API_KEY:local?undefined:'fake-provider-token',DEEPSEEK_API_KEY:'legacy-key'});
    assert.ok(config);
    if (local) assert.equal(config.key,'');
    const res = await requestBotJson(config,'test',{},1000);
    assert.ok(res.ok && res.value.action==='check');
  }
  assert.equal(endpoints.length,8);
  assert.ok(endpoints.every(u=>u.endsWith('/chat/completions')));
  assert.equal(modelConfig({}, {BOT_AI_PROVIDER:'missing'}),undefined);
  assert.equal(modelConfig({}, {BOT_AI_PROVIDER:'custom',BOT_AI_MODEL:'x',BOT_AI_API_KEY:'x',BOT_AI_BASE_URL:'http://test.invalid'}),undefined);
  assert.equal(modelConfig({}, {DEEPSEEK_API_KEY:'legacy',BOT_AI_BASE_URL:'https://test.invalid'}),undefined);
});

test('profile is scoped to the session, deduplicated, shrunk for low evidence and invalidated', async t => {
  const config = modelConfig({deepseekApiKey:'unit'}, {})!;
  const profiler = new SessionOpponentProfiler();
  const state = makeTurn();
  const calls = t.mock.method(globalThis,'fetch',async (_url:string, init:RequestInit) => {
    assert.ok(!String(init.body).includes('private-name'));
    assert.ok(!String(init.body).includes('secret-room'));
    return Response.json({choices:[{message:{content:'{"rangeAdjustments":{"strong":1.5,"air":0.5}}'}}]});
  });
  await refreshRead(profiler,'left',config);
  assert.equal(calls.mock.callCount(),0);
  for(let i=1;i<=12;i++){state.handNumber=i;profiler.observeHandEnd(state);}
  await Promise.all([refreshRead(profiler,'left',config),refreshRead(profiler,'left',config)]);
  assert.equal(calls.mock.callCount(),1);
  const range = cachedRead(profiler,'left',12);
  assert.equal(range?.strong,1.5);
  assert.equal(cachedRead(new SessionOpponentProfiler(),'left',12),undefined);
  assert.equal(combineReads('gto',undefined,range,range),undefined);
  assert.equal(combineReads('balanced',profiler.getOpponentRead('left'),range),undefined);
  assert.ok(combineReads('balanced',undefined,range,range)!.strong! <= 1.16);
  assert.equal(checkedTilt({strong:20}),undefined);
  assert.equal(checkedTilt({air:'bad'}),undefined);
  forgetRead(profiler,'left');
  assert.equal(cachedRead(profiler,'left',12),undefined);
});

test('AI can adjust conditional EV but cannot set it or replace a timeout action', async t => {
  const state = makeTurn();
  const input = {state, botId:'right', enableLlm:true, deepseekApiKey:'unit', rng:()=>.26, mode:'balanced' as const};
  const base = runLocal(localTask(state,'right',.26));
  let hang=false;
  const mocked = t.mock.method(globalThis, 'fetch', async (_url:string, init:RequestInit) => {
    const body = String(init.body);
    assert.ok(!body.includes('private-name') && !body.includes('secret-room'));
    assert.ok(body.includes('publicLine'));
    if (hang) return new Promise<Response>(()=>{});
    const a = {action:base.action.type,betPotFrac:.75,rangeAdjustments:{strong:1.5,air:.5},evChips:1e20};
    return Response.json({choices:[{message:{content:JSON.stringify(a)}}]});
  });
  const result = await chooseBotActionWithAiEnhancement(input);
  assert.equal(result.rangeUpdated,true);
  assert.ok(Math.abs(result.adjustedMaxEvBB!) <= 120);
  assert.ok(legalAction(state,'right',result.action));
  await chooseBotActionWithAiEnhancement({...input,mode:'gto'});
  assert.equal(mocked.mock.callCount(),1);
  hang=true;
  const start=performance.now();
  const timed=await chooseBotActionWithAiEnhancement({...input,timeoutMs:60});
  assert.equal(timed.adviceStatus,'timeout');
  assert.deepEqual(timed.action,base.action);
  assert.ok(performance.now()-start < 5000);
});

test('mixed turn allows a better AI size and guards the reverse change on the same board', async t => {
  // Synthetic deal 25 from compare-advisor. Qd2s on Jh Th Ad 4h.
  const state = createTableState('synthetic', 10, 20, 2000);
  for (const id of ['sb', 'bb']) addPlayerToTable(state, { id, name: id, chips: 2000, isBot: true });
  let seed = 821209589;
  const deal = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  assert.ok(startNewHand(state, deal, 1000).ok);
  const act = (type: 'raise' | 'call' | 'check', amount?: number) =>
    assert.ok(applyPlayerAction(state, state.currentTurnPlayerId!, { type, amount }).ok);
  act('raise', 80);
  act('call');
  act('check');
  act('raise', 80);
  act('call');
  act('check');

  let betPotFrac = .75;
  t.mock.method(globalThis, 'fetch', async () => {
    const content = JSON.stringify({ action: 'raise', betPotFrac, rangeAdjustments: { air: 1.2, strong: .9 } });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const input = { state, botId: 'sb', enableLlm: true, deepseekApiKey: 'unit', mode: 'balanced' as const };
  const local = (roll: number) => runLocal(localTask(state, 'sb', roll)).action;
  assert.deepEqual(local(.3), { type: 'raise', amount: 106 });
  const better = await chooseBotActionWithAiEnhancement({ ...input, rng: () => .3 });
  assert.equal(better.adviceStatus, 'accepted');
  assert.ok(better.rangeUpdated && better.localEvDeltaBB! > 0);
  assert.deepEqual(better.action, { type: 'raise', amount: 240 });

  betPotFrac = 1.25;
  assert.deepEqual(local(.6), better.action);
  const worse = await chooseBotActionWithAiEnhancement({ ...input, rng: () => .6 });
  assert.equal(worse.adviceStatus, 'guarded');
  assert.deepEqual(worse.action, better.action);
});

test('flop AI sees the priced legal tree, worker and replay agree, late advice cannot change the move', async t => {
  const table = makeFlop();
  const job = localTask(table, 'left', .5);
  const baseline = runLocal(job);
  const solved = baseline.strategy!.cfr!;
  assert.equal(solved.runouts, 49);
  assert.deepEqual(await runWorker(job, performance.now()+4300), baseline);
  const payloads: {
    tree: { horizon: string; runouts: number };
    options: { frequency: number; evBB: number }[];
  }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const payload = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    payloads.push(payload);
    const content = JSON.stringify({ action:'raise', betPotFrac:.67, rangeAdjustments:{ air:.85, pair:1.15 } });
    return Response.json({choices:[{message:{content}}]});
  });
  const input = { state:table, botId:'left', enableLlm:true, worker:true, deepseekApiKey:'unit', rng:()=>.5,
    mode:'balanced' as const };
  const result = await chooseBotActionWithAiEnhancement(input);
  assert.ok(result.rangeUpdated && legalAction(table,'left',result.action));
  const [payload] = payloads;
  assert.equal(payload.tree.horizon,'sampled showdown');
  assert.equal(payload.tree.runouts,49);
  assert.equal(payload.options.length, solved.actions.length);
  for (const [i,a] of solved.actions.entries()) {
    assert.equal(payload.options[i].frequency,a.frequency);
    assert.ok(Math.abs(payload.options[i].evBB-a.evChips/table.bigBlind)<.006);
  }
  assert.ok(!JSON.stringify(payload).includes('private-name'));
  const timed = await chooseBotActionWithAiEnhancement({...input, timeoutMs:0});
  assert.equal(timed.adviceStatus,'timeout');
  assert.deepEqual(timed.action,baseline.action);
  assert.equal(payloads.length,1);
  for (let i=0; i<5; i++) assert.ok(applyPlayerAction(table,table.currentTurnPlayerId!,{type:'check'}).ok);
  const report = generateHandReview({record:table.handHistory[0],heroId:'left'})!;
  const decision = report.streets.find(s=>s.street==='flop')!.heroDecisions[0];
  assert.deepEqual(decision.evidence.cfr,solved);
  const req = buildSpotAnalysisRequestPayload(report,decision);
  const server = await solveGtoSpotServer(req);
  assert.ok(server.ok);
  assert.equal(server.data.solverMeta.engineLabel,'翻牌局部 CFR+');
  assert.equal(server.data.solverMeta.runouts,49);
  assert.equal(server.data.heroActionEvBB,buildGtoSpotWorkbench({report,decision}).heroActionEvBB);
});

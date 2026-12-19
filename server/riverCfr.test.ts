import { chooseBotActionWithAiEnhancement } from './botAiAdvisor';
import { addPlayerToTable, applyPlayerAction, createTableState, startNewHand } from '../src/shared/pokerEngine';
import { solveFlop, solveRiver, solveTurn } from './riverCfr';
import assert from 'node:assert/strict';
import test from 'node:test';
import { solveGtoSpotServer } from './gtoSolver';
import { postflopStrategy } from './postflopStrategy';
import { opponentLines } from './opponentLines';
import type { Card, HandReplayAction } from '../src/shared/types';

const board: Card[] = [
  { rank: 12, suit: 'hearts' }, { rank: 9, suit: 'spades' }, { rank: 5, suit: 'clubs' },
  { rank: 2, suit: 'hearts' }, { rank: 10, suit: 'diamonds' },
];
const holeCards: Card[] = [{ rank: 12, suit: 'clubs' }, { rank: 8, suit: 'diamonds' }];
const base = { board, holeCards, pot: 300, toCall: 0, bigBlind: 10, raises: 0, heroIsPfa: true,
  stackBehind: 600, canRaise: true, activeOpponents: 1, inPosition: true };

test('river CFR+ computes legal incremental EVs and leaves unsupported spots out', () => {
  const check = postflopStrategy(base);
  const cfr = check.cfr!;
  assert.ok(cfr);
  assert.equal(cfr.actions.reduce((s, a) => s + a.frequency, 0), 100);
  assert.ok(cfr.actions.length >= 3);
  assert.ok(Math.abs(cfr.actions.find(a => a.key === 'check')!.evChips - check.equity * base.pot) < 1e-6);
  assert.ok(cfr.gapPctPot >= 0 && cfr.gapPctPot < 5);
  const facing = postflopStrategy({ ...base, toCall: 100, raises: 1 });
  const lookup = (key: string) => facing.cfr!.actions.find(a => a.key === key)!;
  assert.equal(lookup('fold').evChips, 0);
  assert.ok(Math.abs(lookup('call').evChips - (facing.equity * 400 - 100)) < 1e-6);
  assert.ok(lookup('raise').amount >= 200);
  assert.equal(postflopStrategy({ ...base, activeOpponents: 2 }).cfr, undefined);
  assert.equal(postflopStrategy({ ...base, canRaise: false, toCall: 300 }).cfr, undefined);
  const turn = postflopStrategy({ ...base, board: board.slice(0, 4) }).cfr!;
  assert.equal(turn.runouts, 48);
  assert.ok(turn.actions.every(a => a.evChips >= -600 && a.evChips <= 900));
  assert.equal(turn.actions.reduce((s,a) => s + a.frequency, 0), 100);
  assert.ok(cfr.iterations >= 192 && cfr.iterations <= 3072);
  assert.ok(postflopStrategy({ ...base, board: board.slice(0, 3) }).cfr);
  const capped = postflopStrategy({ ...base, stackBehind: 40 }).cfr!;
  assert.deepEqual(capped.actions.filter(a => a.key === 'raise').map(a => a.amount), [40]);
});

test('the actual action cannot alter the river tree or its EVs', async () => {
  const solve = async (heroActualAction: 'check' | 'raise', amount = 225) => {
    const res = await solveGtoSpotServer({
      handNumber: 1, decisionStep: 7, street: 'river', heroPosition: 'BTN', heroHoleCards: holeCards,
      communityCards: board, potBeforeChips: 300, toCallChips: 0, effectiveStackChips: 600,
      bigBlind: 10, heroActualAction, heroBetChips: heroActualAction === 'check' ? 0 : amount,
      heroActualLabel: heroActualAction, activeOpponents: 1, inPosition: true,
    });
    assert.ok(res.ok);
    return res.data;
  };
  const a = await solve('check');
  const b = await solve('raise');
  const outside = await solve('raise', 209);
  assert.equal(outside.actionOptions.find(a => a.isHeroAction)?.id, 'off-tree');
  assert.equal(outside.heroActionEvBB, null);
  assert.equal(outside.evLossBB, null);
  assert.equal(a.evBasis, 'cfr');
  assert.equal(a.source, 'cfr');
  assert.deepEqual(a.actionOptions.map(o => o.evBB), b.actionOptions.map(o => o.evBB));
  for (const x of [a, b]) {
    assert.equal(x.actionOptions.reduce((s, o) => s + o.gtoFreqPct, 0), 100);
    assert.ok(x.actionOptions.every(o => Number.isFinite(o.evBB)));
    assert.equal(x.heroActionEvBB, x.actionOptions.find(o => o.isHeroAction)?.evBB);
    assert.ok(Math.abs(x.evLossBB! - (x.bestActionEvBB! - x.heroActionEvBB!)) < 1e-6);
  }
});

test('range history records sizes and separates an all-in call from a raise', () => {
  const act = (playerId: string, actionType: string, amountAdded: number, potAfter: number,
    street: HandReplayAction['street'] = 'preflop'): HandReplayAction =>
    ({ playerId, actionType, amountAdded, potAfter, street, timestamp: 0, actionLabel: '', playerName: '' });
  const positions = new Map([['a','BTN'],['b','BB']]);
  const actions = [act('b','blind',20,20), act('a','raise',50,70), act('b','raise',180,250),
    act('a','call',150,400), act('b','bet',200,600,'flop'), act('a','call',200,800,'flop')];
  const { heroLine, opponentLines: lines } = opponentLines(positions, 'a', actions, 'turn', 20, 45);
  assert.deepEqual(heroLine?.preflop, ['open','call3']);
  assert.deepEqual(heroLine?.facingBB, [1, 10]);
  assert.equal(lines[0].flopSize, 0.5);
  assert.equal(lines[0].depthBB, 45);
  actions[3].actionType = 'allin';
  assert.deepEqual(opponentLines(positions, 'b', actions.slice(0, 4), 'flop', 20, 10).opponentLines[0].preflop,
    ['open','call3']);
});

test('alternating updates narrow the two best-response gap and keep blocker pricing independent of order', () => {
  const q = { ...base, inPosition: false, tightness: 0.24 };
  const first = solveRiver(q, 1)!;
  const solved = solveRiver(q, 64)!;
  assert.ok(solved.gapPctPot < first.gapPctPot / 5);
  assert.deepEqual(solveRiver({ ...q, holeCards: [...holeCards].reverse() }, 64), solved);
  for (const a of solved.actions) {
    assert.ok(a.evChips <= q.pot + q.stackBehind && a.evChips >= -q.stackBehind);
  }
});

test('AI rejects dominated and illegal actions, times out cleanly, and cannot inspect hidden cards', async t => {
  const table = createTableState('test', 5, 10, 1000);
  for (const id of ['sb', 'bb']) addPlayerToTable(table, { id, name: 'hidden-name-' + id, chips: 1000, isBot: true });
  startNewHand(table, () => 0.4, 1000);
  assert.ok(applyPlayerAction(table, 'sb', { type: 'raise', amount: 50 }).ok);
  assert.ok(applyPlayerAction(table, 'bb', { type: 'call' }).ok);
  for (let i = 0; i < 5; i++) assert.ok(applyPlayerAction(table, table.currentTurnPlayerId!, { type: 'check' }).ok);
  table.communityCards = board;
  table.players[0].holeCards = holeCards;
  const ask = () => chooseBotActionWithAiEnhancement({
    state: table, botId: 'sb', rng: () => 0.42, enableLlm: true, deepseekApiKey: 'test-key',
  });
  let reply = 'fold', payload = '';
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    payload = String(init.body);
    if (reply === 'timeout') throw new DOMException('Timed out', 'TimeoutError');
    return Response.json({ choices: [{ message: { content: JSON.stringify({ action: reply, betPotFrac: 1.25 }) } }] });
  });
  const rejected = await ask();
  assert.equal(rejected.adviceStatus, 'guarded');
  assert.ok(!payload.includes('hidden-name'));
  const publicInput = payload;
  table.players[1].holeCards = [{ rank: 14, suit: 'clubs' }, { rank: 14, suit: 'hearts' }];
  reply = 'timeout';
  const timed = await ask();
  assert.equal(timed.adviceStatus, 'timeout');
  assert.deepEqual(timed.action, rejected.action);
  assert.equal(payload, publicInput);
  reply = 'call';
  assert.equal((await ask()).adviceStatus, 'guarded');
  reply = 'raise';
  // Legal overbet, but worse by more than 1% of the pot in the local tree.
  const overbet = await ask();
  assert.equal(overbet.adviceStatus, 'guarded');
  assert.deepEqual(overbet.action, rejected.action);
  table.communityCards = ([10,11,12,13,14] as const).map(rank => ({ rank, suit: 'spades' }));
  assert.equal((await ask()).action.type, 'check');
  assert.equal(mock.mock.callCount(), 4);
});

test('turn uses the same public tree for different blockers and changes EV with a different range', () => {
  const spot = { ...base, board: board.slice(0,4), raises: 1, toCall: 100 };
  const baseTurn = postflopStrategy(spot);
  const tree = baseTurn.cfr!;
  assert.ok(tree.gapPctPot >= 0 && tree.gapPctPot < 6);
  assert.equal(tree.actions.find(a => a.key === 'fold')!.evChips, 0);
  const tighter = postflopStrategy({ ...spot, tilt: { strong: 1.25, air: 0.75 } });
  assert.ok(tighter.equity < baseTurn.equity);
  assert.notEqual(tighter.cfr!.actions[1].evChips, tree.actions[1].evChips);
  assert.deepEqual(postflopStrategy({...spot, holeCards:[...holeCards].reverse()}).cfr, tree);
  assert.equal(postflopStrategy({...spot, raises:2}).cfr, undefined);
  assert.equal(postflopStrategy({...spot, activeOpponents:2}).cfr, undefined);
});

test('all public rivers reproduce exhaustive turn equity for the actual blockers, including AI weights', async () => {
  const { estimatePostflopEquity } = await import('./gtoRanges');
  for (const tilt of [undefined, { draws: 1.16, strong: .9 }]) {
    const spot = { ...base, board: board.slice(0,4), tightness:.24, tilt };
    const tree = solveTurn(spot)!;
    const direct = estimatePostflopEquity({ ...spot, opponentCount: 1, villainTightness: .24 });
    assert.equal(tree.runouts,48);
    assert.ok(Math.abs(tree.equity! - direct) < 1e-9);
    assert.ok(tree.gapPctPot < 2);
    assert.ok(tree.iterations > 48);
  }
});

test('flop solves a legal betting tree and reuses public runouts across all hidden hands', () => {
  const q = { ...base, board:board.slice(0,3), tightness:.24, inPosition:false };
  const tree = solveFlop(q)!;
  const alt = solveFlop({ ...q, holeCards: board.slice(3) })!;
  assert.equal(tree.gapPctPot, alt.gapPctPot);
  assert.notEqual(tree.equity, alt.equity);
  assert.ok(tree.gapPctPot < 1);
  assert.deepEqual(tree, solveFlop({ ...q, holeCards: [...q.holeCards].reverse() }));
  assert.equal(tree.actions.reduce((s,a)=>s+a.frequency,0),100);
  assert.ok(tree.actions.every(a => Math.abs(a.evChips) <= q.stackBehind+q.pot));
  const facing = solveFlop({...q,toCall:100})!;
  assert.equal(facing.actions.find(a=>a.key==='fold')!.evChips,0);
  assert.ok(facing.actions.some(a=>a.key==='raise' && a.amount>=200));
  assert.equal(postflopStrategy({...q,activeOpponents:2}).cfr,undefined);
  assert.equal(postflopStrategy({...q,toCall:100, canRaise:false}).cfr,undefined);
});

test('flop realization adjustment vanishes at the all-in cap and respects position', () => {
  const q = { ...base, board:board.slice(0,3), tightness:.32, toCall:100 };
  const ev = (t: NonNullable<ReturnType<typeof solveFlop>>) => t.actions.find(a=>a.key==='call')!.evChips;
  const capped = solveFlop({...q,stackBehind:100})!;
  assert.ok(Math.abs(ev(capped) - (capped.equity! * 400 - 100)) < 1e-8);
  assert.ok(!capped.actions.some(a=>a.key==='raise'));
  const oop = solveFlop({...q,inPosition:false})!;
  const ip = solveFlop({...q,inPosition:true})!;
  assert.equal(ip.equity,oop.equity);
  assert.ok(ev(oop) < ev(ip) && ev(ip) < ev(capped));
});

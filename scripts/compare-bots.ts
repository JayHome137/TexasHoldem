import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chooseBotAction } from '../server/botAi';
import { addPlayerToTable, applyPlayerAction, createTableState, startNewHand } from '../src/shared/pokerEngine';

// The module must be a trusted, frozen bundle of botAi.ts from the previous build.
const [reference, countArg, offsetArg] = process.argv.slice(2);
assert.ok(reference, 'Pass the path to a trusted reference bot bundle and the number of paired deals');
const previous: typeof chooseBotAction = (await import(pathToFileURL(resolve(reference)).href)).chooseBotAction;
const count = Number(countArg ?? 1000);
const offset = Number(offsetArg ?? 0);
assert.ok(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(offset) && offset >= 0);

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const telemetry = () => ({
  decisions: 0, sumMs: 0, maxMs: 0, above5s: 0, above1s: 0, above500ms: 0,
  flops: 0, flopGap: 0, flopIterations: 0,
  flopBets: 0, flopCalls: 0, flopFolds: 0, flopChecks: 0,
  turns: 0, rivers: 0, turnGap: 0, riverGap: 0, turnIterations: 0, riverIterations: 0,
});
const currentStats = telemetry(), previousStats = telemetry();

function play(deal: number, newSeat: number) {
  const table = createTableState('paired', 10, 20, 2000);
  const seats = ['a', 'b'];
  for (const id of seats) {
    assert.ok(addPlayerToTable(table, { id, name: 'test0', chips: 2000, isBot: true }).ok);
  }
  const seed = Math.imul(deal + 1, 0x1b873593);
  const rolls = [random(seed ^ 0x52faf1), random(seed ^ 0x126fab)];
  assert.ok(startNewHand(table, random(seed), 1000).ok);
  while (table.currentTurnPlayerId) {
    const id = table.currentTurnPlayerId;
    const seat = seats.indexOf(id);
    const decide = seat === newSeat ? chooseBotAction : previous;
    const stats = seat === newSeat ? currentStats : previousStats;
    const start = performance.now();
    const move = decide(table, id, rolls[seat], undefined, s => {
      if (!s.cfr) return;
      assert.equal(s.cfr.actions.reduce((sum,a) => sum + a.frequency,0), 100);
      assert.ok(s.cfr.actions.every(a => a.frequency >= 0 && Number.isFinite(a.evChips)));
      if (table.phase === 'flop') {
        stats.flops++;
        stats.flopGap += s.cfr.gapPctPot;
        stats.flopIterations += s.cfr.iterations;
      } else if (table.phase === 'turn') {
        stats.turns++;
        stats.turnGap += s.cfr.gapPctPot;
        stats.turnIterations += s.cfr.iterations;
      } else {
        stats.rivers++;
        stats.riverGap += s.cfr.gapPctPot;
        stats.riverIterations += s.cfr.iterations;
      }
    });
    const ms = performance.now() - start;
    stats.decisions++;
    stats.sumMs += ms;
    stats.maxMs = Math.max(stats.maxMs,ms);
    if (ms > 5000) stats.above5s++;
    if (ms > 1000) stats.above1s++;
    if (ms > 500) stats.above500ms++;
    if (table.phase === 'flop') {
      if (move.type === 'raise') stats.flopBets++;
      else if (move.type === 'check') stats.flopChecks++;
      else if (move.type === 'call') stats.flopCalls++;
      else stats.flopFolds++;
    }
    assert.ok(applyPlayerAction(table, id, move).ok);
  }
  const hand = table.handHistory[0];
  assert.equal(hand.players.reduce((s, p) => s + p.netChange, 0), 0);
  return hand.players.find(p => p.id === seats[newSeat])!.netChange / 20;
}

// Each observation is the average profit in BB from two seat-swapped plays.
// Keep the paired second moment for the standard error, including zero pairs.
let sumBB = 0, sumSquares = 0, wins = 0, losses = 0;
for (let i = offset; i < offset + count; i++) {
  const change = (play(i, 0) + play(i, 1)) / 2;
  sumBB += change;
  sumSquares += change * change;
  if (change > 0) wins++;
  if (change < 0) losses++;
}
const mean = sumBB / count;
const se = Math.sqrt(Math.max(0, sumSquares / count - mean * mean) / (count - 1));
console.log(JSON.stringify({ currentStats, previousStats, count, sumBB, sumSquares, wins, losses, ties: count - wins - losses,
  bbPer100: 100 * mean, ci95: count > 1 ? [100 * (mean - 1.96 * se), 100 * (mean + 1.96 * se)] : null }));

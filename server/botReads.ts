import type { OpponentExploitRead, SessionOpponentProfiler } from './opponentProfiler';
import { modelConfig, requestBotJson, type BotModel } from './botModel';
import type { RangeTilt } from './gtoRanges';

export type PlayMode = 'gto' | 'balanced' | 'exploit' | 'practice';
export function playMode(raw = process.env.BOT_STRATEGY_MODE): PlayMode {
  return raw === 'gto' || raw === 'exploit' || raw === 'practice' ? raw : 'balanced';
}
export const rangeKeys = ['air', 'draws', 'pair', 'topPair', 'twoPair', 'sets', 'strong'] as const;
export const fields = 'rangeAdjustments maps air, draws (flush draws or missed flush draws), pair, topPair, twoPair, sets (incl trips), strong (straight+) to relative likelihoods 0.5..1.5. Use 1 for unknown.';

export function compactRead(read?: OpponentExploitRead) {
  if (!read) return null;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    hands: read.handsObserved, style: read.archetype, aggression: round(read.aggressionFactor),
    posterior: Object.fromEntries(Object.entries(read.posterior).map(([k,v]) => [k, round(v)])),
    evidence: Object.fromEntries(Object.entries(read.metricConfidence).map(([k,v]) => [k, round(v)])),
  };
}

export function checkedTilt(raw: unknown): RangeTilt | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const result: RangeTilt = {};
  for (const key of rangeKeys) {
    const x = (raw as Record<string, unknown>)[key];
    if (x == null) continue;
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0.5 || x > 1.5) return;
    result[key] = x;
  }
  return Object.keys(result).length ? result : undefined;
}

type Entry = { hands: number; expires: number; tilt?: RangeTilt; pending?: boolean };
const profiles = new WeakMap<SessionOpponentProfiler, Map<string,Entry>>();
export function forgetRead(profiler: SessionOpponentProfiler, id: string) {
  profiles.get(profiler)?.delete(id);
}
export function cachedRead(profiler: SessionOpponentProfiler, id: string, n: number) {
  const e = profiles.get(profiler)?.get(id);
  if (e && e.hands <= n && n - e.hands < 24 && e.expires > Date.now()) return e.tilt;
}

// Refresh out of band, once per twelve observed hands. No individual
// hand, name, account ID, chat, or hidden information goes into this call.
export async function refreshRead(profiler: SessionOpponentProfiler, id: string, config: BotModel) {
  const read = profiler.getOpponentRead(id);
  if (read.handsObserved < 12) return;
  let entries = profiles.get(profiler);
  if (!entries) profiles.set(profiler, entries = new Map());
  const old = entries.get(id);
  const delta = read.handsObserved - (old?.hands ?? 0);
  if (old && (old.pending || (delta >= 0 && delta < 12 && old.expires > Date.now()))) return;
  if (entries.size >= 12 && !entries.has(id)) entries.delete(entries.keys().next().value!);
  const entry: Entry = {
    hands: read.handsObserved,
    expires: Date.now() + 30 * 60_000,
    tilt: old?.tilt,
    pending: true,
  };
  entries.set(id, entry);
  try {
    const response = await requestBotJson(config, 'Estimate the postflop betting range of this poker opponent ' +
      'relative to a balanced prior. Respect low evidence. Return JSON only with rangeAdjustments. ' + fields,
      compactRead(read), 3300);
    if (response.ok) entry.tilt = checkedTilt(response.value.rangeAdjustments);
  } finally { entry.pending = false; }
}

export function scheduleProfile(profiler: SessionOpponentProfiler, id: string) {
  if (process.env.AI_BOT_ENHANCEMENT?.trim().toLowerCase() !== 'true' || playMode() === 'gto') return;
  const config = modelConfig();
  if (config) void refreshRead(profiler, id, config).catch(() => {});
}

// The model cannot set its own authority. The public line contributes a
// small fixed prior. Player-specific adjustments need observed opportunities.
export function combineReads(mode: PlayMode, read?: OpponentExploitRead, history?: RangeTilt, live?: RangeTilt) {
  if (mode === 'gto') return;
  const m = read?.metricConfidence;
  const support = m ? Math.min(1, (m.cbet + m.turnBarrel + m.foldToBet) / 3) : 0;
  const limit = mode === 'exploit' ? 0.30 : mode === 'practice' ? 0.23 : 0.16;
  const tilt: RangeTilt = {};
  let changed = false;
  for (const key of rangeKeys) {
    const prior = ((history?.[key] ?? 1) - 1) * support * 0.5;
    const local = ((live?.[key] ?? 1) - 1) * (0.18 + 0.45 * support);
    const adjustment = Math.min(limit, Math.max(-limit, (prior + local) * limit / 0.2));
    if (Math.abs(adjustment) > 0.0001) {
      tilt[key] = 1 + adjustment;
      changed = true;
    }
  }
  return changed ? tilt : undefined;
}

import { cardCode } from '../src/shared/cardNotation';
import type { PlayerAction, TableState } from '../src/shared/types';
import { getAvailableActions } from '../src/shared/pokerEngine';
import { resolveGtoPosition } from './botAi';
import { showdownGuarantee } from './postflopStrategy';
import { toCanonicalHandKey, type RangeTilt } from './gtoRanges';
import type { SessionOpponentProfiler } from './opponentProfiler';
import type { SessionBotPsychology } from './botPsychology';
import { modelConfig, requestBotJson, type BotModelSettings } from './botModel';
import { cachedRead, checkedTilt, combineReads, compactRead, fields, playMode, type PlayMode } from './botReads';
import { localTask, runLocal, type LocalResult } from './localDecision';
import { runWorker } from './decisionPool';

export interface BotAdvisorDecision {
  action: PlayerAction;
  source: 'gto-rnr' | 'gto-rnr+llm';
  llmRationale?: string;
  adviceStatus?: 'accepted' | 'guarded' | 'timeout' | 'error' | 'invalid';
  httpStatus?: number;
  rangeUpdated?: boolean;
  profileUsed?: boolean;
  localEvDeltaBB?: number;
  adjustedEquityPct?: number;
  frequencyDistancePct?: number;
  adjustedMaxEvBB?: number;
  emergency?: boolean;
}
export interface AdvisorRequest extends BotModelSettings {
  state: TableState;
  botId: string;
  profiler?: SessionOpponentProfiler;
  psychology?: SessionBotPsychology;
  rng?: () => number;
  enableLlm?: boolean;
  timeoutMs?: number;
  mode?: PlayMode;
  worker?: boolean;
  signal?: AbortSignal;
  deadline?: number;
  onLocal?: (action: PlayerAction) => void;
}

export function legalAction(state: TableState, id: string, action: PlayerAction) {
  const a = getAvailableActions(state, id);
  if (!a) return false;
  if (action.type === 'raise') return a.canRaise && Number.isInteger(action.amount)
    && action.amount! >= a.minRaiseTo && action.amount! <= a.maxRaiseTo;
  if (action.type === 'call') return a.canCall;
  if (action.type === 'check') return a.canCheck;
  return action.type === 'fold' && a.canFold && !a.canCheck;
}

export function emergencyAction(state: TableState, id: string): PlayerAction {
  const a = getAvailableActions(state, id);
  return { type: a?.canCheck ? 'check' : a?.canFold ? 'fold' : 'call' };
}

const SYSTEM = 'NLHE opponent range analyst. Return compact JSON only: ' +
  '{"rangeAdjustments":{"air":1,"draws":1,"pair":1,"topPair":1,"twoPair":1,"sets":1,"strong":1},' +
  '"action":"fold|check|call|raise","betPotFrac":0.75,"reason":"short Chinese"}. ' +
  fields + ' Infer the remaining opponent range from the public line. Account for blockers, position, ' +
  'effective stack and sample sizes. Select a legal action, no absolute chip amounts. ' +
  'Use betPotFrac from priced options when provided. Flop EV stops at showdown without future bets. Defer to local mix when evidence is weak.';

const isSame = (a: PlayerAction, b: PlayerAction) => a.type === b.type && a.amount === b.amount;

export async function chooseBotActionWithAiEnhancement(params: AdvisorRequest): Promise<BotAdvisorDecision> {
  const started = performance.now();
  const deadline = Math.min(started + 4350, params.deadline ?? Infinity);
  const { botId, profiler, psychology, signal } = params;
  const rawBot = params.state.players.find(p => p.id === botId);
  const mode = params.mode ?? rawBot?.botStrategyMode ?? playMode();
  const roll = (params.rng ?? Math.random)();
  const primaryOppId = (() => {
    for (let i = params.state.currentHandActions.length - 1; i >= 0; i--) {
      const a = params.state.currentHandActions[i];
      if (a.playerId !== botId && (a.actionType === 'raise' || a.actionType === 'allin' || a.actionType === 'call')) {
        const opp = params.state.players.find(p => p.id === a.playerId && p.inHand && !p.folded);
        if (opp) return opp.id;
      }
    }
    return params.state.players.find(p => p.id !== botId && p.inHand && !p.folded)?.id ?? null;
  })();
  const psychSnapshot =
    mode === 'gto'
      ? undefined
      : psychology?.getSnapshot(botId, rawBot?.botPersonality, primaryOppId, profiler);
  const task = localTask(
    params.state,
    botId,
    roll,
    mode === 'gto' ? undefined : profiler,
    psychSnapshot
  );
  task.training = mode === 'gto';
  const taskBot = task.state.players.find(p => p.id === botId);
  if (taskBot) taskBot.botStrategyMode = mode;
  const { state } = task;
  const solve = (tilt?: RangeTilt): Promise<LocalResult | undefined> => {
    const job = { ...task, tilt };
    if (deadline <= performance.now() || signal?.aborted) return Promise.resolve(undefined);
    return params.worker ? runWorker(job, deadline, signal) : Promise.resolve(runLocal(job));
  };
  const local = solve();
  local.then(value => { if (value) params.onLocal?.(value.action); }).catch(() => {});
  const enabled = mode !== 'gto' && (params.enableLlm ?? process.env.AI_BOT_ENHANCEMENT?.trim().toLowerCase() === 'true');
  const config = enabled ? modelConfig(params) : undefined;
  const bot = state.players.find(p => p.id === botId);
  const others = state.players.filter(p => p.inHand && !p.folded && p.id !== botId);
  const available = getAvailableActions(state, botId);
  const emergency: BotAdvisorDecision = { action: emergencyAction(state, botId), source: 'gto-rnr', emergency: true };
  if (!config || !bot || others.length !== 1 || !available?.canRaise || state.communityCards.length < 3 ||
    state.pot < state.bigBlind * 8 || showdownGuarantee(bot.holeCards, state.communityCards)) {
    const result = await local;
    return result ? { action: result.action, source: 'gto-rnr' } : emergency;
  }
  const opponent = others[0];
  const read = profiler?.getOpponentRead(opponent.id);
  const prior = read && profiler ? cachedRead(profiler, opponent.id, read.handsObserved) : undefined;
  const bb = state.bigBlind;
  const call = available.canCall ? available.callAmount : 0;
  const rounded = (x: number) => Math.round(x * 100) / 100;

  // Send the model a priced tree even on a cold worker. The network uses
  // only the remaining budget, leaving time for an independent re-solve.
  const base = await local;
  if (!base) return emergency;
  const fallback = (status?: BotAdvisorDecision['adviceStatus']): BotAdvisorDecision =>
    ({ action: base.action, source: 'gto-rnr', adviceStatus: status });
  const strategy = base.strategy;
  if (!strategy || (!strategy.cfr && strategy.mix.check === 100)) return fallback();
  if (signal?.aborted || deadline - performance.now() < 300) return fallback('timeout');
  const payload = {
    street: state.phase, mode, position: resolveGtoPosition(state, bot.seatIndex),
    hand: toCanonicalHandKey(bot.holeCards), hole: bot.holeCards.map(cardCode),
    board: state.communityCards.map(cardCode), potBB: rounded(state.pot / bb),
    toCallBB: rounded(call / bb), effectiveBB: rounded(Math.min(bot.chips, opponent.chips + call) / bb),
    potOddsPct: rounded(call * 100 / (state.pot + call)),
    legal: [available.canCheck ? 'check' : 'fold', ...(available.canCall ? ['call'] : []), 'raise'],
    publicLine: state.currentHandActions.slice(-28).map(a => [
      a.street, a.playerId === botId ? 'hero' : a.playerId === opponent.id ? 'villain' : 'other',
      a.actionType, rounded(a.amountAdded / bb), rounded(a.potAfter / bb),
    ]),
    opponentProfile: compactRead(read), cachedRange: prior,
    equityPct: strategy && rounded(strategy.equity * 100), localMix: strategy?.mix,
    tree: strategy?.cfr && {
      gapPctPot: rounded(strategy.cfr.gapPctPot), runouts: strategy.cfr.runouts,
      horizon: state.phase === 'flop' ? 'sampled showdown' : state.phase === 'turn'
        ? 'all rivers, grouped betting' : 'river',
    },
    options: strategy?.cfr?.actions.map(a => ({
      action: a.key, evBB: rounded(a.evChips / bb), frequency: a.frequency,
      betPotFrac: a.key === 'raise' ? rounded((a.amount - call) / (state.pot + call)) : undefined,
    })),
  };
  const timeout = Math.min(params.timeoutMs ?? 3300, 3500 - (performance.now() - started),
    deadline - performance.now() - 250);
  const advice = await requestBotJson(config, SYSTEM, payload, timeout, signal);
  if (signal?.aborted || performance.now() >= deadline) return fallback('timeout');
  if (!advice.ok) return { ...fallback(advice.status), httpStatus: advice.httpStatus };
  const raw = advice.value;
  const live = checkedTilt(raw.rangeAdjustments);
  if (raw.rangeAdjustments != null && !live) return fallback('invalid');
  const suggested = raw.action;
  const fraction = raw.betPotFrac ?? 0.75;
  if (suggested !== 'raise' && suggested !== 'check' && suggested !== 'call' && suggested !== 'fold') return fallback('invalid');
  if (suggested === 'raise' && (typeof fraction !== 'number' || !Number.isFinite(fraction) ||
    fraction < 0.25 || fraction > 1.5)) return fallback('guarded');
  if (suggested !== 'raise' && !legalAction(state, botId, { type: suggested })) return fallback('guarded');

  // Re-solve with the same action roll. Never trust amounts, probabilities
  // or EVs returned by an external model. Both trees must accept a change.
  const tilt = combineReads(mode, read, prior, live);
  const adjusted = tilt ? await solve(tilt) : base;
  if (!adjusted?.strategy || signal?.aborted || performance.now() >= deadline) return fallback('timeout');
  const localStrategy = strategy;
  const updated = adjusted.strategy;
  // Total variation measures strategy changes even when the same sampled
  // action was selected. The two solves use exactly the same legal sizes.
  const frequencyDistancePct = updated.cfr && localStrategy.cfr
    ? updated.cfr.actions.reduce((d, a, i) =>
      d + Math.abs(a.frequency - localStrategy.cfr!.actions[i].frequency), 0) / 2
    : (['raise','call','check','fold'] as const).reduce((d, key) =>
      d + Math.abs(updated.mix[key] - localStrategy.mix[key]), 0) / 2;
  const metadata = {
    rangeUpdated: !!tilt, profileUsed: !!prior, adjustedEquityPct: rounded(updated.equity * 100),
    frequencyDistancePct, adjustedMaxEvBB: updated.cfr ?
      rounded(Math.max(...updated.cfr.actions.map(a => a.evChips)) / bb) : undefined,
  };
  const reject = (): BotAdvisorDecision => ({ ...fallback('guarded'), ...metadata });
  const target = Math.round(state.currentBet + (state.pot + call) * (typeof fraction === 'number' ? fraction : 0.75));
  let candidate: PlayerAction = suggested === 'raise'
    ? { type: 'raise', amount: Math.max(available.minRaiseTo, Math.min(available.maxRaiseTo, target)) }
    : { type: suggested };
  let localEvDeltaBB: number | undefined;
  if (localStrategy.cfr && updated.cfr) {
    const options = updated.cfr.actions;
    const toLegalRaise = (amount: number) =>
      Math.max(available.minRaiseTo, Math.min(available.maxRaiseTo, bot.currentBet + amount));
    const distance = (amount: number) => Math.abs(toLegalRaise(amount) - target);
    const opt = options.filter(a => a.key === suggested).sort((a,b) => distance(a.amount) - distance(b.amount))[0];
    if (!opt) return reject();
    if (suggested === 'raise') candidate.amount = toLegalRaise(opt.amount);
    const price = (action: PlayerAction, set: typeof options) => {
      const exact = set.find(x => x.key === action.type && (x.key !== 'raise' || toLegalRaise(x.amount) === action.amount));
      if (exact || action.type !== 'raise' || typeof action.amount !== 'number') return exact;
      const raises = set.filter(x => x.key === 'raise');
      if (raises.length === 0) return undefined;
      return raises.sort((a, b) => Math.abs(toLegalRaise(a.amount) - action.amount!) - Math.abs(toLegalRaise(b.amount) - action.amount!))[0];
    };
    const orig = localStrategy.cfr.actions;
    const viable = (action: PlayerAction) => {
      const a = price(action, orig), b = price(action, options);
      const budget = localStrategy.pot * 0.01;
      return a && b && b.frequency > 0 &&
        a.evChips >= Math.max(...orig.map(o => o.evChips)) - budget &&
        b.evChips >= Math.max(...options.map(o => o.evChips)) - budget;
    };
    if (!viable(candidate)) return reject();
    // Only override the new mixed-strategy sample directly if the
    // recommendation improves it under both priors. Otherwise retain
    // the sampled adjustment, subject to both 1%-of-pot bounds.
    if (!isSame(candidate, adjusted.action)) {
      const improves = (set: typeof options) => {
        const source = price(base.action, set), target = price(candidate, set);
        return source && target && target.evChips > source.evChips + 1e-8;
      };
      if (!improves(options) || !improves(orig)) {
        if (isSame(base.action, adjusted.action) || !viable(adjusted.action)) return reject();
        candidate = adjusted.action;
      }
    }
    const before = price(base.action, orig), after = price(candidate, orig);
    if (before && after) localEvDeltaBB = (after.evChips - before.evChips) / bb;
  } else {
    // No complete EV comparison available. Require independent confirmation
    // by the local re-solve, and take its legal size instead of the model's.
    if (suggested !== adjusted.action.type || !updated.mix[suggested] ||
      (!isSame(base.action, adjusted.action) && !localStrategy.mix[suggested])) return reject();
    candidate = adjusted.action;
  }
  if (!legalAction(state, botId, candidate)) return reject();
  return { source: 'gto-rnr+llm', action: candidate, adviceStatus: 'accepted', ...metadata, localEvDeltaBB,
    llmRationale: typeof raw.reason === 'string' ? raw.reason.slice(0,120) : undefined };
}

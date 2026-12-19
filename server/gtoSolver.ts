import { preflopShowdown, PREFLOP_RUNOUTS } from './preflopShowdown';
import { parseOpponentLines } from './opponentLines';
import { cardCode } from '../src/shared/cardNotation';
import { postflopStrategy, gradePostflop } from './postflopStrategy';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Card, HandReviewReport, Rank, Suit } from '../src/shared/types';
import {
  analyzeHeroBlockers,
  buildGtoSpotWorkbench,
  computeBayesianPosterior,
  NODE_LOCK_PRESETS,
  type GtoActionKey,
  type GtoActionOption,
  type GtoEngineSource,
  type GtoEvGrade,
  type GtoNodeLockRequest,
  type GtoNodeLockResponse,
  type GtoSpotAnalysisRequest,
  type GtoSpotWorkbenchData,
  type NodeLockActionDiff,
  type NodeLockExploitResult,
  type NodeLockPresetId,
  type RangeMatrixCell,
  type RangeMatrixMix,
} from '../src/shared/gtoWorkbench';
import {
  computeMdf,
  encodeCardInt,
  getGtoPreflopMix,
  normalizeToGtoPosition,
  toCanonicalHandKey,
} from './gtoRanges';
import {
  aggregateConcreteStrategyTo169,
  bucketPotBB,
  bucketSpr,
  buildTexasSolverScript,
  canonicalizeSuitIsomorphism,
  LruSolverCache,
  normalizeMixTo100,
  type CanonicalIsomorphismResult,
} from './gtoIsomorphism';
import type { SessionOpponentProfiler } from './opponentProfiler';

export {
  aggregateConcreteStrategyTo169,
  bucketPotBB,
  bucketSpr,
  buildTexasSolverScript,
  canonicalizeSuitIsomorphism,
  LruSolverCache,
  type CanonicalIsomorphismResult,
};

const VALID_SUITS = new Set<Suit>(['spades', 'hearts', 'diamonds', 'clubs']);
const MAX_SOLVER_CONCURRENCY = Math.max(1, Math.floor(os.cpus().length / 2));
const SOLVER_TIMEOUT_MS = 4500;

export const sharedGtoSpotCache = new LruSolverCache<GtoSpotWorkbenchData>(512);

function isValidCard(c: unknown): c is Card {
  if (!c || typeof c !== 'object') return false;
  const candidate = c as { suit?: unknown; rank?: unknown };
  const rankNum = Number(candidate.rank);
  return (
    typeof candidate.suit === 'string' &&
    VALID_SUITS.has(candidate.suit as Suit) &&
    Number.isInteger(rankNum) &&
    rankNum >= 2 &&
    rankNum <= 14
  );
}

export function validateSpotRequest(
  raw: unknown
): { ok: true; req: GtoSpotAnalysisRequest } | { ok: false; code: 'INVALID_SPOT_STATE'; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, code: 'INVALID_SPOT_STATE', error: '请求体不能为空' };
  }
  const r = raw as Partial<GtoSpotAnalysisRequest>;
  const street = r.street;
  if (street !== 'preflop' && street !== 'flop' && street !== 'turn' && street !== 'river') {
    return { ok: false, code: 'INVALID_SPOT_STATE', error: 'street 必须为 preflop / flop / turn / river' };
  }

  const holeCards = Array.isArray(r.heroHoleCards) ? r.heroHoleCards : [];
  if (holeCards.length !== 0 && (holeCards.length !== 2 || !holeCards.every(isValidCard))) {
    return { ok: false, code: 'INVALID_SPOT_STATE', error: 'heroHoleCards 必须为空或 2 张合法底牌' };
  }

  const communityCards = Array.isArray(r.communityCards) ? r.communityCards : [];
  if (!communityCards.every(isValidCard)) {
    return { ok: false, code: 'INVALID_SPOT_STATE', error: 'communityCards 包含无效牌面' };
  }

  const visibleBoardCount =
    street === 'preflop' ? 0 : street === 'flop' ? 3 : street === 'turn' ? 4 : 5;
  if (street !== 'preflop' && communityCards.length < visibleBoardCount) {
    return {
      ok: false,
      code: 'INVALID_SPOT_STATE',
      error: `${street} 阶段至少需要 ${visibleBoardCount} 张公共牌`,
    };
  }

  const allCards = [...holeCards, ...communityCards.slice(0, visibleBoardCount)];
  const seen = new Set<number>();
  for (const c of allCards) {
    const id = encodeCardInt({ suit: c.suit, rank: Number(c.rank) as Rank });
    if (seen.has(id)) {
      return { ok: false, code: 'INVALID_SPOT_STATE', error: '底牌与公共牌存在重复牌面' };
    }
    seen.add(id);
  }

  const bigBlind = Math.max(1, Math.min(100_000, Number(r.bigBlind) || 20));
  const potBeforeChips = Math.max(bigBlind, Math.min(10_000_000, Number(r.potBeforeChips) || bigBlind * 1.5));
  const toCallChips = Math.max(0, Math.min(10_000_000, Number(r.toCallChips) || 0));
  const effectiveStackChips = Math.max(
    1,
    Math.min(10_000_000, Number(r.effectiveStackChips) || bigBlind * 100)
  );

  const action: GtoActionKey =
    r.heroActualAction === 'raise' ||
    r.heroActualAction === 'call' ||
    r.heroActualAction === 'check' ||
    r.heroActualAction === 'fold'
      ? r.heroActualAction
      : toCallChips > 0
        ? 'call'
        : 'check';

  return {
    ok: true,
    req: {
      roomId: typeof r.roomId === 'string' ? r.roomId.trim().slice(0, 32) : undefined,
      handNumber: Math.max(0, Math.floor(Number(r.handNumber) || 1)),
      decisionStep: Math.max(0, Math.floor(Number(r.decisionStep) || 0)),
      street,
      heroPosition: typeof r.heroPosition === 'string' && r.heroPosition.trim() ? r.heroPosition.trim().toUpperCase() : 'BTN',
      villainPosition: typeof r.villainPosition === 'string' ? r.villainPosition.trim().toUpperCase() : undefined,
      heroHoleCards: holeCards.map((c) => ({ suit: c.suit, rank: Number(c.rank) as Rank })),
      communityCards: communityCards.map((c) => ({ suit: c.suit, rank: Number(c.rank) as Rank })),
      potBeforeChips,
      toCallChips,
      effectiveStackChips,
      bigBlind,
      heroActualAction: action,
      heroActualLabel: typeof r.heroActualLabel === 'string' && r.heroActualLabel.trim() ? r.heroActualLabel.trim().slice(0, 32) : action,
      heroBetChips: typeof r.heroBetChips === 'number' && Number.isFinite(r.heroBetChips) ? Math.max(0, r.heroBetChips) : undefined,
      facingRaises: typeof r.facingRaises === 'number' && Number.isFinite(r.facingRaises) ? Math.max(0, Math.min(5, Math.floor(r.facingRaises))) : undefined,
      facingBetBB: typeof r.facingBetBB === 'number' && Number.isFinite(r.facingBetBB) ? Math.max(0, Math.min(500, r.facingBetBB)) : undefined,
      isHeadsUp: typeof r.isHeadsUp === 'boolean' ? r.isHeadsUp : undefined,
      canRaise: r.canRaise !== false && toCallChips < effectiveStackChips,
      coldFacingThreeBet: r.coldFacingThreeBet === true,
      activeOpponents: Math.max(1, Math.min(21, Math.floor(Number(r.activeOpponents) || 1))),
      inPosition: typeof r.inPosition === 'boolean' ? r.inPosition : undefined,
      isDonkSpot: r.isDonkSpot === true,
      checkedBeforeBet: r.checkedBeforeBet === true,
      heroLine: r.heroLine ? parseOpponentLines([r.heroLine], street)?.[0] : undefined,
      opponentLines: parseOpponentLines(r.opponentLines, street),
      priorBarrels: Math.max(0, Math.min(2, Math.floor(Number(r.priorBarrels) || 0))),
      heroIsPfa: typeof r.heroIsPfa === 'boolean' ? r.heroIsPfa : undefined,
      allowAsyncSolver: Boolean(r.allowAsyncSolver),
    },
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// ============================================================================
// Layer 3 Optional External CPU Solver Worker Pool (Zero Shell Injection)
// ============================================================================

let activeTexasSolverWorkers = 0;

async function tryRunTexasSolverBinary(params: {
  binaryPath: string;
  potBB: number;
  effectiveStackBB: number;
  canonicalBoard: Card[];
  geometricPct: number;
}): Promise<{ actions: string[]; strategy: Record<string, number[]>; solveTimeMs: number } | null> {
  if (activeTexasSolverWorkers >= MAX_SOLVER_CONCURRENCY) {
    return null;
  }
  try {
    await fs.access(params.binaryPath);
  } catch {
    return null;
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const tmpDir = path.join(os.tmpdir(), 'velvet-texassolver', jobId);
  const scriptPath = path.join(tmpDir, 'job.txt');
  const outputPath = path.join(tmpDir, 'result.json');
  const script = buildTexasSolverScript({
    potBB: params.potBB,
    effectiveStackBB: params.effectiveStackBB,
    canonicalBoard: params.canonicalBoard,
    geometricPct: params.geometricPct,
    outputPath,
  });
  if (!script) return null;

  activeTexasSolverWorkers += 1;
  const startedAt = Date.now();
  try {
    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(scriptPath, script, 'utf-8');

    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(params.binaryPath, ['-i', scriptPath], {
        shell: false,
        stdio: 'ignore',
      });
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve(false);
      }, SOLVER_TIMEOUT_MS);

      child.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    });

    if (!ok) return null;
    const rawJson = await fs.readFile(outputPath, 'utf-8');
    const parsed = JSON.parse(rawJson) as {
      actions?: string[];
      strategy?: { strategy?: Record<string, number[]> };
    };
    if (!Array.isArray(parsed.actions) || !parsed.strategy?.strategy) {
      return null;
    }
    return {
      actions: parsed.actions,
      strategy: parsed.strategy.strategy,
      solveTimeMs: Date.now() - startedAt,
    };
  } catch {
    return null;
  } finally {
    activeTexasSolverWorkers = Math.max(0, activeTexasSolverWorkers - 1);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ============================================================================
// Core Server-Side 3-Tier Spot Solver (POST /api/gto/spot-analysis)
// ============================================================================

function synthesizeReportFromSpotRequest(req: GtoSpotAnalysisRequest): HandReviewReport {
  const visibleBoardCount =
    req.street === 'preflop' ? 0 : req.street === 'flop' ? 3 : req.street === 'turn' ? 4 : 5;
  const visibleBoard = req.communityCards.slice(0, visibleBoardCount);
  const canonicalHand =
    req.heroHoleCards.length === 2 ? toCanonicalHandKey(req.heroHoleCards) : null;
  const facingBet = req.toCallChips > 0;
  const potOddsPct = facingBet
    ? round1((req.toCallChips / Math.max(1, req.potBeforeChips + req.toCallChips)) * 100)
    : 0;
  const mdfPct = facingBet
    ? Math.round(computeMdf(Math.max(1, req.potBeforeChips - req.toCallChips), req.toCallChips) * 100)
    : 100;
  const spr = round2(req.effectiveStackChips / Math.max(1, req.potBeforeChips));

  // Compute real server-side Monte Carlo equity or preflop blueprint mix
  let estimatedEquityPct: number | null = null;
  let preflopShare: number | undefined;
  let preflopMix: { raise: number; call: number; fold: number } | null = null;
  let recommendedAction: GtoActionKey = facingBet ? 'call' : 'check';
  let recommendedLabel = facingBet ? '跟注防守' : '过牌控池';

  const gtoPos = normalizeToGtoPosition(req.heroPosition);
  let strategy: ReturnType<typeof postflopStrategy> | undefined;
  const effectiveStackBB = req.effectiveStackChips / Math.max(1, req.bigBlind);
  const resolvedFacingRaises =
    req.facingRaises !== undefined
      ? req.facingRaises
      : req.toCallChips > req.bigBlind
        ? 1
        : 0;
  const resolvedFacingBetBB =
    req.facingBetBB ?? (req.toCallChips + req.bigBlind) / Math.max(1, req.bigBlind);
  const resolvedIsHeadsUp = Boolean(req.isHeadsUp);

  if (req.street === 'preflop' && req.heroHoleCards.length === 2) {
    if (req.canRaise === false && req.activeOpponents === 1 && facingBet) {
      preflopShare = preflopShowdown(req.heroHoleCards, req.opponentLines?.[0], resolvedFacingBetBB);
      if (preflopShare != null) estimatedEquityPct = round1(preflopShare * 100);
    }
    const mix = getGtoPreflopMix({
      holeCards: req.heroHoleCards,
      position: gtoPos,
      facingRaises: resolvedFacingRaises,
      facingBetBB: resolvedFacingBetBB,
      effectiveStackBB,
      isHeadsUp: resolvedIsHeadsUp,
      activeOpponents: req.activeOpponents,
      potOddsPct,
      canCheck: !facingBet,
      canRaise: req.canRaise,
      coldFacingThreeBet: req.coldFacingThreeBet,
    });
    preflopMix = {
      raise: Math.round(mix.raise * 100),
      call: Math.round(mix.call * 100),
      fold: Math.round(mix.fold * 100),
    };
    if (preflopShare != null) {
      recommendedAction = preflopShare * (req.potBeforeChips + req.toCallChips) >= req.toCallChips ? 'call' : 'fold';
      recommendedLabel = recommendedAction === 'call' ? '跟注防守' : '弃牌';
    } else if (mix.raise >= mix.call && mix.raise >= mix.fold && mix.raise > 0.2) {
      recommendedAction = 'raise';
      recommendedLabel = effectiveStackBB <= 15 ? 'Nash 短码全下' : resolvedFacingRaises === 0 ? '标准开池加注' : resolvedFacingRaises === 1 ? '3-Bet 反加' : '4-Bet 或更高加注';
    } else if (!facingBet) {
      recommendedAction = 'check';
      recommendedLabel = '大盲过牌看翻牌';
    } else if (mix.call >= mix.fold) {
      recommendedAction = 'call';
      recommendedLabel = '位置跟注防守';
    } else {
      recommendedAction = 'fold';
      recommendedLabel = '遵循范围纪律弃牌';
    }
  } else if (visibleBoard.length >= 3 && req.heroHoleCards.length === 2) {
    strategy = postflopStrategy({
      ...req, holeCards: req.heroHoleCards, board: visibleBoard, pot: req.potBeforeChips,
      toCall: req.toCallChips, raises: resolvedFacingRaises, heroIsPfa: !!req.heroIsPfa,
      stackBehind: req.effectiveStackChips,
    });
    estimatedEquityPct = round1(strategy.equity * 100);
    recommendedAction = strategy.recommendedAction;
    recommendedLabel = strategy.recommendedLabel;
  }

  return {
    handNumber: req.handNumber,
    timestamp: Date.now(),
    outcome: 'split',
    wonByFold: false,
    netChips: 0,
    netBB: 0,
    pot: req.potBeforeChips,
    smallBlind: Math.max(1, Math.floor(req.bigBlind / 2)),
    bigBlind: req.bigBlind,
    heroId: 'hero',
    heroName: 'Hero',
    heroPosition: req.heroPosition,
    heroHoleCards: req.heroHoleCards.length === 2 ? req.heroHoleCards : null,
    canonicalHand,
    heroFinalHandName: null,
    communityCards: visibleBoard,
    showdownOpponents: [],
    headline: 'GTO 服务端节点求解',
    overallSummary: '',
    streets: [
      {
        street: req.street,
        streetLabel:
          req.street === 'preflop'
            ? '翻牌前'
            : req.street === 'flop'
              ? '翻牌圈'
              : req.street === 'turn'
                ? '转牌圈'
                : '河牌圈',
        boardCards: visibleBoard,
        boardSummary: '',
        potStart: req.potBeforeChips,
        potEnd: req.potBeforeChips + (req.heroBetChips ?? req.toCallChips),
        events: [],
        heroDecisions: [
          {
            step: req.decisionStep,
            street: req.street,
            actualActionType: req.heroActualAction,
            actualActionLabel: req.heroActualLabel,
            recommendedAction,
            recommendedLabel,
            verdict: strategy
              ? gradePostflop(strategy, req.heroActualAction, (req.heroBetChips ?? 0) / req.potBeforeChips * 100, req.heroBetChips)
              : req.heroActualAction === recommendedAction ? 'optimal' : 'inaccuracy',
            verdictLabel: req.heroActualAction === recommendedAction ? '最优决策' : '存在偏离',
            evidence: {
              potBefore: req.potBeforeChips,
              toCall: req.toCallChips,
              potOddsPct,
              mdfPct,
              estimatedEquityPct,
              cfr: strategy?.cfr, actionChips: req.heroBetChips,
              showdownEquity: strategy?.equity ?? preflopShare,
              guaranteedSplit: strategy?.guarantee === 'split',
              preflopMix,
              postflopMix: strategy?.mix,
              betToPotPct:
                req.heroBetChips && req.potBeforeChips > 0
                  ? Math.round((req.heroBetChips / req.potBeforeChips) * 100)
                  : null,
              spr,
              facingRaises: resolvedFacingRaises,
              facingBetBB: round1(resolvedFacingBetBB),
              effectiveStackBB: round1(effectiveStackBB),
              isHeadsUp: resolvedIsHeadsUp,
              heroIsPfa: req.heroIsPfa,
              canRaise: req.canRaise,
              coldFacingThreeBet: req.coldFacingThreeBet,
              activeOpponents: req.activeOpponents,
              inPosition: req.inPosition,
              isDonkSpot: req.isDonkSpot,
              checkedBeforeBet: req.checkedBeforeBet,
              heroLine: req.heroLine,
              opponentLines: req.opponentLines,
              priorBarrels: req.priorBarrels,
            },
            analysis: '',
            suggestion: '',
          },
        ],
      },
    ],
    strengthsFound: [],
    lessonsLearned: [],
    teaching: {
      topic: 'GTO 均衡与范围几何',
      principle: '',
      formulaOrRule: '',
      nextHandDrill: '',
    },
  };
}

export async function solveGtoSpotServer(
  rawReq: unknown,
  options: {
    profiler?: SessionOpponentProfiler | null;
    texasSolverBin?: string;
    cache?: LruSolverCache<GtoSpotWorkbenchData>;
  } = {}
): Promise<
  | { ok: true; data: GtoSpotWorkbenchData }
  | { ok: false; code: 'INVALID_SPOT_STATE'; error: string }
> {
  const validated = validateSpotRequest(rawReq);
  if (!validated.ok) return validated;
  const req = validated.req;
  const startedAt = Date.now();
  const cache = options.cache ?? sharedGtoSpotCache;

  const visibleBoardCount =
    req.street === 'preflop' ? 0 : req.street === 'flop' ? 3 : req.street === 'turn' ? 4 : 5;
  const visibleBoard = req.communityCards.slice(0, visibleBoardCount);
  const iso = canonicalizeSuitIsomorphism(visibleBoard, req.heroHoleCards);
  const potBB = req.potBeforeChips / Math.max(1, req.bigBlind);
  const cacheKey = [
    'gto:v8', JSON.stringify(req.heroLine), JSON.stringify(req.opponentLines),
    req.canRaise === false ? 'locked' : 'open',
    req.coldFacingThreeBet, req.activeOpponents, req.inPosition, req.isDonkSpot,
    req.checkedBeforeBet, req.priorBarrels, req.heroIsPfa, req.facingBetBB, req.heroBetChips,
    req.potBeforeChips, req.toCallChips, req.effectiveStackChips, req.bigBlind,
    iso.canonicalHoleCards.map(encodeCardInt).join(','),
    req.street,
    iso.canonicalBoardKey,
    req.heroPosition,
    `r${req.facingRaises ?? (req.toCallChips > req.bigBlind ? 1 : 0)}`,
    req.isHeadsUp ? 'hu' : '6max',
    req.heroActualAction,
  ].join(':');

  // Cache equivalent strategies, but display the original suits and deal order.
  const presentation = {
    displayBoard: visibleBoard.map(cardCode).join('') || 'PREFLOP',
    blockers: analyzeHeroBlockers(req.heroHoleCards, visibleBoard, req.street),
  };
  const cached = cache.get(cacheKey);
  if (cached) {
    return {
      ok: true,
      data: {
        ...cached,
        ...presentation,
        handNumber: req.handNumber,
        decisionStep: req.decisionStep,
        heroActualLabel: req.heroActualLabel,
        solverMeta: {
          ...cached.solverMeta,
          cacheHit: true,
          solveTimeMs: Math.max(1, Date.now() - startedAt),
        },
      },
    };
  }

  // Canonicalize cards so suit-isomorphic spots produce identical deterministic outputs
  const canonicalReq: GtoSpotAnalysisRequest = {
    ...req,
    heroHoleCards: iso.canonicalHoleCards,
    communityCards: iso.canonicalBoard,
  };
  const syntheticReport = synthesizeReportFromSpotRequest(canonicalReq);
  const decision = syntheticReport.streets[0].heroDecisions[0];

  const baseData = buildGtoSpotWorkbench({
    report: syntheticReport,
    decision,
  });

  // Layer 1 (Preflop Blueprint) vs Layer 2 (Monte Carlo + Range/Nut Engine) vs Layer 3 (TexasSolver)
  let source: GtoEngineSource = req.street === 'preflop' ? 'blueprint' : 'heuristic';
  const headsUp = (req.activeOpponents ?? 1) === 1;
  const headsUpTurn = headsUp && req.street === 'turn';
  const headsUpRiver = headsUp && req.street === 'river';
  let engineLabel =
    req.street === 'preflop'
      ? 'Server Preflop Blueprint (6-Max/HU 169 Matrix)'
      : headsUpTurn ? 'Server Turn Range Enumeration'
      : headsUpRiver ? 'Server River Range Enumeration' : 'Server Monte Carlo + Range/Nut GTO Engine';
  const exploitabilityPctPot = null;
  let iterations: number | null = req.street === 'preflop' ? null : headsUpTurn ? 45540 : headsUpRiver ? 990 : 220;
  let finalMatrix = baseData.gtoMatrix;

  if (req.street === 'preflop' && decision.evidence.showdownEquity != null) {
    engineLabel = '翻前全下范围抽样';
    iterations = PREFLOP_RUNOUTS;
  }
  const cfr = decision.evidence.cfr;
  if (cfr) {
    source = 'cfr';
    engineLabel = baseData.solverMeta.engineLabel;
    iterations = cfr.iterations;
  }
  const binPath = (options.texasSolverBin ?? process.env.TEXASSOLVER_BIN ?? '').trim();
  if (!cfr && req.canRaise !== false && binPath && req.street !== 'preflop' && iso.canonicalBoard.length >= 3) {
    const tsResult = await tryRunTexasSolverBinary({
      binaryPath: binPath,
      potBB,
      effectiveStackBB: req.effectiveStackChips / Math.max(1, req.bigBlind),
      canonicalBoard: iso.canonicalBoard,
      geometricPct: baseData.geometry.geometricSizing.betPotPct,
    });
    if (tsResult) {
      source = 'texassolver';
      engineLabel = 'TexasSolver DCFR Worker';
      // This adapter returns strategy frequencies only.
      iterations = null;
      finalMatrix = aggregateConcreteStrategyTo169(
        baseData.gtoMatrix,
        tsResult.actions,
        tsResult.strategy
      );
    }
  }

  // A frequency-only response cannot supply a missing action EV.
  const heroCell = baseData.heroCanonicalHand
    ? finalMatrix.find((c) => c.hand === baseData.heroCanonicalHand) ?? null
    : null;
  let actionOptions: GtoActionOption[] = baseData.actionOptions;
  if (heroCell && !cfr) {
    const raiseOpts = baseData.actionOptions.filter((o) => o.key === 'raise');
    const prevRaiseTotal = raiseOpts.reduce((sum, o) => sum + o.gtoFreqPct, 0);
    const raiseTarget = heroCell.mix.raise;
    const raiseAlloc = new Map<string, number>();
    if (raiseOpts.length === 1) {
      raiseAlloc.set(raiseOpts[0].id ?? 'raise', raiseTarget);
    } else if (raiseOpts.length > 1) {
      const weights = raiseOpts.map((o) =>
        prevRaiseTotal > 0 ? o.gtoFreqPct / prevRaiseTotal : 1 / raiseOpts.length
      );
      const raw = weights.map((w) => w * raiseTarget);
      const floored = raw.map((v) => Math.floor(v));
      let rem = raiseTarget - floored.reduce((a, b) => a + b, 0);
      const order = raw
        .map((v, idx) => ({ idx, frac: v - floored[idx] }))
        .sort((a, b) => b.frac - a.frac);
      for (let i = 0; i < rem; i += 1) {
        floored[order[i % order.length].idx] += 1;
      }
      raiseOpts.forEach((o, idx) => {
        raiseAlloc.set(o.id ?? `raise-${idx}`, floored[idx]);
      });
    }

    actionOptions = baseData.actionOptions.map((opt, idx) => ({
      ...opt,
      gtoFreqPct:
        opt.key === 'raise'
          ? (raiseAlloc.get(opt.id ?? `raise-${idx}`) ?? heroCell.mix.raise)
          : heroCell.mix[opt.key],
    }));
  }

  const resultData: GtoSpotWorkbenchData = {
    ...baseData,
    ...presentation,
    source,
    solverMeta: {
      engineLabel,
      runouts: cfr?.runouts, buckets: cfr?.buckets,
      localGapPctPot: cfr?.gapPctPot,
      exploitabilityPctPot,
      iterations,
      solveTimeMs: Math.max(1, Date.now() - startedAt),
      cacheHit: false,
      canonicalBoardKey: iso.canonicalBoardKey,
    },
    actionOptions,
    gtoMatrix: finalMatrix,
  };

  cache.set(cacheKey, resultData);
  return { ok: true, data: resultData };
}

// ============================================================================
// Bayesian Dirichlet-Beta Node-Lock & RNR Safe Exploitation (POST /api/gto/node-lock)
// ============================================================================

export async function solveNodeLockServer(
  rawReq: unknown,
  options: {
    profiler?: SessionOpponentProfiler | null;
    texasSolverBin?: string;
  } = {}
): Promise<GtoNodeLockResponse & { statusCode?: number; code?: string }> {
  if (!rawReq || typeof rawReq !== 'object') {
    return { ok: false, statusCode: 400, code: 'INVALID_SPOT_STATE', error: '缺少 Node-Lock 参数' };
  }
  const req = rawReq as Partial<GtoNodeLockRequest>;
  const presetId: NodeLockPresetId =
    req.presetId && req.presetId in NODE_LOCK_PRESETS ? req.presetId : 'over_fold';
  const presetDef = NODE_LOCK_PRESETS[presetId];

  const spotRes = await solveGtoSpotServer(req.spotRequest, {
    profiler: options.profiler,
    texasSolverBin: options.texasSolverBin,
  });
  if (!spotRes.ok) {
    return {
      ok: false,
      statusCode: 400,
      code: spotRes.code,
      error: spotRes.error,
    };
  }

  const baseData = spotRes.data;
  const potBB = Math.max(
    1,
    (req.spotRequest?.potBeforeChips ?? 20) / Math.max(1, req.spotRequest?.bigBlind ?? 20)
  );

  // Optionally hydrate live room profiler observations if targetPlayerId is supplied
  let sampleHands = Math.max(1, Math.min(500, Math.floor(Number(req.sampleHands) || 12)));
  let observedDeviationPct = clamp(
    Number(req.observedDeviationPct ?? presetDef.defaultDeviationPct),
    0,
    50
  );
  let targetPlayerName =
    typeof req.targetPlayerName === 'string' && req.targetPlayerName.trim()
      ? req.targetPlayerName.trim().slice(0, 24)
      : '目标对手';

  if (req.targetPlayerId && options.profiler) {
    const liveRead = options.profiler.getOpponentRead(req.targetPlayerId);
    if (liveRead.handsObserved >= 2) {
      sampleHands = Math.max(sampleHands, liveRead.handsObserved);
      if (presetId === 'over_fold') {
        const liveFoldPct = Math.round(liveRead.foldToBetRate * 100);
        observedDeviationPct = clamp(
          Math.max(observedDeviationPct, liveFoldPct - presetDef.gtoBaselinePct),
          0,
          45
        );
      } else if (presetId === 'calling_station') {
        const liveCallPct = Math.round((1 - liveRead.foldToBetRate) * 100);
        observedDeviationPct = clamp(
          Math.max(observedDeviationPct, liveCallPct - presetDef.gtoBaselinePct),
          0,
          45
        );
      } else if (presetId === 'passive_limper') {
        const liveLimpPct = Math.round(liveRead.limpRate * 100);
        observedDeviationPct = clamp(
          Math.max(observedDeviationPct, liveLimpPct - presetDef.gtoBaselinePct),
          0,
          45
        );
      }
    }
  }

  const priorKappa = clamp(Math.floor(Number(req.priorStrengthKappa) || 16), 4, 60);
  // Restricted Nash Response safety coefficient λ ∈ [0.70, 1.0]: lower on tiny samples
  const defaultLambda = sampleHands < 10 ? 0.72 : sampleHands < 20 ? 0.84 : 0.92;
  const safetyLambda = clamp(Number(req.marginOfSafetyLambda) || defaultLambda, 0.5, 1.0);

  const observedPct = Math.round(clamp(presetDef.gtoBaselinePct + observedDeviationPct, 5, 95));
  const bayesian = computeBayesianPosterior(
    presetDef.gtoBaselinePct,
    observedPct,
    sampleHands,
    priorKappa
  );
  const rnrWeight = clamp(bayesian.confidenceWeight * safetyLambda, 0, 0.95);
  const intensity = clamp(observedDeviationPct / 28, 0, 1.0) * rnrWeight;

  // Apply Restricted Nash Response blend: σ_exploit = (1 - λw) * σ_GTO + λw * σ_BR(θ_post)
  const facingBet = (req.spotRequest?.toCallChips ?? 0) > 0;
  const canRaise = baseData.actionOptions.some(option => option.key === 'raise');
  const exploitMatrix: RangeMatrixCell[] = baseData.gtoMatrix.map((cell) => {
    if (!canRaise || !intensity) return { ...cell, deltaRaisePct: 0, deltaCallPct: 0, evGainBB: 0 };
    const gto = cell.mix;
    let br: RangeMatrixMix = { ...gto };

    if (presetId === 'over_fold') {
      // Expand bluffs & c-bets with blockers / playable hands; slightly tighten calls vs rare raises
      if (!facingBet) {
        br = {
          raise: Math.min(96, gto.raise + 34),
          call: 0,
          check: Math.max(4, gto.check - 34),
          fold: 0,
        };
      } else {
        br = {
          raise: Math.min(72, gto.raise + 22),
          call: Math.max(0, gto.call - 12),
          check: 0,
          fold: Math.max(0, gto.fold - 10),
        };
      }
    } else if (presetId === 'calling_station') {
      // Cut pure bluffs; expand thin value bets on top/medium hands
      const isStrongOrMed = cell.evBB >= potBB * 0.48 || cell.kind === 'pair';
      if (!facingBet) {
        br = isStrongOrMed
          ? { raise: Math.min(96, gto.raise + 26), call: 0, check: Math.max(4, gto.check - 26), fold: 0 }
          : { raise: Math.max(0, gto.raise - 32), call: 0, check: Math.min(100, gto.check + 32), fold: 0 };
      } else {
        br = isStrongOrMed
          ? { raise: Math.min(60, gto.raise + 14), call: gto.call, check: 0, fold: Math.max(0, gto.fold - 14) }
          : { raise: Math.max(0, gto.raise - 18), call: Math.max(0, gto.call - 10), check: 0, fold: Math.min(100, gto.fold + 28) };
      }
    } else if (presetId === 'over_bluff') {
      // Widen bluff-catch calls; slowplay monsters to let maniac barrel off
      const isMonster = cell.evBB >= potBB * 0.78;
      if (!facingBet) {
        br = isMonster
          ? { raise: Math.max(20, gto.raise - 30), call: 0, check: Math.min(80, gto.check + 30), fold: 0 }
          : { raise: Math.max(5, gto.raise - 16), call: 0, check: Math.min(95, gto.check + 16), fold: 0 };
      } else {
        br = {
          raise: Math.max(0, gto.raise - 8),
          call: Math.min(92, gto.call + 30),
          check: 0,
          fold: Math.max(0, gto.fold - 22),
        };
      }
    } else {
      // passive_limper: linear isolation value raises
      const isLinearValue = cell.evBB >= potBB * 0.42;
      br = isLinearValue
        ? {
            raise: Math.min(96, gto.raise + 30),
            call: Math.max(0, gto.call - 18),
            check: Math.max(0, gto.check - 12),
            fold: 0,
          }
        : {
            raise: Math.max(0, gto.raise - 10),
            call: gto.call,
            check: gto.check + (facingBet ? 0 : 10),
            fold: facingBet ? Math.min(100, gto.fold + 10) : 0,
          };
    }

    const blended = normalizeMixTo100({
      raise: gto.raise * (1 - intensity) + br.raise * intensity,
      call: gto.call * (1 - intensity) + br.call * intensity,
      check: gto.check * (1 - intensity) + br.check * intensity,
      fold: gto.fold * (1 - intensity) + br.fold * intensity,
    });

    const shiftMag =
      (Math.abs(blended.raise - gto.raise) + Math.abs(blended.call - gto.call)) / 100;
    const cellEvGainBB = round2(Math.max(0, shiftMag * potBB * 0.085 * rnrWeight));

    return {
      ...cell,
      mix: blended,
      evBB: round2(cell.evBB + cellEvGainBB),
      deltaRaisePct: blended.raise - gto.raise,
      deltaCallPct: blended.call - gto.call,
      evGainBB: cellEvGainBB,
    };
  });

  const heroBase = baseData.heroCanonicalHand
    ? baseData.gtoMatrix.find((c) => c.hand === baseData.heroCanonicalHand)
    : null;
  const heroExp = baseData.heroCanonicalHand
    ? exploitMatrix.find((c) => c.hand === baseData.heroCanonicalHand)
    : null;

  const legalKeys = [...new Set(baseData.actionOptions.map(option => option.key))];
  const labels: Record<GtoActionKey, string> = {
    raise: facingBet ? '加注' : '下注',
    call: '跟注',
    check: '过牌',
    fold: '弃牌',
  };

  const actionDiffs: NodeLockActionDiff[] = legalKeys.map((key) => {
    const gtoFreqPct = heroBase ? heroBase.mix[key] : Math.round(
      baseData.gtoMatrix.reduce((s, c) => s + c.mix[key], 0) / Math.max(1, baseData.gtoMatrix.length)
    );
    const exploitFreqPct = heroExp ? heroExp.mix[key] : Math.round(
      exploitMatrix.reduce((s, c) => s + c.mix[key], 0) / Math.max(1, exploitMatrix.length)
    );
    return {
      key,
      label: labels[key],
      gtoFreqPct,
      exploitFreqPct,
      deltaPct: exploitFreqPct - gtoFreqPct,
    };
  });

  const evGainBB = canRaise ? heroExp?.evGainBB ?? 0 : 0;
  const evGainPctPot = round1((evGainBB / Math.max(1, potBB)) * 100);

  const counterSummaries: Record<NodeLockPresetId, string> = {
    over_fold: `锁定「${targetPlayerName}」面对下注后验弃牌率 ${bayesian.posteriorPct}%（显著高于盈亏平衡点 α=${baseData.geometry.bluffAlphaPct}%），RNR 安全剥削建议扩张带阻断牌的持续下注与偷鸡频率。`,
    calling_station: `锁定「${targetPlayerName}」后验跟注率 ${bayesian.posteriorPct}%，纯空气诈唬失去弃牌率基础；RNR 剥削收缩空气偷鸡并将中强成牌推入更大尺度薄价值下注。`,
    over_bluff: `锁定「${targetPlayerName}」后验激进诈唬率 ${bayesian.posteriorPct}%，RNR 剥削扩大抓鸡跟注区间，并对顶层强牌增加慢打诱敌频率。`,
    passive_limper: `锁定「${targetPlayerName}」被动平跟率 ${bayesian.posteriorPct}%（范围封顶），RNR 剥削建议以线性强牌范围扩大位置隔离加注。`,
  };

  const exploit: NodeLockExploitResult = {
    presetId,
    presetLabel: presetDef.label,
    targetPlayerName,
    bayesianRead: {
      metricLabel: presetDef.metricLabel,
      gtoBaselinePct: presetDef.gtoBaselinePct,
      observedPct,
      posteriorPct: bayesian.posteriorPct,
      sampleHands,
      priorKappa,
      confidenceWeight: bayesian.confidenceWeight,
      shrinkageNote: `Dirichlet-Beta 先验 κ=${priorKappa} + RNR 安全边际 λ=${safetyLambda.toFixed(2)}：观测 ${observedPct}% 收缩至后验 ${bayesian.posteriorPct}%（净剥削权重 ${Math.round(rnrWeight * 100)}%）`,
    },
    evGainBB,
    evGainPctPot,
    actionDiffs,
    counterStrategySummary: canRaise ? counterSummaries[presetId] : baseData.geometry.recommendedStructure,
    marginOfSafetyWarning: `依据 Restricted Nash Response (λ=${safetyLambda.toFixed(2)})，保留 ${Math.round((1 - rnrWeight) * 100)}% GTO 均衡基准，防止小样本读牌误差导致被反剥削。`,
    exploitMatrix,
  };

  return {
    ok: true,
    source: baseData.source,
    exploit,
  };
}

// ============================================================================
// Session EV Leak Audit (POST /api/gto/session-audit)
// ============================================================================

export interface SessionEvAuditResult {
  ok: true;
  handsAudited: number;
  decisionsAudited: number;
  decisionsWithEv: number;
  totalEvLossBB: number;
  avgEvLossPerDecisionBB: number;
  gradeBreakdown: Record<GtoEvGrade, number>;
  streetEvLossBB: Record<'preflop' | 'flop' | 'turn' | 'river', number>;
  topLeaks: Array<{
    category: string;
    street: 'preflop' | 'flop' | 'turn' | 'river';
    evLossBB: number;
    occurrences: number;
    drill: string;
  }>;
}

export function auditSessionGtoLeaks(reports: HandReviewReport[]): SessionEvAuditResult {
  const gradeBreakdown: Record<GtoEvGrade, number> = {
    unavailable: 0,
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
  const streetEvLossBB: Record<'preflop' | 'flop' | 'turn' | 'river', number> = {
    preflop: 0,
    flop: 0,
    turn: 0,
    river: 0,
  };

  const leakBuckets = new Map<
    string,
    { category: string; street: 'preflop' | 'flop' | 'turn' | 'river'; evLossBB: number; occurrences: number; drill: string }
  >();

  let totalEvLossBB = 0;
  let decisionsAudited = 0;
  let decisionsWithEv = 0;

  for (const report of reports) {
    for (const st of report.streets) {
      for (const dec of st.heroDecisions) {
        const wb = buildGtoSpotWorkbench({ report, decision: dec });
        decisionsAudited += 1;
        gradeBreakdown[wb.evGrade] += 1;
        if (wb.evLossBB == null) continue;
        decisionsWithEv++;
        totalEvLossBB += wb.evLossBB;
        streetEvLossBB[wb.street] = round2(streetEvLossBB[wb.street] + wb.evLossBB);

        if (wb.evGrade === 'inaccuracy' || wb.evGrade === 'mistake' || wb.evGrade === 'blunder') {
          const isOverFold = wb.heroActualAction === 'fold' && wb.recommendedAction !== 'fold';
          const isOverCall = wb.heroActualAction === 'call' && wb.recommendedAction === 'fold';
          const isMissedValue = wb.heroActualAction === 'check' && wb.recommendedAction === 'raise';
          const category = isOverFold
            ? `${wb.streetLabel}弃牌决策待复核`
            : isOverCall
              ? `${wb.streetLabel}赔率不足勉强跟注`
              : isMissedValue
                ? `${wb.streetLabel}错失价值/持续下注`
                : `${wb.streetLabel}频率与尺度偏离`;
          const drill = isOverFold
            ? `核对底池赔率、位置和后续下注压力，评估对手该尺度下的价值与诈唬组合。`
            : isOverCall
              ? `跟注前先算底池赔率与对手极化范围，河牌缺乏阻断牌时果断止损。`
              : isMissedValue
                ? `拥有范围或坚果优势时按几何尺度 (${wb.geometry.geometricSizing.betPotPct}% 池) 主动构建底池。`
                : `对照 13×13 策略矩阵校准混合频率，控制无位置边缘牌激进度。`;
          const bucketKey = `${wb.street}:${category}`;
          const prev = leakBuckets.get(bucketKey);
          if (prev) {
            prev.evLossBB = round2(prev.evLossBB + wb.evLossBB);
            prev.occurrences += 1;
          } else {
            leakBuckets.set(bucketKey, {
              category,
              street: wb.street,
              evLossBB: round2(wb.evLossBB),
              occurrences: 1,
              drill,
            });
          }
        }
      }
    }
  }

  const topLeaks = Array.from(leakBuckets.values())
    .sort((a, b) => b.evLossBB - a.evLossBB)
    .slice(0, 5);

  return {
    ok: true,
    handsAudited: reports.length,
    decisionsAudited,
    decisionsWithEv,
    totalEvLossBB: round2(totalEvLossBB),
    avgEvLossPerDecisionBB:
      decisionsWithEv > 0 ? round2(totalEvLossBB / decisionsWithEv) : 0,
    gradeBreakdown,
    streetEvLossBB,
    topLeaks,
  };
}

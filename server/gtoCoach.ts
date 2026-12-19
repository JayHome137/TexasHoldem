import { postflopStrategy } from './postflopStrategy';
import type { Card, DecisionContext, Rank, Suit } from '../src/shared/types';
import {
  computeGeometricBetFraction,
  computeMdf,
  computeOptimalBluffRatio,
  encodeCardInt,
  getGtoPreflopMix,
  toCanonicalHandKey,
  type BlockerProfile,
  type BoardTexture,
  type GtoPosition,
  type PreflopActionMix,
} from './gtoRanges';
import type { ExploitPlan, OpponentExploitRead } from './opponentProfiler';

const VALID_SUITS = new Set<Suit>(['spades', 'hearts', 'diamonds', 'clubs']);
const VALID_POSITIONS = new Set<GtoPosition>(['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']);

export interface GtoCoachRequest extends DecisionContext {
  heroIsPfa?: boolean;
  holeCards: Card[];
  communityCards?: Card[];
  position?: GtoPosition;
  pot?: number;
  toCall?: number;
  effectiveStack?: number;
  bigBlind?: number;
  opponents?: number;
  facingRaises?: number;
  roomId?: string;
  opponentId?: string;
  opponentRead?: OpponentExploitRead | null;
  exploitPlan?: ExploitPlan | null;
  useLlm?: boolean;
}

export interface GtoCoachReport {
  ok: true;
  street: 'preflop' | 'flop' | 'turn' | 'river';
  canonicalHand: string;
  position: GtoPosition;
  effectiveStackBB: number;
  potOdds: number;
  mdf: number;
  optimalBluffRatio: number;
  geometricBetFraction: number;
  preflopMix: PreflopActionMix | null;
  equity: number | null;
  boardTexture: BoardTexture | null;
  blockers: BlockerProfile | null;
  recommendedAction: 'raise' | 'call' | 'check' | 'fold';
  recommendedSizeBB: number | null;
  rationale: string;
  exploitativeAdjustment?: string | null;
  llmCoachAdvice?: string | null;
}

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

/**
 * Stateless GTO Spot Evaluator powering POST /api/gto/evaluate.
 * Computes exact preflop 6-max/Nash frequencies or postflop Monte Carlo equity + MDF + blockers + geometric sizing.
 */
export function evaluateGtoSpot(
  raw: GtoCoachRequest
): GtoCoachReport | { ok: false; error: string } {
  if (!Array.isArray(raw.holeCards) || raw.holeCards.length !== 2 || !raw.holeCards.every(isValidCard)) {
    return { ok: false, error: '请提供 2 张有效的底牌 (holeCards)' };
  }
  const board = Array.isArray(raw.communityCards) ? raw.communityCards : [];
  if (board.length !== 0 && (board.length < 3 || board.length > 5)) {
    return { ok: false, error: '公共牌数量必须为 0、3、4 或 5 张' };
  }
  if (!board.every(isValidCard)) {
    return { ok: false, error: '存在无效的公共牌格式' };
  }

  const allCards: Card[] = [...raw.holeCards, ...board].map((c) => ({
    suit: c.suit,
    rank: Number(c.rank) as Rank,
  }));
  const seen = new Set<number>();
  for (const card of allCards) {
    const id = encodeCardInt(card);
    if (seen.has(id)) {
      return { ok: false, error: '底牌与公共牌中存在重复牌面' };
    }
    seen.add(id);
  }

  const holeCards = allCards.slice(0, 2);
  const communityCards = allCards.slice(2);
  const position: GtoPosition =
    raw.position && VALID_POSITIONS.has(raw.position) ? raw.position : 'BTN';
  const bigBlind = Math.max(1, Math.min(100_000, Number(raw.bigBlind) || 20));
  const pot = Math.max(bigBlind, Math.min(10_000_000, Number(raw.pot) || bigBlind * 1.5));
  const toCall = Math.max(0, Math.min(10_000_000, Number(raw.toCall) || 0));
  const effectiveStack = Math.max(
    bigBlind,
    Math.min(10_000_000, Number(raw.effectiveStack) || bigBlind * 100)
  );
  const opponents = Math.max(1, Math.min(5, Math.floor(Number(raw.opponents) || 1)));
  const facingRaises = Math.max(0, Math.min(5, Math.floor(Number(raw.facingRaises) || (toCall > bigBlind ? 1 : 0))));

  const canonicalHand = toCanonicalHandKey(holeCards);
  const effectiveStackBB = Number((effectiveStack / bigBlind).toFixed(1));
  const potBeforeBet = Math.max(1, pot - toCall);
  const potOdds = toCall > 0 ? Number((toCall / (pot + toCall)).toFixed(4)) : 0;
  const mdf = Number(computeMdf(potBeforeBet, toCall).toFixed(4));
  const optimalBluffRatio = Number(
    computeOptimalBluffRatio(toCall > 0 ? toCall : pot * 0.66, potBeforeBet).toFixed(4)
  );

  // --- Preflop Evaluation ---
  if (communityCards.length === 0) {
    const mix = getGtoPreflopMix({
      holeCards,
      position,
      facingRaises,
      facingBetBB: (toCall + bigBlind) / bigBlind,
      effectiveStackBB,
      isHeadsUp: opponents === 1,
      activeOpponents: opponents,
      potOddsPct: Number((potOdds * 100).toFixed(1)),
      canCheck: toCall === 0,
      coldFacingThreeBet: raw.coldFacingThreeBet === true,
      canRaise: raw.canRaise !== false && toCall < effectiveStack,
    });

    let recommendedAction: 'raise' | 'call' | 'check' | 'fold' = 'fold';
    let recommendedSizeBB: number | null = null;
    if (mix.raise >= mix.call && mix.raise >= mix.fold && mix.raise > 0) {
      recommendedAction = 'raise';
      recommendedSizeBB =
        effectiveStackBB <= 15
          ? effectiveStackBB
          : facingRaises === 0
            ? position === 'SB'
              ? 3
              : 2.5
            : Number((((toCall + bigBlind) / bigBlind) * (position === 'SB' || position === 'BB' ? 3.5 : 3)).toFixed(1));
    } else if (toCall === 0) {
      recommendedAction = 'check';
    } else if (mix.call >= mix.fold && mix.call > 0) {
      recommendedAction = 'call';
    }

    const rationale =
      effectiveStackBB <= 15
        ? `短码 ${effectiveStackBB}BB 参考范围，${position} 持 ${canonicalHand}，全下频率 ${Math.round(mix.raise * 100)}%，跟注 ${Math.round(mix.call * 100)}%。`
        : `${position} 位持 ${canonicalHand}（面对 ${facingRaises} 次加注）：GTO 混合策略 加注 ${Math.round(mix.raise * 100)}% / 跟注 ${Math.round(mix.call * 100)}% / 弃牌 ${Math.round(mix.fold * 100)}%。`;

    return {
      ok: true,
      street: 'preflop',
      canonicalHand,
      position,
      effectiveStackBB,
      potOdds,
      mdf,
      optimalBluffRatio,
      geometricBetFraction: Number(computeGeometricBetFraction(pot, effectiveStack, 3).toFixed(3)),
      preflopMix: mix,
      equity: null,
      boardTexture: null,
      blockers: null,
      recommendedAction,
      recommendedSizeBB,
      rationale,
    };
  }

  // --- Postflop Evaluation ---
  const street =
    communityCards.length === 3 ? 'flop' : communityCards.length === 4 ? 'turn' : 'river';
  const streetsRemaining = street === 'flop' ? 3 : street === 'turn' ? 2 : 1;
  const strategy = postflopStrategy({
    holeCards, board: communityCards, bigBlind, pot, toCall, raises: facingRaises,
    heroIsPfa: raw.heroIsPfa === true, activeOpponents: opponents, stackBehind: effectiveStack,
    canRaise: raw.canRaise !== false, checkedBeforeBet: raw.checkedBeforeBet === true,
    inPosition: raw.inPosition ?? position === 'BTN', isDonkSpot: raw.isDonkSpot === true,
    priorBarrels: Math.max(0, Math.min(2, Math.floor(Number(raw.priorBarrels) || 0))),
  });
  const { recommendedAction, texture: boardTexture, blockers } = strategy;
  const equity = Number(strategy.equity.toFixed(4));
  const geometricBetFraction = Number(
    computeGeometricBetFraction(pot, effectiveStack, streetsRemaining).toFixed(3)
  );
  const cfrBet = strategy.cfr?.actions.filter(a => a.key === 'raise')
    .sort((a,b) => b.frequency - a.frequency)[0];
  const target = cfrBet?.amount ?? toCall + (pot + toCall) * strategy.betPct / 100;
  const recommendedSizeBB = recommendedAction === 'raise'
    ? Number((Math.min(effectiveStack, target) / bigBlind).toFixed(1)) : null;
  const rationale = strategy.analysis + strategy.suggestion;

  return {
    ok: true,
    street,
    canonicalHand,
    position,
    effectiveStackBB,
    potOdds,
    mdf,
    optimalBluffRatio,
    geometricBetFraction,
    preflopMix: null,
    equity,
    boardTexture,
    blockers,
    recommendedAction,
    recommendedSizeBB,
    rationale,
  };
}

/**
 * Optionally enriches a deterministic GTO math report with concise Chinese coaching commentary
 * using DeepSeek (OpenAI-compatible Chat Completions API) when DEEPSEEK_API_KEY is configured.
 */
export async function evaluateGtoSpotWithCoach(
  raw: GtoCoachRequest
): Promise<GtoCoachReport | { ok: false; error: string }> {
  const base = evaluateGtoSpot(raw);
  if (!base.ok) {
    return base;
  }

  const oppRead = raw.opponentRead ?? null;
  const exploitPlan = raw.exploitPlan ?? null;
  const exploitativeAdjustment =
    oppRead && oppRead.handsObserved >= 2 && exploitPlan
      ? `对手画像「${oppRead.label}」（观测 ${oppRead.handsObserved} 手，RNR 权重 ${Math.round(exploitPlan.rnrWeight * 100)}%）：${exploitPlan.counterSummary}`
      : null;

  const enrichedBase: GtoCoachReport = {
    ...base,
    exploitativeAdjustment,
  };

  if (!raw.useLlm) {
    return enrichedBase;
  }

  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) {
    return { ...enrichedBase, llmCoachAdvice: null };
  }

  const baseUrl = (process.env.DEEPSEEK_BASE_URL?.trim() || 'https://api.deepseek.com').replace(
    /\/+$/,
    ''
  );
  const model = process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-chat';

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: 260,
        messages: [
          {
            role: 'system',
            content:
              '你是专业无限注德州扑克 GTO 与剥削策略教练。请基于给定的局面与估算（手牌、位置、胜率、底池赔率、阻断牌、建议动作，以及可选的贝叶斯对手画像与 RNR 剥削建议），用 2-3 句简明中文给出实战思路与注意事项，不要编造数据。',
          },
          {
            role: 'user',
            content: JSON.stringify({
              street: base.street,
              hand: base.canonicalHand,
              position: base.position,
              effectiveStackBB: base.effectiveStackBB,
              potOdds: base.potOdds,
              equity: base.equity,
              preflopMix: base.preflopMix,
              blockers: base.blockers,
              recommendedAction: base.recommendedAction,
              recommendedSizeBB: base.recommendedSizeBB,
              rationale: base.rationale,
              opponentProfile: oppRead
                ? {
                    archetype: oppRead.label,
                    handsObserved: oppRead.handsObserved,
                    posteriorVpip: oppRead.posterior.vpipPosterior,
                    posteriorFoldToBet: oppRead.posterior.foldToBetPosterior,
                    leaks: oppRead.leakTags,
                    rnrPlan: exploitPlan?.counterSummary ?? null,
                  }
                : null,
            }),
          },
        ],
      }),
    });

    if (!res.ok) {
      return { ...enrichedBase, llmCoachAdvice: null };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const advice = data.choices?.[0]?.message?.content?.trim() || null;
    return { ...enrichedBase, llmCoachAdvice: advice };
  } catch {
    return { ...enrichedBase, llmCoachAdvice: null };
  }
}

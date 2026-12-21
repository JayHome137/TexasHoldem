import type { BotPersonalityName, PlayerAction, TableState } from '../src/shared/types';
import type { SessionOpponentProfiler } from './opponentProfiler';

export interface BotPsychSnapshot {
  adaptationIQ: number;
  confidence: number; // [-1 .. +1]
  tilt: number; // [0 .. 1]
  pairwiseBeef: number; // [0 .. 1] toward primary opponent
  selfImageTightenForValue: boolean; // Level-2 meta-game
}

export const NEUTRAL_BOT_PSYCH: BotPsychSnapshot = {
  adaptationIQ: 0.78,
  confidence: 0,
  tilt: 0,
  pairwiseBeef: 0,
  selfImageTightenForValue: false,
};

const PERSONALITY_ADAPTATION_IQ: Record<BotPersonalityName, number> = {
  gto_pro: 0.95,
  tag: 0.85,
  lag: 0.85,
  balanced: 0.78,
  trapper: 0.72,
  hero_caller: 0.68,
  nit: 0.45,
  maniac: 0.18,
  calling_station: 0.16,
};

export function getPersonalityAdaptationIQ(personality?: BotPersonalityName | null): number {
  if (!personality) return 0.78;
  return PERSONALITY_ADAPTATION_IQ[personality] ?? 0.78;
}

interface BotEmotionState {
  confidence: number;
  tilt: number;
  /** Map from opponentId -> beef intensity [0..1] */
  beef: Map<string, number>;
}

/**
 * Room-scoped human-like bot psychology engine (disabled in pure GTO training mode):
 * - Bounded-rationality `adaptationIQ` (eliminates "hive-mind fish")
 * - Pairwise table beef memory (personal encounters outweigh passive observation)
 * - Short-horizon emotional momentum (`confidence` & `tilt`, decays naturally each hand)
 * - Level-2 self-image awareness (high-IQ bots tighten bluffs into thick value after getting caught bluffing)
 * - Recent dramatic table events for memory-linked table chat
 */
export class SessionBotPsychology {
  private readonly states = new Map<string, BotEmotionState>();
  private readonly recentEvents: string[] = [];

  private ensureState(botId: string): BotEmotionState {
    let st = this.states.get(botId);
    if (!st) {
      st = { confidence: 0, tilt: 0, beef: new Map() };
      this.states.set(botId, st);
    }
    return st;
  }

  public observeHandEnd(stateAfter: TableState): void {
    const bb = Math.max(1, stateAfter.bigBlind);
    const winners = stateAfter.winners;
    const winnerIds = new Set(winners.map((w) => w.playerId));
    const showdown =
      stateAfter.players.filter((p) => p.inHand && !p.folded).length >= 2 &&
      stateAfter.communityCards.length >= 5;

    // Natural per-hand decay across all tracked bots
    for (const st of this.states.values()) {
      st.confidence *= 0.84;
      if (Math.abs(st.confidence) < 0.03) st.confidence = 0;
      st.tilt *= 0.82;
      if (st.tilt < 0.03) st.tilt = 0;
      for (const [oppId, val] of st.beef.entries()) {
        const next = val * 0.84;
        if (next < 0.04) st.beef.delete(oppId);
        else st.beef.set(oppId, next);
      }
    }

    for (const p of stateAfter.players) {
      if (!p.inHand || !p.isBot) continue;
      const st = this.ensureState(p.id);
      const invested = p.totalContributed + (p.anteContributed ?? 0);
      const wonInfo = winners.find((w) => w.playerId === p.id);
      const wonAmt = wonInfo?.amount ?? 0;
      const netBB = (wonAmt - invested) / bb;

      if (netBB >= 25) {
        st.confidence = Math.min(1, st.confidence + Math.min(0.45, netBB / 85));
        st.tilt *= 0.6;
      } else if (netBB <= -25) {
        const badBeatFactor = showdown && !p.folded ? 1.25 : 0.85;
        st.tilt = Math.min(1, st.tilt + Math.min(0.45, (Math.abs(netBB) / 90) * badBeatFactor));
        st.confidence = Math.max(-1, st.confidence - Math.min(0.35, Math.abs(netBB) / 110));

        // Record pairwise beef against the winner(s) who took a big pot from this bot
        for (const w of winners) {
          if (w.playerId === p.id) continue;
          const prevBeef = st.beef.get(w.playerId) ?? 0;
          const bump = Math.min(0.45, Math.abs(netBB) / 85);
          st.beef.set(w.playerId, Math.min(1, prevBeef + bump));
        }

        if (showdown && Math.abs(netBB) >= 40 && winners[0]) {
          this.pushEvent(
            `第 ${stateAfter.handNumber} 局：${winners[0].playerName} 在 ${Math.round(stateAfter.pot / bb)}BB 大底池击败 ${p.name}（${winners[0].handName}）`
          );
        }
      }

      // Detect human bluff-catching a bot or big showdown win for chat memory
      if (showdown && !winnerIds.has(p.id) && winners.length === 1 && !p.folded && stateAfter.pot >= bb * 20) {
        const w = winners[0];
        if (!stateAfter.players.find((pl) => pl.id === w.playerId)?.isBot) {
          this.pushEvent(`第 ${stateAfter.handNumber} 局：${w.playerName} 摊牌拿下 ${Math.round(stateAfter.pot / bb)}BB 底池`);
        }
      }
    }
  }

  private pushEvent(note: string): void {
    this.recentEvents.unshift(note);
    if (this.recentEvents.length > 6) {
      this.recentEvents.length = 6;
    }
  }

  public getRecentEvents(): string[] {
    return this.recentEvents.slice();
  }

  public getSnapshot(
    botId: string,
    personality: BotPersonalityName | undefined,
    primaryOpponentId: string | null,
    profiler?: Pick<SessionOpponentProfiler, 'getOpponentRead'>
  ): BotPsychSnapshot {
    const adaptationIQ = getPersonalityAdaptationIQ(personality);
    const st = this.states.get(botId);
    const confidence = st ? Number(st.confidence.toFixed(3)) : 0;
    const tilt = st ? Number(st.tilt.toFixed(3)) : 0;
    const pairwiseBeef =
      st && primaryOpponentId ? Number((st.beef.get(primaryOpponentId) ?? 0).toFixed(3)) : 0;

    let selfImageTightenForValue = false;
    if (adaptationIQ >= 0.72 && profiler) {
      const selfRead = profiler.getOpponentRead(botId);
      if (
        selfRead.handsObserved >= 10 &&
        (selfRead.archetype === 'maniac_bluffer' ||
          selfRead.bluffCaughtRate >= 0.42 ||
          (selfRead.vpipRate >= 0.44 && selfRead.aggressionFactor >= 2.1))
      ) {
        selfImageTightenForValue = true;
      }
    }

    return {
      adaptationIQ,
      confidence,
      tilt,
      pairwiseBeef,
      selfImageTightenForValue,
    };
  }

  public resetBot(botId: string): void {
    this.states.delete(botId);
    for (const st of this.states.values()) {
      st.beef.delete(botId);
    }
  }

  public clearAll(): void {
    this.states.clear();
    this.recentEvents.length = 0;
  }
}

/**
 * Computes human-paced decision think time in milliseconds based on spot complexity,
 * with anti-tell variance so players cannot deduce hand strength from speed alone.
 */
export function computeHumanThinkDelayMs(params: {
  state: TableState;
  botId: string;
  action: PlayerAction;
  budgetMs: number;
  rng: () => number;
}): number {
  const { state, botId, action, budgetMs, rng } = params;
  const bot = state.players.find((p) => p.id === botId);
  const bb = Math.max(1, state.bigBlind);
  const toCall = bot ? Math.max(0, state.currentBet - bot.currentBet) : 0;
  const potBefore = Math.max(bb, state.pot - toCall);
  const betToPot = toCall / potBefore;

  let minMs = 700;
  let maxMs = 1450;

  if (state.phase === 'preflop') {
    if (action.type === 'fold' && state.currentBet <= bb * 3.5) {
      // Quick preflop fold with marginal/trash hands (occasional brief pause for anti-tell)
      minMs = 380;
      maxMs = rng() < 0.14 ? 1100 : 760;
    } else if (state.currentBet > bb * 5 || action.type === 'raise') {
      minMs = 950;
      maxMs = 1950;
    } else {
      minMs = 620;
      maxMs = 1350;
    }
  } else if (state.phase === 'river') {
    if (toCall > 0 && betToPot >= 0.55) {
      // Tanking on a meaningful river bet (whether calling, folding, or raising)
      minMs = 1750;
      maxMs = 3400;
    } else if (action.type === 'raise') {
      minMs = 1350;
      maxMs = 2600;
    } else {
      minMs = 850;
      maxMs = 1750;
    }
  } else {
    // Flop / Turn
    if (toCall > 0 && betToPot >= 0.6) {
      minMs = 1200;
      maxMs = 2350;
    } else if (action.type === 'raise') {
      minMs = 1000;
      maxMs = 2050;
    } else {
      minMs = 720;
      maxMs = 1500;
    }
  }

  // Personality tempo flavor (maniac/lag act slightly brisker; trapper/hero_caller tank slightly longer)
  const p = bot?.botPersonality;
  const tempoMult =
    p === 'maniac' ? 0.86 : p === 'lag' ? 0.92 : p === 'hero_caller' || p === 'trapper' ? 1.12 : 1.0;

  const raw = (minMs + rng() * (maxMs - minMs)) * tempoMult;
  return Math.max(300, Math.min(budgetMs, Math.round(raw)));
}

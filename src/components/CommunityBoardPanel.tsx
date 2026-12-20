import { ChevronDown, ChevronUp } from 'lucide-react';
import { PHASE_STAGE_LABELS } from '../shared/tableOverview';
import type { Card, SidePotInfo, StreetPhase } from '../shared/types';
import { PlayingCard } from './PlayingCard';

interface CommunityBoardPanelProps {
  communityCards: Card[];
  phase: StreetPhase;
  allInRunout: boolean;
  pot: number;
  sidePots?: SidePotInfo[];
  highlightedCards: Card[];
  handEvaluationName?: string | null;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

const RANK_LABELS: Record<number, string> = {
  14: 'A',
  13: 'K',
  12: 'Q',
  11: 'J',
};

const SUIT_SYMBOLS: Record<Card['suit'], { symbol: string; isRed: boolean }> = {
  spades: { symbol: '♠', isRed: false },
  hearts: { symbol: '♥', isRed: true },
  diamonds: { symbol: '♦', isRed: true },
  clubs: { symbol: '♣', isRed: false },
};

function isCardHighlighted(card: Card, highlightedCards: Card[]): boolean {
  return highlightedCards.some((hc) => hc.rank === card.rank && hc.suit === card.suit);
}

function slotPlaceholderLabel(idx: number): string {
  if (idx < 3) return 'FLOP';
  if (idx === 3) return 'TURN';
  return 'RIVER';
}

export function CommunityBoardPanel({
  communityCards,
  phase,
  allInRunout,
  pot,
  sidePots = [],
  highlightedCards,
  handEvaluationName = null,
  collapsed = false,
  onToggleCollapsed,
}: CommunityBoardPanelProps) {
  const stageLabel = allInRunout ? '全下翻牌' : PHASE_STAGE_LABELS[phase];
  const hasMultiplePots = sidePots.length > 1;

  if (collapsed) {
    return (
      <section
        data-testid="community-board-panel"
        aria-label="公共牌展示栏（已收起）"
        className="pointer-events-auto relative z-20 inline-flex items-center gap-2.5 rounded-full border border-[#D4A853]/30 bg-[#0A0E10]/86 px-3.5 py-1.5 text-xs backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
      >
        <span className="text-[11px] font-medium text-[#9DB4A9]">公共牌</span>
        {communityCards.length > 0 ? (
          <div className="flex items-center gap-1 font-mono-num text-xs font-bold">
            {communityCards.map((card, idx) => {
              const suit = SUIT_SYMBOLS[card.suit];
              const rankText = RANK_LABELS[card.rank] ?? String(card.rank);
              return (
                <span
                  key={`${card.suit}-${card.rank}-${idx}`}
                  className={`rounded border border-white/[0.12] bg-[#F4F1EA] px-1.5 py-0.5 leading-none ${
                    suit.isRed ? 'text-[#C22B38]' : 'text-[#14171A]'
                  }`}
                >
                  {rankText}
                  {suit.symbol}
                </span>
              );
            })}
          </div>
        ) : (
          <span className="text-[11px] text-[#7D8883]">未翻牌</span>
        )}
        {onToggleCollapsed && (
          <button
            type="button"
            data-testid="toggle-community-board-btn"
            onClick={onToggleCollapsed}
            aria-label="展开公共牌展示栏"
            className="touch-manipulation inline-flex items-center gap-0.5 text-[11px] text-[#E8CF96] hover:text-white transition-colors cursor-pointer"
          >
            <span>展开</span>
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </section>
    );
  }

  return (
    <section
      data-testid="community-board-panel"
      aria-label="公共牌专属展示栏"
      className="pointer-events-auto relative z-20 flex flex-col items-center gap-2 rounded-xl border border-[#D4A853]/30 bg-gradient-to-b from-[#0E1814]/88 to-[#090D0E]/90 px-4 py-2.5 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.52)]"
    >
      {/* Compact Board Header */}
      <div className="flex w-full items-center justify-between gap-4 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium tracking-wide text-[#9FC2B3] whitespace-nowrap">
            公共牌
          </span>
          <span className="rounded border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-semibold text-[#E6E2D8] whitespace-nowrap">
            {stageLabel}
          </span>
          <span className="font-mono-num text-[11px] font-bold text-[#ECCF8E] whitespace-nowrap">
            底池 {pot.toLocaleString()}
          </span>
          {hasMultiplePots && (
            <span className="hidden lg:inline font-mono-num text-[10px] text-[#9EB0A8] whitespace-nowrap">
              ({sidePots.map((sp, i) => `${sp.isMain ? '主' : `边${i}`} ${sp.amount}`).join(' · ')})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {handEvaluationName && communityCards.length > 0 && (
            <span
              data-testid="community-board-hero-hand"
              className="rounded border border-[#D4A853]/40 bg-[#D4A853]/12 px-2 py-0.5 text-[10px] font-semibold text-[#F5E4B8] whitespace-nowrap"
            >
              当前成牌 · {handEvaluationName}
            </span>
          )}
          {onToggleCollapsed && (
            <button
              type="button"
              data-testid="toggle-community-board-btn"
              onClick={onToggleCollapsed}
              title="收起公共牌展示栏"
              aria-label="收起公共牌展示栏"
              className="touch-manipulation inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-[#8F9A95] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
            >
              <span>收起</span>
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* 5 Crisp 2D Community Card Slots: Flop (3) | Turn (1) | River (1) */}
      <div className="flex items-center justify-center gap-1.5 sm:gap-2">
        {Array.from({ length: 5 }).map((_, idx) => {
          const card = communityCards[idx];
          const dividerBefore = idx === 3 || idx === 4;
          return (
            <div key={idx} className="flex items-center gap-1.5 sm:gap-2">
              {dividerBefore && (
                <span
                  aria-hidden="true"
                  className="h-12 w-px bg-gradient-to-b from-transparent via-[#D4A853]/28 to-transparent"
                />
              )}
              {card ? (
                <PlayingCard
                  card={card}
                  size="md"
                  highlighted={
                    highlightedCards.length > 0 && isCardHighlighted(card, highlightedCards)
                  }
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex h-[68px] w-12 sm:h-[82px] sm:w-[58px] flex-col items-center justify-center rounded-md border border-dashed border-[#D4A853]/22 bg-[#071610]/55 text-[9px] font-mono-num font-semibold tracking-wider text-[#627B70]"
                >
                  <span>{slotPlaceholderLabel(idx)}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

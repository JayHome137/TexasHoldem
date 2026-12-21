import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, Lock, Sparkles, X } from 'lucide-react';
import { formatOutCardLabel, type HandOutsSummary } from '../shared/outsCalculator';
import type { Card, HandCategory } from '../shared/types';

interface HeroOutsPanelProps {
  summary: HandOutsSummary | null;
  enabled: boolean;
  onToggleEnabled: () => void;
}

function getCategoryAccent(category: HandCategory): string {
  if (category >= 8) return 'border-[#F59E0B]/55 bg-[#F59E0B]/15 text-[#FDE68A]';
  if (category >= 5) return 'border-[#D4A853]/50 bg-[#D4A853]/14 text-[#F6DF9F]';
  if (category >= 3) return 'border-[#34D399]/40 bg-[#34D399]/12 text-[#A7F3D0]';
  return 'border-white/[0.14] bg-white/[0.06] text-[#D1D9D5]';
}

function MiniOutCardChip({ card }: { card: Card }) {
  const isRed = card.suit === 'hearts' || card.suit === 'diamonds';
  const label = formatOutCardLabel(card);
  return (
    <span
      className={`inline-flex items-center justify-center rounded border px-1.5 py-0.5 font-mono-num text-[11px] font-bold leading-none shadow-sm ${
        isRed
          ? 'border-[#EF4444]/30 bg-[#1B1112] text-[#FCA5A5]'
          : 'border-white/[0.14] bg-[#14181B] text-[#F3F1EC]'
      }`}
    >
      {label}
    </span>
  );
}

export function HeroOutsPanel({
  summary,
  enabled,
  onToggleEnabled,
}: HeroOutsPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Auto-collapse popover when outs disappear or toggle is turned off
  useEffect(() => {
    if (!summary || !enabled) {
      setExpanded(false);
    }
  }, [summary, enabled]);

  // Dismiss popover on Escape or outside pointer click
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setExpanded(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [expanded]);

  if (!summary) return null;

  if (!enabled) {
    return (
      <div ref={rootRef} className="relative flex items-end">
        <button
          type="button"
          data-testid="outs-show-btn"
          onClick={onToggleEnabled}
          title="显示个人听牌 Outs（仅自己可见）"
          aria-label="显示个人听牌 Outs"
          className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#0B0E10]/80 px-2.5 text-[11px] font-medium text-[#8E9A94] backdrop-blur-md hover:border-[#D4A853]/45 hover:text-[#F0DFB3] transition-colors cursor-pointer whitespace-nowrap"
        >
          <Eye className="h-3.5 w-3.5 text-[#C8A153]" aria-hidden="true" />
          <span>Outs</span>
        </button>
      </div>
    );
  }

  const headlinePct = summary.hasTwoCardsToCome ? summary.byRiverPct : summary.nextCardPct;
  const topGroups = summary.groups.slice(0, 2);
  const extraGroupCount = Math.max(0, summary.groups.length - topGroups.length);

  return (
    <div ref={rootRef} className="relative flex flex-col items-center sm:items-end">
      {/* Expanded Popover showing all concrete Out cards grouped by hand category */}
      {expanded && (
        <div
          role="dialog"
          aria-label="个人听牌 Outs 明细"
          data-testid="hero-outs-popover"
          className="pointer-events-auto absolute bottom-full left-1/2 sm:left-0 z-40 mb-2 w-[304px] sm:w-[324px] max-w-[calc(100vw-24px)] -translate-x-1/2 sm:translate-x-0 rounded-xl border border-[#D4A853]/40 bg-[#0B0E10]/96 text-[#F3F1EC] backdrop-blur-xl shadow-[0_20px_54px_rgba(0,0,0,0.84)] overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#D4A853]" aria-hidden="true" />
              <span className="text-xs font-bold text-[#F6E6BC] whitespace-nowrap">
                听牌 Outs 明细
              </span>
              <span className="inline-flex items-center gap-0.5 rounded-full border border-[#34D399]/35 bg-[#34D399]/10 px-1.5 py-0.5 text-[9.5px] font-medium text-[#8CE7C1] whitespace-nowrap">
                <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                仅己可见
              </span>
            </div>
            <button
              type="button"
              data-testid="outs-close-popover-btn"
              onClick={() => setExpanded(false)}
              aria-label="收起 Outs 明细"
              className="touch-manipulation flex h-6 w-6 items-center justify-center rounded-full text-[#8B9691] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Metrics Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0F1316]/85 px-3.5 py-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="text-[#8B9691]">当前</span>
              <span className="font-semibold text-[#E8EDE9]">{summary.currentCategoryName}</span>
              <span className="text-white/20">·</span>
              <span className="font-mono-num font-bold text-[#F3D792]">
                {summary.totalOuts} 张 Outs
              </span>
            </div>
            <div className="font-mono-num text-[11px] text-[#9CCBB4]">
              {summary.hasTwoCardsToCome ? (
                <span>
                  转牌 {summary.nextCardPct.toFixed(1)}% · 河牌前{' '}
                  <strong className="text-[#F5E4B8]">{summary.byRiverPct.toFixed(1)}%</strong>
                </span>
              ) : (
                <span>
                  河牌命中 <strong className="text-[#F5E4B8]">{summary.nextCardPct.toFixed(1)}%</strong>
                </span>
              )}
            </div>
          </div>

          {/* Concrete Card Groups */}
          <div className="max-h-[216px] overflow-y-auto px-3.5 py-2.5 space-y-2.5">
            {summary.groups.length === 0 ? (
              <div className="py-3 text-center text-xs text-[#8D9993]">
                当前已无单张牌型升级 Outs
              </div>
            ) : (
              summary.groups.map((group) => (
                <div key={group.category} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10.5px] font-semibold leading-none ${getCategoryAccent(
                        group.category
                      )}`}
                    >
                      {group.categoryName}
                    </span>
                    <span className="font-mono-num text-[10.5px] text-[#8E9994]">
                      {group.count} 张
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {group.cards.map((card) => (
                      <MiniOutCardChip key={`${card.suit}-${card.rank}`} card={card} />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] bg-[#090C0E] px-3.5 py-2 text-[10px] text-[#7D8883]">
            <span>仅按个人底牌与公共牌公平计算</span>
            <button
              type="button"
              data-testid="outs-popover-hide-btn"
              onClick={() => {
                setExpanded(false);
                onToggleEnabled();
              }}
              className="touch-manipulation inline-flex items-center gap-1 text-[#9BA6A1] hover:text-[#F0DFB3] transition-colors cursor-pointer whitespace-nowrap"
            >
              <EyeOff className="h-3 w-3" aria-hidden="true" />
              <span>隐藏</span>
            </button>
          </div>
        </div>
      )}

      {/* Compact Summary Card (Vertical on Desktop beside Hole Cards, Slim Horizontal Bar on Mobile) */}
      <div
        data-testid="hero-outs-summary"
        className={`relative flex w-full max-w-[336px] sm:w-[176px] sm:h-[90px] flex-row sm:flex-col items-center sm:items-stretch justify-between gap-2 sm:gap-1 rounded-md border px-2.5 py-1.5 sm:px-2.5 sm:py-2 backdrop-blur-md transition-colors ${
          expanded
            ? 'border-[#D4A853]/75 bg-[#121614]/94'
            : summary.totalOuts > 0
              ? 'border-[#D4A853]/35 bg-[#0B0E10]/86 hover:border-[#D4A853]/65'
              : 'border-white/[0.1] bg-[#0B0E10]/80 hover:border-white/[0.2]'
        }`}
      >
        {/* Top/Main clickable area toggles concrete-card popover */}
        <button
          type="button"
          data-testid="outs-expand-btn"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={`个人听牌 Outs 共 ${summary.totalOuts} 张，点击${expanded ? '收起' : '展开'}具体牌面`}
          className="touch-manipulation flex min-w-0 flex-1 flex-row sm:flex-col items-center sm:items-stretch justify-between gap-2 sm:gap-1.5 text-left cursor-pointer"
        >
          {/* Row 1: Count + Probability */}
          <div className="flex items-center justify-between gap-1.5 shrink-0 sm:w-full">
            <span className="inline-flex items-center gap-1 font-mono-num text-xs font-bold text-[#F4D996] whitespace-nowrap">
              <Sparkles className="h-3 w-3 text-[#D4A853]" aria-hidden="true" />
              <span>{summary.totalOuts} Outs</span>
            </span>
            <span
              data-testid="outs-hit-pct"
              className="rounded bg-[#D4A853]/14 px-1.5 py-0.5 font-mono-num text-[10.5px] font-semibold text-[#9CE1C0] whitespace-nowrap"
              title={summary.hasTwoCardsToCome ? '河牌前命中概率' : '河牌命中概率'}
            >
              {headlinePct.toFixed(0)}%
            </span>
          </div>

          {/* Row 2: Top draw category chips */}
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden sm:flex-wrap sm:items-center">
            {topGroups.length === 0 ? (
              <span className="truncate text-[10.5px] text-[#7D8883]">无升级补张</span>
            ) : (
              <>
                {topGroups.map((g) => (
                  <span
                    key={g.category}
                    className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none whitespace-nowrap ${getCategoryAccent(
                      g.category
                    )}`}
                  >
                    <span>{g.categoryName}</span>
                    <span className="font-mono-num font-bold">{g.count}</span>
                  </span>
                ))}
                {extraGroupCount > 0 && (
                  <span className="text-[10px] font-mono-num text-[#8A9590] whitespace-nowrap">
                    +{extraGroupCount}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Mobile chevron indicator */}
          <span className="sm:hidden shrink-0 text-[#9BA6A1]">
            {expanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
        </button>

        {/* Bottom bar on Desktop (expand label + hide button side-by-side); Hide button on Mobile */}
        <div className="flex items-center justify-between gap-1 shrink-0 sm:w-full sm:border-t sm:border-white/[0.06] sm:pt-1">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="hidden sm:inline-flex items-center gap-1 text-[10px] text-[#8A9590] hover:text-[#F0DFB3] transition-colors cursor-pointer"
          >
            <span>{expanded ? '收起牌面' : '查看牌面'}</span>
            {expanded ? (
              <ChevronUp className="h-3 w-3 text-[#D4A853]" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            data-testid="outs-hide-btn"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(false);
              onToggleEnabled();
            }}
            title="隐藏个人 Outs 提示"
            aria-label="隐藏个人 Outs 提示"
            className="touch-manipulation flex h-6 w-6 sm:h-4 sm:w-4 shrink-0 items-center justify-center rounded text-[#6E7A75] hover:bg-white/[0.08] hover:text-[#D5DDD8] transition-colors cursor-pointer"
          >
            <EyeOff className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

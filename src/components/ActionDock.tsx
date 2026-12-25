import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Pause, Play, Plus } from 'lucide-react';
import {
  SLIDER_RESOLUTION,
  amountToSliderPos,
  buildBetPresets,
  buildSliderCurve,
  computeAdaptiveStep,
  formatBetSizingReadout,
  getPotSizingBase,
  sliderPosToAmount,
  type BetSizingContext,
} from '../shared/betSizing';
import type { AvailableActions, PlayerAction, StreetPhase } from '../shared/types';

interface ActionDockProps {
  available: AvailableActions | null;
  pot: number;
  bigBlind: number;
  myCurrentBet?: number;
  phase?: StreetPhase;
  handEvaluationName?: string | null;
  statusMessage: string;
  disabled?: boolean;
  disabledReason?: string;
  hotkeysDisabled?: boolean;
  canPause?: boolean;
  isPaused?: boolean;
  pauseDisabled?: boolean;
  onTogglePause?: () => void;
  onAction: (action: PlayerAction) => void;
}

export function ActionDock({
  available,
  pot,
  bigBlind,
  myCurrentBet = 0,
  phase,
  handEvaluationName,
  statusMessage,
  disabled = false,
  disabledReason,
  hotkeysDisabled = false,
  canPause = false,
  isPaused = false,
  pauseDisabled = false,
  onTogglePause,
  onAction,
}: ActionDockProps) {
  const [raiseAmount, setRaiseAmount] = useState<number>(0);
  const [draftInput, setDraftInput] = useState<string>('');
  const [editingInput, setEditingInput] = useState<boolean>(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);

  const min = available?.minRaiseTo ?? 0;
  const max = available?.maxRaiseTo ?? 0;
  const clampedRaise = available
    ? Math.max(min, Math.min(max, raiseAmount || min))
    : 0;

  useEffect(() => {
    if (available?.canRaise) {
      setRaiseAmount(available.minRaiseTo);
      setEditingInput(false);
      setDraftInput(String(available.minRaiseTo));
    }
  }, [available?.minRaiseTo, available?.maxRaiseTo, available?.canRaise]);

  useEffect(() => {
    if (!editingInput) {
      setDraftInput(String(clampedRaise));
    }
  }, [clampedRaise, editingInput]);

  const stopHoldRepeat = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  useEffect(() => stopHoldRepeat, [stopHoldRepeat]);

  const sizingCtx = useMemo<BetSizingContext | null>(() => {
    if (!available?.canRaise) return null;
    return {
      min,
      max,
      pot,
      bigBlind,
      callAmount: available.callAmount,
      myCurrentBet,
      isOpeningBet: available.isOpeningBet,
      phase,
    };
  }, [available, min, max, pot, bigBlind, myCurrentBet, phase]);

  // Keyboard shortcuts (strictly ignores Ctrl/Meta/Alt combos, inputs, disabled state, and open modals/chat)
  useEffect(() => {
    if (!available || hotkeysDisabled || disabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (
        key === ' ' &&
        target &&
        target.closest('button, a, [role="button"], [role="menuitem"], summary')
      ) {
        return;
      }

      if (key === 'f' && available.canFold) {
        e.preventDefault();
        onAction({ type: 'fold' });
      } else if ((key === 'c' || key === ' ') && (available.canCheck || available.canCall)) {
        e.preventDefault();
        onAction({ type: available.canCheck ? 'check' : 'call' });
      } else if (key === 'r' && available.canRaise) {
        e.preventDefault();
        onAction({ type: 'raise', amount: clampedRaise });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [available, hotkeysDisabled, disabled, clampedRaise, onAction]);

  const raisePresets = useMemo(
    () => (sizingCtx ? buildBetPresets(sizingCtx) : []),
    [sizingCtx]
  );

  const sliderCurve = useMemo(
    () => (sizingCtx ? buildSliderCurve(sizingCtx) : null),
    [sizingCtx]
  );

  const sliderPos = useMemo(
    () => (sizingCtx ? amountToSliderPos(clampedRaise, sizingCtx) : 0),
    [clampedRaise, sizingCtx]
  );

  const sizingReadout = useMemo(
    () => (sizingCtx ? formatBetSizingReadout(clampedRaise, sizingCtx) : null),
    [clampedRaise, sizingCtx]
  );

  const potIncrement = useMemo(
    () => (sizingCtx ? getPotSizingBase(sizingCtx).potBase : bigBlind),
    [sizingCtx, bigBlind]
  );

  const stepByDirection = useCallback(
    (dir: -1 | 1) => {
      if (!sizingCtx) return;
      setRaiseAmount((prev) => {
        const cur = Math.max(min, Math.min(max, prev || min));
        const step = computeAdaptiveStep(cur, sizingCtx);
        return Math.max(min, Math.min(max, cur + dir * step));
      });
    },
    [sizingCtx, min, max]
  );

  const startHoldRepeat = useCallback(
    (dir: -1 | 1) => {
      if (disabled) return;
      stopHoldRepeat();
      stepByDirection(dir);
      holdTimerRef.current = window.setTimeout(() => {
        holdIntervalRef.current = window.setInterval(() => {
          stepByDirection(dir);
        }, 85);
      }, 280);
    },
    [disabled, stopHoldRepeat, stepByDirection]
  );

  const commitDraftInput = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) {
      setDraftInput(String(clampedRaise));
      return;
    }
    const parsed = Number(digits);
    if (!Number.isFinite(parsed)) {
      setDraftInput(String(clampedRaise));
      return;
    }
    const clamped = Math.max(min, Math.min(max, Math.floor(parsed)));
    setRaiseAmount(clamped);
    setDraftInput(String(clamped));
  };

  const pauseButton =
    canPause && onTogglePause ? (
      <button
        type="button"
        data-testid="table-pause-toggle-btn"
        aria-pressed={isPaused}
        disabled={pauseDisabled}
        title={isPaused ? '恢复全局读秒与行动 (快捷键 P)' : '冻结全局读秒与陪练行动 (快捷键 P)'}
        onClick={onTogglePause}
        className={`touch-manipulation inline-flex h-7 items-center gap-1.5 rounded border px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
          isPaused
            ? 'border-[#D4A853]/80 bg-[#D4A853] font-semibold text-[#0F1210] hover:bg-[#E1B968]'
            : 'border-white/[0.12] bg-[#14191B] text-[#C8D0CC] hover:border-[#D4A853]/50 hover:text-[#F0DFB3]'
        }`}
      >
        {isPaused ? (
          <Play className="h-3 w-3 fill-current" aria-hidden="true" />
        ) : (
          <Pause className="h-3 w-3" aria-hidden="true" />
        )}
        <span>{isPaused ? '继续' : '暂停'}</span>
        <span className="hidden sm:inline text-[10px] opacity-65">[P]</span>
      </button>
    ) : null;

  if (!available) {
    return (
      <div
        data-testid="action-dock-idle"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-md border bg-[#0B0E10]/88 backdrop-blur-md px-4 py-2.5 transition-colors ${
          isPaused
            ? 'border-[#D4A853]/45 shadow-[0_0_24px_rgba(212,168,83,0.12)]'
            : 'border-white/[0.07]'
        }`}
      >
        <div className="flex items-center gap-2.5 text-xs sm:text-sm text-[#B7C0BB] min-w-0">
          {isPaused && (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D4A853]"
              aria-hidden="true"
            />
          )}
          <span className={isPaused ? 'font-medium text-[#F0DFB3]' : undefined}>
            {statusMessage}
          </span>
          {handEvaluationName && (
            <>
              <span aria-hidden="true" className="text-white/20">·</span>
              <span className="font-medium text-[#E8CF96]">
                {handEvaluationName}
              </span>
            </>
          )}
        </div>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          <div className="text-[11px] text-[#6E7772] hidden sm:block">
            F 弃牌 · C/空格 让牌/跟注 · R 下注/加注 · N/Enter 下一局
            {canPause ? ' · P 暂停' : ''}
          </div>
          {pauseButton}
        </div>
      </div>
    );
  }

  const raiseVerb = available.isOpeningBet ? '下注' : '加注至';
  const fillPct = (sliderPos / SLIDER_RESOLUTION) * 100;
  const hasOverbetZone =
    sliderCurve !== null &&
    sliderCurve.ticks.length === 2 &&
    sliderCurve.ticks[0].pos === 450 &&
    sliderCurve.ticks[1].pos === 800;

  return (
    <div
      data-testid="action-dock"
      aria-disabled={disabled || undefined}
      className={`flex flex-col gap-2 rounded-md border bg-[#0B0E10]/94 backdrop-blur-md px-3 py-2.5 sm:px-4 sm:py-3 shadow-[0_12px_32px_rgba(0,0,0,0.48)] ${
        isPaused
          ? 'border-[#D4A853]/45'
          : disabled
            ? 'border-[#D4A853]/20 opacity-85'
            : 'border-[#D4A853]/30'
      }`}
    >
      {/* Row 1: Turn status + Quick sizing presets (incl. 1.5x / 2x Overbet & Isolation) + Pause */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <div className="flex items-center gap-2 text-xs shrink-0">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isPaused
                ? 'bg-[#D4A853]'
                : disabled
                  ? 'bg-[#F59E0B] animate-pulse'
                  : 'bg-[#D4A853]'
            }`}
            aria-hidden="true"
          />
          <span
            data-testid={
              isPaused
                ? 'action-dock-paused'
                : disabled
                  ? 'action-dock-reconnecting'
                  : 'action-dock-turn-label'
            }
            className="font-semibold text-[#F0DFB3]"
          >
            {disabled ? (disabledReason ?? '网络重连中，请稍候…') : '轮到你行动'}
          </span>
          {handEvaluationName && (
            <>
              <span aria-hidden="true" className="text-white/20">·</span>
              <span className="font-medium text-[#C8D0CC]">{handEvaluationName}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 ml-auto sm:order-3">
          {pauseButton}
        </div>

        {raisePresets.length > 0 && (
          <div
            data-testid="bet-presets-row"
            className="flex w-full sm:w-auto sm:flex-1 sm:justify-end flex-wrap items-center gap-1 sm:order-2"
          >
            {raisePresets.map((preset) => {
              const isSelected = clampedRaise === preset.amount;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`bet-preset-${preset.id}`}
                  disabled={disabled}
                  title={
                    preset.kind === 'allin'
                      ? `全下 ${preset.amount.toLocaleString()}`
                      : `${preset.label} (${preset.amount.toLocaleString()})`
                  }
                  onClick={() => setRaiseAmount(preset.amount)}
                  className={`touch-manipulation inline-flex items-center gap-1 rounded border px-1.5 py-1 sm:py-0.5 text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    preset.kind === 'allin'
                      ? isSelected
                        ? 'border-[#D4A853] bg-[#362C19] font-semibold text-[#FAF0D7]'
                        : 'border-[#D4A853]/40 bg-[#231D12] font-semibold text-[#E8CF96] hover:bg-[#312817]'
                      : preset.kind === 'overbet'
                        ? isSelected
                          ? 'border-[#F59E0B] bg-[#F59E0B]/22 font-semibold text-[#FEF3C7]'
                          : 'border-[#F59E0B]/35 bg-[#F59E0B]/[0.08] text-[#FDE68A] hover:border-[#F59E0B]/65 hover:bg-[#F59E0B]/15'
                        : isSelected
                          ? 'border-[#D4A853]/70 bg-[#D4A853]/16 text-[#F5E4B8]'
                          : 'border-white/[0.1] bg-[#14191B] text-[#C5CECA] hover:border-[#D4A853]/50 hover:text-white'
                  }`}
                >
                  <span>{preset.label}</span>
                  {preset.kind !== 'allin' && (
                    <span className="font-mono-num text-[10px] opacity-80">
                      {preset.amount.toLocaleString()}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Row 2: Precision Non-Linear Sizing Bar (Direct Input + Curved Pot/Overbet Slider + +1池 Stacker) */}
      {available.canRaise && max > min && sizingCtx && (
        <div
          data-testid="bet-sizing-bar"
          className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-md border border-white/[0.08] bg-[#080B0D]/92 px-2.5 py-2"
        >
          {/* Adaptive Minus / Editable Exact Amount / Adaptive Plus */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="bet-step-minus"
              disabled={disabled || clampedRaise <= min}
              onPointerDown={() => startHoldRepeat(-1)}
              onPointerUp={stopHoldRepeat}
              onPointerLeave={stopHoldRepeat}
              onPointerCancel={stopHoldRepeat}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  stepByDirection(-1);
                }
              }}
              aria-label="减少下注额（长按连减）"
              title="按当前档位递减（长按连续调整）"
              className="touch-manipulation flex h-8 w-7 items-center justify-center rounded border border-white/[0.1] bg-[#14191B] text-[#B8C2BD] hover:border-[#D4A853]/50 hover:text-white transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <input
              type="text"
              inputMode="numeric"
              data-testid="bet-amount-input"
              aria-label="直接输入下注或加注金额"
              title="可直接点击输入精确金额"
              disabled={disabled}
              value={editingInput ? draftInput : clampedRaise.toLocaleString()}
              onFocus={(e) => {
                setEditingInput(true);
                setDraftInput(String(clampedRaise));
                e.currentTarget.select();
              }}
              onChange={(e) => {
                const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 10);
                setDraftInput(digits);
                if (digits) {
                  const n = Number(digits);
                  if (Number.isFinite(n) && n >= min && n <= max) {
                    setRaiseAmount(Math.floor(n));
                  }
                }
              }}
              onBlur={() => {
                setEditingInput(false);
                commitDraftInput(draftInput);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setEditingInput(false);
                  commitDraftInput(draftInput);
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingInput(false);
                  setDraftInput(String(clampedRaise));
                  e.currentTarget.blur();
                }
              }}
              className="font-mono-num h-8 w-[84px] sm:w-[94px] rounded border border-[#D4A853]/35 bg-[#0E1214] px-2 text-center text-xs sm:text-sm font-bold text-[#F5E4B8] focus:border-[#D4A853] focus:outline-none transition-colors disabled:opacity-45"
            />

            <button
              type="button"
              data-testid="bet-step-plus"
              disabled={disabled || clampedRaise >= max}
              onPointerDown={() => startHoldRepeat(1)}
              onPointerUp={stopHoldRepeat}
              onPointerLeave={stopHoldRepeat}
              onPointerCancel={stopHoldRepeat}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  stepByDirection(1);
                }
              }}
              aria-label="增加下注额（长按连加）"
              title="按当前档位递增（长按连续调整）"
              className="touch-manipulation flex h-8 w-7 items-center justify-center rounded border border-white/[0.1] bg-[#14191B] text-[#B8C2BD] hover:border-[#D4A853]/50 hover:text-white transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* Non-Linear Piecewise Slider with Visual Pot / Overbet Zone Ticks */}
          <div className="order-3 sm:order-none relative flex w-full sm:w-auto sm:min-w-[160px] sm:flex-1 flex-col justify-center pt-0.5 sm:py-1">
            <div className="relative flex h-5 items-center">
              {/* Custom layered track */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 h-[5px] overflow-hidden rounded-full bg-white/[0.12]"
              >
                {hasOverbetZone && (
                  <div
                    className="absolute top-0 bottom-0 bg-[#F59E0B]/22"
                    style={{ left: '45%', width: '35%' }}
                  />
                )}
                <div
                  className={`h-full transition-[width] duration-75 ${
                    sizingReadout?.isAllIn
                      ? 'bg-gradient-to-r from-[#D4A853] to-[#F87171]'
                      : sizingReadout?.isOverbet
                        ? 'bg-gradient-to-r from-[#D4A853] to-[#F59E0B]'
                        : 'bg-gradient-to-r from-[#B88B36] to-[#E8CF96]'
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, fillPct))}%` }}
                />
              </div>

              {/* Tick marks at 1x pot / 3x overbet */}
              {sliderCurve?.ticks.map((tick) => {
                const leftPct = (tick.pos / SLIDER_RESOLUTION) * 100;
                const active = sliderPos >= tick.pos;
                return (
                  <span
                    key={tick.pos}
                    aria-hidden="true"
                    style={{ left: `${leftPct}%` }}
                    className={`pointer-events-none absolute top-1/2 h-2.5 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full ${
                      active ? 'bg-[#FEF3C7]/90' : 'bg-white/35'
                    }`}
                  />
                );
              })}

              <input
                type="range"
                data-testid="bet-amount-slider"
                disabled={disabled}
                aria-label="非线性加注滑块（前段标准池，中段 1x-3x 超池，末段至全下）"
                className="poker-slider poker-slider-layered relative z-10 w-full disabled:opacity-45 disabled:cursor-not-allowed"
                min={0}
                max={SLIDER_RESOLUTION}
                step={1}
                value={sliderPos}
                onChange={(e) => {
                  const nextVal = sliderPosToAmount(Number(e.target.value), sizingCtx);
                  setRaiseAmount(nextVal);
                }}
              />
            </div>

            {/* Subtle clickable tick captions (works on desktop & full-width mobile slider) */}
            {sliderCurve && sliderCurve.ticks.length > 0 && (
              <div className="relative mt-0.5 h-3 text-[9.5px] font-mono-num text-[#7B8580]">
                <span className="absolute left-0">最小</span>
                {sliderCurve.ticks.map((tick) => {
                  const leftPct = (tick.pos / SLIDER_RESOLUTION) * 100;
                  return (
                    <button
                      key={tick.pos}
                      type="button"
                      disabled={disabled}
                      onClick={() => setRaiseAmount(tick.amount)}
                      style={{ left: `${leftPct}%` }}
                      title={`快速设为 ${tick.label} (${tick.amount.toLocaleString()})`}
                      className="absolute -translate-x-1/2 hover:text-[#F5E4B8] transition-colors cursor-pointer disabled:pointer-events-none"
                    >
                      {tick.label}
                    </button>
                  );
                })}
                <span className="absolute right-0">全下</span>
              </div>
            )}
          </div>

          {/* Live Pot Ratio / BB Pill + Instant "+1池" Overbet Stacker */}
          <div className="order-2 sm:order-none ml-auto flex items-center gap-1.5 shrink-0">
            {sizingReadout && (
              <div
                data-testid="bet-sizing-readout"
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-1 font-mono-num text-[10.5px] font-semibold whitespace-nowrap ${
                  sizingReadout.isAllIn
                    ? 'border-[#F87171]/50 bg-[#F87171]/14 text-[#FCA5A5]'
                    : sizingReadout.isOverbet
                      ? 'border-[#F59E0B]/55 bg-[#F59E0B]/16 text-[#FDE68A]'
                      : 'border-white/[0.1] bg-white/[0.04] text-[#C8D0CC]'
                }`}
              >
                <span>{sizingReadout.potLabel}</span>
                <span className="hidden xs:inline sm:inline text-[10px] opacity-70">
                  · {sizingReadout.bbLabel}
                </span>
              </div>
            )}

            <button
              type="button"
              data-testid="bet-add-pot-btn"
              disabled={disabled || clampedRaise >= max}
              onClick={() =>
                setRaiseAmount((prev) =>
                  Math.min(max, Math.max(min, (prev || min) + potIncrement))
                )
              }
              title={`叠加 1 倍底池 (+${potIncrement.toLocaleString()})，快速打出 2×/3×/4× 超池`}
              className="touch-manipulation inline-flex h-8 items-center rounded border border-[#F59E0B]/40 bg-[#F59E0B]/12 px-2 font-mono-num text-[11px] font-semibold text-[#FDE68A] hover:border-[#F59E0B]/75 hover:bg-[#F59E0B]/22 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              +1池
            </button>
          </div>
        </div>
      )}

      {/* Row 3: Primary Action Buttons (Fold / Check-Call / Bet-Raise) */}
      <div
        className={`grid ${
          available.canRaise ? 'grid-cols-3' : 'grid-cols-2'
        } sm:flex items-center gap-2`}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAction({ type: 'fold' })}
          className="touch-manipulation h-11 sm:h-10 sm:min-w-[104px] rounded border border-[#DC2626]/40 bg-[#231214] px-3 sm:px-5 text-sm font-semibold text-[#FCA5A5] hover:bg-[#34181B] hover:text-white focus-visible:outline-2 focus-visible:outline-[#D4A853] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          弃牌 <span className="hidden sm:inline ml-1 text-xs opacity-60">[F]</span>
        </button>

        {available.canCheck ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAction({ type: 'check' })}
            className="touch-manipulation h-11 sm:h-10 sm:min-w-[116px] rounded border border-[#10B981]/40 bg-[#10241C] px-3 sm:px-6 text-sm font-semibold text-[#6EE7B7] hover:bg-[#153226] hover:text-white focus-visible:outline-2 focus-visible:outline-[#D4A853] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            让牌 <span className="hidden sm:inline ml-1 text-xs opacity-60">[C]</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAction({ type: 'call' })}
            className="touch-manipulation h-11 sm:h-10 sm:min-w-[124px] rounded border border-[#10B981]/40 bg-[#10241C] px-2.5 sm:px-6 text-sm font-semibold text-[#6EE7B7] hover:bg-[#153226] hover:text-white focus-visible:outline-2 focus-visible:outline-[#D4A853] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            跟注 <span className="font-mono-num">{available.callAmount.toLocaleString()}</span>
            <span className="hidden sm:inline ml-1.5 text-xs opacity-60">[C]</span>
          </button>
        )}

        {available.canRaise ? (
          <button
            type="button"
            data-testid="bet-submit-btn"
            disabled={disabled}
            onClick={() => onAction({ type: 'raise', amount: clampedRaise })}
            className={`touch-manipulation h-11 sm:h-10 sm:ml-auto sm:flex-1 sm:max-w-[260px] rounded px-3 sm:px-5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-white transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              sizingReadout?.isOverbet
                ? 'bg-gradient-to-r from-[#D4A853] to-[#F59E0B] text-[#0F1210] hover:brightness-110'
                : 'bg-[#D4A853] text-[#0F1210] hover:bg-[#E1B968]'
            }`}
          >
            {clampedRaise >= max ? '全下' : raiseVerb}{' '}
            <span className="font-mono-num">{clampedRaise.toLocaleString()}</span>
            <span className="hidden sm:inline ml-1.5 text-xs opacity-70">[R]</span>
          </button>
        ) : (
          <div className="hidden sm:block" />
        )}
      </div>
    </div>
  );
}

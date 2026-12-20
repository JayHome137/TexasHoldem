import { useEffect, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  DEFAULT_SQUID_TIERS,
  SQUID_EXTRA_K_OPTIONS,
  computeSquidUnitChipValue,
} from '../shared/squidGame';
import type { SquidGameConfig, SquidTierRule } from '../shared/types';

function NumericDraftInput({
  value,
  min,
  max,
  step,
  integer = false,
  disabled,
  ariaLabel,
  testId,
  className,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  testId?: string;
  className: string;
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  const clampAndCommit = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || raw.trim() === '') {
      setText(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, integer ? Math.floor(parsed) : parsed));
    setText(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      data-testid={testId}
      aria-label={ariaLabel}
      disabled={disabled}
      min={min}
      max={max}
      step={step}
      value={text}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === '') return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(integer ? Math.floor(parsed) : parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        clampAndCommit(text);
      }}
      className={className}
    />
  );
}

interface SquidConfigEditorProps {
  value: SquidGameConfig;
  bigBlind: number;
  disabled?: boolean;
  compact?: boolean;
  onChange: (next: SquidGameConfig) => void;
}

const BB_BOUNTY_PRESETS = [1, 2, 3, 5] as const;
const CHIP_BOUNTY_PRESETS = [20, 50, 100, 200] as const;
const BASE_MULT_PRESETS = [1, 2, 3, 5] as const;

export function SquidConfigEditor({
  value,
  bigBlind,
  disabled = false,
  compact = false,
  onChange,
}: SquidConfigEditorProps) {
  const safeBb = Math.max(2, Math.floor(bigBlind || 20));
  const unitChips = computeSquidUnitChipValue(value, safeBb);

  const patch = (partial: Partial<SquidGameConfig>) => {
    if (disabled) return;
    onChange({ ...value, ...partial });
  };

  const handleTierChange = (idx: number, field: keyof SquidTierRule, raw: number) => {
    if (disabled) return;
    const nextTiers = value.tiers.map((t, i) =>
      i === idx
        ? {
            ...t,
            [field]: Number.isFinite(raw) ? raw : t[field],
          }
        : t
    );
    patch({ tiers: nextTiers });
  };

  const canAddTier =
    !disabled &&
    value.tiers.length < 5 &&
    (value.tiers[value.tiers.length - 1]?.minSquids ?? 0) < 20;

  const handleAddTier = () => {
    if (!canAddTier) return;
    const last = value.tiers[value.tiers.length - 1];
    const nextMin = last ? Math.min(20, last.minSquids + 2) : 3;
    const nextMult = last ? Math.min(32, last.multiplier * 2) : 2;
    patch({ tiers: [...value.tiers, { minSquids: nextMin, multiplier: nextMult }] });
  };

  const handleRemoveTier = (idx: number) => {
    if (disabled) return;
    patch({ tiers: value.tiers.filter((_, i) => i !== idx) });
  };

  const handleResetTiers = () => {
    if (disabled) return;
    patch({ tiers: DEFAULT_SQUID_TIERS.map((t) => ({ ...t })) });
  };

  return (
    <div
      data-testid="squid-config-editor"
      className={`space-y-3 rounded border border-white/[0.08] bg-[#080A0B]/75 ${
        compact ? 'p-3' : 'p-3.5'
      }`}
    >
      {/* Master Toggle */}
      <label className="flex items-start justify-between gap-3 cursor-pointer select-none">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-xs font-semibold text-[#F0EDE6]">
            <span>🦑 鱿鱼游戏模式 (Squid Game)</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                value.enabled
                  ? 'border border-[#F472B6]/45 bg-[#F472B6]/14 text-[#FBCFE8]'
                  : 'border border-white/[0.1] bg-white/[0.04] text-[#838D88]'
              }`}
            >
              {value.enabled ? '已开启' : '已关闭'}
            </span>
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-[#838D88]">
            赢池夺鱿鱼，轮末零鱿鱼者向有鱿鱼者赔付；平分底池/分池不发鱿鱼（多鱿鱼模式自动顺延滚存累积至下一手）
          </span>
        </span>
        <input
          type="checkbox"
          data-testid="squid-enabled-toggle"
          disabled={disabled}
          checked={value.enabled}
          onChange={(e) => patch({ enabled: e.target.checked })}
          className="mt-1 h-4 w-4 shrink-0 rounded border-white/25 bg-[#101416] accent-[#D4A853] cursor-pointer disabled:opacity-50"
        />
      </label>

      {value.enabled && (
        <div className="space-y-3 border-t border-white/[0.07] pt-3">
          {/* Mode Selector */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#A1ABA6]">玩法模式</span>
              <span className="text-[10px] text-[#838D88]">
                {value.mode === 'classic_n_minus_1'
                  ? '每人上限 1 条 · 剩最后 1 人赔付'
                  : '单人可拿多条 · 发满全部才结算'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="squid-mode-classic"
                disabled={disabled}
                onClick={() => patch({ mode: 'classic_n_minus_1' })}
                className={`touch-manipulation rounded border px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  value.mode === 'classic_n_minus_1'
                    ? 'border-[#D4A853] bg-[#D4A853]/16 text-[#F5E4B8]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#9BA5A0] hover:text-white'
                }`}
              >
                <div className="text-xs font-semibold">经典 N-1 单鱿鱼</div>
                <div className="mt-0.5 text-[10px] opacity-80">
                  总数 N-1 · 最多 1 条/人
                </div>
              </button>
              <button
                type="button"
                data-testid="squid-mode-multi"
                disabled={disabled}
                onClick={() => patch({ mode: 'multi_n_plus_k' })}
                className={`touch-manipulation rounded border px-2.5 py-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                  value.mode === 'multi_n_plus_k'
                    ? 'border-[#F472B6]/80 bg-[#F472B6]/14 text-[#FCE7F3]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#9BA5A0] hover:text-white'
                }`}
              >
                <div className="text-xs font-semibold">实战 N+k 多鱿鱼阶梯</div>
                <div className="mt-0.5 text-[10px] opacity-80">
                  可拿多条 · 3/5/7 全量翻倍
                </div>
              </button>
            </div>
          </div>

          {/* N+k Selector */}
          {value.mode === 'multi_n_plus_k' && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#A1ABA6]">
                  总鱿鱼数公式（N = 参与人数）
                </span>
                <span className="font-mono-num text-[11px] text-[#FBCFE8]">
                  N+{value.extraSquidsK}
                  {value.extraSquidsK === 3 || value.extraSquidsK === 4 ? '（实战常用）' : ''}
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {SQUID_EXTRA_K_OPTIONS.map((k) => {
                  const active = value.extraSquidsK === k;
                  const isHot = k === 3 || k === 4;
                  return (
                    <button
                      key={k}
                      type="button"
                      data-testid={`squid-k-${k}`}
                      disabled={disabled}
                      onClick={() => patch({ extraSquidsK: k })}
                      className={`touch-manipulation font-mono-num h-8 rounded border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'border-[#F472B6] bg-[#F472B6]/20 text-[#FCE7F3] shadow-[0_0_8px_rgba(244,114,182,0.22)]'
                          : isHot
                            ? 'border-white/[0.14] bg-[#0F1114] text-[#D8CFC0] hover:border-white/[0.28] hover:text-white'
                            : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                      }`}
                    >
                      N+{k}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bounty & Base Multiplier */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#A1ABA6]">单条鱿鱼价值</span>
              <span
                data-testid="squid-unit-preview"
                className="font-mono-num text-[11px] font-semibold text-[#8CC9AA]"
              >
                当前单条 = {unitChips.toLocaleString()} 筹码
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="squid-unit-bb"
                disabled={disabled}
                onClick={() =>
                  patch({
                    bountyUnit: 'bb',
                    bountyValue: value.bountyUnit === 'bb' ? value.bountyValue : 2,
                  })
                }
                className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  value.bountyUnit === 'bb'
                    ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                }`}
              >
                按大盲倍数 (BB)
              </button>
              <button
                type="button"
                data-testid="squid-unit-chips"
                disabled={disabled}
                onClick={() =>
                  patch({
                    bountyUnit: 'chips',
                    bountyValue:
                      value.bountyUnit === 'chips' ? value.bountyValue : Math.max(20, safeBb * 2),
                  })
                }
                className={`touch-manipulation h-7 rounded border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  value.bountyUnit === 'chips'
                    ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                    : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                }`}
              >
                固定筹码
              </button>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {(value.bountyUnit === 'bb' ? BB_BOUNTY_PRESETS : CHIP_BOUNTY_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={disabled}
                  onClick={() => patch({ bountyValue: preset })}
                  className={`touch-manipulation font-mono-num h-7 rounded border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    value.bountyValue === preset
                      ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                      : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                  }`}
                >
                  {value.bountyUnit === 'bb' ? `${preset}BB` : preset}
                </button>
              ))}
              <NumericDraftInput
                testId="squid-bounty-input"
                ariaLabel={value.bountyUnit === 'bb' ? '自定义 BB 倍数' : '自定义固定筹码'}
                disabled={disabled}
                min={value.bountyUnit === 'bb' ? 0.5 : 1}
                max={value.bountyUnit === 'bb' ? 50 : 50000}
                step={value.bountyUnit === 'bb' ? 0.5 : 10}
                integer={value.bountyUnit === 'chips'}
                value={value.bountyValue}
                onCommit={(nextVal) => patch({ bountyValue: nextVal })}
                className="font-mono-num h-7 w-full rounded border border-white/[0.12] bg-[#0B0E10] px-1.5 text-center text-[11px] text-[#E8CF96] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-[#8E9893] whitespace-nowrap">基础倍率</span>
              <div className="flex items-center gap-1">
                {BASE_MULT_PRESETS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-testid={`squid-base-mult-${m}`}
                    disabled={disabled}
                    onClick={() => patch({ baseMultiplier: m })}
                    className={`touch-manipulation font-mono-num h-6 rounded border px-2 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      value.baseMultiplier === m
                        ? 'border-[#D4A853] bg-[#D4A853]/18 text-[#F5E4B8]'
                        : 'border-white/[0.1] bg-[#0B0E10] text-[#949E99] hover:text-white'
                    }`}
                  >
                    {m}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Multi-Squid Tier Doubling Rules */}
          {value.mode === 'multi_n_plus_k' && (
            <div className="space-y-2 rounded border border-white/[0.07] bg-[#0B0E10]/80 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#CBD3CF]">
                  阶梯全量翻倍节点
                </span>
                <div className="flex items-center gap-1.5">
                  {!disabled && (
                    <>
                      <button
                        type="button"
                        onClick={handleResetTiers}
                        title="恢复默认 3/5/7 → 2x/4x/8x"
                        className="touch-manipulation inline-flex items-center gap-1 rounded border border-white/[0.1] px-1.5 py-0.5 text-[10px] text-[#9AA5A0] hover:text-white cursor-pointer"
                      >
                        <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>默认</span>
                      </button>
                      {canAddTier && (
                        <button
                          type="button"
                          onClick={handleAddTier}
                          className="touch-manipulation inline-flex items-center gap-0.5 rounded border border-[#D4A853]/40 bg-[#D4A853]/10 px-1.5 py-0.5 text-[10px] text-[#E8CF96] hover:bg-[#D4A853]/20 cursor-pointer"
                        >
                          <Plus className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>节点</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {value.tiers.length === 0 ? (
                <div className="text-[11px] text-[#7D8782]">
                  未配置翻倍阶梯（按 1x 线性结算）
                </div>
              ) : (
                <div className="space-y-1.5">
                  {value.tiers.map((tier, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2 text-[11px] text-[#CBD3CF]"
                    >
                      <span className="text-[#85908B]">满</span>
                      <NumericDraftInput
                        ariaLabel={`阶梯 ${idx + 1} 鱿鱼条数`}
                        disabled={disabled}
                        min={2}
                        max={20}
                        step={1}
                        integer
                        value={tier.minSquids}
                        onCommit={(nextVal) => handleTierChange(idx, 'minSquids', nextVal)}
                        className="font-mono-num h-6 w-12 rounded border border-white/[0.12] bg-[#080A0B] px-1.5 text-center text-[11px] text-[#F5E4B8] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
                      />
                      <span className="text-[#85908B]">条 → 全量</span>
                      <NumericDraftInput
                        ariaLabel={`阶梯 ${idx + 1} 翻倍倍率`}
                        disabled={disabled}
                        min={1.5}
                        max={32}
                        step={0.5}
                        value={tier.multiplier}
                        onCommit={(nextVal) => handleTierChange(idx, 'multiplier', nextVal)}
                        className="font-mono-num h-6 w-12 rounded border border-white/[0.12] bg-[#080A0B] px-1.5 text-center text-[11px] text-[#FBCFE8] focus:border-[#F472B6] focus:outline-none disabled:opacity-50"
                      />
                      <span className="text-[#85908B]">x</span>
                      {!disabled && (
                        <button
                          type="button"
                          aria-label={`删除阶梯 ${idx + 1}`}
                          onClick={() => handleRemoveTier(idx)}
                          className="ml-auto flex h-6 w-6 items-center justify-center rounded text-[#7D8782] hover:bg-white/[0.06] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <p className="text-[10px] leading-relaxed text-[#7E8984]">
                全量翻倍口径：例如满 3 条时，手上全部 3 条均按 2x 结算（等价 6 条基础价值）；筹码不足时按应收占比截断分配，严格保证全桌筹码守恒。
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  BONUS_BOMB_EVERY_MAX,
  BONUS_BOMB_EVERY_MIN,
  computeBonusChipValue,
} from '../shared/bonusGames';
import type { BonusBountyUnit, BonusGamesConfig } from '../shared/types';

function UnitRadioGroup({
  name,
  value,
  disabled,
  onChange,
  testIdPrefix,
}: {
  name: string;
  value: BonusBountyUnit;
  disabled?: boolean;
  onChange: (next: BonusBountyUnit) => void;
  testIdPrefix: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="计价单位"
      className="inline-flex shrink-0 items-center rounded border border-white/[0.12] bg-[#060809] p-0.5 text-[10.5px]"
    >
      <label
        className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition-colors ${
          value === 'bb'
            ? 'bg-[#D4A853]/22 font-semibold text-[#F5E4B8]'
            : 'text-[#8D9792] hover:text-white'
        } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        <input
          type="radio"
          name={name}
          value="bb"
          checked={value === 'bb'}
          disabled={disabled}
          data-testid={`${testIdPrefix}-unit-bb`}
          onChange={() => onChange('bb')}
          className="sr-only"
        />
        <span>BB 倍数</span>
      </label>
      <label
        className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 transition-colors ${
          value === 'chips'
            ? 'bg-[#D4A853]/22 font-semibold text-[#F5E4B8]'
            : 'text-[#8D9792] hover:text-white'
        } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        <input
          type="radio"
          name={name}
          value="chips"
          checked={value === 'chips'}
          disabled={disabled}
          data-testid={`${testIdPrefix}-unit-chips`}
          onChange={() => onChange('chips')}
          className="sr-only"
        />
        <span>固定筹码</span>
      </label>
    </div>
  );
}

function BonusNumInput({
  value,
  min,
  max,
  step,
  integer = false,
  disabled,
  ariaLabel,
  testId,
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
  onCommit: (next: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const num = Number(raw);
    if (!Number.isFinite(num) || raw.trim() === '') {
      setText(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, integer ? Math.floor(num) : num));
    setText(String(clamped));
    if (clamped !== value) onCommit(clamped);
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
        const num = Number(raw);
        if (Number.isFinite(num) && num >= min && num <= max) {
          onCommit(integer ? Math.floor(num) : num);
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(text);
      }}
      className="h-7 w-20 rounded border border-white/[0.14] bg-[#060809] px-2 text-xs font-mono-num text-[#F3F1EC] outline-none focus:border-[#D4A853] disabled:opacity-45"
    />
  );
}

interface BonusGamesConfigEditorProps {
  value: BonusGamesConfig;
  bigBlind: number;
  disabled?: boolean;
  compact?: boolean;
  radioPrefix?: string;
  onChange: (next: BonusGamesConfig) => void;
}

export function BonusGamesConfigEditor({
  value,
  bigBlind,
  disabled = false,
  compact = false,
  radioPrefix = 'bonus',
  onChange,
}: BonusGamesConfigEditorProps) {
  const safeBb = Math.max(2, Math.floor(bigBlind || 20));
  const unitHint = (unit: BonusBountyUnit, val: number) =>
    unit === 'bb'
      ? `= ${computeBonusChipValue(unit, val, safeBb).toLocaleString()} 筹码`
      : `固定 ${Math.round(val).toLocaleString()}`;

  const anyEnabled =
    value.enable27 || value.enable68 || value.bombPotEnabled || value.bombHandEnabled;

  return (
    <div
      data-testid="bonus-games-config-editor"
      className={`rounded-lg border border-white/[0.1] bg-[#080A0B]/75 ${
        compact ? 'p-3 space-y-3' : 'p-4 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[#F5E4B8]">
            🎯 27 / 68 赏金与 💣 炸弹玩法（可选）
          </div>
          <div className="mt-0.5 text-[10.5px] text-[#838D88]">
            杂色同色均算；仅独赢主池触发（含逼弃），筹码不足时自动截断确保全桌守恒
          </div>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            anyEnabled
              ? 'border border-[#D4A853]/40 bg-[#D4A853]/15 text-[#F5E4B8]'
              : 'border border-white/[0.08] bg-white/[0.03] text-[#7D8882]'
          }`}
        >
          {anyEnabled ? '已开启' : '未开启'}
        </span>
      </div>

      {/* 1. 27 / 68 Bounties */}
      <div className="space-y-2 rounded border border-white/[0.07] bg-[#0C0F11]/80 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-medium text-[#E8EDE9]">
            27 / 68 赏金（独赢主池含逼弃 · 强制亮牌）
          </div>
          <UnitRadioGroup
            name={`${radioPrefix}-bounty-unit`}
            value={value.bountyUnit}
            disabled={disabled}
            testIdPrefix="bonus-bounty"
            onChange={(nextUnit) => {
              const conv = (v: number, defBb: number) =>
                nextUnit === 'chips'
                  ? Math.max(10, Math.round(v * safeBb))
                  : Math.max(0.5, Math.min(200, Math.round((v / safeBb) * 2) / 2 || defBb));
              onChange({
                ...value,
                bountyUnit: nextUnit,
                bounty27Value: conv(value.bounty27Value, 5),
                bounty68Value: conv(value.bounty68Value, 5),
              });
            }}
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#080A0B] px-2.5 py-2">
            <label className="flex items-center gap-2 text-xs text-[#DCE2DF] cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="bonus-enable-27-checkbox"
                disabled={disabled}
                checked={value.enable27}
                onChange={(e) => onChange({ ...value, enable27: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#D4A853]"
              />
              <span>27 赏金（含杂色）</span>
            </label>
            <div className="flex items-center gap-1.5">
              <BonusNumInput
                testId="bonus-27-value-input"
                ariaLabel="27 赏金金额"
                disabled={disabled || !value.enable27}
                value={value.bounty27Value}
                min={value.bountyUnit === 'bb' ? 0.5 : 1}
                max={value.bountyUnit === 'bb' ? 200 : 1_000_000}
                step={value.bountyUnit === 'bb' ? 0.5 : 10}
                integer={value.bountyUnit === 'chips'}
                onCommit={(next) => onChange({ ...value, bounty27Value: next })}
              />
              <span className="text-[10px] text-[#838D88] whitespace-nowrap">
                {value.bountyUnit === 'bb' ? 'BB' : '码'}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded border border-white/[0.06] bg-[#080A0B] px-2.5 py-2">
            <label className="flex items-center gap-2 text-xs text-[#DCE2DF] cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="bonus-enable-68-checkbox"
                disabled={disabled}
                checked={value.enable68}
                onChange={(e) => onChange({ ...value, enable68: e.target.checked })}
                className="h-3.5 w-3.5 accent-[#D4A853]"
              />
              <span>68 赏金（含杂色）</span>
            </label>
            <div className="flex items-center gap-1.5">
              <BonusNumInput
                testId="bonus-68-value-input"
                ariaLabel="68 赏金金额"
                disabled={disabled || !value.enable68}
                value={value.bounty68Value}
                min={value.bountyUnit === 'bb' ? 0.5 : 1}
                max={value.bountyUnit === 'bb' ? 200 : 1_000_000}
                step={value.bountyUnit === 'bb' ? 0.5 : 10}
                integer={value.bountyUnit === 'chips'}
                onCommit={(next) => onChange({ ...value, bounty68Value: next })}
              />
              <span className="text-[10px] text-[#838D88] whitespace-nowrap">
                {value.bountyUnit === 'bb' ? 'BB' : '码'}
              </span>
            </div>
          </div>
        </div>
        {(value.enable27 || value.enable68) && (
          <div className="text-[10px] text-[#8CC9AA]">
            当前每人需赔付：
            {value.enable27 ? ` 27 ${unitHint(value.bountyUnit, value.bounty27Value)}` : ''}
            {value.enable27 && value.enable68 ? ' ·' : ''}
            {value.enable68 ? ` 68 ${unitHint(value.bountyUnit, value.bounty68Value)}` : ''}
          </div>
        )}
      </div>

      {/* 2. Bomb Pot */}
      <div className="space-y-2 rounded border border-white/[0.07] bg-[#0C0F11]/80 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[11px] font-medium text-[#E8EDE9] cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="bonus-bomb-pot-checkbox"
              disabled={disabled}
              checked={value.bombPotEnabled}
              onChange={(e) => onChange({ ...value, bombPotEnabled: e.target.checked })}
              className="h-3.5 w-3.5 accent-[#D4A853]"
            />
            <span>💣 炸弹底池（跳过翻前直接发 3 张翻牌）</span>
          </label>
          <UnitRadioGroup
            name={`${radioPrefix}-bomb-pot-unit`}
            value={value.bombPotUnit}
            disabled={disabled || !value.bombPotEnabled}
            testIdPrefix="bonus-bomb-pot"
            onChange={(nextUnit) =>
              onChange({
                ...value,
                bombPotUnit: nextUnit,
                bombPotValue:
                  nextUnit === 'chips'
                    ? Math.max(10, Math.round(value.bombPotValue * safeBb))
                    : Math.max(0.5, Math.min(200, Math.round((value.bombPotValue / safeBb) * 2) / 2 || 2)),
              })
            }
          />
        </div>
        {value.bombPotEnabled && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-[11px] text-[#B8C2BD]">
            <div className="flex items-center gap-1.5">
              <span>每隔</span>
              <BonusNumInput
                testId="bonus-bomb-every-input"
                ariaLabel="炸弹底池间隔手数"
                disabled={disabled}
                value={value.bombPotEveryHands}
                min={BONUS_BOMB_EVERY_MIN}
                max={BONUS_BOMB_EVERY_MAX}
                step={1}
                integer
                onCommit={(next) => onChange({ ...value, bombPotEveryHands: next })}
              />
              <span>手触发</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span>每人投入</span>
              <BonusNumInput
                testId="bonus-bomb-pot-value-input"
                ariaLabel="炸弹底池每人投入"
                disabled={disabled}
                value={value.bombPotValue}
                min={value.bombPotUnit === 'bb' ? 0.5 : 1}
                max={value.bombPotUnit === 'bb' ? 200 : 1_000_000}
                step={value.bombPotUnit === 'bb' ? 0.5 : 10}
                integer={value.bombPotUnit === 'chips'}
                onCommit={(next) => onChange({ ...value, bombPotValue: next })}
              />
              <span className="text-[10px] text-[#838D88]">
                {value.bombPotUnit === 'bb' ? 'BB' : '码'}（{unitHint(value.bombPotUnit, value.bombPotValue)}）
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 3. Special-Hand Bomb Bounties */}
      <div className="space-y-2 rounded border border-white/[0.07] bg-[#0C0F11]/80 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[11px] font-medium text-[#E8EDE9] cursor-pointer select-none">
            <input
              type="checkbox"
              data-testid="bonus-bomb-hand-checkbox"
              disabled={disabled}
              checked={value.bombHandEnabled}
              onChange={(e) => onChange({ ...value, bombHandEnabled: e.target.checked })}
              className="h-3.5 w-3.5 accent-[#D4A853]"
            />
            <span>💥 特殊牌型炸弹赏金（摊牌独赢主池触发）</span>
          </label>
          <UnitRadioGroup
            name={`${radioPrefix}-bomb-hand-unit`}
            value={value.bombHandUnit}
            disabled={disabled || !value.bombHandEnabled}
            testIdPrefix="bonus-bomb-hand"
            onChange={(nextUnit) => {
              const conv = (v: number, defBb: number) =>
                nextUnit === 'chips'
                  ? Math.max(10, Math.round(v * safeBb))
                  : Math.max(0.5, Math.min(200, Math.round((v / safeBb) * 2) / 2 || defBb));
              onChange({
                ...value,
                bombHandUnit: nextUnit,
                quadsValue: conv(value.quadsValue, 5),
                straightFlushValue: conv(value.straightFlushValue, 10),
                royalFlushValue: conv(value.royalFlushValue, 20),
              });
            }}
          />
        </div>
        {value.bombHandEnabled && (
          <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
            {[
              {
                key: 'quadsValue' as const,
                label: '四条',
                testId: 'bonus-quads-value-input',
                val: value.quadsValue,
              },
              {
                key: 'straightFlushValue' as const,
                label: '同花顺',
                testId: 'bonus-sf-value-input',
                val: value.straightFlushValue,
              },
              {
                key: 'royalFlushValue' as const,
                label: '皇家同花顺',
                testId: 'bonus-rf-value-input',
                val: value.royalFlushValue,
              },
            ].map((item) => (
              <div
                key={item.key}
                className="flex flex-col gap-1 rounded border border-white/[0.06] bg-[#080A0B] px-2.5 py-1.5"
              >
                <div className="flex items-center justify-between text-[11px] text-[#DCE2DF]">
                  <span>{item.label}</span>
                  <span className="text-[10px] text-[#838D88]">
                    {value.bombHandUnit === 'bb' ? 'BB' : '码'}
                  </span>
                </div>
                <BonusNumInput
                  testId={item.testId}
                  ariaLabel={`${item.label}赏金`}
                  disabled={disabled}
                  value={item.val}
                  min={value.bombHandUnit === 'bb' ? 0.5 : 1}
                  max={value.bombHandUnit === 'bb' ? 200 : 1_000_000}
                  step={value.bombHandUnit === 'bb' ? 0.5 : 10}
                  integer={value.bombHandUnit === 'chips'}
                  onCommit={(next) => onChange({ ...value, [item.key]: next })}
                />
                <span className="text-[10px] text-[#8CC9AA]">
                  {unitHint(value.bombHandUnit, item.val)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

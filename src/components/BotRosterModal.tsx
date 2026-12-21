import { useEffect, useState } from 'react';
import { Dices, ShieldAlert, Sliders, Trash2, UserPlus, Users, X } from 'lucide-react';
import {
  BOT_PERSONALITY_PROFILES,
  BOT_STRATEGY_MODE_OPTIONS,
} from '../shared/botPersonalities';
import type {
  BotFillMode,
  BotPersonalityName,
  BotStrategyMode,
  ClientTableView,
} from '../shared/types';

interface BotRosterModalProps {
  open: boolean;
  table: ClientTableView;
  isHost: boolean;
  isReconnecting?: boolean;
  onAddBot: (options?: {
    personality?: BotPersonalityName | 'random';
    strategyMode?: BotStrategyMode;
    customName?: string;
  }) => void;
  onFillBots: (options: {
    targetCount: number;
    mode: BotFillMode;
    personality?: BotPersonalityName;
    strategyMode?: BotStrategyMode;
  }) => void;
  onRemoveBot: (botId: string) => void;
  onUpdateBotSettings: (params: {
    hideBotPersonality?: boolean;
    defaultBotStrategyMode?: BotStrategyMode;
    botId?: string;
    personality?: BotPersonalityName;
    strategyMode?: BotStrategyMode;
  }) => void;
  onClose: () => void;
}

export function BotRosterModal({
  open,
  table,
  isHost,
  isReconnecting = false,
  onAddBot,
  onFillBots,
  onRemoveBot,
  onUpdateBotSettings,
  onClose,
}: BotRosterModalProps) {
  const [selectedPersonality, setSelectedPersonality] = useState<BotPersonalityName | 'random'>('random');
  const [fillMode, setFillMode] = useState<BotFillMode>('mixed');
  const [fillSpecificPersonality, setFillSpecificPersonality] = useState<BotPersonalityName>('hero_caller');
  const [customName, setCustomName] = useState('');
  const [updatedBotFeedbackId, setUpdatedBotFeedbackId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedPersonality('random');
    setFillMode('mixed');
    setFillSpecificPersonality('hero_caller');
    setCustomName('');
    setUpdatedBotFeedbackId(null);
  }, [open, table.roomId]);

  useEffect(() => {
    if (!updatedBotFeedbackId) return;
    const id = window.setTimeout(() => setUpdatedBotFeedbackId(null), 1800);
    return () => window.clearTimeout(id);
  }, [updatedBotFeedbackId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const seatedBots = table.players.filter((p) => p.isBot);
  const canModifySeats =
    isHost &&
    !isReconnecting &&
    !table.isPaused &&
    (table.phase === 'waiting' || table.phase === 'showdown');
  const canAddMore = canModifySeats && table.players.length < 22;
  const activeStrategyMode: BotStrategyMode = table.defaultBotStrategyMode ?? 'balanced';

  const handleAddSingle = () => {
    if (!canAddMore) return;
    onAddBot({
      personality: selectedPersonality,
      strategyMode: activeStrategyMode,
      customName: customName.trim() || undefined,
    });
    setCustomName('');
  };

  const handleFill = (targetCount: number) => {
    if (!canModifySeats || table.players.length >= targetCount) return;
    onFillBots({
      targetCount,
      mode: fillMode,
      personality: fillMode === 'specific' ? fillSpecificPersonality : undefined,
      strategyMode: activeStrategyMode,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI 陪练风格配置"
      data-testid="bot-roster-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden rounded-xl border border-white/[0.12] bg-[#0C0F11] text-[#F3F1EC] shadow-[0_28px_72px_rgba(0,0,0,0.88)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4 shrink-0">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#D4A853]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold tracking-wide text-[#F4EFE4]">
              AI 陪练阵容与风格配置
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭陪练配置"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#8B9691] hover:bg-white/[0.07] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Section 1: Global Bot Strategy Mode & Blind Mode */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#D6DDD9]">全局博弈强度与模式</span>
              {!isHost && <span className="text-[11px] text-[#7D8882]">仅房主可调整</span>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {BOT_STRATEGY_MODE_OPTIONS.map((opt) => {
                const active = activeStrategyMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    disabled={!isHost || isReconnecting}
                    data-testid={`bot-strategy-mode-${opt.mode}`}
                    onClick={() =>
                      onUpdateBotSettings({ defaultBotStrategyMode: opt.mode })
                    }
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                      active
                        ? 'border-[#D4A853]/80 bg-[#D4A853]/14 text-[#F5E4B8]'
                        : 'border-white/[0.08] bg-[#080A0B] text-[#9AA6A0] hover:border-white/[0.16] hover:text-white'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="mt-0.5 text-[10px] leading-snug text-[#7E8A84]">
                      {opt.description}
                    </div>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={Boolean(table.hideBotPersonality)}
              disabled={!isHost || isReconnecting}
              data-testid="toggle-hide-bot-personality"
              onClick={() =>
                onUpdateBotSettings({ hideBotPersonality: !table.hideBotPersonality })
              }
              className="flex w-full items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#080A0C] px-3.5 py-2.5 text-left text-xs text-[#DCE2DF] hover:border-white/[0.15] transition-colors disabled:opacity-50 cursor-pointer"
            >
              <div>
                <div className="font-medium">盲测模式（隐藏陪练风格标签）</div>
                <div className="mt-0.5 text-[11px] text-[#78847E]">
                  开启后牌桌座位仅显示「陪练」，需要通过实战行动自行读出对手是抓鸡狂、岩石还是疯狗
                </div>
              </div>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                  table.hideBotPersonality
                    ? 'border-[#D4A853]/70 bg-[#D4A853]/26'
                    : 'border-white/[0.12] bg-[#161B1D]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                    table.hideBotPersonality
                      ? 'translate-x-[17px] bg-[#F3DFAC]'
                      : 'translate-x-[2px] bg-[#78847E]'
                  }`}
                />
              </span>
            </button>
          </section>

          {/* Section 2: Add Single Bot (Specific or Random) */}
          <section className="space-y-2.5 border-t border-white/[0.07] pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#D6DDD9]">指定或随机添加单个陪练</span>
              <span className="font-mono-num text-[11px] text-[#7D8882]">
                当前 {table.players.length} / 22 人
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={!isHost || isReconnecting}
                data-testid="pick-bot-personality-random"
                onClick={() => setSelectedPersonality('random')}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  selectedPersonality === 'random'
                    ? 'border-[#34D399]/75 bg-[#34D399]/14 text-[#A7F3D0]'
                    : 'border-white/[0.08] bg-[#080A0B] text-[#9AA6A0] hover:text-white'
                }`}
              >
                <Dices className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="font-semibold truncate">随机风格</div>
                  <div className="text-[10px] text-[#7B8781] truncate">9 种打法等概率</div>
                </div>
              </button>

              {BOT_PERSONALITY_PROFILES.map((prof) => {
                const active = selectedPersonality === prof.name;
                return (
                  <button
                    key={prof.name}
                    type="button"
                    disabled={!isHost || isReconnecting}
                    data-testid={`pick-bot-personality-${prof.name}`}
                    title={prof.description}
                    onClick={() => setSelectedPersonality(prof.name)}
                    className={`rounded-md border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      active
                        ? 'border-[#D4A853]/80 bg-[#D4A853]/14 text-[#F5E4B8]'
                        : 'border-white/[0.08] bg-[#080A0B] text-[#9AA6A0] hover:text-white'
                    }`}
                  >
                    <div className="font-semibold truncate">{prof.label}</div>
                    <div className="text-[10px] text-[#7B8781] truncate">{prof.description}</div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                maxLength={16}
                aria-label="自定义陪练昵称"
                disabled={!canAddMore}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSingle();
                  }
                }}
                placeholder="自定义昵称（可选，留空自动命名）"
                className="h-9 flex-1 min-w-[120px] sm:min-w-[160px] rounded-md border border-white/[0.1] bg-[#07090A] px-3 text-xs text-[#F3F1EC] placeholder:text-[#5E6863] focus:border-[#D4A853]/70 focus:outline-none disabled:opacity-50"
              />
              <button
                type="button"
                data-testid="confirm-add-custom-bot-btn"
                disabled={!canAddMore}
                onClick={handleAddSingle}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#D4A853] px-4 text-xs font-semibold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>加入牌桌</span>
              </button>
            </div>
          </section>

          {/* Section 3: Batch Fill Bots */}
          <section className="space-y-2.5 border-t border-white/[0.07] pt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#D6DDD9]">一键补满阵容方式</span>
              {!canModifySeats && isHost && (
                <span className="inline-flex items-center gap-1 text-[11px] text-[#F59E0B]">
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                  {table.isPaused ? '请先继续牌局' : '本局结束后可调整席位'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'mixed', label: '生态混编', desc: '各风格均衡搭配' },
                  { id: 'random', label: '全员随机', desc: '每席独立随机风格' },
                  { id: 'specific', label: '指定特训', desc: '全桌同一种风格' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={!isHost || isReconnecting}
                  data-testid={`fill-mode-${item.id}`}
                  onClick={() => setFillMode(item.id)}
                  className={`rounded-md border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    fillMode === item.id
                      ? 'border-[#D4A853]/80 bg-[#D4A853]/14 text-[#F5E4B8]'
                      : 'border-white/[0.08] bg-[#080A0B] text-[#9AA6A0] hover:text-white'
                  }`}
                >
                  <div className="font-semibold">{item.label}</div>
                  <div className="text-[10px] text-[#7B8781]">{item.desc}</div>
                </button>
              ))}
            </div>

            {fillMode === 'specific' && (
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="fill-specific-style" className="text-[11px] text-[#9AA6A0] shrink-0">
                  特训目标风格：
                </label>
                <select
                  id="fill-specific-style"
                  disabled={!isHost || isReconnecting}
                  value={fillSpecificPersonality}
                  onChange={(e) => setFillSpecificPersonality(e.target.value as BotPersonalityName)}
                  className="h-8 flex-1 min-w-[140px] sm:min-w-[180px] rounded-md border border-white/[0.12] bg-[#07090A] px-2.5 text-xs text-[#F3F1EC] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
                >
                  {BOT_PERSONALITY_PROFILES.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.label} — {p.description}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="roster-fill-6-btn"
                disabled={!canModifySeats || table.players.length >= 6}
                onClick={() => handleFill(6)}
                className="flex-1 inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#D4A853]/45 bg-[#15130D] text-xs font-medium text-[#F0D99F] hover:border-[#D4A853] hover:bg-[#1D1910] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>补满 6 人桌</span>
              </button>
              <button
                type="button"
                data-testid="roster-fill-8-btn"
                disabled={!canModifySeats || table.players.length >= 8}
                onClick={() => handleFill(8)}
                className="flex-1 inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#D4A853]/45 bg-[#15130D] text-xs font-medium text-[#F0D99F] hover:border-[#D4A853] hover:bg-[#1D1910] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>补满 8 人桌</span>
              </button>
            </div>
          </section>

          {/* Section 4: Seated Bots Live Management */}
          <section className="space-y-2 border-t border-white/[0.07] pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#D6DDD9]">
                当前在座 AI 陪练（{seatedBots.length}）
              </span>
              {table.hideBotPersonality && (
                <span className="text-[11px] text-[#8CC9AA]">盲测中：已对玩家隐藏风格</span>
              )}
            </div>

            {seatedBots.length === 0 ? (
              <div className="rounded-md border border-white/[0.06] bg-[#080A0B] px-3 py-4 text-center text-xs text-[#79847E]">
                当前牌桌暂无陪练，可在上方选择风格加入。
              </div>
            ) : (
              <div className="space-y-1.5">
                {seatedBots.map((bot) => (
                  <div
                    key={bot.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/[0.07] bg-[#080A0C] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[#F3F1EC]">
                          {bot.name}
                        </span>
                        <span className="font-mono-num text-[10px] text-[#6F7B75]">
                          #{bot.seatIndex + 1}
                        </span>
                        <span className="font-mono-num text-[10px] text-[#D4A853]">
                          {bot.chips.toLocaleString()}
                        </span>
                        {updatedBotFeedbackId === bot.id && (
                          <span role="status" className="text-[10px] text-[#6EE7B7]">
                            已更新
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isHost ? (
                        <select
                          aria-label={`调整 ${bot.name} 的打法风格`}
                          disabled={isReconnecting}
                          value={bot.botPersonality ?? ''}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            onUpdateBotSettings({
                              botId: bot.id,
                              personality: e.target.value as BotPersonalityName,
                            });
                            setUpdatedBotFeedbackId(bot.id);
                          }}
                          className="h-7 rounded border border-white/[0.12] bg-[#101416] px-2 text-[11px] text-[#E5EAE7] focus:border-[#D4A853] focus:outline-none disabled:opacity-50"
                        >
                          {!bot.botPersonality && (
                            <option value="">盲测隐藏（可重设）</option>
                          )}
                          {BOT_PERSONALITY_PROFILES.map((p) => (
                            <option key={p.name} value={p.name}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[11px] text-[#9AA6A0]">
                          {bot.botPersonalityLabel ?? '盲测隐藏'}
                        </span>
                      )}

                      {isHost && (
                        <button
                          type="button"
                          disabled={!canModifySeats}
                          onClick={() => onRemoveBot(bot.id)}
                          aria-label={`移除 ${bot.name}`}
                          title={!canModifySeats ? '请等待本局结束且非暂停状态后移除' : '移除该陪练'}
                          className="flex h-7 w-7 items-center justify-center rounded border border-white/[0.08] text-[#8E9994] hover:border-[#DC2626]/50 hover:bg-[#DC2626]/15 hover:text-[#FCA5A5] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

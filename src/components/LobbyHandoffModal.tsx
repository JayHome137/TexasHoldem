import { useEffect, useRef, useState } from 'react';
import { ArrowRight, KeyRound, Smartphone, X } from 'lucide-react';
import type { RoomSummary } from '../shared/types';

interface LobbyHandoffModalProps {
  open: boolean;
  rooms: RoomSummary[];
  defaultRoomId: string;
  defaultPlayerName: string;
  onClaimCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  onTakeoverByPin: (params: {
    roomId: string;
    playerName: string;
    pin: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

export function LobbyHandoffModal({
  open,
  rooms,
  defaultRoomId,
  defaultPlayerName,
  onClaimCode,
  onTakeoverByPin,
  onClose,
}: LobbyHandoffModalProps) {
  const [tab, setTab] = useState<'code' | 'pin'>('code');
  const [code, setCode] = useState('');
  const [roomId, setRoomId] = useState(defaultRoomId || 'CLUB01');
  const [playerName, setPlayerName] = useState(defaultPlayerName || '');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      setError(null);
      setCode('');
      setPin('');
      setRoomId(defaultRoomId || rooms[0]?.roomId || 'CLUB01');
      setPlayerName(defaultPlayerName || '');
    }
  }, [open, defaultRoomId, defaultPlayerName, rooms]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cleanCode = code.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      setError('请输入原设备显示的 6 位数字换机码');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await onClaimCode(cleanCode);
      if (!res.ok) {
        setError(res.error ?? '换机码无效或已过期');
        return;
      }
      onClose();
    } catch {
      setError('网络异常，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cleanRoom = roomId.trim().toUpperCase();
    const cleanName = playerName.trim();
    const cleanPin = pin.replace(/\D/g, '').slice(0, 4);
    if (!cleanRoom) {
      setError('请输入房间号');
      return;
    }
    if (!cleanName) {
      setError('请输入你在牌桌中使用的昵称');
      return;
    }
    if (cleanPin.length !== 4) {
      setError('请输入 4 位数字接管口令');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await onTakeoverByPin({
        roomId: cleanRoom,
        playerName: cleanName,
        pin: cleanPin,
      });
      if (!res.ok) {
        setError(res.error ?? '口令校验失败');
        return;
      }
      onClose();
    } catch {
      setError('网络异常，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lobby-handoff-title"
      data-testid="lobby-handoff-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/74 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[408px] overflow-hidden rounded-lg border border-white/[0.1] bg-[#0C0F11] text-[#F3F1EC] shadow-[0_28px_72px_rgba(0,0,0,0.8)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-[#D4A853]" aria-hidden="true" />
              <h2
                id="lobby-handoff-title"
                className="font-display text-base font-bold tracking-tight text-[#F6F3EC]"
              >
                换机续玩 · 接管原座位
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#87928C]">
              无需注册登录，将电脑端或其他设备上的牌桌座位无缝转入本机
            </p>
          </div>
          <button
            type="button"
            data-testid="lobby-handoff-close-btn"
            onClick={onClose}
            aria-label="关闭换机续玩"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#86918B] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-2 border-b border-white/[0.08] bg-[#090B0C] p-1.5 gap-1.5">
          <button
            type="button"
            data-testid="handoff-tab-code"
            onClick={() => {
              setTab('code');
              setError(null);
            }}
            className={`flex h-8 items-center justify-center gap-1.5 rounded text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'code'
                ? 'bg-[#D4A853]/20 text-[#FCE29F] ring-1 ring-[#D4A853]/50'
                : 'text-[#8D9792] hover:text-white'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>6 位换机码</span>
          </button>
          <button
            type="button"
            data-testid="handoff-tab-pin"
            onClick={() => {
              setTab('pin');
              setError(null);
            }}
            className={`flex h-8 items-center justify-center gap-1.5 rounded text-xs font-semibold transition-colors cursor-pointer ${
              tab === 'pin'
                ? 'bg-[#D4A853]/20 text-[#FCE29F] ring-1 ring-[#D4A853]/50'
                : 'text-[#8D9792] hover:text-white'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            <span>昵称 + 4 位口令</span>
          </button>
        </div>

        {tab === 'code' ? (
          <form onSubmit={handleSubmitCode} className="space-y-4 px-5 py-5">
            <div>
              <label
                htmlFor="lobby-handoff-code-input"
                className="block text-xs font-medium text-[#A9B3AE] mb-2"
              >
                输入原设备「换设备」弹窗中的 6 位数字码
              </label>
              <input
                id="lobby-handoff-code-input"
                data-testid="lobby-handoff-code-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoFocus
                placeholder="例如 482913"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  if (error) setError(null);
                }}
                className="font-mono-num h-12 w-full rounded border border-white/[0.14] bg-[#080A0B] px-3 text-center text-2xl font-bold tracking-[0.28em] text-[#FCE29F] placeholder:text-sm placeholder:font-normal placeholder:tracking-normal placeholder:text-[#555E5A] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-[#F87171]">
                {error}
              </p>
            )}

            <button
              type="submit"
              data-testid="lobby-handoff-code-submit"
              disabled={submitting || code.length !== 6}
              className="touch-manipulation flex h-11 w-full items-center justify-center gap-2 rounded bg-[#D4A853] px-4 text-sm font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors cursor-pointer"
            >
              <span>{submitting ? '正在接管座位…' : '立即接管并入桌'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmitPin} className="space-y-3.5 px-5 py-5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="lobby-pin-room-input"
                  className="text-xs font-medium text-[#A9B3AE]"
                >
                  房间号
                </label>
                {rooms.length > 0 && (
                  <div className="flex items-center gap-1 overflow-x-auto max-w-[230px]">
                    {rooms.slice(0, 3).map((r) => (
                      <button
                        key={r.roomId}
                        type="button"
                        onClick={() => setRoomId(r.roomId)}
                        className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] transition-colors cursor-pointer ${
                          roomId.toUpperCase() === r.roomId
                            ? 'bg-[#D4A853]/25 text-[#FCE29F]'
                            : 'bg-white/[0.06] text-[#8D9792] hover:text-white'
                        }`}
                      >
                        {r.roomId}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <input
                id="lobby-pin-room-input"
                data-testid="lobby-pin-room-input"
                type="text"
                maxLength={12}
                placeholder="例如 CLUB01"
                value={roomId}
                onChange={(e) => {
                  setRoomId(e.target.value.toUpperCase());
                  if (error) setError(null);
                }}
                className="font-mono-num h-10 w-full rounded border border-white/[0.12] bg-[#080A0B] px-3 text-sm text-[#E8CF96] placeholder:text-[#555E5A] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="lobby-pin-name-input"
                className="block text-xs font-medium text-[#A9B3AE] mb-1.5"
              >
                牌桌内昵称
              </label>
              <input
                id="lobby-pin-name-input"
                data-testid="lobby-pin-name-input"
                type="text"
                maxLength={18}
                placeholder="输入你在电脑端入座的昵称"
                value={playerName}
                onChange={(e) => {
                  setPlayerName(e.target.value);
                  if (error) setError(null);
                }}
                className="h-10 w-full rounded border border-white/[0.12] bg-[#080A0B] px-3 text-sm text-[#F3F1EC] placeholder:text-[#555E5A] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="lobby-pin-code-input"
                className="block text-xs font-medium text-[#A9B3AE] mb-1.5"
              >
                4 位接管口令
              </label>
              <input
                id="lobby-pin-code-input"
                data-testid="lobby-pin-code-input"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                placeholder="输入入座时或桌内设置的 4 位数字"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  if (error) setError(null);
                }}
                className="font-mono-num h-10 w-full rounded border border-white/[0.12] bg-[#080A0B] px-3 text-sm tracking-[0.25em] text-[#FCE29F] placeholder:tracking-normal placeholder:text-[#555E5A] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-[#F87171]">
                {error}
              </p>
            )}

            <button
              type="submit"
              data-testid="lobby-pin-submit-btn"
              disabled={submitting || pin.length !== 4 || !playerName.trim() || !roomId.trim()}
              className="touch-manipulation flex h-11 w-full items-center justify-center gap-2 rounded bg-[#D4A853] px-4 text-sm font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-45 transition-colors cursor-pointer"
            >
              <span>{submitting ? '正在验证并接管…' : '验证口令并接管座位'}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

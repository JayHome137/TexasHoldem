import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  RotateCw,
  X,
} from 'lucide-react';
import {
  formatShortVersion,
  type AppBuildInfo,
  type RemoteVersionCheck,
  type VersionApiResponse,
} from '../shared/buildInfo';

interface VersionUpdateModalProps {
  open: boolean;
  clientBuild: AppBuildInfo;
  serverInfo: VersionApiResponse | null;
  effectiveRemote: RemoteVersionCheck | null;
  clientNeedsReload: boolean;
  checking: boolean;
  updating: boolean;
  updateError: string | null;
  needsForceConfirm: boolean;
  onCheckNow: () => void;
  onTriggerUpdate: (force?: boolean) => void;
  onReloadClient: () => void;
  onClose: () => void;
}

export function VersionUpdateModal({
  open,
  clientBuild,
  serverInfo,
  effectiveRemote,
  clientNeedsReload,
  checking,
  updating,
  updateError,
  needsForceConfirm,
  onCheckNow,
  onTriggerUpdate,
  onReloadClient,
  onClose,
}: VersionUpdateModalProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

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

  const serverBuild = serverInfo?.current ?? clientBuild;
  const currentVersionText = formatShortVersion(serverBuild);
  const latestVersionText = effectiveRemote?.latestVersion
    ? formatShortVersion({ version: effectiveRemote.latestVersion })
    : null;
  const capability = serverInfo?.updateCapability;
  const job = serverInfo?.updateJob;
  const hasRemoteUpdate = effectiveRemote?.status === 'update_available';
  const isUpToDate = !clientNeedsReload && effectiveRemote?.status === 'up_to_date';
  const isJobRunning = updating || job?.status === 'running';

  const handleCopyCommand = async () => {
    const cmd = capability?.manualCommand;
    if (!cmd) return;
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(cmd);
        ok = true;
      } catch {
        // Fall through to execCommand fallback on HTTP LAN origins
      }
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = cmd;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, cmd.length);
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } else {
      window.prompt('复制更新命令：', cmd);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="版本与更新"
      data-testid="version-update-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/74 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-[400px] flex-col overflow-hidden rounded-xl border border-white/[0.12] bg-[#0B0E10] text-[#F3F1EC] shadow-[0_24px_64px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-5 sm:py-3.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base font-bold tracking-tight text-[#F6E9C8]">
              版本与更新
            </h2>
            <span
              data-testid="modal-current-version"
              className="rounded border border-[#D4A853]/40 bg-[#D4A853]/12 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#F0DFB3]"
            >
              {currentVersionText}
            </span>
          </div>
          <button
            type="button"
            data-testid="close-version-modal-btn"
            aria-label="关闭版本弹窗"
            onClick={onClose}
            className="touch-manipulation flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#9AA5A0] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 sm:px-5 sm:py-4 space-y-4">
          {/* Status Banner */}
          {clientNeedsReload ? (
            <div
              data-testid="version-status-reload"
              className="rounded-lg border border-[#34D399]/50 bg-[#0D211A]/90 p-3.5 text-xs text-[#D1FAE5] space-y-2.5"
            >
              <div className="flex items-center gap-2 font-semibold text-[#6EE7B7]">
                <RotateCw className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>新版 {currentVersionText} 已就绪</span>
              </div>
              <p className="text-[11px] text-[#A7F3D0]/85">
                服务已完成自动更新，点击刷新即可进入最新版本。
              </p>
              <button
                type="button"
                data-testid="reload-client-btn"
                onClick={onReloadClient}
                className="touch-manipulation flex h-8 w-full items-center justify-center gap-1.5 rounded bg-[#34D399] px-3 text-xs font-bold text-[#071912] hover:bg-[#6EE7B7] transition-colors cursor-pointer"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>立即刷新页面</span>
              </button>
            </div>
          ) : hasRemoteUpdate ? (
            <div
              data-testid="version-status-update-available"
              className="rounded-lg border border-[#D4A853]/55 bg-gradient-to-r from-[#21190C] to-[#17120D] p-3.5 text-xs"
            >
              <div className="flex items-center gap-2 font-semibold text-[#FCE29F]">
                <ArrowUpCircle className="h-4 w-4 shrink-0 text-[#D4A853]" aria-hidden="true" />
                <span>
                  发现新版本
                  {latestVersionText && latestVersionText !== currentVersionText
                    ? ` ${latestVersionText}`
                    : ''}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#B9B2A5]">
                点击下方按钮后将自动完成拉取、构建并重启服务。
              </p>
            </div>
          ) : isUpToDate ? (
            <div
              data-testid="version-status-up-to-date"
              className="flex items-center gap-2.5 rounded-lg border border-[#34D399]/35 bg-[#0D1E18]/80 px-3.5 py-3 text-xs text-[#A7F3D0]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
              <span>当前已是最新版本（{currentVersionText}）</span>
            </div>
          ) : (
            <div
              data-testid="version-status-unknown"
              className="flex items-center gap-2.5 rounded-lg border border-white/[0.1] bg-[#101417] px-3.5 py-3 text-xs text-[#9BA5A0]"
            >
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${checking ? 'animate-spin text-[#D4A853]' : ''}`}
                aria-hidden="true"
              />
              <span>{checking ? '正在检查新版本…' : '点击下方「检查更新」检测是否有新版本'}</span>
            </div>
          )}

          {/* Action Area (only shown when a newer GitHub Release exists or an update job is active) */}
          {!clientNeedsReload && (hasRemoteUpdate || isJobRunning || (job && job.status !== 'idle')) && (
            <div className="space-y-2.5">
              {hasRemoteUpdate && (
                capability?.canRemoteTrigger ? (
                  <>
                    {needsForceConfirm && (
                      <div className="rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/10 p-3 text-[11px] text-[#FDE68A] space-y-2">
                        <div className="flex items-center gap-1.5 font-medium">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            当前有 {serverInfo?.activeTablesCount ?? 1} 张牌桌正在对局，更新重启会中断当前手牌。
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid="force-manual-update-btn"
                          disabled={isJobRunning}
                          onClick={() => onTriggerUpdate(true)}
                          className="touch-manipulation rounded bg-[#F59E0B] px-3 py-1.5 text-[11px] font-bold text-[#140F06] hover:bg-[#FBBF24] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          确认立即更新
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      data-testid="trigger-manual-update-btn"
                      disabled={isJobRunning}
                      onClick={() => onTriggerUpdate(false)}
                      className="touch-manipulation flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#D4A853] px-4 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <ArrowUpCircle
                        className={`h-4 w-4 ${isJobRunning ? 'animate-pulse' : ''}`}
                        aria-hidden="true"
                      />
                      <span>
                        {isJobRunning
                          ? '正在自动更新中，请稍候…'
                          : latestVersionText
                            ? `立即更新至 ${latestVersionText}`
                            : '立即更新'}
                      </span>
                    </button>
                  </>
                ) : (
                  capability?.manualCommand && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-[#949E99]">
                        当前环境暂未开启一键更新，可复制命令在主机执行：
                      </div>
                      <div className="flex items-center gap-2 rounded border border-white/[0.1] bg-[#07090A] px-2.5 py-2">
                        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono-num text-[11px] text-[#E8CF96]">
                          {capability.manualCommand}
                        </code>
                        <button
                          type="button"
                          data-testid="copy-update-cmd-btn"
                          onClick={() => void handleCopyCommand()}
                          className="touch-manipulation inline-flex h-7 shrink-0 items-center gap-1 rounded border border-white/[0.12] px-2 text-[11px] text-[#CBD3CF] hover:border-[#D4A853]/50 hover:text-white transition-colors cursor-pointer"
                        >
                          {copiedCmd ? (
                            <>
                              <Check className="h-3 w-3 text-[#34D399]" aria-hidden="true" />
                              <span className="text-[#34D399]">已复制</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" aria-hidden="true" />
                              <span>复制</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )
                )
              )}

              {updateError && !needsForceConfirm && (
                <p role="alert" className="text-[11px] text-[#FCA5A5]">
                  {updateError}
                </p>
              )}

              {job && job.status !== 'idle' && (
                <div
                  data-testid="update-job-log"
                  className="rounded-lg border border-white/[0.08] bg-[#07090A] px-3 py-2.5 text-xs space-y-1"
                >
                  <div
                    className={`font-semibold ${
                      job.status === 'succeeded'
                        ? 'text-[#6EE7B7]'
                        : job.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : 'text-[#F5E4B8]'
                    }`}
                  >
                    {job.status === 'running'
                      ? '更新进行中…'
                      : job.status === 'succeeded'
                        ? '更新已完成'
                        : '更新失败'}
                  </div>
                  {job.message && (
                    <div className="text-[11px] text-[#B5C0BA]">{job.message}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-[#090B0C] px-4 py-3 sm:px-5 shrink-0">
          <button
            type="button"
            data-testid="check-update-now-btn"
            disabled={checking || isJobRunning}
            onClick={onCheckNow}
            className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded border border-white/[0.12] px-3 text-xs text-[#D6DDD9] hover:border-[#D4A853]/50 hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${checking ? 'animate-spin text-[#D4A853]' : ''}`}
              aria-hidden="true"
            />
            <span>{checking ? '检查中…' : '检查更新'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="touch-manipulation h-8 rounded bg-white/[0.1] px-4 text-xs font-medium text-[#F3F1EC] hover:bg-white/[0.16] transition-colors cursor-pointer"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

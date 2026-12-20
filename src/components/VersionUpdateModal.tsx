import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  RotateCw,
  Terminal,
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

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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
  const capability = serverInfo?.updateCapability;
  const job = serverInfo?.updateJob;
  const hasRemoteUpdate = effectiveRemote?.status === 'update_available';
  const isUpToDate = !clientNeedsReload && effectiveRemote?.status === 'up_to_date';
  const isJobRunning = updating || job?.status === 'running';

  const handleCopyCommand = async () => {
    const cmd = capability?.manualCommand;
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      window.prompt('复制更新命令：', cmd);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="版本信息与手动更新"
      data-testid="version-update-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/74 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-[500px] flex-col overflow-hidden rounded-xl border border-white/[0.12] bg-[#0B0E10] text-[#F3F1EC] shadow-[0_24px_64px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F6E9C8]">
              版本与系统更新
            </h2>
            <span
              data-testid="modal-current-version"
              className="rounded border border-[#D4A853]/40 bg-[#D4A853]/12 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#F0DFB3]"
            >
              {formatShortVersion(serverBuild)}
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
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Status Banner */}
          {clientNeedsReload ? (
            <div
              data-testid="version-status-reload"
              className="rounded-lg border border-[#34D399]/50 bg-[#0D211A]/90 p-3.5 text-xs text-[#D1FAE5]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#6EE7B7]">
                  <RotateCw className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>服务端已升级至新版（{serverBuild.shortSha}）</span>
                </div>
                <button
                  type="button"
                  data-testid="reload-client-btn"
                  onClick={onReloadClient}
                  className="touch-manipulation rounded bg-[#34D399] px-3 py-1 text-[11px] font-bold text-[#071912] hover:bg-[#6EE7B7] transition-colors cursor-pointer"
                >
                  立即刷新页面
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-[#A7F3D0]/85">
                当前浏览器仍缓存旧前端版本（{clientBuild.shortSha}），刷新即可生效。
              </p>
            </div>
          ) : hasRemoteUpdate && effectiveRemote ? (
            <div
              data-testid="version-status-update-available"
              className="rounded-lg border border-[#D4A853]/55 bg-gradient-to-r from-[#21190C] to-[#17120D] p-3.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#FCE29F]">
                  <ArrowUpCircle className="h-4 w-4 shrink-0 text-[#D4A853]" aria-hidden="true" />
                  <span>发现新版本 · {effectiveRemote.latestShortSha}</span>
                </div>
                {effectiveRemote.compareUrl && (
                  <a
                    href={effectiveRemote.compareUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[#E8CF96] hover:underline"
                  >
                    <span>变更记录</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
              {effectiveRemote.latestMessage && (
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#E5E2D9]">
                  {effectiveRemote.latestMessage}
                </p>
              )}
              {effectiveRemote.latestDate && (
                <p className="mt-1 font-mono-num text-[10.5px] text-[#9A9388]">
                  发布时间：{formatDateTime(effectiveRemote.latestDate)}
                </p>
              )}
            </div>
          ) : isUpToDate ? (
            <div
              data-testid="version-status-up-to-date"
              className="flex items-center gap-2.5 rounded-lg border border-[#34D399]/35 bg-[#0D1E18]/80 px-3.5 py-2.5 text-xs text-[#A7F3D0]"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
              <span>当前已是远端 `{serverBuild.branch}` 分支最新版本。</span>
            </div>
          ) : (
            <div
              data-testid="version-status-unknown"
              className="flex items-center gap-2.5 rounded-lg border border-white/[0.1] bg-[#101417] px-3.5 py-2.5 text-xs text-[#9BA5A0]"
            >
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${checking ? 'animate-spin text-[#D4A853]' : ''}`}
                aria-hidden="true"
              />
              <span>
                {checking
                  ? '正在检查远端最新提交…'
                  : effectiveRemote?.error || '点击下方「检查更新」检测远端新版本'}
              </span>
            </div>
          )}

          {/* Build Info Details */}
          <div className="rounded-lg border border-white/[0.08] bg-[#080A0C] p-3.5 text-xs space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-[10.5px] text-[#7D8782]">服务端版本</div>
                <div className="mt-0.5 font-mono-num font-semibold text-[#F3F1EC]">
                  {formatShortVersion(serverBuild)}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-[#7D8782]">客户端版本</div>
                <div className="mt-0.5 font-mono-num font-semibold text-[#C8D2CD]">
                  {formatShortVersion(clientBuild)}
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-[#7D8782]">代码仓库 / 分支</div>
                <div className="mt-0.5 font-mono-num text-[11px] text-[#B5C0BA] truncate">
                  {serverBuild.repo} ({serverBuild.branch})
                </div>
              </div>
              <div>
                <div className="text-[10.5px] text-[#7D8782]">构建时间</div>
                <div className="mt-0.5 font-mono-num text-[11px] text-[#B5C0BA]">
                  {formatDateTime(serverBuild.builtAt)}
                </div>
              </div>
            </div>
            {serverBuild.commitSubject && (
              <div className="border-t border-white/[0.06] pt-2">
                <div className="text-[10.5px] text-[#7D8782]">当前提交说明</div>
                <div className="mt-0.5 text-[11.5px] text-[#CBD3CF] leading-snug">
                  {serverBuild.commitSubject}
                </div>
              </div>
            )}
          </div>

          {/* Manual Update Section */}
          <div className="rounded-lg border border-white/[0.08] bg-[#0D1013] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F0EDE6]">
                <Terminal className="h-3.5 w-3.5 text-[#D4A853]" aria-hidden="true" />
                <span>手动更新</span>
              </div>
              <span className="text-[10.5px] text-[#85908B]">
                {capability?.canRemoteTrigger ? '支持一键触发更新' : '命令行部署模式'}
              </span>
            </div>

            {capability?.hint && (
              <p className="text-[11px] leading-relaxed text-[#949E99]">{capability.hint}</p>
            )}

            {capability?.canRemoteTrigger ? (
              <div className="space-y-2.5">
                {needsForceConfirm && (
                  <div className="rounded border border-[#F59E0B]/45 bg-[#F59E0B]/10 p-2.5 text-[11px] text-[#FDE68A] space-y-2">
                    <div className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        当前有 {serverInfo?.activeTablesCount ?? 1} 张牌桌正在对局中，更新重启将中断当前手牌。
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="force-manual-update-btn"
                      disabled={isJobRunning}
                      onClick={() => onTriggerUpdate(true)}
                      className="touch-manipulation rounded bg-[#F59E0B] px-3 py-1 text-[11px] font-bold text-[#140F06] hover:bg-[#FBBF24] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      确认强制立即更新
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  data-testid="trigger-manual-update-btn"
                  disabled={isJobRunning}
                  onClick={() => onTriggerUpdate(false)}
                  className="touch-manipulation flex h-9 w-full items-center justify-center gap-2 rounded bg-[#D4A853] px-4 text-xs font-bold text-[#0F1210] hover:bg-[#E1B968] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <ArrowUpCircle
                    className={`h-4 w-4 ${isJobRunning ? 'animate-pulse' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {isJobRunning
                      ? '正在拉取并构建新版本，请稍候…'
                      : hasRemoteUpdate
                        ? `立即更新至 ${effectiveRemote?.latestShortSha ?? '最新版'}`
                        : '手动拉取并重新构建'}
                  </span>
                </button>
              </div>
            ) : (
              capability?.manualCommand && (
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
                className="rounded border border-white/[0.08] bg-[#07090A] p-2.5 text-[11px] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold ${
                      job.status === 'succeeded'
                        ? 'text-[#6EE7B7]'
                        : job.status === 'failed'
                          ? 'text-[#FCA5A5]'
                          : 'text-[#F5E4B8]'
                    }`}
                  >
                    {job.status === 'running'
                      ? '更新执行中…'
                      : job.status === 'succeeded'
                        ? '更新已完成'
                        : '更新失败'}
                  </span>
                  {job.startedAt && (
                    <span className="font-mono-num text-[10px] text-[#7A847F]">
                      {formatDateTime(new Date(job.startedAt).toISOString())}
                    </span>
                  )}
                </div>
                {job.message && <div className="text-[#CBD3CF]">{job.message}</div>}
                {job.logs.length > 0 && (
                  <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap break-all rounded bg-black/50 p-2 font-mono-num text-[10px] leading-relaxed text-[#9AA6A1]">
                    {job.logs.slice(-12).join('\n')}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-[#090B0C] px-5 py-3">
          <button
            type="button"
            data-testid="check-update-now-btn"
            disabled={checking}
            onClick={onCheckNow}
            className="touch-manipulation inline-flex h-8 items-center gap-1.5 rounded border border-white/[0.12] px-3 text-xs text-[#D6DDD9] hover:border-[#D4A853]/50 hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${checking ? 'animate-spin text-[#D4A853]' : ''}`}
              aria-hidden="true"
            />
            <span>{checking ? '检查中…' : '检查更新'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onReloadClient}
              className="touch-manipulation h-8 rounded border border-white/[0.12] px-3 text-xs text-[#B5C0BA] hover:text-white transition-colors cursor-pointer"
            >
              刷新界面
            </button>
            <button
              type="button"
              onClick={onClose}
              className="touch-manipulation h-8 rounded bg-white/[0.1] px-3.5 text-xs font-medium text-[#F3F1EC] hover:bg-white/[0.16] transition-colors cursor-pointer"
            >
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

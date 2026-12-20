export interface AppBuildInfo {
  version: string;
  commitSha: string;
  shortSha: string;
  commitSubject: string;
  committedAt: string;
  builtAt: string;
  repo: string;
  branch: string;
}

export type RemoteUpdateStatus =
  | 'up_to_date'
  | 'update_available'
  | 'offline'
  | 'error';

export interface RemoteVersionCheck {
  status: RemoteUpdateStatus;
  checkedAt: number;
  source: 'server' | 'client';
  latestSha?: string;
  latestShortSha?: string;
  latestMessage?: string;
  latestDate?: string;
  compareUrl?: string;
  error?: string;
}

export interface UpdateCapability {
  canRemoteTrigger: boolean;
  mode: 'trigger_file' | 'command' | 'manual_cli';
  hint: string;
  manualCommand: string;
}

export interface UpdateJobState {
  status: 'idle' | 'running' | 'succeeded' | 'failed';
  startedAt: number | null;
  finishedAt: number | null;
  requestedBy?: string | null;
  targetSha?: string | null;
  message?: string | null;
  logs: string[];
}

export interface VersionApiResponse {
  current: AppBuildInfo;
  remote: RemoteVersionCheck;
  updateCapability: UpdateCapability;
  updateJob: UpdateJobState;
  activeTablesCount: number;
}

export function isUpdateNewer(currentSha: string, latestSha?: string | null): boolean {
  if (!latestSha || !currentSha) return false;
  const cur = currentSha.trim().toLowerCase();
  const lat = latestSha.trim().toLowerCase();
  if (!cur || !lat || cur === 'unknown' || cur === 'dev') return false;
  if (cur === lat) return false;
  if (lat.startsWith(cur) || cur.startsWith(lat)) return false;
  return true;
}

export function formatShortVersion(info: Pick<AppBuildInfo, 'version' | 'shortSha'>): string {
  const v = info.version.startsWith('v') ? info.version : `v${info.version}`;
  return info.shortSha && info.shortSha !== 'dev' ? `${v} · ${info.shortSha}` : v;
}

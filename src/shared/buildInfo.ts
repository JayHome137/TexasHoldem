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
  latestVersion?: string;
  latestTag?: string;
  latestSha?: string;
  latestShortSha?: string;
  latestMessage?: string;
  latestDate?: string;
  compareUrl?: string;
  releaseUrl?: string;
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
  targetTag?: string | null;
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

export function normalizeSemver(version?: string | null): string | null {
  if (!version) return null;
  const cleaned = version.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$/.exec(cleaned);
  if (!match) return null;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3] ?? 0)}`;
}

export function compareSemver(a?: string | null, b?: string | null): number {
  const na = normalizeSemver(a);
  const nb = normalizeSemver(b);
  if (!na || !nb) return 0;
  const pa = na.split('.').map(Number);
  const pb = nb.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isVersionNewer(
  currentVersion?: string | null,
  latestVersion?: string | null
): boolean {
  const cur = normalizeSemver(currentVersion);
  const lat = normalizeSemver(latestVersion);
  if (!cur || !lat) return false;
  return compareSemver(lat, cur) > 0;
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

export function formatShortVersion(info: Pick<AppBuildInfo, 'version'>): string {
  const cleaned = info.version.trim();
  return cleaned.startsWith('v') || cleaned.startsWith('V')
    ? `v${cleaned.slice(1)}`
    : `v${cleaned}`;
}

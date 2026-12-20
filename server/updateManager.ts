import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  isUpdateNewer,
  type AppBuildInfo,
  type RemoteVersionCheck,
  type UpdateCapability,
  type UpdateJobState,
  type VersionApiResponse,
} from '../src/shared/buildInfo';

const DEFAULT_REPO = 'JayHome137/TexasHoldem';
const DEFAULT_BRANCH = 'main';
const CHECK_CACHE_TTL_MS = 5 * 60 * 1000;

function runGitSafe(cmd: string, cwd: string): string {
  try {
    return execSync(cmd, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2500 })
      .toString('utf8')
      .trim();
  } catch {
    return '';
  }
}

export function loadServerBuildInfo(baseDirs: string[]): AppBuildInfo {
  for (const dir of baseDirs) {
    const candidate = path.resolve(dir, 'build-info.json');
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Partial<AppBuildInfo>;
        if (parsed.version && parsed.commitSha) {
          return {
            version: String(parsed.version),
            commitSha: String(parsed.commitSha),
            shortSha: String(parsed.shortSha || parsed.commitSha.slice(0, 7)),
            commitSubject: String(parsed.commitSubject || ''),
            committedAt: String(parsed.committedAt || ''),
            builtAt: String(parsed.builtAt || ''),
            repo: String(parsed.repo || process.env.UPDATE_GITHUB_REPO || DEFAULT_REPO),
            branch: String(parsed.branch || process.env.UPDATE_GITHUB_BRANCH || DEFAULT_BRANCH),
          };
        }
      } catch {
        // fall through
      }
    }
  }

  const cwd = process.cwd();
  let pkgVersion = '1.2.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')) as {
      version?: string;
    };
    if (pkg.version) pkgVersion = pkg.version;
  } catch {
    // ignore
  }
  const commitSha = runGitSafe('git rev-parse HEAD', cwd) || 'unknown';
  const shortSha = commitSha !== 'unknown' ? commitSha.slice(0, 7) : 'dev';
  const commitSubject = runGitSafe('git log -1 --pretty=%s', cwd);
  const committedAt = runGitSafe('git log -1 --pretty=%cI', cwd);
  const branch =
    process.env.UPDATE_GITHUB_BRANCH?.trim() ||
    runGitSafe('git rev-parse --abbrev-ref HEAD', cwd) ||
    DEFAULT_BRANCH;

  return {
    version: pkgVersion,
    commitSha,
    shortSha,
    commitSubject,
    committedAt,
    builtAt: new Date().toISOString(),
    repo: process.env.UPDATE_GITHUB_REPO?.trim() || DEFAULT_REPO,
    branch: branch === 'HEAD' ? DEFAULT_BRANCH : branch,
  };
}

export interface UpdateManagerOptions {
  buildInfo: AppBuildInfo;
  dataDir: string;
  triggerFilePath?: string;
  statusFilePath?: string;
  updateCommand?: string;
  fetchImpl?: typeof fetch;
}

export class UpdateManager {
  readonly buildInfo: AppBuildInfo;
  private readonly triggerFilePath: string | null;
  private readonly statusFilePath: string | null;
  private readonly updateCommand: string | null;
  private readonly fetchImpl: typeof fetch;

  private cachedRemote: RemoteVersionCheck | null = null;
  private inMemoryJob: UpdateJobState = {
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    requestedBy: null,
    targetSha: null,
    message: null,
    logs: [],
  };

  constructor(opts: UpdateManagerOptions) {
    this.buildInfo = opts.buildInfo;
    this.triggerFilePath = opts.triggerFilePath?.trim() || null;
    this.statusFilePath =
      opts.statusFilePath?.trim() ||
      (this.triggerFilePath ? path.join(path.dirname(this.triggerFilePath), 'update-status.json') : null);
    this.updateCommand = opts.updateCommand?.trim() || null;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  getCapability(): UpdateCapability {
    if (this.triggerFilePath) {
      return {
        canRemoteTrigger: true,
        mode: 'trigger_file',
        hint: '已启用宿主安全更新器，点击手动更新将自动拉取最新代码、重建并重启服务。',
        manualCommand: `git pull origin ${this.buildInfo.branch} && npm run build`,
      };
    }
    if (this.updateCommand) {
      return {
        canRemoteTrigger: true,
        mode: 'command',
        hint: '已配置服务端更新脚本，点击手动更新将在后台拉取并重建。',
        manualCommand: this.updateCommand,
      };
    }
    return {
      canRemoteTrigger: false,
      mode: 'manual_cli',
      hint: '当前为标准只读/容器部署模式，可复制下方命令在宿主机一键更新，更新后刷新页面即可。',
      manualCommand: `git pull origin ${this.buildInfo.branch} && docker compose up -d --build`,
    };
  }

  readJobState(): UpdateJobState {
    if (this.statusFilePath && fs.existsSync(this.statusFilePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.statusFilePath, 'utf8')) as Partial<UpdateJobState>;
        if (
          raw.status === 'idle' ||
          raw.status === 'running' ||
          raw.status === 'succeeded' ||
          raw.status === 'failed'
        ) {
          return {
            status: raw.status,
            startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : null,
            finishedAt: typeof raw.finishedAt === 'number' ? raw.finishedAt : null,
            requestedBy: typeof raw.requestedBy === 'string' ? raw.requestedBy : null,
            targetSha: typeof raw.targetSha === 'string' ? raw.targetSha : null,
            message: typeof raw.message === 'string' ? raw.message : null,
            logs: Array.isArray(raw.logs) ? raw.logs.map(String).slice(-40) : [],
          };
        }
      } catch {
        // fall through to in-memory job
      }
    }
    return {
      ...this.inMemoryJob,
      logs: [...this.inMemoryJob.logs],
    };
  }

  async checkRemoteVersion(forceRefresh = false): Promise<RemoteVersionCheck> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.cachedRemote &&
      now - this.cachedRemote.checkedAt < CHECK_CACHE_TTL_MS
    ) {
      return this.cachedRemote;
    }

    const repo = this.buildInfo.repo || DEFAULT_REPO;
    const branch = this.buildInfo.branch || DEFAULT_BRANCH;
    const url = `https://api.github.com/repos/${encodeURIComponent(repo.split('/')[0])}/${encodeURIComponent(repo.split('/')[1] ?? 'TexasHoldem')}/commits/${encodeURIComponent(branch)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await this.fetchImpl(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `velvet-holdem/${this.buildInfo.version}`,
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        const result: RemoteVersionCheck = {
          status: 'error',
          checkedAt: now,
          source: 'server',
          error: `GitHub 返回 HTTP ${res.status}`,
        };
        this.cachedRemote = result;
        return result;
      }
      const data = (await res.json()) as {
        sha?: string;
        html_url?: string;
        commit?: { message?: string; committer?: { date?: string }; author?: { date?: string } };
      };
      const latestSha = typeof data.sha === 'string' ? data.sha : '';
      if (!latestSha) {
        const result: RemoteVersionCheck = {
          status: 'error',
          checkedAt: now,
          source: 'server',
          error: '未解析到最新提交 SHA',
        };
        this.cachedRemote = result;
        return result;
      }
      const hasUpdate = isUpdateNewer(this.buildInfo.commitSha, latestSha);
      let latestVersion: string | undefined;
      if (hasUpdate) {
        try {
          const [owner, repoName] = repo.split('/');
          if (owner && repoName) {
            const pkgRes = await this.fetchImpl(
              `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/${encodeURIComponent(branch)}/package.json`,
              { signal: controller.signal }
            );
            if (pkgRes.ok) {
              const pkgJson = (await pkgRes.json()) as { version?: string };
              if (typeof pkgJson.version === 'string' && pkgJson.version.trim()) {
                latestVersion = pkgJson.version.trim();
              }
            }
          }
        } catch {
          // optional version lookup
        }
      }
      const firstLine = String(data.commit?.message ?? '').split('\n')[0].trim();
      const latestDate = data.commit?.committer?.date || data.commit?.author?.date || undefined;
      const compareUrl =
        hasUpdate && this.buildInfo.commitSha !== 'unknown'
          ? `https://github.com/${repo}/compare/${this.buildInfo.shortSha}...${latestSha.slice(0, 7)}`
          : data.html_url || `https://github.com/${repo}/commits/${branch}`;
      const result: RemoteVersionCheck = {
        status: hasUpdate ? 'update_available' : 'up_to_date',
        checkedAt: now,
        source: 'server',
        latestVersion,
        latestSha,
        latestShortSha: latestSha.slice(0, 7),
        latestMessage: firstLine,
        latestDate,
        compareUrl,
      };
      this.cachedRemote = result;
      return result;
    } catch {
      const result: RemoteVersionCheck = {
        status: 'offline',
        checkedAt: now,
        source: 'server',
        error: '服务端处于离线/内网隔离环境，将由浏览器直接检测更新',
      };
      this.cachedRemote = result;
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  async getVersionPayload(opts: {
    refresh?: boolean;
    activeTablesCount: number;
  }): Promise<VersionApiResponse> {
    const remote = await this.checkRemoteVersion(Boolean(opts.refresh));
    return {
      current: this.buildInfo,
      remote,
      updateCapability: this.getCapability(),
      updateJob: this.readJobState(),
      activeTablesCount: opts.activeTablesCount,
    };
  }

  triggerManualUpdate(params: {
    requestedBy?: string | null;
    targetSha?: string | null;
  }): { ok: boolean; error?: string; job: UpdateJobState } {
    const currentJob = this.readJobState();
    if (
      currentJob.status === 'running' &&
      currentJob.startedAt &&
      Date.now() - currentJob.startedAt < 10 * 60 * 1000
    ) {
      return { ok: false, error: '更新任务正在执行中，请稍候…', job: currentJob };
    }

    const cap = this.getCapability();
    if (!cap.canRemoteTrigger) {
      return {
        ok: false,
        error: '当前部署环境未开启服务端一键更新，请复制命令手动执行',
        job: currentJob,
      };
    }

    const now = Date.now();
    const nextJob: UpdateJobState = {
      status: 'running',
      startedAt: now,
      finishedAt: null,
      requestedBy: params.requestedBy ?? 'web-ui',
      targetSha: params.targetSha ?? null,
      message: '已提交更新任务，正在拉取最新代码并构建…',
      logs: [`[${new Date(now).toISOString()}] 收到手动更新请求`],
    };

    if (this.triggerFilePath) {
      try {
        fs.mkdirSync(path.dirname(this.triggerFilePath), { recursive: true });
        if (this.statusFilePath) {
          fs.writeFileSync(this.statusFilePath, `${JSON.stringify(nextJob, null, 2)}\n`);
        }
        const requestPayload = {
          requestedAt: now,
          requestedBy: nextJob.requestedBy,
          currentSha: this.buildInfo.commitSha,
          targetSha: nextJob.targetSha,
          repo: this.buildInfo.repo,
          branch: this.buildInfo.branch,
        };
        fs.writeFileSync(this.triggerFilePath, `${JSON.stringify(requestPayload, null, 2)}\n`);
        this.inMemoryJob = nextJob;
        return { ok: true, job: nextJob };
      } catch (err) {
        const failed: UpdateJobState = {
          ...nextJob,
          status: 'failed',
          finishedAt: Date.now(),
          message: `写入更新触发文件失败: ${err instanceof Error ? err.message : String(err)}`,
        };
        this.inMemoryJob = failed;
        return { ok: false, error: failed.message ?? '更新触发失败', job: failed };
      }
    }

    if (this.updateCommand) {
      this.inMemoryJob = nextJob;
      const child = spawn('/bin/sh', ['-lc', this.updateCommand], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          UPDATE_TARGET_SHA: nextJob.targetSha ?? '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const pushLines = (chunk: Buffer) => {
        const lines = chunk
          .toString('utf8')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          this.inMemoryJob.logs.push(...lines);
          if (this.inMemoryJob.logs.length > 40) {
            this.inMemoryJob.logs.splice(0, this.inMemoryJob.logs.length - 40);
          }
        }
      };
      child.stdout?.on('data', pushLines);
      child.stderr?.on('data', pushLines);
      child.on('close', (code) => {
        this.inMemoryJob.finishedAt = Date.now();
        if (code === 0) {
          this.inMemoryJob.status = 'succeeded';
          this.inMemoryJob.message = '更新构建完成，正在重启服务或等待刷新。';
        } else {
          this.inMemoryJob.status = 'failed';
          this.inMemoryJob.message = `更新脚本退出码 ${code ?? 'unknown'}`;
        }
      });
      child.on('error', (err) => {
        this.inMemoryJob.finishedAt = Date.now();
        this.inMemoryJob.status = 'failed';
        this.inMemoryJob.message = `启动更新脚本失败: ${err.message}`;
      });
      return { ok: true, job: nextJob };
    }

    return { ok: false, error: '未配置更新通道', job: currentJob };
  }
}

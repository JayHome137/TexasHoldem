import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const rootDir = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

function runGit(cmd) {
  try {
    return execSync(cmd, { cwd: rootDir, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim();
  } catch {
    return '';
  }
}

const commitSha = process.env.BUILD_COMMIT_SHA?.trim() || runGit('git rev-parse HEAD') || 'unknown';
const shortSha = commitSha !== 'unknown' ? commitSha.slice(0, 7) : 'dev';
const commitSubject =
  process.env.BUILD_COMMIT_SUBJECT?.trim() || runGit('git log -1 --pretty=%s') || '';
const committedAt =
  process.env.BUILD_COMMITTED_AT?.trim() || runGit('git log -1 --pretty=%cI') || '';
const branch = process.env.BUILD_BRANCH?.trim() || runGit('git rev-parse --abbrev-ref HEAD') || 'main';

const buildInfo = {
  version: String(pkg.version || '1.2.0'),
  commitSha,
  shortSha,
  commitSubject,
  committedAt,
  builtAt: new Date().toISOString(),
  repo: process.env.UPDATE_GITHUB_REPO?.trim() || 'JayHome137/TexasHoldem',
  branch: branch === 'HEAD' ? 'main' : branch,
};

const distDir = path.join(rootDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2)}\n`);
console.log(`[build-info] v${buildInfo.version} (${buildInfo.shortSha}) -> dist/build-info.json`);

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function resolveClientBuildInfo() {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
  ) as { version?: string };
  const runGit = (cmd: string) => {
    try {
      return execSync(cmd, { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString('utf8')
        .trim();
    } catch {
      return '';
    }
  };
  const commitSha = process.env.BUILD_COMMIT_SHA?.trim() || runGit('git rev-parse HEAD') || 'unknown';
  const shortSha = commitSha !== 'unknown' ? commitSha.slice(0, 7) : 'dev';
  const commitSubject =
    process.env.BUILD_COMMIT_SUBJECT?.trim() || runGit('git log -1 --pretty=%s') || '';
  const committedAt =
    process.env.BUILD_COMMITTED_AT?.trim() || runGit('git log -1 --pretty=%cI') || '';
  const rawBranch =
    process.env.BUILD_BRANCH?.trim() || runGit('git rev-parse --abbrev-ref HEAD') || 'main';
  return {
    version: String(pkg.version || '1.2.0'),
    commitSha,
    shortSha,
    commitSubject,
    committedAt,
    builtAt: new Date().toISOString(),
    repo: process.env.UPDATE_GITHUB_REPO?.trim() || 'JayHome137/TexasHoldem',
    branch: rawBranch === 'HEAD' ? 'main' : rawBranch,
  };
}

export default defineConfig(() => {
  const clientBuildInfo = resolveClientBuildInfo();
  return {
    define: {
      __APP_BUILD_INFO__: JSON.stringify(clientBuildInfo),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // Allow AI Studio preview and Cloud Run proxy hosts in Vite 6+
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

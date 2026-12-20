/// <reference types="vite/client" />
import type { AppBuildInfo } from './shared/buildInfo';

declare global {
  const __APP_BUILD_INFO__: AppBuildInfo;
}

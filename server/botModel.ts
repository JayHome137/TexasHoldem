// Server only. Providers share a small Chat Completions transport. No
// weights, vendor SDKs or account tokens are shipped to browser clients.
const roots = {
  deepseek: 'https://api.deepseek.com',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  claude: 'https://api.anthropic.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  qwen: '', custom: '',
} as const;
export interface BotModelSettings {
  deepseekApiKey?: string;
  deepseekBaseUrl?: string;
  deepseekModel?: string;
}

export function modelConfig(overrides: BotModelSettings = {}, env: NodeJS.ProcessEnv = process.env) {
  const legacy = overrides.deepseekApiKey != null || overrides.deepseekModel != null || overrides.deepseekBaseUrl != null;
  const provider = (legacy ? 'deepseek' : env.BOT_AI_PROVIDER?.trim().toLowerCase() || 'deepseek') as keyof typeof roots;
  if (!Object.hasOwn(roots, provider)) return;
  const ds = provider === 'deepseek';
  const custom = legacy ? (overrides.deepseekBaseUrl?.trim() ?? '') : (env.BOT_AI_BASE_URL?.trim() ?? '');
  const url = (custom || (ds && env.DEEPSEEK_BASE_URL?.trim()) ||
    roots[provider]).replace(/\/+$/, '');
  const key = ((legacy ? overrides.deepseekApiKey?.trim() : env.BOT_AI_API_KEY?.trim()) ||
    (!custom && ds ? env.DEEPSEEK_API_KEY?.trim() : '') || '').trim();
  const model = ((legacy ? '' : env.BOT_AI_MODEL?.trim()) || (ds ? overrides.deepseekModel ||
    env.DEEPSEEK_BOT_MODEL?.trim() || 'deepseek-flash' : '')).trim();
  if (!model || !url) return;
  let endpoint: URL;
  try { endpoint = new URL(url); } catch { return; }
  const local = ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    !(endpoint.protocol === 'https:' || (local && endpoint.protocol === 'http:')) ||
    (!key && !local)) return;
  return { provider, url, model, key };
}
export type BotModel = NonNullable<ReturnType<typeof modelConfig>>;
export type AdviceError = 'timeout' | 'invalid' | 'error';
export type ModelReply = { ok: true; value: Record<string, unknown> } |
  { ok: false; status: AdviceError; httpStatus?: number };

export async function requestBotJson(config: BotModel, system: string, payload: unknown,
  timeoutMs: number, cancelled?: AbortSignal): Promise<ModelReply> {
  const { url, model, provider, key } = config;
  const controller = new AbortController();
  const signal = cancelled ? AbortSignal.any([controller.signal, cancelled]) : controller.signal;
  if (signal.aborted || timeoutMs <= 0) return { ok: false, status: 'timeout' };
  const request = async (): Promise<ModelReply> => {
    try {
      const response = await fetch(url + '/chat/completions', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({
          model, ...(provider === 'deepseek' && model.includes('flash') ? { thinking: { type: 'disabled' } } : {}),
          ...(provider === 'openai' ? { max_completion_tokens: 320 } : { max_tokens: 260, temperature: 0.15 }),
          ...(['deepseek','openai','gemini','ollama','qwen'].includes(provider)
            ? { response_format: { type: 'json_object' } } : {}),
          messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(payload) }],
        }),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return { ok: false, status: 'error', httpStatus: response.status };
      }
      const result = await response.json() as { choices?: { message?: { content?: string } }[] };
      const raw = result?.choices?.[0]?.message?.content;
      if (typeof raw !== 'string' || raw.length > 4096) return { ok: false, status: 'invalid' };
      const value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, status: 'invalid' };
      return { ok: true, value };
    } catch (error) {
      const timeout = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
      return { ok: false, status: timeout ? 'timeout' : error instanceof SyntaxError ? 'invalid' : 'error' };
    }
  };
  // Guard even transports that ignore AbortSignal.
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let finish: () => void;
  const expiry = new Promise<ModelReply>(resolve => {
    finish = () => resolve({ ok: false, status: 'timeout' });
    signal.addEventListener('abort', finish, { once: true });
  });
  try { return await Promise.race([request(), expiry]); }
  finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', finish!);
  }
}

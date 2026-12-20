import type { BotPersonalityName, BotStrategyMode } from './types';

export interface BotPersonalityProfile {
  name: BotPersonalityName;
  label: string;
  shortLabel: string;
  description: string;
  /** Preflop & postflop looseness offset [-0.12 .. +0.16] */
  looseness: number;
  /** Aggression / raising bias [-0.12 .. +0.18] */
  aggression: number;
  /** Baseline bluffing propensity [0.02 .. 0.28] */
  bluffRate: number;
  /** Adherence to GTO equilibrium [0.45 .. 0.98] */
  gtoDiscipline: number;
  /** Bluff-catching bias relative to MDF [-0.18 .. +0.24] (+ = hero calls wider, - = folds tighter) */
  bluffCatchBias: number;
  /** Slowplay / trap propensity with monster hands [0 .. 0.35] */
  trapBias: number;
}

export const BOT_PERSONALITY_PROFILES: BotPersonalityProfile[] = [
  {
    name: 'gto_pro',
    label: 'GTO 均衡大师',
    shortLabel: 'GTO',
    description: '严格贴近博弈均衡，频率混合平滑，极难被剥削',
    looseness: 0.0,
    aggression: 0.02,
    bluffRate: 0.11,
    gtoDiscipline: 0.96,
    bluffCatchBias: 0.0,
    trapBias: 0.08,
  },
  {
    name: 'tag',
    label: '紧凶牌手 (TAG)',
    shortLabel: '紧凶',
    description: '起手牌挑选严谨，入池后高频加注与持续施压',
    looseness: -0.06,
    aggression: 0.08,
    bluffRate: 0.09,
    gtoDiscipline: 0.88,
    bluffCatchBias: -0.04,
    trapBias: 0.06,
  },
  {
    name: 'lag',
    label: '松凶压迫 (LAG)',
    shortLabel: '松凶',
    description: '宽范围偷盲与轻 3-Bet，多街持续施压制造弃牌率',
    looseness: 0.08,
    aggression: 0.12,
    bluffRate: 0.17,
    gtoDiscipline: 0.76,
    bluffCatchBias: 0.05,
    trapBias: 0.05,
  },
  {
    name: 'balanced',
    label: '稳健均衡',
    shortLabel: '稳健',
    description: '攻守平衡、控池得当，能随牌桌样本做温和剥削',
    looseness: 0.0,
    aggression: 0.02,
    bluffRate: 0.1,
    gtoDiscipline: 0.9,
    bluffCatchBias: 0.0,
    trapBias: 0.08,
  },
  {
    name: 'calling_station',
    label: '粘滞跟注站',
    shortLabel: '跟注站',
    description: '热衷看翻牌和跟注到底，很少弃牌也较少主动诈唬',
    looseness: 0.12,
    aggression: -0.09,
    bluffRate: 0.04,
    gtoDiscipline: 0.62,
    bluffCatchBias: 0.2,
    trapBias: 0.04,
  },
  {
    name: 'nit',
    label: '紧缩岩石 (Nit)',
    shortLabel: '岩石',
    description: '只打顶级强牌，面对大注极易弃牌，罕见重注必是强牌',
    looseness: -0.12,
    aggression: -0.02,
    bluffRate: 0.03,
    gtoDiscipline: 0.74,
    bluffCatchBias: -0.16,
    trapBias: 0.04,
  },
  {
    name: 'maniac',
    label: '疯狂偷鸡鱼',
    shortLabel: '疯狗',
    description: '超宽入池、高频超池与多街空气诈唬，波动极大',
    looseness: 0.15,
    aggression: 0.18,
    bluffRate: 0.26,
    gtoDiscipline: 0.52,
    bluffCatchBias: 0.1,
    trapBias: 0.02,
  },
  {
    name: 'hero_caller',
    label: '河牌抓鸡狂',
    shortLabel: '抓鸡狂',
    description: '翻前正常、河牌极爱抓大注和超池偷鸡，专克高频诈唬者',
    looseness: 0.02,
    aggression: 0.0,
    bluffRate: 0.07,
    gtoDiscipline: 0.78,
    bluffCatchBias: 0.24,
    trapBias: 0.1,
  },
  {
    name: 'trapper',
    label: '慢打陷阱流',
    shortLabel: '陷阱流',
    description: '手握暗三/两对/坚果爱过牌设套，诱敌开火后再过牌加注反杀',
    looseness: -0.02,
    aggression: 0.04,
    bluffRate: 0.08,
    gtoDiscipline: 0.82,
    bluffCatchBias: 0.06,
    trapBias: 0.32,
  },
];

export const BOT_PERSONALITY_MAP = new Map<BotPersonalityName, BotPersonalityProfile>(
  BOT_PERSONALITY_PROFILES.map((p) => [p.name, p])
);

export const BOT_STRATEGY_MODE_OPTIONS: Array<{
  mode: BotStrategyMode;
  label: string;
  description: string;
}> = [
  { mode: 'balanced', label: '均衡剥削', description: '以 GTO 为基准，结合样本温和剥削玩家漏损' },
  { mode: 'exploit', label: '深度剥削', description: '高权重针对玩家抓鸡/偷鸡/弃牌倾向反制' },
  { mode: 'gto', label: '纯 GTO 特训', description: '忽略对手画像，严格执行均衡频率与尺度' },
];

export const NAMED_BOT_PERSONALITIES: Record<string, BotPersonalityName> = {
  陈默: 'gto_pro',
  林澈: 'tag',
  周屿: 'lag',
  苏砚: 'balanced',
  陆沉: 'calling_station',
  沈舟: 'trapper',
  顾言: 'nit',
  许嘉: 'hero_caller',
  江野: 'maniac',
};

/** Realistic club table lineup used for "mixed" fill mode */
export const MIXED_TABLE_LINEUP: BotPersonalityName[] = [
  'gto_pro',
  'tag',
  'lag',
  'hero_caller',
  'calling_station',
  'trapper',
  'nit',
  'maniac',
  'balanced',
];

export function isBotPersonalityName(raw: unknown): raw is BotPersonalityName {
  return typeof raw === 'string' && BOT_PERSONALITY_MAP.has(raw as BotPersonalityName);
}

export function isBotStrategyMode(raw: unknown): raw is BotStrategyMode {
  return raw === 'gto' || raw === 'balanced' || raw === 'exploit' || raw === 'practice';
}

export function getBotPersonalityProfile(
  seedOrPersonality?: string | BotPersonalityName | null
): BotPersonalityProfile {
  if (seedOrPersonality && isBotPersonalityName(seedOrPersonality)) {
    return BOT_PERSONALITY_MAP.get(seedOrPersonality)!;
  }
  const seed = (seedOrPersonality ?? '').trim();
  const mapped = NAMED_BOT_PERSONALITIES[seed];
  if (mapped) {
    return BOT_PERSONALITY_MAP.get(mapped)!;
  }
  if (!seed) return BOT_PERSONALITY_PROFILES[0];
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return BOT_PERSONALITY_PROFILES[Math.abs(hash) % BOT_PERSONALITY_PROFILES.length];
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import * as d3 from 'd3';
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Bot,
  History,
  PauseCircle,
  PieChart as PieChartIcon,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import { buildStreetPotTrend, type StreetPotTrendPoint } from '../shared/potTrendUtils';
import { PHASE_STAGE_LABELS } from '../shared/tableOverview';
import type { ClientTableView, HandReplayRecord, StreetPhase } from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { PlayingCard } from './PlayingCard';

const SERVER_BASE_URL = (
  (import.meta.env.VITE_SERVER_URL as string | undefined) ?? ''
)
  .trim()
  .replace(/\/+$/, '');

function getHistoryApiUrl(path: string): string {
  return SERVER_BASE_URL ? `${SERVER_BASE_URL}${path}` : path;
}

export type AnalyticsTab = 'standings' | 'trends' | 'pot_d3' | 'insights' | 'replay';

interface TableAnalyticsDrawerProps {
  open: boolean;
  table: ClientTableView;
  myPlayerId: string;
  requestedTab?: { tab: AnalyticsTab; nonce: number } | null;
  autoPausedByAnalytics?: boolean;
  canPause?: boolean;
  onClose: () => void;
}

const LINE_PALETTE = [
  '#D4A853',
  '#8CC9AA',
  '#E5DFD3',
  '#7B93A8',
  '#D98B5F',
  '#CE767B',
  '#9CA7B2',
  '#5BA8A0',
  '#B79CE0',
];

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatCompactChipAxis(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}M`;
  if (abs >= 10_000) return `${(val / 1_000).toFixed(abs % 1_000 === 0 ? 0 : 1)}k`;
  return String(Math.round(val));
}

function getPlayStyleLabel(vpipPct: number, winPct: number, hands: number): string {
  if (hands < 3) return '样本积累中';
  if (vpipPct >= 45 && winPct >= 35) return '松凶压迫型';
  if (vpipPct >= 45) return '松散娱乐型';
  if (vpipPct <= 28 && winPct >= 30) return '紧凶稳健型';
  if (vpipPct <= 28) return '谨慎保守型';
  return '均衡实战型';
}

function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 639px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);

  return compact;
}

function D3RoomPotHistoryChart({
  hands,
  compact = false,
}: {
  hands: HandReplayRecord[];
  compact?: boolean;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = compact ? 380 : 920;
  const height = compact ? 220 : 280;
  const margin = compact
    ? { top: 18, right: 16, bottom: 32, left: 48 }
    : { top: 20, right: 24, bottom: 34, left: 68 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const points = useMemo(() => {
    return hands.map((h, i) => ({
      index: i,
      handNumber: h.handNumber,
      pot: h.pot,
      timeLabel: formatShortTime(h.timestamp),
      winnerLabel:
        h.winners.length > 0
          ? h.winners.map((w) => w.playerName).join('、')
          : '结算完成',
    }));
  }, [hands]);

  const { areaPath, linePath, xScale, yScale, yTicks } = useMemo(() => {
    if (points.length === 0) {
      return {
        areaPath: '',
        linePath: '',
        xScale: d3.scaleLinear().domain([0, 1]).range([0, innerW]),
        yScale: d3.scaleLinear().domain([0, 100]).range([innerH, 0]),
        yTicks: [0, 50, 100],
      };
    }

    const maxPot = Math.max(100, d3.max(points, (d) => d.pot) ?? 100);
    const x = d3
      .scaleLinear()
      .domain([0, Math.max(1, points.length - 1)])
      .range([0, innerW]);
    const y = d3
      .scaleLinear()
      .domain([0, Math.ceil(maxPot * 1.15)])
      .nice()
      .range([innerH, 0]);

    const areaGen = d3
      .area<(typeof points)[number]>()
      .x((d) => (points.length === 1 ? innerW / 2 : x(d.index)))
      .y0(innerH)
      .y1((d) => y(d.pot))
      .curve(d3.curveMonotoneX);

    const lineGen = d3
      .line<(typeof points)[number]>()
      .x((d) => (points.length === 1 ? innerW / 2 : x(d.index)))
      .y((d) => y(d.pot))
      .curve(d3.curveMonotoneX);

    return {
      areaPath: areaGen(points) ?? '',
      linePath: lineGen(points) ?? '',
      xScale: x,
      yScale: y,
      yTicks: y.ticks(5),
    };
  }, [points, innerW, innerH]);

  if (points.length === 0) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.02] text-sm text-[#85908B]">
        完成第 1 局后将绘制房间历史底池规模趋势图
      </div>
    );
  }

  const activePoint = hoverIdx !== null ? points[hoverIdx] : points[points.length - 1];
  const avgPot = Math.round(points.reduce((s, p) => s + p.pot, 0) / points.length);
  const maxPotVal = Math.max(...points.map((p) => p.pot));
  const lastPotVal = points[points.length - 1].pot;

  const labelStep = Math.max(1, Math.ceil(points.length / (compact ? 5 : 10)));

  return (
    <div className="space-y-4 sm:space-y-5" data-testid="d3-pot-history-chart">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="text-[11px] sm:text-xs text-[#8A948F]">统计局数</div>
          <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-xl font-bold text-[#F3F1EC]">
            {points.length} <span className="text-xs font-normal text-[#8A948F]">局</span>
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="text-[11px] sm:text-xs text-[#8A948F]">平均底池</div>
          <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-xl font-bold text-[#E8CF96]">
            {avgPot.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="text-[11px] sm:text-xs text-[#8A948F]">历史最大底池</div>
          <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-xl font-bold text-[#8CC9AA]">
            {maxPotVal.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="text-[11px] sm:text-xs text-[#8A948F]">最近一手底池</div>
          <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-xl font-bold text-[#F3F1EC]">
            {lastPotVal.toLocaleString()}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.08] bg-[#090C0E] p-3.5 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
          <span className="text-[#B8C1BC]">
            当前高亮：<strong className="font-mono-num text-[#F5E4B8]">第 {activePoint.handNumber} 局</strong> · {activePoint.timeLabel} · 赢家 {activePoint.winnerLabel}
          </span>
          <span className="font-mono-num font-bold text-[#E8CF96]">
            底池 {activePoint.pot.toLocaleString()}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto overflow-visible select-none"
          role="img"
          aria-label="房间历史底池规模趋势图"
        >
          <defs>
            <linearGradient id="d3PotFillWide" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D4A853" stopOpacity="0.30" />
              <stop offset="100%" stopColor="#D4A853" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          <g transform={`translate(${margin.left}, ${margin.top})`}>
            {yTicks.map((tick) => {
              const py = yScale(tick);
              return (
                <g key={tick}>
                  <line
                    x1={0}
                    x2={innerW}
                    y1={py}
                    y2={py}
                    stroke="rgba(255,255,255,0.06)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={-10}
                    y={py + 4}
                    textAnchor="end"
                    fill="#8A948F"
                    fontSize="11"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatCompactChipAxis(tick)}
                  </text>
                </g>
              );
            })}

            {points.length > 1 && (
              <>
                <path d={areaPath} fill="url(#d3PotFillWide)" />
                <path
                  d={linePath}
                  fill="none"
                  stroke="#D4A853"
                  strokeWidth={2.25}
                  strokeLinecap="round"
                />
              </>
            )}

            {points.map((pt, idx) => {
              const cx = points.length === 1 ? innerW / 2 : xScale(pt.index);
              const cy = yScale(pt.pot);
              const isSelected = activePoint.index === idx;
              const showLabel =
                idx === 0 || idx === points.length - 1 || isSelected || idx % labelStep === 0;
              return (
                <g key={pt.handNumber}>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 5.5 : 3}
                    fill={isSelected ? '#FCE4A6' : '#D4A853'}
                    stroke="#090C0E"
                    strokeWidth={1.75}
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={14}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onClick={() => setHoverIdx(idx)}
                  />
                  {showLabel && (
                    <text
                      x={cx}
                      y={innerH + 22}
                      textAnchor="middle"
                      fill={isSelected ? '#F5E4B8' : '#7E8883'}
                      fontSize="11"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      #{pt.handNumber}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}

interface StreetPotTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: StreetPotTrendPoint }>;
}

function StreetPotTooltip({ active, payload }: StreetPotTooltipProps) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;

  return (
    <div className="rounded-lg border border-[#D4A853]/35 bg-[#0D1013]/98 px-3.5 py-2.5 text-xs text-[#F3F1EC] shadow-2xl">
      <div className="mb-1.5 flex items-center justify-between gap-5 border-b border-white/[0.08] pb-1.5">
        <span className="font-semibold text-[#F5E4B8]">{pt.label}阶段</span>
        <span className="font-mono-num text-[11px] text-[#8A948F]">
          {pt.reached ? `${pt.actionCount} 次注额变动` : '尚未到达'}
        </span>
      </div>
      {pt.reached && pt.pot !== null ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-5">
            <span className="text-[#9AA5A0]">累计底池</span>
            <span className="font-mono-num font-bold text-[#E8CF96]">
              {pt.pot.toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between gap-5">
            <span className="text-[#9AA5A0]">本街新增</span>
            <span className="font-mono-num font-semibold text-[#8CC9AA]">
              +{pt.streetAdded.toLocaleString()}
            </span>
          </div>
          <div className="pt-1 text-[11px] text-[#B8C1BC] max-w-[240px]">
            关键动作：{pt.highlightAction}
          </div>
        </div>
      ) : (
        <div className="text-[#7E8984]">本局尚未发至该阶段</div>
      )}
    </div>
  );
}

function StreetPotLineChart({
  table,
  tall = false,
  compact = false,
}: {
  table: ClientTableView;
  tall?: boolean;
  compact?: boolean;
}) {
  const summary = useMemo(
    () =>
      buildStreetPotTrend({
        currentHandNumber: table.handNumber,
        currentPhase: table.phase,
        currentPot: table.pot,
        currentCommunityCardCount: table.communityCards.length,
        currentPotTimeline: table.analytics?.currentPotTimeline ?? [],
        handHistory: table.analytics?.handHistory ?? [],
      }),
    [
      table.handNumber,
      table.phase,
      table.pot,
      table.communityCards.length,
      table.analytics?.currentPotTimeline,
      table.analytics?.handHistory,
    ]
  );

  const hasData = summary.points.some((p) => p.reached && p.pot !== null);

  return (
    <section
      className="rounded-xl border border-white/[0.08] bg-[#090C0E] p-4 sm:p-5 space-y-4"
      data-testid="street-pot-line-chart"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[#F3F1EC]">各阶段底池积累趋势</h3>
        <span className="font-mono-num text-xs text-[#8A948F]">
          {summary.handNumber > 0
            ? `第 ${summary.handNumber} 局 · ${summary.isLiveHand ? '进行中' : '最近一手'}`
            : '翻牌前 / 翻牌 / 转牌 / 河牌'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {summary.points.map((pt) => (
          <div
            key={pt.street}
            className={`rounded-lg border px-3 py-2 ${
              pt.isCurrent
                ? 'border-[#D4A853]/45 bg-[#D4A853]/[0.08]'
                : 'border-white/[0.06] bg-white/[0.02]'
            }`}
          >
            <div
              className={`text-[11px] whitespace-nowrap ${
                pt.isCurrent
                  ? 'font-semibold text-[#F5E4B8]'
                  : pt.reached
                    ? 'text-[#A6B0AB]'
                    : 'text-[#626C67]'
              }`}
            >
              {pt.label}
            </div>
            <div
              className={`font-mono-num mt-0.5 text-base font-bold ${
                pt.reached && pt.pot !== null ? 'text-[#F3F1EC]' : 'text-[#4F5854]'
              }`}
            >
              {pt.reached && pt.pot !== null ? pt.pot.toLocaleString() : '—'}
            </div>
            <div className="font-mono-num text-[11px] text-[#8CC9AA]">
              {pt.reached ? (pt.streetAdded > 0 ? `+${pt.streetAdded.toLocaleString()}` : '+0') : '未到达'}
            </div>
          </div>
        ))}
      </div>

      {!hasData ? (
        <div className="flex h-48 items-center justify-center rounded-lg border border-white/[0.05] text-sm text-[#7E8984]">
          开局发牌后，将实时绘制翻牌前、翻牌、转牌、河牌底池折线
        </div>
      ) : (
        <div className={tall ? 'h-52 sm:h-64 w-full' : 'h-48 sm:h-56 w-full'}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={summary.points}
              margin={
                compact
                  ? { top: 10, right: 12, left: 0, bottom: 2 }
                  : { top: 12, right: 20, left: 6, bottom: 4 }
              }
            >
              <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 4" />
              <XAxis
                dataKey="label"
                tick={{ fill: '#B4BEB9', fontSize: compact ? 11 : 12 }}
                axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                tickLine={false}
              />
              <YAxis
                width={compact ? 46 : 62}
                tickFormatter={formatCompactChipAxis}
                tick={{ fill: '#8A948F', fontSize: compact ? 10 : 11 }}
                axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip content={<StreetPotTooltip />} />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} iconType="plainline" />
              <Line
                type="monotone"
                dataKey="pot"
                name="累计底池"
                stroke="#D4A853"
                strokeWidth={2.5}
                dot={{ r: 4, fill: '#FCE4A6', stroke: '#090C0E', strokeWidth: 1.5 }}
                activeDot={{ r: 6, fill: '#D4A853', stroke: '#F5F2EB', strokeWidth: 1.5 }}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="streetAddedPlot"
                name="本街新增"
                stroke="#8CC9AA"
                strokeWidth={1.75}
                strokeDasharray="4 3"
                dot={{ r: 3, fill: '#8CC9AA', stroke: '#090C0E', strokeWidth: 1.2 }}
                activeDot={{ r: 5, fill: '#8CC9AA', stroke: '#F5F2EB', strokeWidth: 1.5 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

export function TableAnalyticsDrawer({
  open,
  table,
  myPlayerId,
  requestedTab = null,
  autoPausedByAnalytics = false,
  canPause = false,
  onClose,
}: TableAnalyticsDrawerProps) {
  const isCompact = useIsCompactViewport();
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('standings');
  const [selectedStatPlayerId, setSelectedStatPlayerId] = useState<string>(myPlayerId);
  const [selectedReplayHandNumber, setSelectedReplayHandNumber] = useState<number | null>(null);
  const [olderHands, setOlderHands] = useState<HandReplayRecord[]>([]);
  const [totalStoredHands, setTotalStoredHands] = useState<number | null>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [historyLoadError, setHistoryLoadError] = useState<string | null>(null);

  useEffect(() => {
    setOlderHands([]);
    setTotalStoredHands(null);
    setHasMoreHistory(false);
    setHistoryLoadError(null);
    setSelectedReplayHandNumber(null);
  }, [table.roomId]);

  useEffect(() => {
    if (requestedTab?.tab) {
      setActiveTab(requestedTab.tab);
    }
  }, [requestedTab]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [open, onClose]);

  const liveHandHistory = table.analytics?.handHistory ?? [];
  const handHistory = useMemo(() => {
    const byNum = new Map<number, HandReplayRecord>();
    for (const h of olderHands) byNum.set(h.handNumber, h);
    for (const h of liveHandHistory) byNum.set(h.handNumber, h);
    return Array.from(byNum.values()).sort((a, b) => a.handNumber - b.handNumber);
  }, [olderHands, liveHandHistory]);

  const oldestLoadedHandNumber = handHistory.length > 0 ? handHistory[0].handNumber : null;
  const latestLiveHandNumber =
    liveHandHistory.length > 0 ? liveHandHistory[liveHandHistory.length - 1].handNumber : 0;

  useEffect(() => {
    if (!open || activeTab !== 'replay' || !table.roomId) return;
    let cancelled = false;
    void fetch(getHistoryApiUrl(`/api/rooms/${encodeURIComponent(table.roomId)}/history?limit=1`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { totalStored?: number } | null) => {
        if (cancelled || !data || typeof data.totalStored !== 'number') return;
        setTotalStoredHands(data.totalStored);
        setHasMoreHistory(data.totalStored > handHistory.length);
      })
      .catch(() => {
        // silent probe failure; live hands still show
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, table.roomId, handHistory.length, latestLiveHandNumber]);

  const handleLoadOlderHands = useCallback(async () => {
    if (loadingOlderHistory || !table.roomId) return;
    setLoadingOlderHistory(true);
    setHistoryLoadError(null);
    try {
      const qs = new URLSearchParams({ limit: '50' });
      if (oldestLoadedHandNumber !== null) {
        qs.set('beforeHand', String(oldestLoadedHandNumber));
      }
      const res = await fetch(
        getHistoryApiUrl(`/api/rooms/${encodeURIComponent(table.roomId)}/history?${qs.toString()}`)
      );
      const data = (await res.json().catch(() => ({}))) as {
        history?: HandReplayRecord[];
        totalStored?: number;
        hasMore?: boolean;
      };
      if (!res.ok || !Array.isArray(data.history)) {
        setHistoryLoadError('加载更早手牌失败，请稍后重试');
        return;
      }
      setOlderHands((prev) => {
        const map = new Map<number, HandReplayRecord>();
        for (const h of prev) map.set(h.handNumber, h);
        for (const h of data.history!) map.set(h.handNumber, h);
        return Array.from(map.values()).sort((a, b) => a.handNumber - b.handNumber);
      });
      if (typeof data.totalStored === 'number') setTotalStoredHands(data.totalStored);
      setHasMoreHistory(Boolean(data.hasMore));
    } catch {
      setHistoryLoadError('网络异常，无法加载更早手牌');
    } finally {
      setLoadingOlderHistory(false);
    }
  }, [loadingOlderHistory, table.roomId, oldestLoadedHandNumber]);

  const playerStatsMap = table.analytics?.playerStats ?? {};

  const { chipTrendData, trackedPlayers } = useMemo(() => {
    const playerNames = new Map<string, string>();
    for (const p of table.players) {
      playerNames.set(p.id, p.name);
    }
    for (const h of handHistory) {
      for (const sp of h.players) {
        if (!playerNames.has(sp.id)) playerNames.set(sp.id, sp.name);
      }
    }
    const ids = Array.from(playerNames.keys()).slice(0, 9);
    const rows: Record<string, string | number>[] = [];

    if (handHistory.length === 0) {
      const initRow: Record<string, string | number> = { label: '开局' };
      for (const p of table.players) {
        initRow[p.id] = p.chips;
      }
      rows.push(initRow);
    } else {
      const baseline: Record<string, string | number> = { label: '初始' };
      ids.forEach((id) => {
        baseline[id] = table.startingChips;
      });
      rows.push(baseline);

      handHistory.forEach((h) => {
        const row: Record<string, string | number> = { label: `#${h.handNumber}` };
        h.players.forEach((sp) => {
          row[sp.id] = sp.chipsAfter;
        });
        rows.push(row);
      });
    }

    return {
      chipTrendData: rows,
      trackedPlayers: ids.map((id, idx) => ({
        id,
        name: playerNames.get(id) ?? id,
        color: LINE_PALETTE[idx % LINE_PALETTE.length],
      })),
    };
  }, [handHistory, table.players, table.startingChips]);

  const effectiveStatId = playerStatsMap[selectedStatPlayerId]
    ? selectedStatPlayerId
    : playerStatsMap[myPlayerId]
      ? myPlayerId
      : Object.keys(playerStatsMap)[0] ?? myPlayerId;
  const selectedStat = playerStatsMap[effectiveStatId] ?? {
    playerId: myPlayerId,
    playerName: table.players.find((p) => p.id === myPlayerId)?.name ?? '当前玩家',
    handsPlayed: 0,
    vpipHands: 0,
    handsWon: 0,
    showdownReached: 0,
    showdownWon: 0,
    sessionNetChips: undefined,
  };

  const winRatePct =
    selectedStat.handsPlayed > 0
      ? Math.round((selectedStat.handsWon / selectedStat.handsPlayed) * 100)
      : 0;
  const vpipPct =
    selectedStat.handsPlayed > 0
      ? Math.round((selectedStat.vpipHands / selectedStat.handsPlayed) * 100)
      : 0;
  const wtsdWinPct =
    selectedStat.showdownReached > 0
      ? Math.round((selectedStat.showdownWon / selectedStat.showdownReached) * 100)
      : 0;

  const selectedPlayerObj = table.players.find((p) => p.id === selectedStat.playerId);
  const selectedNetChips =
    typeof selectedStat.sessionNetChips === 'number'
      ? selectedStat.sessionNetChips
      : selectedPlayerObj
        ? selectedPlayerObj.chips - table.startingChips
        : 0;

  const donutMetrics = [
    {
      label: '总胜率',
      sub: `${selectedStat.handsWon} / ${selectedStat.handsPlayed}`,
      pct: winRatePct,
      color: '#D4A853',
    },
    {
      label: '入局率 VPIP',
      sub: `${selectedStat.vpipHands} / ${selectedStat.handsPlayed}`,
      pct: vpipPct,
      color: '#7B93A8',
    },
    {
      label: '摊牌胜率',
      sub: `${selectedStat.showdownWon} / ${selectedStat.showdownReached}`,
      pct: wtsdWinPct,
      color: '#8CC9AA',
    },
  ];

  const replayHandsDesc = useMemo(() => [...handHistory].reverse(), [handHistory]);
  const activeReplayHand = useMemo(() => {
    if (replayHandsDesc.length === 0) return null;
    if (selectedReplayHandNumber !== null) {
      const found = replayHandsDesc.find((h) => h.handNumber === selectedReplayHandNumber);
      if (found) return found;
    }
    return replayHandsDesc[0];
  }, [replayHandsDesc, selectedReplayHandNumber]);

  const activeReplayActionsByStreet = useMemo(() => {
    if (!activeReplayHand) return [];
    const order: StreetPhase[] = ['preflop', 'flop', 'turn', 'river', 'showdown'];
    const map = new Map<string, typeof activeReplayHand.actions>();
    for (const act of activeReplayHand.actions) {
      const list = map.get(act.street) ?? [];
      list.push(act);
      map.set(act.street, list);
    }
    return order
      .filter((st) => (map.get(st)?.length ?? 0) > 0)
      .map((st) => ({
        street: st,
        label: PHASE_STAGE_LABELS[st] ?? st,
        actions: map.get(st)!,
      }));
  }, [activeReplayHand]);

  const inTableStandings = useMemo(() => {
    const rows = table.players.map((p) => {
      const st = playerStatsMap[p.id];
      const handsPlayed = st?.handsPlayed ?? 0;
      const handsWon = st?.handsWon ?? 0;
      const vpipHands = st?.vpipHands ?? 0;
      const showdownReached = st?.showdownReached ?? 0;
      const showdownWon = st?.showdownWon ?? 0;
      const winRate = handsPlayed > 0 ? Math.round((handsWon / handsPlayed) * 100) : 0;
      const vpip = handsPlayed > 0 ? Math.round((vpipHands / handsPlayed) * 100) : 0;
      const sdWin = showdownReached > 0 ? Math.round((showdownWon / showdownReached) * 100) : 0;
      const netChips =
        st && typeof st.sessionNetChips === 'number'
          ? st.sessionNetChips
          : p.chips - table.startingChips;
      return {
        player: p,
        handsPlayed,
        handsWon,
        winRate,
        vpip,
        vpipHands,
        showdownReached,
        showdownWon,
        sdWin,
        netChips,
      };
    });
    rows.sort(
      (a, b) =>
        b.player.chips - a.player.chips ||
        b.netChips - a.netChips ||
        b.handsWon - a.handsWon ||
        a.player.seatIndex - b.player.seatIndex
    );
    return rows;
  }, [table.players, table.startingChips, playerStatsMap]);

  const totalTableChips = useMemo(
    () => table.players.reduce((sum, p) => sum + p.chips, 0) + table.pot,
    [table.players, table.pot]
  );
  const myStandingRow = inTableStandings.find((r) => r.player.id === myPlayerId);
  const myStandingRank = myStandingRow
    ? inTableStandings.findIndex((r) => r.player.id === myPlayerId) + 1
    : null;

  if (!open) return null;

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-0 sm:p-5 md:p-7 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="牌局数据与回放"
        data-testid="analytics-drawer"
        className="flex h-full w-full sm:h-[min(88vh,860px)] sm:max-w-[1160px] flex-col overflow-hidden sm:rounded-2xl border-0 sm:border sm:border-white/[0.12] bg-[#0C1013] text-[#F3F1EC] shadow-[0_28px_90px_rgba(0,0,0,0.75)]"
      >
        {/* Spacious Header (compact stacked metadata row on mobile) */}
        <header className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 sm:gap-3 border-b border-white/[0.08] bg-[#090C0E] px-4 py-3 sm:px-7 sm:py-4 shrink-0">
          <div className="flex items-center justify-between gap-3 w-full sm:w-auto">
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#F7F4EE]">
              牌局数据与复盘
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="收起牌局数据"
              className="touch-manipulation sm:hidden inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-[#E5E2D9] cursor-pointer shrink-0"
            >
              <span>{autoPausedByAnalytics && table.isPaused ? '关闭继续' : '关闭'}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="font-mono-num rounded-md border border-white/[0.09] bg-white/[0.04] px-2 py-0.5 text-[11px] sm:text-xs text-[#AEB7B2]">
              第 {table.handNumber} 局 · 盲注 {table.smallBlind}/{table.bigBlind}
            </span>
            {table.isPaused && autoPausedByAnalytics ? (
              <span
                data-testid="analytics-autopause-badge"
                className="inline-flex items-center gap-1 rounded-full border border-[#D4A853]/40 bg-[#D4A853]/12 px-2 py-0.5 text-[11px] sm:text-xs font-medium text-[#F5DC9C]"
              >
                <PauseCircle className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" />
                已自动暂停 · 关闭继续
              </span>
            ) : table.isPaused ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[11px] sm:text-xs font-medium text-amber-200">
                <PauseCircle className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" />
                牌局已手动暂停
              </span>
            ) : !canPause ? (
              <span className="inline-flex items-center rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] sm:text-xs text-[#8D9792]">
                多人实时局进行中
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="收起牌局数据"
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-sm font-medium text-[#E5E2D9] hover:border-[#D4A853]/50 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <span>{autoPausedByAnalytics && table.isPaused ? '关闭并继续' : '关闭'}</span>
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Clean Spacious Navigation Tabs (all 5 fit cleanly across mobile viewport) */}
        <nav
          role="tablist"
          aria-label="牌局数据分页"
          className="grid grid-cols-5 sm:flex sm:overflow-x-auto border-b border-white/[0.08] bg-[#0A0D10] px-1 sm:px-7 gap-0 sm:gap-2 shrink-0"
        >
          {[
            { id: 'standings' as const, label: '总览排行', icon: Trophy },
            { id: 'trends' as const, label: '筹码趋势', icon: TrendingUp },
            { id: 'pot_d3' as const, label: '底池统计', icon: Activity },
            { id: 'insights' as const, label: '风格洞察', icon: PieChartIcon },
            { id: 'replay' as const, label: '手牌回放', icon: History },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`analytics-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`touch-manipulation flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 border-b-2 px-1 sm:px-4 py-2 sm:py-3 text-[10.5px] sm:text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-[#D4A853] font-semibold text-[#F5DC9C] bg-[#D4A853]/[0.05]'
                    : 'border-transparent text-[#949E99] hover:text-white hover:bg-white/[0.025]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Spacious Content Viewport */}
        <div className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-7 sm:py-6">
          {activeTab === 'standings' && (
            <div className="space-y-4 sm:space-y-6" data-testid="in-table-standings-panel">
              {/* 4-Column Desktop KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3.5">
                  <div className="text-[11px] sm:text-xs text-[#8A948F]">在座人数</div>
                  <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-2xl font-bold text-[#F3F1EC]">
                    {table.players.length} <span className="text-xs font-normal text-[#8A948F]">人</span>
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3.5">
                  <div className="text-[11px] sm:text-xs text-[#8A948F]">桌内总筹码</div>
                  <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-2xl font-bold text-[#E8CF96]">
                    {totalTableChips.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3.5">
                  <div className="text-[11px] sm:text-xs text-[#8A948F]">已完成局数</div>
                  <div className="font-mono-num mt-0.5 sm:mt-1 text-lg sm:text-2xl font-bold text-[#F3F1EC]">
                    {handHistory.length} <span className="text-xs font-normal text-[#8A948F]">手</span>
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:px-4 sm:py-3.5">
                  <div className="text-[11px] sm:text-xs text-[#8A948F]">我的顺位 / 盈亏</div>
                  <div className="mt-0.5 sm:mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="font-mono-num text-lg sm:text-2xl font-bold text-[#8CC9AA]">
                      {myStandingRank ? `#${myStandingRank}` : '—'}
                    </span>
                    {myStandingRow && (
                      <span
                        className={`font-mono-num text-sm font-semibold ${
                          myStandingRow.netChips > 0
                            ? 'text-[#8CC9AA]'
                            : myStandingRow.netChips < 0
                              ? 'text-[#E07A7A]'
                              : 'text-[#8A948F]'
                        }`}
                      >
                        {myStandingRow.netChips > 0
                          ? `+${myStandingRow.netChips.toLocaleString()}`
                          : myStandingRow.netChips.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Full-Width Uncrowded Standings Table */}
              <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#090C0E]">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/[0.08] px-4 py-3 sm:px-5 sm:py-3.5">
                  <h3 className="text-sm font-semibold text-[#F3F1EC]">本桌实时筹码与战绩明细</h3>
                  <span className="text-[11px] sm:text-xs text-[#8A948F]">按当前筹码、局内盈亏排序</span>
                </div>

                {inTableStandings.length === 0 ? (
                  <div className="flex h-44 items-center justify-center text-sm text-[#7E8984]">
                    当前牌桌暂无在座玩家
                  </div>
                ) : (
                  <>
                    {/* Mobile Stacked Card List (zero horizontal scroll friction) */}
                    <div className="md:hidden divide-y divide-white/[0.07]">
                      {inTableStandings.map((row, idx) => {
                        const rank = idx + 1;
                        const isSelf = row.player.id === myPlayerId;
                        const isFirst = rank === 1;
                        return (
                          <div
                            key={row.player.id}
                            data-testid={`in-table-rank-mobile-${row.player.id}`}
                            className={`px-3.5 py-3 space-y-2 ${isSelf ? 'bg-[#D4A853]/[0.07]' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`font-mono-num w-6 shrink-0 text-xs font-bold ${
                                    isFirst
                                      ? 'text-[#F5DC9C]'
                                      : rank <= 3
                                        ? 'text-[#E5DFD3]'
                                        : 'text-[#7A847F]'
                                  }`}
                                >
                                  #{rank}
                                </span>
                                <PlayerAvatar
                                  avatar={row.player.avatar}
                                  name={row.player.name}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-sm font-semibold text-[#F5F2EB] max-w-[120px]">
                                      {row.player.name}
                                    </span>
                                    {isSelf && (
                                      <span className="rounded bg-[#D4A853]/18 px-1 py-0.5 text-[10px] font-semibold text-[#F5DC9C]">
                                        你
                                      </span>
                                    )}
                                    {row.player.isBot && (
                                      <span className="inline-flex items-center gap-0.5 rounded bg-white/[0.06] px-1 py-0.5 text-[10px] text-[#A2ACA7]">
                                        <Bot className="h-2.5 w-2.5" />
                                        陪练
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <div className="font-mono-num text-sm font-bold text-[#E8CF96]">
                                  {row.player.chips.toLocaleString()}
                                </div>
                                <div
                                  className={`font-mono-num text-[11px] font-semibold ${
                                    row.netChips > 0
                                      ? 'text-[#8CC9AA]'
                                      : row.netChips < 0
                                        ? 'text-[#E07A7A]'
                                        : 'text-[#8A948F]'
                                  }`}
                                >
                                  {row.netChips > 0
                                    ? `+${row.netChips.toLocaleString()}`
                                    : row.netChips.toLocaleString()}
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 rounded-lg bg-white/[0.025] px-2.5 py-1.5 text-[11px]">
                              <div>
                                <span className="block text-[10px] text-[#7E8883]">胜/总</span>
                                <span className="font-mono-num text-[#D6D3C9]">
                                  {row.handsWon}/{row.handsPlayed} ({row.winRate}%)
                                </span>
                              </div>
                              <div className="text-center">
                                <span className="block text-[10px] text-[#7E8883]">VPIP</span>
                                <span className="font-mono-num text-[#B4C4D2]">
                                  {row.handsPlayed > 0 ? `${row.vpip}%` : '—'}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="block text-[10px] text-[#7E8883]">摊牌胜率</span>
                                <span className="font-mono-num text-[#8CC9AA]">
                                  {row.showdownReached > 0 ? `${row.sdWin}%` : '—'}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop Full-Width Table */}
                    <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-sm">
                      <thead className="border-b border-white/[0.06] bg-white/[0.02] text-xs text-[#8A948F]">
                        <tr>
                          <th className="py-3 pl-5 pr-2 font-medium w-16">顺位</th>
                          <th className="py-3 px-3 font-medium">玩家</th>
                          <th className="py-3 px-3 font-medium text-right">当前筹码</th>
                          <th className="py-3 px-3 font-medium text-right">局内净盈亏</th>
                          <th className="py-3 px-3 font-medium text-right">胜局 / 总局</th>
                          <th className="py-3 px-3 font-medium text-right">入局率 VPIP</th>
                          <th className="py-3 pl-3 pr-5 font-medium text-right">摊牌胜率</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {inTableStandings.map((row, idx) => {
                          const rank = idx + 1;
                          const isSelf = row.player.id === myPlayerId;
                          const isFirst = rank === 1;
                          return (
                            <tr
                              key={row.player.id}
                              data-testid={`in-table-rank-${row.player.id}`}
                              className={`transition-colors hover:bg-white/[0.03] ${
                                isSelf ? 'bg-[#D4A853]/[0.07]' : ''
                              }`}
                            >
                              <td className="py-3.5 pl-5 pr-2">
                                <span
                                  className={`font-mono-num text-sm font-bold ${
                                    isFirst
                                      ? 'text-[#F5DC9C]'
                                      : rank <= 3
                                        ? 'text-[#E5DFD3]'
                                        : 'text-[#7A847F]'
                                  }`}
                                >
                                  #{rank}
                                </span>
                              </td>
                              <td className="py-3.5 px-3">
                                <div className="flex items-center gap-3">
                                  <PlayerAvatar
                                    avatar={row.player.avatar}
                                    name={row.player.name}
                                    size="sm"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-[#F5F2EB] whitespace-nowrap">
                                      {row.player.name}
                                    </span>
                                    {isSelf && (
                                      <span className="rounded bg-[#D4A853]/18 px-1.5 py-0.5 text-[11px] font-semibold text-[#F5DC9C]">
                                        你
                                      </span>
                                    )}
                                    {row.player.isBot && (
                                      <span className="inline-flex items-center gap-1 rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-[#A2ACA7]">
                                        <Bot className="h-3 w-3" />
                                        陪练
                                      </span>
                                    )}
                                    {(row.player.winStreak ?? 0) >= 2 && (
                                      <span className="rounded bg-[#8CC9AA]/15 px-1.5 py-0.5 font-mono-num text-[11px] font-medium text-[#8CC9AA]">
                                        {row.player.winStreak}连胜
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono-num text-base font-bold text-[#E8CF96]">
                                {row.player.chips.toLocaleString()}
                              </td>
                              <td
                                className={`py-3.5 px-3 text-right font-mono-num font-semibold ${
                                  row.netChips > 0
                                    ? 'text-[#8CC9AA]'
                                    : row.netChips < 0
                                      ? 'text-[#E07A7A]'
                                      : 'text-[#8A948F]'
                                }`}
                              >
                                {row.netChips > 0
                                  ? `+${row.netChips.toLocaleString()}`
                                  : row.netChips.toLocaleString()}
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono-num text-[#D6D3C9]">
                                {row.handsWon}/{row.handsPlayed}{' '}
                                <span className="text-xs text-[#8A948F]">({row.winRate}%)</span>
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono-num text-[#B4C4D2]">
                                {row.handsPlayed > 0 ? `${row.vpip}%` : '—'}
                              </td>
                              <td className="py-3.5 pl-3 pr-5 text-right font-mono-num text-[#8CC9AA]">
                                {row.showdownReached > 0
                                  ? `${row.sdWin}% (${row.showdownWon}/${row.showdownReached})`
                                  : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'trends' && (
            <div className="space-y-4 sm:space-y-6" data-testid="recharts-trends-panel">
              <section className="rounded-xl border border-white/[0.08] bg-[#090C0E] p-3.5 sm:p-5 space-y-3 sm:space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#F3F1EC]">全桌玩家筹码走势</h3>
                  <span className="text-[11px] sm:text-xs text-[#8A948F]">
                    {isCompact ? '点击折线查看每手筹码明细' : '按已结束手数记录 · 鼠标悬停查看每手筹码明细'}
                  </span>
                </div>
                <div className="h-[250px] sm:h-[360px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={chipTrendData}
                      margin={
                        isCompact
                          ? { top: 8, right: 10, left: 0, bottom: 4 }
                          : { top: 12, right: 24, left: 8, bottom: 8 }
                      }
                    >
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 4" />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#9DA7A2', fontSize: isCompact ? 10 : 11 }}
                        axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                        tickLine={false}
                      />
                      <YAxis
                        width={isCompact ? 46 : 68}
                        tickFormatter={formatCompactChipAxis}
                        tick={{ fill: '#9DA7A2', fontSize: isCompact ? 10 : 11 }}
                        axisLine={{ stroke: 'rgba(255,255,255,0.12)' }}
                        tickLine={false}
                      />
                      <Tooltip
                        formatter={(value) =>
                          typeof value === 'number' ? value.toLocaleString() : String(value ?? '')
                        }
                        contentStyle={{
                          backgroundColor: '#0E1216',
                          border: '1px solid rgba(212,168,83,0.4)',
                          borderRadius: '8px',
                          fontSize: '12px',
                          color: '#F3F1EC',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: isCompact ? '10.5px' : '12px', paddingTop: '10px' }} />
                      {trackedPlayers.map((tp) => (
                        <Line
                          key={tp.id}
                          type="monotone"
                          dataKey={tp.id}
                          name={tp.name}
                          stroke={tp.color}
                          strokeWidth={2}
                          dot={chipTrendData.length <= 20 ? { r: 2.5 } : false}
                          activeDot={{ r: 5 }}
                          connectNulls
                          isAnimationActive={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <StreetPotLineChart table={table} compact={isCompact} />
            </div>
          )}

          {activeTab === 'pot_d3' && (
            <div className="space-y-4 sm:space-y-6">
              <D3RoomPotHistoryChart hands={handHistory} compact={isCompact} />
              <StreetPotLineChart table={table} tall compact={isCompact} />
            </div>
          )}

          {activeTab === 'insights' && (
            <div
              className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5"
              data-testid="recharts-insights-panel"
            >
              {/* Mobile Horizontal Player Pill Picker */}
              <div className="lg:hidden flex items-center gap-2 overflow-x-auto pb-1">
                {inTableStandings.map((row) => {
                  const active = row.player.id === effectiveStatId;
                  return (
                    <button
                      key={row.player.id}
                      type="button"
                      onClick={() => setSelectedStatPlayerId(row.player.id)}
                      className={`touch-manipulation shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'border-[#D4A853] bg-[#D4A853]/18 font-semibold text-[#FCE29F]'
                          : 'border-white/[0.1] bg-[#090C0E] text-[#AEB7B2]'
                      }`}
                    >
                      <PlayerAvatar
                        avatar={row.player.avatar}
                        name={row.player.name}
                        size="xs"
                      />
                      <span className="max-w-[84px] truncate">{row.player.name}</span>
                      {row.player.id === myPlayerId && (
                        <span className="text-[10px] text-[#D4A853]">你</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Desktop Left Player Picker List */}
              <div className="hidden lg:flex lg:col-span-4 rounded-xl border border-white/[0.08] bg-[#090C0E] overflow-hidden flex-col">
                <div className="border-b border-white/[0.08] px-4 py-3 text-xs font-semibold text-[#C8D0CC]">
                  选择分析玩家（{table.players.length} 人）
                </div>
                <div className="divide-y divide-white/[0.06] max-h-[480px] overflow-y-auto">
                  {inTableStandings.map((row) => {
                    const active = row.player.id === effectiveStatId;
                    return (
                      <button
                        key={row.player.id}
                        type="button"
                        onClick={() => setSelectedStatPlayerId(row.player.id)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#D4A853]/[0.12] border-l-2 border-[#D4A853]'
                            : 'hover:bg-white/[0.03] border-l-2 border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PlayerAvatar
                            avatar={row.player.avatar}
                            name={row.player.name}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-[#F3F1EC]">
                                {row.player.name}
                              </span>
                              {row.player.id === myPlayerId && (
                                <span className="text-[10px] font-semibold text-[#D4A853]">你</span>
                              )}
                            </div>
                            <div className="font-mono-num text-[11px] text-[#8A948F]">
                              {row.handsPlayed} 局 · VPIP {row.vpip}% · 胜率 {row.winRate}%
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 text-[11px] text-[#E8CF96]">
                          {getPlayStyleLabel(row.vpip, row.winRate, row.handsPlayed)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Detailed Metrics & Big Donut Rings */}
              <div className="lg:col-span-8 space-y-4 sm:space-y-5">
                <div className="rounded-xl border border-white/[0.08] bg-[#090C0E] p-4 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5 sm:pb-4">
                    <div>
                      <div className="text-[11px] sm:text-xs text-[#8A948F]">当前分析对象</div>
                      <div className="mt-0.5 sm:mt-1 flex items-center gap-2">
                        <span className="text-xl sm:text-2xl font-bold text-[#F7F4EE]">
                          {selectedStat.playerName}
                        </span>
                        {selectedPlayerObj?.isBot && (
                          <span className="rounded bg-white/[0.06] px-2 py-0.5 text-[11px] sm:text-xs text-[#A2ACA7]">
                            AI 陪练
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] sm:text-xs text-[#8A948F]">牌风画像</div>
                      <div className="mt-0.5 sm:mt-1 rounded-full border border-[#D4A853]/35 bg-[#D4A853]/12 px-2.5 sm:px-3.5 py-0.5 sm:py-1 text-xs sm:text-sm font-semibold text-[#F5DC9C]">
                        {getPlayStyleLabel(vpipPct, winRatePct, selectedStat.handsPlayed)}
                      </div>
                    </div>
                  </div>

                  {/* Three Responsive Donut Rings (side-by-side on both mobile & desktop) */}
                  <div className="grid grid-cols-3 gap-2 sm:gap-6 py-5 sm:py-7">
                    {donutMetrics.map((m) => {
                      const pieData = [
                        { name: m.label, value: Math.max(0.01, m.pct) },
                        { name: '其余', value: Math.max(0.01, 100 - m.pct) },
                      ];
                      return (
                        <div key={m.label} className="flex flex-col items-center">
                          <div className="relative h-24 w-24 sm:h-32 sm:w-32">
                            <ResponsiveContainer width="100%" height="100%">
                              <PieChart>
                                <Pie
                                  data={pieData}
                                  dataKey="value"
                                  innerRadius={isCompact ? 31 : 42}
                                  outerRadius={isCompact ? 40 : 54}
                                  startAngle={90}
                                  endAngle={-270}
                                  stroke="none"
                                  isAnimationActive={false}
                                >
                                  <Cell fill={m.color} />
                                  <Cell fill="rgba(255,255,255,0.08)" />
                                </Pie>
                              </PieChart>
                            </ResponsiveContainer>
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono-num text-base sm:text-xl font-bold text-[#F5F2EB]">
                              {m.pct}%
                            </div>
                          </div>
                          <div className="mt-1.5 sm:mt-2 text-xs sm:text-sm font-semibold text-[#EAE6DC] text-center leading-tight">
                            {m.label}
                          </div>
                          <div className="font-mono-num text-[10.5px] sm:text-xs text-[#8A948F]">
                            {m.sub} 局
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Detailed Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-t border-white/[0.08] pt-5">
                    <div className="rounded-lg bg-white/[0.03] px-3.5 py-3">
                      <div className="text-xs text-[#8A948F]">累计参与手数</div>
                      <div className="font-mono-num mt-1 text-lg font-bold text-[#F3F1EC]">
                        {selectedStat.handsPlayed} 局
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-3.5 py-3">
                      <div className="text-xs text-[#8A948F]">主动入局 (VPIP)</div>
                      <div className="font-mono-num mt-1 text-lg font-bold text-[#B4C4D2]">
                        {selectedStat.vpipHands} 局 ({vpipPct}%)
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-3.5 py-3">
                      <div className="text-xs text-[#8A948F]">进入摊牌 / 获胜</div>
                      <div className="font-mono-num mt-1 text-lg font-bold text-[#8CC9AA]">
                        {selectedStat.showdownReached} / {selectedStat.showdownWon}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-3.5 py-3">
                      <div className="text-xs text-[#8A948F]">当前筹码</div>
                      <div className="font-mono-num mt-1 text-lg font-bold text-[#E8CF96]">
                        {selectedPlayerObj ? selectedPlayerObj.chips.toLocaleString() : '—'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-3.5 py-3">
                      <div className="text-xs text-[#8A948F]">本场净盈亏</div>
                      <div
                        className={`font-mono-num mt-1 text-lg font-bold ${
                          selectedNetChips > 0
                            ? 'text-[#8CC9AA]'
                            : selectedNetChips < 0
                              ? 'text-[#E07A7A]'
                              : 'text-[#8A948F]'
                        }`}
                      >
                        {selectedNetChips > 0
                          ? `+${selectedNetChips.toLocaleString()}`
                          : selectedNetChips.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/[0.03] px-3.5 py-3">
                      <div className="text-xs text-[#8A948F]">胜出率</div>
                      <div className="font-mono-num mt-1 text-lg font-bold text-[#F5DC9C]">
                        {winRatePct}%
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'replay' && (
            <div data-testid="hand-replay-panel">
              {replayHandsDesc.length === 0 ? (
                <div className="flex h-64 items-center justify-center rounded-xl border border-white/[0.08] bg-[#090C0E] text-sm text-[#8A948F]">
                  当前尚无已结束手牌，完成第 1 局后即可在此完整回放每手行动
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                  {/* Mobile Horizontal Hand Selector Strip */}
                  <div className="lg:hidden flex items-center gap-2 overflow-x-auto pb-1">
                    {replayHandsDesc.map((h) => {
                      const selected = activeReplayHand?.handNumber === h.handNumber;
                      return (
                        <button
                          key={h.handNumber}
                          type="button"
                          onClick={() => setSelectedReplayHandNumber(h.handNumber)}
                          className={`touch-manipulation shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-mono-num text-xs transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#D4A853] bg-[#D4A853]/18 font-semibold text-[#FCE29F]'
                              : 'border-white/[0.1] bg-[#090C0E] text-[#AEB7B2]'
                          }`}
                        >
                          <span>#{h.handNumber}</span>
                          <span className="text-[10.5px] opacity-80">池{h.pot.toLocaleString()}</span>
                        </button>
                      );
                    })}
                    {hasMoreHistory && (
                      <button
                        type="button"
                        data-testid="load-older-hands-mobile-btn"
                        disabled={loadingOlderHistory}
                        onClick={() => void handleLoadOlderHands()}
                        className="touch-manipulation shrink-0 inline-flex items-center gap-1 rounded-full border border-[#D4A853]/45 bg-[#D4A853]/10 px-3 py-1.5 text-xs font-medium text-[#F5DC9C] disabled:opacity-50 cursor-pointer"
                      >
                        {loadingOlderHistory ? '加载中…' : '加载更早 50 手'}
                      </button>
                    )}
                  </div>

                  {/* Desktop Master List */}
                  <div className="hidden lg:flex lg:col-span-4 rounded-xl border border-white/[0.08] bg-[#090C0E] overflow-hidden flex-col max-h-[600px]">
                    <div className="border-b border-white/[0.08] px-4 py-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#C8D0CC]">
                        已加载 {replayHandsDesc.length}
                        {totalStoredHands !== null && totalStoredHands > replayHandsDesc.length
                          ? ` / 共 ${totalStoredHands}`
                          : ''}{' '}
                        手
                      </span>
                      <span className="text-[11px] text-[#7E8883]">点击切换明细</span>
                    </div>
                    <div className="divide-y divide-white/[0.06] overflow-y-auto flex-1">
                      {replayHandsDesc.map((h) => {
                        const selected = activeReplayHand?.handNumber === h.handNumber;
                        return (
                          <button
                            key={h.handNumber}
                            type="button"
                            onClick={() => setSelectedReplayHandNumber(h.handNumber)}
                            className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#D4A853]/[0.12] border-l-2 border-[#D4A853]'
                                : 'hover:bg-white/[0.03] border-l-2 border-transparent'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-sm font-semibold text-[#F3F1EC]">
                                <span className="font-mono-num text-[#F5DC9C]">
                                  第 {h.handNumber} 局
                                </span>
                                <span className="text-xs font-normal text-[#828C87]">
                                  {formatShortTime(h.timestamp)}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-xs text-[#9DA7A2]">
                                {h.winners
                                  .map((w) => `${w.playerName} (${w.handName})`)
                                  .join('、') || '结算完成'}
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono-num text-xs font-semibold text-[#E8CF96]">
                              池 {h.pot.toLocaleString()}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {(hasMoreHistory || historyLoadError) && (
                      <div className="border-t border-white/[0.08] p-2.5 space-y-1.5 bg-[#07090B]">
                        {historyLoadError && (
                          <div className="text-center text-[11px] text-[#E07A7A]">
                            {historyLoadError}
                          </div>
                        )}
                        {hasMoreHistory && (
                          <button
                            type="button"
                            data-testid="load-older-hands-btn"
                            disabled={loadingOlderHistory}
                            onClick={() => void handleLoadOlderHands()}
                            className="w-full rounded-lg border border-[#D4A853]/40 bg-[#D4A853]/[0.08] py-2 text-xs font-medium text-[#F5DC9C] hover:bg-[#D4A853]/15 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            {loadingOlderHistory
                              ? '正在加载更早手牌…'
                              : `加载更早 50 手（已加载 ${replayHandsDesc.length}${totalStoredHands !== null ? ` / 共 ${totalStoredHands}` : ''} 手）`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Detail View */}
                  {activeReplayHand && (
                    <div className="lg:col-span-8 space-y-4 sm:space-y-5 rounded-xl border border-white/[0.08] bg-[#090C0E] p-4 sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
                        <div>
                          <div className="flex items-baseline gap-2.5">
                            <h3 className="font-display text-lg font-bold text-[#F5DC9C]">
                              第 {activeReplayHand.handNumber} 局回放
                            </h3>
                            <span className="text-xs text-[#8A948F]">
                              {formatShortTime(activeReplayHand.timestamp)}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-[#B8C1BC]">
                            赢家：
                            {activeReplayHand.winners
                              .map((w) => `${w.playerName}（${w.handName}，+${w.amount.toLocaleString()}）`)
                              .join('、') || '结算完成'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-[#D4A853]/30 bg-[#D4A853]/10 px-3.5 py-1.5 text-right">
                          <div className="text-[11px] text-[#C8B27A]">总底池</div>
                          <div className="font-mono-num text-base font-bold text-[#FCE4A6]">
                            {activeReplayHand.pot.toLocaleString()}
                          </div>
                        </div>
                      </div>

                      {activeReplayHand.communityCards.length > 0 && (
                        <div>
                          <div className="mb-2 text-xs font-medium text-[#8A948F]">公共牌</div>
                          <div className="flex flex-wrap items-center gap-2">
                            {activeReplayHand.communityCards.map((c, idx) => (
                              <PlayingCard
                                key={`${activeReplayHand.handNumber}-comm-${idx}`}
                                card={c}
                                size="md"
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="mb-2 text-xs font-medium text-[#8A948F]">
                          参与者底牌与盈亏（{activeReplayHand.players.length} 人）
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {activeReplayHand.players.map((sp) => (
                            <div
                              key={sp.id}
                              className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-sm font-semibold text-[#F3F1EC]">
                                    {sp.name}
                                  </span>
                                  {sp.folded && (
                                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-[#9AA5A0]">
                                      弃牌
                                    </span>
                                  )}
                                  {sp.revealed && (
                                    <span className="rounded bg-[#D4A853]/18 px-1.5 py-0.5 text-[10px] text-[#F5DC9C]">
                                      亮牌
                                    </span>
                                  )}
                                </div>
                                <div
                                  className={`font-mono-num mt-0.5 text-sm font-semibold ${
                                    sp.netChange > 0
                                      ? 'text-[#8CC9AA]'
                                      : sp.netChange < 0
                                        ? 'text-[#E07A7A]'
                                        : 'text-[#8A948F]'
                                  }`}
                                >
                                  {sp.netChange > 0
                                    ? `+${sp.netChange.toLocaleString()}`
                                    : sp.netChange.toLocaleString()}
                                </div>
                              </div>

                              {sp.holeCards && sp.holeCards.length === 2 ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  {sp.holeCards.map((hc, idx) => (
                                    <PlayingCard
                                      key={`${sp.id}-hc-${idx}`}
                                      card={hc}
                                      size="sm"
                                    />
                                  ))}
                                </div>
                              ) : (
                                <span className="text-xs text-[#6E7873] shrink-0">未亮牌</span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="mb-2 text-xs font-medium text-[#8A948F]">分街动作时间线</div>
                        <div className="space-y-3">
                          {activeReplayActionsByStreet.map((group) => (
                            <div
                              key={group.street}
                              className="rounded-lg border border-white/[0.07] bg-white/[0.015] overflow-hidden"
                            >
                              <div className="border-b border-white/[0.06] bg-white/[0.03] px-3.5 py-1.5 text-xs font-semibold text-[#F5DC9C]">
                                {group.label}
                              </div>
                              <div className="divide-y divide-white/[0.05]">
                                {group.actions.map((act, idx) => (
                                  <div
                                    key={idx}
                                    className="flex items-center justify-between gap-4 px-3.5 py-2 text-xs sm:text-sm"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-semibold text-[#F3F1EC] mr-2">
                                        {act.playerName}
                                      </span>
                                      <span className="text-[#B8C1BC]">{act.actionLabel}</span>
                                    </div>
                                    <span className="font-mono-num text-xs text-[#8A948F] shrink-0">
                                      底池 {act.potAfter.toLocaleString()}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

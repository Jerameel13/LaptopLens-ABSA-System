import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, Cpu, Laptop, MessageSquareText, Star, ThumbsUp } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { api, getCachedDashboard } from '../lib/api';
import { ASPECTS, DashboardData } from '../types';
import { NavTab } from '../components/Sidebar';

const SENTIMENT_COLORS = {
  Positive: '#10b981',
  Neutral: '#f59e0b',
  Negative: '#f43f5e',
};

function DashboardLayoutSkeleton() {
  return (
    <div className="space-y-6">
      {/* 4-Column KPI Row Skeleton (Real labels & icons visible immediately) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        {[
          { label: 'Total Laptops Indexed', icon: Laptop, iconCls: 'bg-sky-500/15 text-sky-400' },
          { label: 'Analyzed Customer Reviews', icon: MessageSquareText, iconCls: 'bg-indigo-500/15 text-indigo-400' },
          { label: 'Positive Sentiment Share', icon: ThumbsUp, iconCls: 'bg-emerald-500/15 text-emerald-400' },
          { label: 'DistilBERT Model Accuracy', icon: Cpu, iconCls: 'bg-violet-500/15 text-violet-400' },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="glass-panel rounded-2xl p-5 flex items-start justify-between gap-3">
              <div className="space-y-2.5 flex-1">
                <p className="text-xs text-slate-400">{kpi.label}</p>
                <div className="h-8 w-24 rounded-lg bg-white/10 animate-pulse" />
                <div className="h-3.5 w-32 rounded bg-white/5 animate-pulse" />
              </div>
              <div className={`p-2.5 rounded-xl ${kpi.iconCls}`}>
                <Icon className="w-5 h-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Primary Charts Row Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Overall Sentiment Distribution
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Real DistilBERT classifications across all dataset reviews
            </p>
          </div>
          <div className="h-64 flex items-center justify-center my-2">
            <div className="w-44 h-44 rounded-full border-[18px] border-white/10 animate-pulse" />
          </div>
          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-white/10">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="space-y-1.5 flex flex-col items-center">
                <div className="h-5 w-14 rounded bg-white/10 animate-pulse" />
                <div className="h-3 w-16 rounded bg-white/5 animate-pulse" />
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Six-Aspect Sentiment Breakdown
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Positive, Neutral, and Negative counts across extracted aspect clauses
            </p>
          </div>
          <div className="h-72 flex items-end gap-4 px-4 pb-4 pt-8">
            {[62, 85, 48, 76, 58, 70].map((pct, i) => (
              <div
                key={i}
                style={{ height: `${pct}%` }}
                className="flex-1 rounded-t-lg bg-white/10 animate-pulse"
              />
            ))}
          </div>
        </div>
      </div>

      {/* Six Aspect Cards Strip Skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {ASPECTS.map((asp) => (
          <div key={asp} className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-white text-sm">{asp}</h3>
              <div className="h-3.5 w-20 rounded bg-white/10 animate-pulse" />
            </div>
            <div className="h-2.5 rounded-full bg-white/10 animate-pulse" />
            <div className="flex items-center justify-between">
              <div className="h-3 w-14 rounded bg-white/5 animate-pulse" />
              <div className="h-3 w-14 rounded bg-white/5 animate-pulse" />
              <div className="h-3 w-14 rounded bg-white/5 animate-pulse" />
            </div>
          </div>
        ))}
      </div>

      {/* Dataset Rating Distribution Skeleton */}
      <div className="rounded-2xl p-6 sm:p-7 bg-gradient-to-br from-indigo-400/15 via-sky-400/12 to-purple-400/15 backdrop-blur-xl border border-cyan-400/40 shadow-[0_0_32px_-8px_rgba(34,211,238,0.28)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-white">
              Dataset Rating Distribution
            </h2>
            <p className="text-xs sm:text-sm text-sky-100/80 mt-0.5">
              Loading rating distribution across customer reviews...
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/45 border border-cyan-400/30 text-xs font-mono text-cyan-200">
            <Star className="w-3.5 h-3.5 text-cyan-300 fill-cyan-300" />
            <span>5-Star Customer Scale</span>
          </div>
        </div>
        <div className="space-y-3.5">
          {[5, 4, 3, 2, 1].map((star) => (
            <div key={star} className="grid grid-cols-12 items-center gap-3 sm:gap-4 text-xs sm:text-sm">
              <div className="col-span-3 sm:col-span-2 flex items-center gap-1.5 font-medium text-slate-100 whitespace-nowrap">
                <Star className="w-3.5 h-3.5 text-cyan-300 fill-cyan-300/80 shrink-0" />
                <span>{star} star</span>
              </div>
              <div className="col-span-5 sm:col-span-7">
                <div className="h-3.5 w-full rounded-full bg-white/10 animate-pulse" />
              </div>
              <div className="col-span-4 sm:col-span-3 flex justify-end">
                <div className="h-3.5 w-20 rounded bg-white/10 animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function DashboardPage({
  onNavigate,
}: {
  onNavigate: (tab: NavTab) => void;
}) {
  const { setSelectedLaptopId, communityReviews, userSubmittedLaptops } = useAppData();
  const [data, setData] = useState<DashboardData | null>(() => getCachedDashboard());
  const [loading, setLoading] = useState(() => getCachedDashboard() === null);
  const [error, setError] = useState<string | null>(null);
  const [selectedAspect, setSelectedAspect] = useState<string>('All');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (!getCachedDashboard()) {
      setLoading(true);
    }
    api
      .getDashboard()
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Unable to load dashboard';
        if (
          msg.toLowerCase().includes('initializing') ||
          msg.toLowerCase().includes('warming') ||
          msg.toLowerCase().includes('starting up')
        ) {
          retryTimer = setTimeout(() => {
            if (active) setReloadTick((t) => t + 1);
          }, 1200);
        } else {
          setError(msg);
          setLoading(false);
        }
      });
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [reloadTick]);

  // If background DistilBERT warming is still populating uncached dataset rows, refresh quietly
  useEffect(() => {
    if (!data) return;
    const scored =
      data.sentiment_distribution.Positive +
      data.sentiment_distribution.Neutral +
      data.sentiment_distribution.Negative;
    if (scored >= data.total_reviews) return;

    let active = true;
    const timer = setTimeout(() => {
      api
        .getDashboard(true)
        .then((fresh) => {
          if (active) setData(fresh);
        })
        .catch(() => undefined);
    }, 6000);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [data]);

  const pieData = useMemo(() => {
    if (!data) return [];
    return [
      { name: 'Positive', value: data.sentiment_distribution.Positive, pct: data.sentiment_distribution.positive_pct },
      { name: 'Neutral', value: data.sentiment_distribution.Neutral, pct: data.sentiment_distribution.neutral_pct },
      { name: 'Negative', value: data.sentiment_distribution.Negative, pct: data.sentiment_distribution.negative_pct },
    ];
  }, [data]);

  const aspectChartData = useMemo(() => {
    if (!data) return [];
    return selectedAspect === 'All'
      ? data.aspects
      : data.aspects.filter((a) => a.aspect === selectedAspect);
  }, [data, selectedAspect]);

  const topBrands = useMemo(() => (data ? data.brands.slice(0, 8) : []), [data]);

  const ratingRows = useMemo(() => {
    if (!data) return [];
    return [5, 4, 3, 2, 1].map((star) => {
      const found =
        data.dataset_rating_summary?.distribution.find((r) => r.rating === star) ||
        data.rating_distribution.find((r) => r.rating === star);
      return {
        rating: star,
        label: found?.label || `${star} star`,
        count: found?.count ?? 0,
        percentage: found?.percentage ?? 0,
      };
    });
  }, [data]);

  if (loading && !data) {
    return <DashboardLayoutSkeleton />;
  }

  if (error || !data) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center space-y-3">
        <p className="text-rose-300 font-medium">{error || 'Dashboard unavailable'}</p>
        <p className="text-xs text-slate-400">
          The FastAPI DistilBERT backend may still be warming up. Retry in a few seconds.
        </p>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setReloadTick((t) => t + 1);
          }}
          className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium"
        >
          Retry
        </button>
      </div>
    );
  }

  const totalReviewsCombined = data.total_reviews + communityReviews.length;

  const totalValidRatings =
    data.dataset_rating_summary?.total_valid_ratings ??
    ratingRows.reduce((sum, r) => sum + r.count, 0);

  const datasetFilename =
    data.dataset_rating_summary?.dataset_filename || 'preprocessed_laptops_dataset.csv';

  return (
    <div className="space-y-6">
      {/* 4-Column KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="glass-panel rounded-2xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-400">Total Laptops Indexed</p>
            <p className="font-mono text-3xl font-bold text-white mt-1.5">
              {data.total_laptops.toLocaleString()}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {data.total_brands} hardware brands
              {userSubmittedLaptops.length > 0
                ? ` · +${userSubmittedLaptops.length} user-submitted`
                : ''}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-400">
            <Laptop className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-400">Analyzed Customer Reviews</p>
            <p className="font-mono text-3xl font-bold text-white mt-1.5">
              {totalReviewsCombined.toLocaleString()}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Avg rating {data.avg_rating} / 5.0
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-indigo-500/15 text-indigo-400">
            <MessageSquareText className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-400">Positive Sentiment Share</p>
            <p className="font-mono text-3xl font-bold text-emerald-400 mt-1.5">
              {data.sentiment_distribution.positive_pct}%
            </p>
            <p className="text-xs text-slate-400 mt-1 font-mono">
              {data.sentiment_distribution.Neutral.toLocaleString()} neutral ·{' '}
              {data.sentiment_distribution.Negative.toLocaleString()} negative
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-400">
            <ThumbsUp className="w-5 h-5" />
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-400">DistilBERT Model Accuracy</p>
            <p className="font-mono text-3xl font-bold text-violet-300 mt-1.5">
              {(data.model_metrics.accuracy * 100).toFixed(1)}%
            </p>
            <p className="text-xs text-slate-400 mt-1 font-mono">
              Macro F1 {(data.model_metrics.macro_f1 * 100).toFixed(1)}%
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-violet-500/15 text-violet-400">
            <Cpu className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Primary Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 glass-panel rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Overall Sentiment Distribution
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Real DistilBERT classifications across all dataset reviews
            </p>
          </div>

          <div className="h-64 w-full my-2">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={88}
                  paddingAngle={3}
                  isAnimationActive={false}
                >
                  {pieData.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={SENTIMENT_COLORS[entry.name as keyof typeof SENTIMENT_COLORS]}
                    />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    `${Number(value).toLocaleString()} reviews`,
                    String(name),
                  ]}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.25)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-3 border-t border-white/10 text-center">
            {pieData.map((item) => (
              <div key={item.name}>
                <p
                  className="font-mono text-lg font-bold"
                  style={{
                    color:
                      SENTIMENT_COLORS[item.name as keyof typeof SENTIMENT_COLORS],
                  }}
                >
                  {item.pct}%
                </p>
                <p className="text-xs text-slate-400">
                  {item.name} ({item.value.toLocaleString()})
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Six-Aspect Sentiment Breakdown
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Positive, Neutral, and Negative counts across extracted aspect clauses
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-950/50 border border-white/10">
              {['All', ...data.aspects.map((a) => a.aspect)].map((asp) => (
                <button
                  key={asp}
                  type="button"
                  onClick={() => setSelectedAspect(asp)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedAspect === asp
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {asp === 'Battery Life'
                    ? 'Battery'
                    : asp === 'Gaming Capability'
                    ? 'Gaming'
                    : asp === 'Display Quality'
                    ? 'Display'
                    : asp}
                </button>
              ))}
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={aspectChartData} barSize={28}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis
                  dataKey="aspect"
                  tick={{ fill: '#cbd5e1', fontSize: 11 }}
                  axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                />
                <YAxis
                  tick={{ fill: '#94a3b8', fontSize: 11 }}
                  axisLine={{ stroke: 'rgba(148,163,184,0.2)' }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.25)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="positive" stackId="s" name="Positive" fill="#10b981" isAnimationActive={false} />
                <Bar dataKey="neutral" stackId="s" name="Neutral" fill="#f59e0b" isAnimationActive={false} />
                <Bar
                  dataKey="negative"
                  stackId="s"
                  name="Negative"
                  fill="#f43f5e"
                  radius={[6, 6, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Six Aspect Cards Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.aspects.map((asp) => (
          <div key={asp.aspect} className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-semibold text-white text-sm">
                {asp.aspect}
              </h3>
              <span className="font-mono text-xs text-slate-400">
                {asp.mentions.toLocaleString()} mentions
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden flex">
              <div
                style={{ width: `${asp.positive_pct}%` }}
                className="bg-emerald-500 h-full"
              />
              <div
                style={{ width: `${asp.neutral_pct}%` }}
                className="bg-amber-400 h-full"
              />
              <div
                style={{ width: `${asp.negative_pct}%` }}
                className="bg-rose-500 h-full"
              />
            </div>
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-emerald-400">{asp.positive_pct}% Pos</span>
              <span className="text-amber-300">{asp.neutral_pct}% Neu</span>
              <span className="text-rose-400">{asp.negative_pct}% Neg</span>
            </div>
          </div>
        ))}
      </div>

      {/* Dataset Rating Distribution */}
      <div className="rounded-2xl p-6 sm:p-7 bg-gradient-to-br from-indigo-400/15 via-sky-400/12 to-purple-400/15 backdrop-blur-xl border border-cyan-400/40 shadow-[0_0_32px_-8px_rgba(34,211,238,0.28)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base sm:text-lg font-semibold text-white">
              Dataset Rating Distribution
            </h2>
            <p className="text-xs sm:text-sm text-sky-100/80 mt-0.5">
              Across {totalValidRatings.toLocaleString()} reviews in {datasetFilename}
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950/45 border border-cyan-400/30 text-xs font-mono text-cyan-200">
            <Star className="w-3.5 h-3.5 text-cyan-300 fill-cyan-300" />
            <span>5-Star Customer Scale</span>
          </div>
        </div>

        <div className="space-y-3.5">
          {ratingRows.map((row) => {
            const pct =
              totalValidRatings > 0
                ? ((row.count / totalValidRatings) * 100).toFixed(1)
                : '0.0';
            return (
              <div
                key={row.rating}
                className="grid grid-cols-12 items-center gap-3 sm:gap-4 text-xs sm:text-sm"
              >
                <div className="col-span-3 sm:col-span-2 flex items-center gap-1.5 font-medium text-slate-100 whitespace-nowrap">
                  <Star className="w-3.5 h-3.5 text-cyan-300 fill-cyan-300/80 shrink-0" />
                  <span>{row.label}</span>
                </div>

                <div className="col-span-5 sm:col-span-7">
                  <div className="h-3.5 w-full rounded-full bg-slate-950/60 border border-white/10 overflow-hidden">
                    <div
                      style={{ width: `${Math.min(100, Number(pct))}%` }}
                      className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-400 to-purple-400 transition-all duration-500"
                    />
                  </div>
                </div>

                <div className="col-span-4 sm:col-span-3 flex items-center justify-end gap-2 sm:gap-3 font-mono whitespace-nowrap">
                  <span className="text-slate-200 font-semibold">
                    {row.count.toLocaleString()}
                  </span>
                  <span className="text-cyan-200/90 min-w-[3.2rem] text-right">
                    {pct}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Row: Brand Sentiment + Top Ranked Laptops */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 glass-panel rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Sentiment by Top Brands
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Positive vs Negative review volume across leading manufacturers
            </p>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topBrands} layout="vertical" barSize={14}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                <YAxis
                  type="category"
                  dataKey="brand"
                  width={72}
                  tick={{ fill: '#e2e8f0', fontSize: 11 }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(148,163,184,0.25)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="positive" name="Positive" fill="#38bdf8" radius={[0, 4, 4, 0]} isAnimationActive={false} />
                <Bar dataKey="negative" name="Negative" fill="#f43f5e" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-6 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Top-Scored Laptops (ABSA Composite)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Models with 10+ verified reviews ranked by 6-aspect DistilBERT score
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('catalog')}
              className="flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
            >
              <span>Full Catalog</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-white/10">
            {data.top_laptops.slice(0, 6).map((lap) => (
              <button
                key={lap.laptop_id}
                type="button"
                onClick={() => setSelectedLaptopId(lap.laptop_id)}
                className="w-full py-3 flex items-center justify-between gap-4 text-left hover:bg-white/5 px-2 rounded-lg transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">
                    {lap.model}
                  </p>
                  <p className="text-xs text-slate-400 truncate">
                    {lap.brand} · {lap.cpu} · {lap.dataset_review_count} reviews
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-mono text-sm font-bold text-sky-300">
                    {lap.absa_score}
                  </p>
                  <p className="font-mono text-xs text-emerald-400">
                    {lap.sentiment_pct.Positive}% pos
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Award, Eye, GitCompareArrows, Plus, RotateCcw, Star, Trophy, X } from 'lucide-react';
import {
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { useAppData } from '../context/AppDataContext';
import { api, getCachedCatalogAll } from '../lib/api';
import {
  buildCompareResponse,
  computeEqualWeightBestChoice,
  getLaptopReviewCount,
} from '../lib/userLaptops';
import {
  ASPECTS,
  AspectName,
  CompareResponse,
  LaptopSummary,
} from '../types';

const LINE_COLORS = ['#38bdf8', '#a855f7', '#10b981', '#f59e0b'];

export function ComparePage() {
  const {
    compareIds,
    setCompareIds,
    setSelectedLaptopId,
    userSubmittedLaptops,
    userSubmittedLaptopMap,
  } = useAppData();

  const initialCatalog = getCachedCatalogAll();
  const [catalogRaw, setCatalogRaw] = useState<LaptopSummary[]>(
    () => initialCatalog?.items ?? []
  );
  const [catalogLoaded, setCatalogLoaded] = useState(() => initialCatalog !== null);
  const [addId, setAddId] = useState('');
  const [result, setResult] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getCatalogAll()
      .then((res) => {
        if (!active) return;
        setCatalogRaw(res.items);
        setCatalogLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const catalogOptions = useMemo(
    () =>
      [...catalogRaw].sort(
        (a, b) =>
          b.dataset_review_count - a.dataset_review_count || b.absa_score - a.absa_score
      ),
    [catalogRaw]
  );

  const catalogMap = useMemo(() => {
    const map: Record<string, LaptopSummary> = {};
    catalogOptions.forEach((l) => {
      map[l.laptop_id] = l;
    });
    return map;
  }, [catalogOptions]);

  // Prune any selected user-submitted ID if all of its reviews were deleted
  useEffect(() => {
    if (!catalogLoaded) return;
    setCompareIds((prev) => {
      const next = prev.filter((id) => Boolean(catalogMap[id] || userSubmittedLaptopMap[id]));
      return next.length === prev.length ? prev : next;
    });
  }, [catalogLoaded, catalogMap, userSubmittedLaptopMap, setCompareIds]);

  // Clear previous comparison results whenever the selection changes so
  // comparison table & Best Choice only generate after clicking Compare.
  useEffect(() => {
    setResult(null);
    setError(null);
    if (compareIds.length >= 2) {
      setSelectionNotice(null);
    }
  }, [compareIds, userSubmittedLaptopMap]);

  const handleAdd = () => {
    if (!addId || compareIds.includes(addId) || compareIds.length >= 4) return;
    setCompareIds((prev) => [...prev, addId]);
    setAddId('');
  };

  const handleCompare = async () => {
    if (compareIds.length < 2) {
      setResult(null);
      setSelectionNotice('Please select at least two laptops before comparing.');
      return;
    }
    setSelectionNotice(null);
    setLoading(true);
    setError(null);

    try {
      const includesUserSubmitted = compareIds.some((id) => Boolean(userSubmittedLaptopMap[id]));
      if (!includesUserSubmitted) {
        const res = await api.compareLaptops(compareIds);
        setResult(res);
      } else {
        const resolved = await Promise.all(
          compareIds.map(async (id) => {
            if (userSubmittedLaptopMap[id]) return userSubmittedLaptopMap[id];
            if (catalogMap[id]) return catalogMap[id];
            const detail = await api.getLaptopDetail(id, 1);
            return detail.laptop;
          })
        );
        setResult(buildCompareResponse(resolved));
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setCompareIds([]);
    setAddId('');
    setResult(null);
    setError(null);
    setSelectionNotice(null);
  };

  const radarData = result
    ? ASPECTS.map((asp) => {
        const row: Record<string, string | number> = { aspect: asp };
        result.laptops.forEach((lap, idx) => {
          row[`l${idx}`] = lap.aspects[asp].score;
        });
        return row;
      })
    : [];

  const bestChoice = useMemo(() => {
    if (!result || result.laptops.length < 2) return null;
    return result.best_choice ?? computeEqualWeightBestChoice(result.laptops);
  }, [result]);

  const winnerLaptops = useMemo(() => {
    if (!result || !bestChoice) return [];
    return bestChoice.winner_ids
      .map((id) => result.laptops.find((l) => l.laptop_id === id))
      .filter((l): l is LaptopSummary => Boolean(l));
  }, [result, bestChoice]);

  return (
    <div className="space-y-6">
      {/* Selection Bar */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Select 2 to 4 Laptops to Compare
            </h2>
            <p className="text-xs text-slate-400">
              Manually choose laptops to compare across hardware specs, sentiment shares, and all six ABSA aspects ({compareIds.length} / 4 selected)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={addId}
              onChange={(e) => setAddId(e.target.value)}
              disabled={compareIds.length >= 4}
              aria-label="Add laptop to comparison"
              className="max-w-xs px-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200 disabled:opacity-50"
            >
              <option value="">Choose a laptop to add...</option>
              {userSubmittedLaptops.filter((l) => !compareIds.includes(l.laptop_id)).length > 0 && (
                <optgroup label="User-Submitted Laptops">
                  {userSubmittedLaptops
                    .filter((l) => !compareIds.includes(l.laptop_id))
                    .map((l) => (
                      <option key={l.laptop_id} value={l.laptop_id}>
                        [User] {l.brand} — {l.model.slice(0, 44)}
                      </option>
                    ))}
                </optgroup>
              )}
              <optgroup label="Official Catalog Laptops">
                {catalogOptions
                  .filter((l) => !compareIds.includes(l.laptop_id))
                  .map((l) => (
                    <option key={l.laptop_id} value={l.laptop_id}>
                      {l.brand} — {l.model.slice(0, 48)}
                    </option>
                  ))}
              </optgroup>
            </select>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!addId || compareIds.length >= 4}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={handleCompare}
              disabled={loading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white text-xs font-medium disabled:opacity-40 whitespace-nowrap"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span>{loading ? 'Comparing...' : 'Compare'}</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={compareIds.length === 0 && !result && !addId}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-rose-500/15 border border-white/10 text-slate-300 hover:text-rose-300 text-xs font-medium disabled:opacity-40 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {compareIds.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {compareIds.map((id, idx) => {
              const lap =
                result?.laptops.find((l) => l.laptop_id === id) ||
                userSubmittedLaptopMap[id] ||
                catalogMap[id];
              return (
                <div
                  key={id}
                  className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                      />
                      <span className="font-medium text-white truncate">
                        {lap ? lap.model : id}
                      </span>
                    </div>
                    {lap && (
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {lap.brand}
                        {lap.isUserSubmitted ? ' (User-Submitted)' : ''} ·{' '}
                        {getLaptopReviewCount(lap)} reviews
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCompareIds((prev) => prev.filter((item) => item !== id))
                    }
                    aria-label="Remove from comparison"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {compareIds.length < 2 && !loading && (
        <div
          className={`glass-panel rounded-2xl p-10 text-center space-y-2 ${
            selectionNotice ? 'border border-amber-400/40' : ''
          }`}
        >
          <p className="text-sm font-medium text-white">
            {selectionNotice || 'Please select at least two laptops before comparing.'}
          </p>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Add 2 to 4 laptops using the selector above (or from the Catalog), then click Compare to view the comparison table and Best Choice recommendation.
          </p>
        </div>
      )}

      {compareIds.length >= 2 && !result && !loading && !error && (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-4">
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-white">
              {compareIds.length} laptops selected and ready to compare.
            </p>
            <p className="text-xs text-slate-400">
              Click Compare to generate the side-by-side comparison table, six-aspect radar overlay, and Best Choice recommendation.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCompare}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white text-xs font-medium"
          >
            <GitCompareArrows className="w-4 h-4" />
            <span>Compare Selected Laptops</span>
          </button>
        </div>
      )}

      {error && (
        <div className="glass-panel rounded-2xl p-5 text-sm text-rose-300">
          {error}
        </div>
      )}

      {loading && (
        <div className="glass-panel rounded-2xl h-80 animate-pulse" />
      )}

      {!loading && result && (
        <>
          {/* Radar Overlay */}
          <div className="glass-panel rounded-2xl p-6">
            <h3 className="font-display text-base font-semibold text-white mb-4">
              Six-Aspect Radar Overlay
            </h3>
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData}>
                  <PolarGrid stroke="rgba(148,163,184,0.2)" />
                  <PolarAngleAxis
                    dataKey="aspect"
                    tick={{ fill: '#e2e8f0', fontSize: 12 }}
                  />
                  <PolarRadiusAxis
                    angle={30}
                    domain={[0, 100]}
                    tick={{ fill: '#64748b', fontSize: 10 }}
                  />
                  {result.laptops.map((lap, idx) => (
                    <Radar
                      key={lap.laptop_id}
                      name={lap.model.slice(0, 32)}
                      dataKey={`l${idx}`}
                      stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                      fill={LINE_COLORS[idx % LINE_COLORS.length]}
                      fillOpacity={0.18}
                      isAnimationActive={false}
                    />
                  ))}
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid rgba(148,163,184,0.25)',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Comparison Matrix Table */}
          <div className="glass-panel rounded-2xl overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[700px]">
              <thead>
                <tr className="border-b border-white/10 text-xs text-slate-300">
                  <th className="p-4 font-medium w-44">Dimension</th>
                  {result.laptops.map((lap, idx) => (
                    <th key={lap.laptop_id} className="p-4 font-semibold text-white">
                      <button
                        type="button"
                        onClick={() => setSelectedLaptopId(lap.laptop_id)}
                        className="text-left hover:text-sky-300 transition-colors"
                      >
                        <span
                          className="inline-block w-2 h-2 rounded-full mr-2"
                          style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                        />
                        {lap.model.slice(0, 40)}
                        {lap.isUserSubmitted && (
                          <span className="block text-[11px] font-normal text-violet-300 mt-0.5">
                            User-Submitted Model
                          </span>
                        )}
                      </button>
                    </th>
                  ))}
                  <th className="p-4 font-medium text-slate-400 w-28">Spread</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-xs">
                <tr>
                  <td className="p-4 text-slate-400 font-medium">Brand</td>
                  {result.laptops.map((l) => (
                    <td key={l.laptop_id} className="p-4 text-slate-200">
                      {l.brand}
                    </td>
                  ))}
                  <td className="p-4 text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="p-4 text-slate-400 font-medium">Processor</td>
                  {result.laptops.map((l) => (
                    <td key={l.laptop_id} className="p-4 text-slate-200">
                      {l.cpu}
                    </td>
                  ))}
                  <td className="p-4 text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="p-4 text-slate-400 font-medium">RAM & Storage</td>
                  {result.laptops.map((l) => (
                    <td key={l.laptop_id} className="p-4 text-slate-200">
                      {l.ram} · {l.storage}
                    </td>
                  ))}
                  <td className="p-4 text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="p-4 text-slate-400 font-medium">Operating System</td>
                  {result.laptops.map((l) => (
                    <td key={l.laptop_id} className="p-4 text-slate-200">
                      {l.os}
                    </td>
                  ))}
                  <td className="p-4 text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="p-4 text-slate-400 font-medium">Overall Sentiment</td>
                  {result.laptops.map((l) => (
                    <td key={l.laptop_id} className="p-4 font-mono">
                      <span className="text-emerald-400">{l.sentiment_pct.Positive}% Pos</span>
                      <span className="text-slate-500"> / </span>
                      <span className="text-amber-300">{l.sentiment_pct.Neutral}% Neu</span>
                      <span className="text-slate-500"> / </span>
                      <span className="text-rose-400">{l.sentiment_pct.Negative}% Neg</span>
                    </td>
                  ))}
                  <td className="p-4 text-slate-500">—</td>
                </tr>
                <tr>
                  <td className="p-4 text-slate-400 font-medium">Rating / Reviews</td>
                  {result.laptops.map((l) => (
                    <td key={l.laptop_id} className="p-4 font-mono text-slate-200">
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                        {l.overall_rating}
                      </span>{' '}
                      ({getLaptopReviewCount(l)})
                    </td>
                  ))}
                  <td className="p-4 text-slate-500">—</td>
                </tr>

                {ASPECTS.map((asp) => {
                  const winnerId = result.aspect_winners[asp];
                  return (
                    <tr key={asp} className="bg-white/[0.015]">
                      <td className="p-4 text-white font-medium">{asp}</td>
                      {result.laptops.map((l) => {
                        const st = l.aspects[asp];
                        const isWinner = winnerId === l.laptop_id;
                        return (
                          <td key={l.laptop_id} className="p-4">
                            <div className="flex items-center gap-2 font-mono">
                              <span
                                className={`text-sm font-bold ${
                                  isWinner ? 'text-emerald-400' : 'text-slate-200'
                                }`}
                              >
                                {st.score}
                              </span>
                              {isWinner && (
                                <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                              {st.mentions > 0
                                ? `${st.positive}P · ${st.neutral}N · ${st.negative}Neg (${st.mentions} mentions)`
                                : 'No aspect mentions yet'}
                            </p>
                          </td>
                        );
                      })}
                      <td className="p-4 font-mono text-sky-300">
                        Δ {result.aspect_spreads[asp]} pts
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Best Choice Recommendation */}
          {bestChoice && winnerLaptops.length > 0 && (
            <section
              aria-labelledby="best-choice-heading"
              className="glass-panel rounded-2xl p-6 space-y-6"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <Award className="w-5 h-5 text-emerald-400 shrink-0" />
                    <h3
                      id="best-choice-heading"
                      className="font-display text-lg font-semibold text-white"
                    >
                      {bestChoice.is_tie ? 'Best Choice (Tied)' : 'Best Choice'}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400">
                    {bestChoice.is_tie
                      ? `${winnerLaptops.length} compared laptops tied for the highest equal-weight 6-aspect ABSA score.`
                      : 'Top overall recommendation evaluated with equal weight across all six ABSA aspects.'}
                  </p>
                </div>

                <div className="sm:text-right shrink-0">
                  <p className="text-xs text-slate-400">Overall ABSA Aspect Score</p>
                  <p className="font-mono tabular-nums text-3xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-sky-400">
                    {bestChoice.top_score.toFixed(1)}
                    <span className="text-sm font-normal text-slate-400"> / 100</span>
                  </p>
                </div>
              </div>

              {/* Recommended Laptop Summary + Explanation */}
              <div className="pt-5 border-t border-white/10 space-y-4">
                {bestChoice.is_tie ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {winnerLaptops.map((winLap) => (
                      <div key={winLap.laptop_id} className="space-y-2">
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <span className="text-emerald-400 font-medium">Tied Leader</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-sky-300 font-medium">{winLap.brand}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-amber-300 inline-flex items-center gap-1">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {winLap.overall_rating.toFixed(1)} / 5
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {getLaptopReviewCount(winLap)} reviews
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedLaptopId(winLap.laptop_id)}
                          className="text-left font-display text-base font-semibold text-white hover:text-sky-300 transition-colors"
                        >
                          {winLap.product_name}
                        </button>
                        <p className="text-xs text-slate-400">
                          {winLap.cpu} · {winLap.ram} · {winLap.storage} · {winLap.os}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="text-sky-300 font-medium">
                          {winnerLaptops[0].brand}
                        </span>
                        {winnerLaptops[0].isUserSubmitted && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-violet-300 font-medium">
                              User-Submitted Model
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-amber-300 inline-flex items-center gap-1">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {winnerLaptops[0].overall_rating.toFixed(1)} / 5
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {getLaptopReviewCount(winnerLaptops[0])} verified reviews
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-emerald-400">
                          {winnerLaptops[0].sentiment_pct.Positive}% Positive overall
                        </span>
                      </div>
                      <h4 className="font-display text-xl font-semibold text-white leading-snug">
                        {winnerLaptops[0].product_name}
                      </h4>
                      <p className="text-xs text-slate-400">
                        Model: <span className="text-slate-200">{winnerLaptops[0].model}</span> ·{' '}
                        {winnerLaptops[0].cpu} · {winnerLaptops[0].ram} ·{' '}
                        {winnerLaptops[0].storage} · {winnerLaptops[0].os}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedLaptopId(winnerLaptops[0].laptop_id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect Laptop Details</span>
                    </button>
                  </div>
                )}

                <p className="text-sm text-slate-200 leading-relaxed">
                  {bestChoice.selection_reason}
                </p>
              </div>

              {/* Six-Aspect Performance Breakdown */}
              <div className="pt-5 border-t border-white/10 space-y-4">
                <h4 className="font-display text-sm font-semibold text-white">
                  {bestChoice.is_tie
                    ? 'Six-Aspect Breakdown for Tied Best Choice Laptops'
                    : `Six-Aspect Breakdown — ${winnerLaptops[0].model}`}
                </h4>

                <div className={bestChoice.is_tie ? 'space-y-6' : ''}>
                  {winnerLaptops.map((winLap) => (
                    <div key={winLap.laptop_id} className="space-y-3">
                      {bestChoice.is_tie && (
                        <p className="text-xs font-medium text-sky-300">{winLap.model}</p>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
                        {ASPECTS.map((asp) => {
                          const st = winLap.aspects[asp];
                          const leadsAspect = (bestChoice.aspect_leads[winLap.laptop_id] || []).includes(
                            asp
                          );
                          const barColor =
                            st.score >= 75
                              ? 'bg-emerald-400'
                              : st.score >= 55
                              ? 'bg-sky-400'
                              : 'bg-rose-400';

                          return (
                            <div key={asp} className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-white truncate">
                                  {asp}
                                  {leadsAspect && (
                                    <span className="text-emerald-400 font-normal"> · Top</span>
                                  )}
                                </span>
                                <span className="font-mono tabular-nums font-semibold text-sky-300 shrink-0">
                                  {st.score.toFixed(1)} / 100
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-800/80 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${barColor}`}
                                  style={{ width: `${Math.min(100, Math.max(0, st.score))}%` }}
                                />
                              </div>
                              <p className="text-[11px] font-mono tabular-nums text-slate-400">
                                {st.mentions > 0
                                  ? `${st.dominant_sentiment} · ${st.mentions} mentions · ${st.positive_pct}% Pos`
                                  : 'No aspect mentions yet'}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Comparison vs Other Laptops */}
              {bestChoice.head_to_head.length > 0 && (
                <div className="pt-5 border-t border-white/10 space-y-4">
                  <h4 className="font-display text-sm font-semibold text-white">
                    {bestChoice.is_tie
                      ? 'How the Tied Leaders Outperformed Other Compared Laptops'
                      : `Why ${winnerLaptops[0].model} Performed Better`}
                  </h4>

                  <div className="divide-y divide-white/10">
                    {bestChoice.head_to_head.map((comp) => (
                      <div key={comp.laptop_id} className="py-4 first:pt-0 last:pb-0 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs text-slate-300">
                            <span className="font-semibold text-white">{comp.model}</span>
                            <span className="text-slate-500 mx-2">·</span>
                            <span className="font-mono tabular-nums text-slate-400">
                              Overall score: {comp.overall_aspect_score.toFixed(1)} / 100
                            </span>
                          </div>
                          <span className="text-xs font-mono tabular-nums text-emerald-400 font-semibold">
                            +{comp.overall_margin.toFixed(1)} pts advantage
                          </span>
                        </div>

                        <p className="text-xs text-slate-300 leading-relaxed">
                          {comp.explanation}
                        </p>

                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                          {ASPECTS.map((asp) => {
                            const delta = comp.aspect_deltas[asp];
                            const deltaText =
                              delta > 0
                                ? `+${delta.toFixed(1)}`
                                : delta < 0
                                ? delta.toFixed(1)
                                : '0.0';
                            const deltaColor =
                              delta > 0
                                ? 'text-emerald-400'
                                : delta < 0
                                ? 'text-rose-400'
                                : 'text-slate-400';

                            return (
                              <div key={asp} className="space-y-0.5">
                                <p className="text-[11px] text-slate-400 truncate">{asp}</p>
                                <p className={`font-mono tabular-nums font-semibold ${deltaColor}`}>
                                  {deltaText} pts
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

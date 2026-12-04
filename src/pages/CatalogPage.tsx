import { useEffect, useMemo, useState } from 'react';
import { Eye, GitCompareArrows, Search, Star } from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { api, getCachedCatalogAll } from '../lib/api';
import { getLaptopReviewCount, matchesLaptopQuery } from '../lib/userLaptops';
import { ASPECTS, AspectName, LaptopSummary } from '../types';

const PAGE_SIZE = 18;

export function CatalogPage() {
  const {
    compareIds,
    toggleCompareId,
    setSelectedLaptopId,
    laptopOverrides,
    userSubmittedLaptops,
  } = useAppData();

  const [query, setQuery] = useState('');
  const [brand, setBrand] = useState('All');
  const [aspect, setAspect] = useState<string>('All');
  const [aspectSentiment, setAspectSentiment] = useState<string>('All');
  const [sort, setSort] = useState<string>('score');
  const [page, setPage] = useState(1);

  const initialCache = getCachedCatalogAll();
  const [catalogItems, setCatalogItems] = useState<LaptopSummary[]>(
    () => initialCache?.items ?? []
  );
  const [catalogBrands, setCatalogBrands] = useState<string[]>(
    () => initialCache?.brands ?? []
  );
  const [loading, setLoading] = useState(() => initialCache === null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!getCachedCatalogAll()) {
      setLoading(true);
    }
    api
      .getCatalogAll()
      .then((res) => {
        if (!active) return;
        setCatalogItems(res.items);
        setCatalogBrands(res.brands);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load catalog');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const mergedBrands = useMemo(() => {
    const byLower = new Map<string, string>();
    catalogBrands.forEach((b) => {
      byLower.set(b.toLowerCase(), b);
    });
    userSubmittedLaptops.forEach((lap) => {
      const key = lap.brand.trim().toLowerCase();
      if (key && !byLower.has(key)) {
        byLower.set(key, lap.brand.trim());
      }
    });
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b));
  }, [catalogBrands, userSubmittedLaptops]);

  const sortedAllItems = useMemo(() => {
    const existingIds = new Set(catalogItems.map((i) => i.laptop_id));
    const list: LaptopSummary[] = [];
    const normalizedBrand = brand !== 'All' ? brand.toLowerCase() : '';
    const validAspect = aspect !== 'All' && ASPECTS.includes(aspect as AspectName)
      ? (aspect as AspectName)
      : null;

    const matchesAspectSentiment = (lap: LaptopSummary) => {
      if (!validAspect) return true;
      const dom = lap.aspects[validAspect].dominant_sentiment;
      if (aspectSentiment === 'Positive') return dom === 'Positive';
      if (aspectSentiment === 'Neutral') return dom === 'Positive' || dom === 'Neutral';
      if (aspectSentiment === 'Negative') return dom === 'Negative';
      return true;
    };

    catalogItems.forEach((rawLap) => {
      const ov = laptopOverrides[rawLap.laptop_id];
      if (ov?.hidden) return;
      const lap: LaptopSummary = ov
        ? {
            ...rawLap,
            product_name: ov.productName,
            brand: ov.brand,
            cpu: ov.cpu,
            ram: ov.ram,
            storage: ov.storage,
            os: ov.os,
          }
        : rawLap;
      if (normalizedBrand && lap.brand.toLowerCase() !== normalizedBrand) return;
      if (!matchesLaptopQuery(lap, query)) return;
      if (!matchesAspectSentiment(lap)) return;
      list.push(lap);
    });

    // Include eligible user-submitted laptops when they match active search & filter criteria
    userSubmittedLaptops.forEach((lap) => {
      if (existingIds.has(lap.laptop_id)) return;
      if (normalizedBrand && lap.brand.toLowerCase() !== normalizedBrand) return;
      if (!matchesLaptopQuery(lap, query)) return;
      if (!matchesAspectSentiment(lap)) return;
      list.push(lap);
    });

    // Include admin-managed custom overrides when matching active filters
    Object.values(laptopOverrides).forEach((ov) => {
      if (ov.hidden || existingIds.has(ov.laptopId)) return;
      if (brand !== 'All' && ov.brand.toLowerCase() !== brand.toLowerCase()) return;
      if (aspect !== 'All' && aspectSentiment !== 'All') return;
      const emptyAsp = {
        mentions: 0,
        positive: 0,
        neutral: 0,
        negative: 0,
        positive_pct: 0,
        neutral_pct: 0,
        negative_pct: 0,
        score: 50,
        dominant_sentiment: 'No Mentions' as const,
      };
      const customLap: LaptopSummary = {
        laptop_id: ov.laptopId,
        product_name: ov.productName,
        brand: ov.brand,
        model: ov.productName,
        cpu: ov.cpu,
        ram: ov.ram,
        storage: ov.storage,
        os: ov.os,
        overall_rating: 0,
        avg_review_rating: 0,
        dataset_review_count: 0,
        sentiment_counts: { Positive: 0, Neutral: 0, Negative: 0 },
        sentiment_pct: { Positive: 0, Neutral: 0, Negative: 0 },
        absa_score: 50,
        aspects: {
          'Battery Life': { ...emptyAsp },
          Performance: { ...emptyAsp },
          'Gaming Capability': { ...emptyAsp },
          'Display Quality': { ...emptyAsp },
          Portability: { ...emptyAsp },
          Durability: { ...emptyAsp },
        },
        isCustom: true,
      };
      if (!matchesLaptopQuery(customLap, query)) return;
      list.push(customLap);
    });

    // Fairly rank combined results using the selected sorting criterion
    return list.sort((a, b) => {
      const revA = getLaptopReviewCount(a);
      const revB = getLaptopReviewCount(b);
      if (sort === 'rating') {
        const hasRatingA = a.overall_rating > 0 ? 1 : 0;
        const hasRatingB = b.overall_rating > 0 ? 1 : 0;
        if (hasRatingA !== hasRatingB) return hasRatingB - hasRatingA;
        return b.overall_rating - a.overall_rating || revB - revA || b.absa_score - a.absa_score;
      }
      if (sort === 'reviews') {
        return revB - revA || b.absa_score - a.absa_score;
      }
      if (sort === 'aspect' && aspect !== 'All' && ASPECTS.includes(aspect as AspectName)) {
        const asp = aspect as AspectName;
        return (
          b.aspects[asp].score - a.aspects[asp].score ||
          b.aspects[asp].mentions - a.aspects[asp].mentions ||
          revB - revA
        );
      }
      return b.absa_score - a.absa_score || revB - revA;
    });
  }, [
    catalogItems,
    laptopOverrides,
    userSubmittedLaptops,
    query,
    brand,
    aspect,
    aspectSentiment,
    sort,
  ]);

  const total = sortedAllItems.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedAllItems.slice(start, start + PAGE_SIZE);
  }, [sortedAllItems, safePage]);

  return (
    <div className="space-y-6">
      {/* Filter Controls Bar */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search brand, model, CPU, RAM, storage, or OS..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={brand}
              onChange={(e) => {
                setBrand(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by brand"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-sm text-slate-200 focus:outline-none focus:border-sky-400"
            >
              <option value="All">All Brands</option>
              {mergedBrands.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              aria-label="Sort laptops"
              className="w-full px-3 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-sm text-slate-200 focus:outline-none focus:border-sky-400"
            >
              <option value="score">ABSA Score</option>
              <option value="rating">Customer Rating</option>
              <option value="reviews">Most Reviewed</option>
              {aspect !== 'All' && <option value="aspect">Selected Aspect</option>}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/10 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-slate-400">Aspect Filter:</label>
            <select
              value={aspect}
              onChange={(e) => {
                setAspect(e.target.value);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-950/60 border border-white/10 text-slate-200"
            >
              <option value="All">Any Aspect</option>
              {ASPECTS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>

            {aspect !== 'All' && (
              <select
                value={aspectSentiment}
                onChange={(e) => {
                  setAspectSentiment(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-950/60 border border-white/10 text-slate-200"
              >
                <option value="All">Any Sentiment</option>
                <option value="Positive">Positive Dominant</option>
                <option value="Neutral">Neutral or Positive</option>
                <option value="Negative">Negative Dominant</option>
              </select>
            )}
          </div>

          <p className="text-slate-400 font-mono">
            {total.toLocaleString()} laptops matched
          </p>
        </div>
      </div>

      {error && (
        <div className="glass-panel rounded-2xl p-6 text-sm text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="glass-panel rounded-2xl p-5 h-64 animate-pulse" />
          ))}
        </div>
      ) : pagedItems.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
          <p className="text-slate-200 font-medium">
            No laptops matched your current filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setBrand('All');
              setAspect('All');
              setAspectSentiment('All');
              setPage(1);
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-medium"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {pagedItems.map((lap) => {
            const comparing = compareIds.includes(lap.laptop_id);
            const revCount = getLaptopReviewCount(lap);
            return (
              <div
                key={lap.laptop_id}
                className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-indigo-400/35 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sky-300 font-medium">{lap.brand}</span>
                      {lap.isUserSubmitted && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-violet-300 font-medium truncate">
                            User-Submitted
                          </span>
                        </>
                      )}
                    </div>
                    <span className="font-mono flex items-center gap-1 text-amber-300 shrink-0">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                      {lap.overall_rating > 0 ? lap.overall_rating : 'No Rating'}
                    </span>
                  </div>

                  <h3 className="font-display font-semibold text-white text-base leading-snug line-clamp-2">
                    {lap.model}
                  </h3>

                  <p className="text-xs text-slate-400 truncate">
                    {lap.cpu} · {lap.ram} · {lap.storage} · {lap.os}
                  </p>

                  {/* 6-Aspect Compact Grid */}
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/10">
                    {ASPECTS.map((a: AspectName) => {
                      const s = lap.aspects[a].score;
                      const color =
                        s >= 75
                          ? 'text-emerald-400'
                          : s >= 55
                          ? 'text-sky-300'
                          : 'text-rose-400';
                      return (
                        <div key={a} className="text-xs">
                          <p className="text-slate-400 truncate">
                            {a === 'Battery Life'
                              ? 'Battery'
                              : a === 'Gaming Capability'
                              ? 'Gaming'
                              : a === 'Display Quality'
                              ? 'Display'
                              : a}
                          </p>
                          <p className={`font-mono font-semibold ${color}`}>{s}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
                  <div className="text-xs font-mono">
                    <span className="text-emerald-400">
                      {lap.sentiment_pct.Positive}% Pos
                    </span>
                    <span className="text-slate-500 mx-1.5">·</span>
                    <span className="text-slate-400">{revCount} rev</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!lap.isCustom && (
                      <button
                        type="button"
                        onClick={() => toggleCompareId(lap.laptop_id)}
                        className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                          comparing
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white/5 hover:bg-white/10 text-slate-300'
                        }`}
                      >
                        <GitCompareArrows className="w-3.5 h-3.5" />
                        <span>{comparing ? 'Added' : 'Compare'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedLaptopId(lap.laptop_id)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-xs font-medium transition-colors whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-4 pt-2">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-sm text-slate-200 disabled:opacity-40"
          >
            Previous
          </button>
          <span className="font-mono text-xs text-slate-400">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-sm text-slate-200 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  Eye,
  Filter,
  GitCompareArrows,
  MessageSquareQuote,
  Save,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { SentimentTag } from '../components/SentimentTag';
import { useAppData } from '../context/AppDataContext';
import { useAuth } from '../context/AuthContext';
import { api, getCachedCatalogAll } from '../lib/api';
import {
  getLaptopReviewCount,
  recommendUserSubmittedLaptops,
  sortRecommendations,
} from '../lib/userLaptops';
import {
  ASPECTS,
  AspectName,
  AspectWeights,
  RecommendationItem,
  RecommendationSortOption,
  SentimentFilterOption,
} from '../types';

const SENTIMENT_FILTER_OPTIONS: SentimentFilterOption[] = [
  'All Sentiments',
  'Positive',
  'Neutral',
  'Negative',
];

const SORT_OPTIONS: Array<{ value: RecommendationSortOption; label: string }> = [
  { value: 'absa_match', label: 'ABSA Aspect Match' },
  { value: 'rating_asc', label: 'Rating: Low to High' },
  { value: 'rating_desc', label: 'Rating: High to Low' },
];

function selectedAspectsToWeights(selected: AspectName[]): AspectWeights {
  return {
    'Battery Life': selected.includes('Battery Life') ? 100 : 0,
    Performance: selected.includes('Performance') ? 100 : 0,
    'Gaming Capability': selected.includes('Gaming Capability') ? 100 : 0,
    'Display Quality': selected.includes('Display Quality') ? 100 : 0,
    Portability: selected.includes('Portability') ? 100 : 0,
    Durability: selected.includes('Durability') ? 100 : 0,
  };
}

function compactAspectLabel(aspect: AspectName): string {
  if (aspect === 'Battery Life') return 'Battery';
  if (aspect === 'Gaming Capability') return 'Gaming';
  if (aspect === 'Display Quality') return 'Display';
  return aspect;
}

export function RecommendationsPage() {
  const { user, profile, updateProfilePreferences, setAuthModalOpen } = useAuth();
  const {
    compareIds,
    toggleCompareId,
    setSelectedLaptopId,
    laptopOverrides,
    userSubmittedLaptops,
    userSubmittedReviewsByModel,
  } = useAppData();

  // All 6 ABSA aspects must be unchecked by default when opening the page
  const [selectedAspects, setSelectedAspects] = useState<AspectName[]>([]);
  const [sentimentFilter, setSentimentFilter] =
    useState<SentimentFilterOption>('All Sentiments');
  const [sortBy, setSortBy] = useState<RecommendationSortOption>('absa_match');
  const [brand, setBrand] = useState('All');
  const [minRating, setMinRating] = useState(0);
  const [query, setQuery] = useState('');

  const [catalogBrands, setCatalogBrands] = useState<string[]>(
    () => getCachedCatalogAll()?.brands ?? []
  );
  const [recs, setRecs] = useState<RecommendationItem[]>([]);
  const [totalCandidates, setTotalCandidates] = useState(0);
  const [loading, setLoading] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getCatalogAll()
      .then((res) => {
        setCatalogBrands(res.brands);
      })
      .catch(() => undefined);
  }, []);

  const brands = useMemo(() => {
    const byLower = new Map<string, string>();
    catalogBrands.forEach((b) => byLower.set(b.toLowerCase(), b));
    userSubmittedLaptops.forEach((lap) => {
      const k = lap.brand.trim().toLowerCase();
      if (k && !byLower.has(k)) {
        byLower.set(k, lap.brand.trim());
      }
    });
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b));
  }, [catalogBrands, userSubmittedLaptops]);

  const currentWeights = useMemo(
    () => selectedAspectsToWeights(selectedAspects),
    [selectedAspects]
  );

  useEffect(() => {
    if (selectedAspects.length === 0) {
      setRecs([]);
      setTotalCandidates(0);
      setLoading(false);
      setError(null);
      return;
    }

    const delayMs = query.trim() ? 140 : 40;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .getRecommendations({
          selected_aspects: selectedAspects,
          sentiment_filter: sentimentFilter,
          weights: currentWeights,
          brand,
          min_rating: minRating,
          query: query.trim() || undefined,
          sort_by: sortBy,
          limit: 50,
        })
        .then((res) => {
          const catalogRecs = res.recommendations.filter(
            (item) => !laptopOverrides[item.laptop.laptop_id]?.hidden
          );
          const userRecs = recommendUserSubmittedLaptops(
            userSubmittedLaptops,
            userSubmittedReviewsByModel,
            {
              selectedAspects,
              sentimentFilter,
              brand,
              minRating,
              query: query.trim() || undefined,
            }
          );
          const combined = sortRecommendations(
            [...catalogRecs, ...userRecs],
            sortBy
          ).slice(0, 15);
          setRecs(combined);
          setTotalCandidates(res.total_candidates + userRecs.length);
          setError(null);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Recommendation error');
        })
        .finally(() => setLoading(false));
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    selectedAspects,
    sentimentFilter,
    currentWeights,
    brand,
    minRating,
    query,
    sortBy,
    laptopOverrides,
    userSubmittedLaptops,
    userSubmittedReviewsByModel,
  ]);

  const toggleAspect = (aspect: AspectName) => {
    setSelectedAspects((prev) =>
      prev.includes(aspect)
        ? prev.filter((a) => a !== aspect)
        : ASPECTS.filter((a) => prev.includes(a) || a === aspect)
    );
  };

  const handleSavePreferences = async () => {
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    if (!profile) return;
    setSavingPrefs(true);
    try {
      await updateProfilePreferences(profile.displayName, currentWeights);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSavingPrefs(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left Preference Panel */}
      <div className="xl:col-span-4 glass-panel rounded-2xl p-6 space-y-6 xl:sticky xl:top-20">
        {/* Select Aspects Section */}
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <SlidersHorizontal className="w-4 h-4 text-sky-400" />
              <h2 className="font-display text-base font-semibold text-white">
                Select Aspects
              </h2>
            </div>
            <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/25 text-sky-300">
              {selectedAspects.length} / 6 selected
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedAspects([...ASPECTS])}
              className="flex-1 py-1.5 px-3 rounded-lg bg-white/5 hover:bg-indigo-500/20 border border-white/10 text-xs font-medium text-slate-200 transition-colors"
            >
              Select All 6
            </button>
            <button
              type="button"
              onClick={() => setSelectedAspects([])}
              className="py-1.5 px-3 rounded-lg bg-white/5 hover:bg-rose-500/15 border border-white/10 text-xs font-medium text-slate-300 hover:text-rose-300 transition-colors"
            >
              Clear
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {ASPECTS.map((aspect) => {
              const active = selectedAspects.includes(aspect);
              return (
                <button
                  key={aspect}
                  type="button"
                  onClick={() => toggleAspect(aspect)}
                  aria-pressed={active}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left text-xs font-medium transition-all ${
                    active
                      ? 'bg-gradient-to-r from-sky-500/20 to-indigo-500/25 border-sky-400/50 text-white shadow-sm shadow-sky-950/40'
                      : 'bg-slate-950/45 border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20'
                  }`}
                >
                  <span className="leading-snug">{aspect}</span>
                  <span
                    className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 border transition-colors ${
                      active
                        ? 'bg-sky-400 border-sky-300 text-slate-950'
                        : 'border-white/20 bg-white/5 text-transparent'
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sentiment Filter Section */}
        <div className="pt-4 border-t border-white/10 space-y-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-violet-400" />
            <h3 className="font-display text-sm font-semibold text-white">
              Sentiment Filter
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {SENTIMENT_FILTER_OPTIONS.map((option) => {
              const active = sentimentFilter === option;
              const activeStyle =
                option === 'Positive'
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                  : option === 'Neutral'
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : option === 'Negative'
                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                  : 'bg-indigo-500/25 border-indigo-400/50 text-white';

              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSentimentFilter(option)}
                  aria-pressed={active}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium transition-all ${
                    active
                      ? activeStyle
                      : 'bg-slate-950/45 border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20'
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>
        </div>

        {/* Additional Hardware & Rating Constraints (1–5 Star Scale) */}
        <div className="pt-4 border-t border-white/10 space-y-3">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Keyword filter (e.g. Ryzen, OLED, M2)..."
            className="w-full px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              aria-label="Filter recommendations by brand"
              className="px-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200"
            >
              <option value="All">All Brands</option>
              {brands.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <select
              value={minRating}
              onChange={(e) => setMinRating(Number(e.target.value))}
              aria-label="Filter recommendations by minimum rating (1 to 5 stars)"
              className="px-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200"
            >
              <option value={0}>All Ratings (1–5 ★)</option>
              <option value={5}>5.0 Stars</option>
              <option value={4}>4.0+ Stars</option>
              <option value={3}>3.0+ Stars</option>
              <option value={2}>2.0+ Stars</option>
              <option value={1}>1.0+ Stars</option>
            </select>
          </div>
        </div>

        <button
          type="button"
          disabled={savingPrefs || selectedAspects.length === 0}
          onClick={handleSavePreferences}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white text-xs font-medium transition-all disabled:opacity-60"
        >
          {savedNotice ? (
            <>
              <Check className="w-4 h-4" />
              <span>Preferences Saved</span>
            </>
          ) : (
            <>
              <Save className="w-4 h-4" />
              <span>{user ? 'Save Aspect Selection' : 'Sign In to Save Selection'}</span>
            </>
          )}
        </button>
      </div>

      {/* Right Ranked Results */}
      <div className="xl:col-span-8 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 px-1">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              Top Recommended Laptops
            </h2>
            <p className="text-xs text-slate-400">
              {selectedAspects.length === 0
                ? 'Manually select one or more ABSA aspects to calculate aspect matches'
                : `Showing ${recs.length} of ${totalCandidates} matching laptops · ${sentimentFilter} across ${selectedAspects.length} selected aspect${selectedAspects.length === 1 ? '' : 's'}`}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="recommendation-sort"
              className="inline-flex items-center gap-1.5 text-xs text-slate-400"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-sky-400" />
              <span>Sort:</span>
            </label>
            <select
              id="recommendation-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as RecommendationSortOption)}
              aria-label="Sort laptop recommendations"
              className="px-3 py-2 rounded-xl bg-slate-950/70 border border-white/15 text-xs font-medium text-slate-100 focus:outline-none focus:border-sky-400"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <div className="glass-panel rounded-2xl p-6 text-sm text-rose-300">
            {error}
          </div>
        )}

        {selectedAspects.length === 0 ? (
          <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
            <p className="text-sm text-slate-200 font-medium">
              No ABSA aspects selected yet.
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Select the specific aspects you want to prioritize from the Select Aspects panel to view DistilBERT sentiment recommendations and supporting customer reviews.
            </p>
          </div>
        ) : loading ? (
          <div className="space-y-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="glass-panel rounded-2xl h-48 animate-pulse" />
            ))}
          </div>
        ) : recs.length === 0 ? (
          <div className="glass-panel rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm text-slate-200 font-medium">
              No laptops match those aspect, rating, and sentiment filters.
            </p>
            <p className="text-xs text-slate-400">
              Try switching Sentiment Filter back to All Sentiments or widening your brand and rating filters.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {recs.map((item, idx) => {
              const lap = item.laptop;
              const comparing = compareIds.includes(lap.laptop_id);
              const details = item.selected_aspect_details;

              return (
                <div
                  key={lap.laptop_id}
                  className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono text-sky-400 font-semibold">
                          #{idx + 1}
                        </span>
                        <span>·</span>
                        <span className="text-slate-200 font-medium">{lap.brand}</span>
                        {lap.isUserSubmitted && (
                          <>
                            <span>·</span>
                            <span className="text-violet-300 font-medium">
                              User-Submitted Model
                            </span>
                          </>
                        )}
                        <span>·</span>
                        <span className="font-mono text-amber-300 inline-flex items-center gap-1">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {lap.overall_rating.toFixed(1)} / 5
                        </span>
                        <span>·</span>
                        <span className="font-mono text-slate-400">
                          {getLaptopReviewCount(lap)} reviews
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-semibold text-white">
                        {lap.model}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {lap.cpu} · {lap.ram} · {lap.storage} · {lap.os}
                      </p>
                    </div>

                    <div className="sm:text-right shrink-0">
                      <p className="text-xs text-slate-400">ABSA Aspect Match</p>
                      <p className="font-mono text-3xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-sky-400 to-violet-400">
                        {item.recommendation_score}
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-300 leading-relaxed">
                    {item.sentiment_summary}
                  </p>

                  {/* Selected Aspect Sentiment & Dataset Excerpts */}
                  {details && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/10">
                      {selectedAspects.map((asp) => {
                        const d = details[asp];
                        if (!d) return null;
                        return (
                          <div
                            key={asp}
                            className="glass-subtle rounded-xl p-3.5 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-white">
                                {asp}
                              </span>
                              {d.available && d.sentiment !== 'Unavailable' ? (
                                <SentimentTag sentiment={d.sentiment} compact />
                              ) : (
                                <span className="px-2 py-0.5 rounded-md bg-slate-800/80 border border-white/10 text-[11px] font-medium text-slate-400">
                                  Unavailable
                                </span>
                              )}
                            </div>

                            {d.available ? (
                              <>
                                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                                  <span>{d.mentions} mentions</span>
                                  <span>
                                    <span className="text-emerald-400">{d.positive_pct}%</span>
                                    {' / '}
                                    <span className="text-amber-300">{d.neutral_pct}%</span>
                                    {' / '}
                                    <span className="text-rose-400">{d.negative_pct}%</span>
                                  </span>
                                </div>

                                {d.excerpts.length > 0 && (
                                  <div className="space-y-1.5 pt-1 border-t border-white/5">
                                    {d.excerpts.slice(0, 1).map((ex) => (
                                      <p
                                        key={ex.review_id}
                                        className="text-xs text-slate-300 leading-relaxed flex items-start gap-1.5"
                                      >
                                        <MessageSquareQuote className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                                        <span className="line-clamp-2">
                                          &ldquo;{ex.snippet}&rdquo;
                                        </span>
                                      </p>
                                    ))}
                                  </div>
                                )}
                              </>
                            ) : (
                              <p className="text-[11px] text-slate-500">
                                No aspect-specific customer mentions in{' '}
                                {lap.isUserSubmitted ? 'customer' : 'dataset'} reviews.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-400">
                      {ASPECTS.map((a) => (
                        <span key={a}>
                          {compactAspectLabel(a)}:{' '}
                          <strong className="text-slate-200">
                            {lap.aspects[a].mentions > 0 ? lap.aspects[a].score : '—'}
                          </strong>
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleCompareId(lap.laptop_id)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                          comparing
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white/5 hover:bg-white/10 text-slate-300'
                        }`}
                      >
                        <GitCompareArrows className="w-3.5 h-3.5" />
                        <span>{comparing ? 'In Compare' : 'Compare'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedLaptopId(lap.laptop_id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-xs font-medium transition-colors whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Details</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

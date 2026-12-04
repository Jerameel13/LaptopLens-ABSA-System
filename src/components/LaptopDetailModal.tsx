import { useEffect, useState } from 'react';
import { GitCompareArrows, Star, X } from 'lucide-react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { useAppData } from '../context/AppDataContext';
import { api } from '../lib/api';
import { ASPECTS, DatasetReviewItem, LaptopSummary } from '../types';
import { SentimentTag } from './SentimentTag';

function formatReviewDate(ts: unknown): string {
  if (!ts) return 'Just now';
  let date: Date | null = null;
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    date = (ts as { toDate: () => Date }).toDate();
  } else if (typeof (ts as { seconds?: number }).seconds === 'number') {
    date = new Date((ts as { seconds: number }).seconds * 1000);
  } else if (ts instanceof Date) {
    date = ts;
  }
  if (!date || Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function LaptopDetailModal() {
  const {
    selectedLaptopId,
    setSelectedLaptopId,
    compareIds,
    toggleCompareId,
    communityReviews,
    userSubmittedLaptopMap,
    userSubmittedReviewsByModel,
    laptopOverrides,
    moderatedReviews,
  } = useAppData();

  const [laptop, setLaptop] = useState<LaptopSummary | null>(null);
  const [reviews, setReviews] = useState<DatasetReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedLaptopId) {
      setLaptop(null);
      setReviews([]);
      return;
    }

    const userSummary = userSubmittedLaptopMap[selectedLaptopId];
    if (userSummary) {
      setLaptop(userSummary);
      setReviews([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getLaptopDetail(selectedLaptopId, 40)
      .then((res) => {
        if (cancelled) return;
        const ov = laptopOverrides[res.laptop.laptop_id];
        const merged: LaptopSummary = ov
          ? {
              ...res.laptop,
              product_name: ov.productName,
              brand: ov.brand,
              cpu: ov.cpu,
              ram: ov.ram,
              storage: ov.storage,
              os: ov.os,
            }
          : res.laptop;
        setLaptop(merged);
        setReviews(
          res.reviews.filter(
            (r) => !moderatedReviews[r.review_id] || moderatedReviews[r.review_id].isPublic
          )
        );
      })
      .catch((err) => {
        if (cancelled) return;
        const ov = laptopOverrides[selectedLaptopId];
        if (ov) {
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
          setLaptop({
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
          });
          setReviews([]);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load laptop details');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedLaptopId, laptopOverrides, userSubmittedLaptopMap, moderatedReviews]);

  if (!selectedLaptopId) return null;

  const matchingCommunity =
    userSubmittedReviewsByModel[selectedLaptopId] ||
    communityReviews.filter(
      (r) => r.laptopId === selectedLaptopId && r.status === 'active'
    );

  const radarData = laptop
    ? ASPECTS.map((asp) => ({
        aspect: asp,
        score: laptop.aspects[asp].score,
      }))
    : [];

  const isComparing = laptop ? compareIds.includes(laptop.laptop_id) : false;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="glass-panel rounded-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-5">
          <div className="min-w-0 space-y-1.5">
            {laptop ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="text-sky-300 font-medium">{laptop.brand}</span>
                  {laptop.isUserSubmitted && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-violet-300 font-medium">
                        User-Submitted Model
                      </span>
                    </>
                  )}
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-white leading-snug">
                  {laptop.product_name}
                </h2>
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 pt-1">
                  <span>{laptop.cpu}</span>
                  <span>·</span>
                  <span>{laptop.ram}</span>
                  <span>·</span>
                  <span>{laptop.storage}</span>
                  <span>·</span>
                  <span>{laptop.os}</span>
                </div>
              </>
            ) : (
              <h2 className="font-display text-xl font-semibold text-white">
                Loading Laptop Insights...
              </h2>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {laptop && !laptop.isCustom && (
              <button
                type="button"
                onClick={() => toggleCompareId(laptop.laptop_id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                  isComparing
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10'
                }`}
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>{isComparing ? 'In Compare' : 'Compare'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedLaptopId(null)}
              aria-label="Close detail modal"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {loading && (
          <div className="py-16 text-center text-sm text-slate-300">
            Loading DistilBERT sentiment breakdown and verified reviews...
          </div>
        )}

        {error && (
          <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-sm text-rose-300">
            {error}
          </div>
        )}

        {!loading && laptop && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-xs text-slate-400">ABSA Match Score</p>
                <p className="font-mono text-2xl font-bold text-sky-300 mt-1">
                  {laptop.absa_score}
                  <span className="text-xs text-slate-400 font-normal"> / 100</span>
                </p>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-xs text-slate-400">Customer Rating</p>
                <p className="font-mono text-2xl font-bold text-white mt-1 flex items-center gap-1.5">
                  <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
                  {laptop.overall_rating}
                </p>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-xs text-slate-400">Positive Sentiment</p>
                <p className="font-mono text-2xl font-bold text-emerald-400 mt-1">
                  {laptop.sentiment_pct.Positive}%
                </p>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-xs text-slate-400">Analyzed Reviews</p>
                <p className="font-mono text-2xl font-bold text-violet-300 mt-1">
                  {laptop.dataset_review_count + matchingCommunity.length}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-5 h-72 glass-subtle rounded-xl p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData}>
                    <PolarGrid stroke="rgba(148,163,184,0.2)" />
                    <PolarAngleAxis
                      dataKey="aspect"
                      tick={{ fill: '#cbd5e1', fontSize: 11 }}
                    />
                    <PolarRadiusAxis
                      angle={30}
                      domain={[0, 100]}
                      tick={{ fill: '#64748b', fontSize: 10 }}
                    />
                    <Radar
                      name="Aspect Score"
                      dataKey="score"
                      stroke="#38bdf8"
                      fill="#6366f1"
                      fillOpacity={0.38}
                      isAnimationActive={false}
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
                  </RadarChart>
                </ResponsiveContainer>
              </div>

              <div className="lg:col-span-7 space-y-3">
                <h3 className="font-display text-sm font-semibold text-slate-200">
                  Six-Aspect DistilBERT Sentiment Breakdown
                </h3>
                <div className="divide-y divide-white/10">
                  {ASPECTS.map((asp) => {
                    const st = laptop.aspects[asp];
                    return (
                      <div key={asp} className="py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2.5">
                            <span className="font-medium text-white">{asp}</span>
                            <span className="text-slate-400 font-mono">
                              {st.mentions} mentions
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <SentimentTag sentiment={st.dominant_sentiment} compact />
                            <span className="font-mono text-sky-300 font-semibold">
                              {st.score}/100
                            </span>
                          </div>
                        </div>
                        <div className="h-2 rounded-full bg-slate-800/80 overflow-hidden flex">
                          {st.mentions > 0 ? (
                            <>
                              <div
                                style={{ width: `${st.positive_pct}%` }}
                                className="bg-emerald-500 h-full"
                                title={`Positive: ${st.positive_pct}%`}
                              />
                              <div
                                style={{ width: `${st.neutral_pct}%` }}
                                className="bg-amber-400 h-full"
                                title={`Neutral: ${st.neutral_pct}%`}
                              />
                              <div
                                style={{ width: `${st.negative_pct}%` }}
                                className="bg-rose-500 h-full"
                                title={`Negative: ${st.negative_pct}%`}
                              />
                            </>
                          ) : (
                            <div className="bg-slate-700/60 w-full h-full" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <h3 className="font-display text-sm font-semibold text-white">
                Verified Customer Reviews ({matchingCommunity.length + reviews.length} shown)
              </h3>
              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {matchingCommunity.map((cr) => (
                  <div
                    key={cr.id}
                    className="glass-subtle rounded-xl p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                        <span className="font-semibold text-white">{cr.title}</span>
                        <span>·</span>
                        <span>{cr.authorName}</span>
                        <span>·</span>
                        <span className="text-slate-400">{formatReviewDate(cr.createdAt)}</span>
                        <span>·</span>
                        <span className="font-mono text-amber-300">{cr.rating}/5</span>
                      </div>
                      <SentimentTag
                        sentiment={cr.overallSentiment}
                        confidence={cr.overallConfidence}
                      />
                    </div>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      {cr.reviewText}
                    </p>
                  </div>
                ))}

                {reviews.map((rev) => {
                  const mentionedAspects = ASPECTS.filter(
                    (a) => rev.aspects[a].mentioned
                  );
                  return (
                    <div
                      key={rev.review_id}
                      className="glass-subtle rounded-xl p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 text-xs text-slate-300">
                          <span className="font-semibold text-white">
                            {rev.title}
                          </span>
                          <span>·</span>
                          <span className="font-mono text-amber-300">
                            {rev.rating}/5
                          </span>
                        </div>
                        <SentimentTag
                          sentiment={rev.overall_sentiment}
                          confidence={rev.overall_confidence}
                        />
                      </div>
                      <p className="text-sm text-slate-300 leading-relaxed">
                        {rev.review}
                      </p>
                      {mentionedAspects.length > 0 && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs">
                          {mentionedAspects.map((a) => (
                            <span key={a} className="text-slate-400">
                              <span className="text-slate-200">{a}:</span>{' '}
                              <span
                                className={
                                  rev.aspects[a].label === 'Positive'
                                    ? 'text-emerald-400'
                                    : rev.aspects[a].label === 'Negative'
                                    ? 'text-rose-400'
                                    : 'text-amber-300'
                                }
                              >
                                {rev.aspects[a].label}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

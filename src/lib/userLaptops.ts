import {
  ASPECTS,
  AspectName,
  AspectStats,
  CompareBestChoice,
  CompareResponse,
  FirestoreReview,
  LaptopSummary,
  RecommendationItem,
  RecommendationSortOption,
  SelectedAspectDetail,
  SentimentFilterOption,
  SentimentLabel,
  UserLaptopModel,
} from '../types';

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function normalizeSpecKey(m: UserLaptopModel): string {
  return [m.brand, m.modelName, m.cpu, m.ram, m.storage, m.os]
    .map((v) => v.trim().toLowerCase().replace(/\s+/g, ' '))
    .join('|');
}

export function getLaptopReviewCount(lap: LaptopSummary): number {
  return lap.isUserSubmitted ? lap.user_review_count ?? 0 : lap.dataset_review_count;
}

export function matchesLaptopQuery(lap: LaptopSummary, query: string): boolean {
  const ql = query.trim().toLowerCase();
  if (!ql) return true;
  const haystack = [
    lap.product_name,
    lap.brand,
    lap.model,
    lap.cpu,
    lap.ram,
    lap.storage,
    lap.os,
  ]
    .join(' ')
    .toLowerCase();
  if (haystack.includes(ql)) return true;
  const tokens = ql.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((tok) => haystack.includes(tok));
}

export function buildUserSubmittedLaptops(
  userLaptopModels: UserLaptopModel[],
  communityReviews: FirestoreReview[]
): {
  laptops: LaptopSummary[];
  laptopMap: Record<string, LaptopSummary>;
  reviewsByModelId: Record<string, FirestoreReview[]>;
} {
  const activeModels = userLaptopModels.filter((m) => m.status === 'active');
  const activeReviews = communityReviews.filter((r) => r.status === 'active');

  // Deduplicate identical normalized specs across active user-submitted models
  const canonicalBySpecKey: Record<string, UserLaptopModel> = {};
  const canonicalIdByModelId: Record<string, string> = {};

  activeModels.forEach((m) => {
    const key = normalizeSpecKey(m);
    if (!canonicalBySpecKey[key]) {
      canonicalBySpecKey[key] = m;
    }
    canonicalIdByModelId[m.modelId] = canonicalBySpecKey[key].modelId;
  });

  const reviewsByCanonicalId: Record<string, FirestoreReview[]> = {};
  activeReviews.forEach((r) => {
    const canonicalId = canonicalIdByModelId[r.laptopId];
    if (!canonicalId) return;
    if (!reviewsByCanonicalId[canonicalId]) {
      reviewsByCanonicalId[canonicalId] = [];
    }
    reviewsByCanonicalId[canonicalId].push(r);
  });

  const laptops: LaptopSummary[] = [];
  const laptopMap: Record<string, LaptopSummary> = {};
  const reviewsByModelId: Record<string, FirestoreReview[]> = {};

  Object.values(canonicalBySpecKey).forEach((m) => {
    const modelReviews = reviewsByCanonicalId[m.modelId] || [];
    const validRatingReviews = modelReviews.filter(
      (r) => typeof r.rating === 'number' && r.rating >= 1 && r.rating <= 5
    );
    // Require at least 1 valid published review & rating for catalog/recommendation/compare eligibility
    if (modelReviews.length === 0 || validRatingReviews.length === 0) {
      return;
    }

    const totalRev = modelReviews.length;
    const avgRating = round2(
      validRatingReviews.reduce((sum, r) => sum + r.rating, 0) / validRatingReviews.length
    );

    const posCount = modelReviews.filter((r) => r.overallSentiment === 'Positive').length;
    const neuCount = modelReviews.filter((r) => r.overallSentiment === 'Neutral').length;
    const negCount = modelReviews.filter((r) => r.overallSentiment === 'Negative').length;

    const posPct = round1((100.0 * posCount) / totalRev);
    const neuPct = round1((100.0 * neuCount) / totalRev);
    const negPct = round1((100.0 * negCount) / totalRev);
    const baselineScore = posPct + 0.5 * neuPct;

    let aspectScoreSum = 0;
    const aspectsStats = {} as Record<AspectName, AspectStats>;

    ASPECTS.forEach((asp) => {
      const mentioned = modelReviews.filter((r) => r.aspectSentiments?.[asp]?.mentioned);
      const mTotal = mentioned.length;
      const p = mentioned.filter((r) => r.aspectSentiments[asp].label === 'Positive').length;
      const n = mentioned.filter((r) => r.aspectSentiments[asp].label === 'Neutral').length;
      const neg = mentioned.filter((r) => r.aspectSentiments[asp].label === 'Negative').length;

      let pPct = 0;
      let nPct = 0;
      let negPct = 0;
      let score = 0;
      let dominant: SentimentLabel | 'No Mentions' = 'No Mentions';

      if (mTotal > 0) {
        pPct = round1((100.0 * p) / mTotal);
        nPct = round1((100.0 * n) / mTotal);
        negPct = round1((100.0 * neg) / mTotal);
        const rawAspScore = (pPct - negPct + 100.0) / 2.0;
        const confWeight = mTotal / (mTotal + 3.0);
        score = round1(confWeight * rawAspScore + (1.0 - confWeight) * baselineScore);
        dominant =
          p >= n && p >= neg
            ? 'Positive'
            : neg > p && neg >= n
            ? 'Negative'
            : 'Neutral';
      } else {
        score = round1(baselineScore * 0.85);
        dominant = 'No Mentions';
      }

      aspectScoreSum += score;
      aspectsStats[asp] = {
        mentions: mTotal,
        positive: p,
        neutral: n,
        negative: neg,
        positive_pct: pPct,
        neutral_pct: nPct,
        negative_pct: negPct,
        score,
        dominant_sentiment: dominant,
      };
    });

    const absaScore = round1(aspectScoreSum / ASPECTS.length);

    const summary: LaptopSummary = {
      laptop_id: m.modelId,
      product_name: `${m.brand} ${m.modelName}`.trim(),
      brand: m.brand,
      model: m.modelName,
      cpu: m.cpu,
      ram: m.ram,
      storage: m.storage,
      os: m.os,
      overall_rating: avgRating,
      avg_review_rating: avgRating,
      dataset_review_count: 0,
      user_review_count: totalRev,
      sentiment_counts: {
        Positive: posCount,
        Neutral: neuCount,
        Negative: negCount,
      },
      sentiment_pct: {
        Positive: posPct,
        Neutral: neuPct,
        Negative: negPct,
      },
      absa_score: absaScore,
      aspects: aspectsStats,
      isUserSubmitted: true,
    };

    laptops.push(summary);
    // Map canonical ID and any merged alias model IDs to the unified summary & reviews
    Object.entries(canonicalIdByModelId).forEach(([origId, canonId]) => {
      if (canonId === m.modelId) {
        laptopMap[origId] = summary;
        reviewsByModelId[origId] = modelReviews;
      }
    });
  });

  return { laptops, laptopMap, reviewsByModelId };
}

export function recommendUserSubmittedLaptops(
  userLaptops: LaptopSummary[],
  reviewsByModelId: Record<string, FirestoreReview[]>,
  params: {
    selectedAspects: AspectName[];
    sentimentFilter: SentimentFilterOption;
    brand: string;
    minRating: number;
    query?: string;
  }
): RecommendationItem[] {
  const { selectedAspects, sentimentFilter, brand, minRating, query } = params;
  if (selectedAspects.length === 0) return [];

  const normWeights = ASPECTS.reduce(
    (acc, asp) => {
      acc[asp] = selectedAspects.includes(asp) ? 1.0 / selectedAspects.length : 0;
      return acc;
    },
    {} as Record<AspectName, number>
  );

  const candidates = userLaptops.filter((lap) => {
    if (brand && brand !== 'All' && lap.brand.toLowerCase() !== brand.toLowerCase()) {
      return false;
    }
    if (minRating > 0 && lap.overall_rating < minRating) {
      return false;
    }
    if (query && !matchesLaptopQuery(lap, query)) {
      return false;
    }
    return true;
  });

  const results: RecommendationItem[] = [];

  candidates.forEach((lap) => {
    const modelReviews = reviewsByModelId[lap.laptop_id] || [];
    const selectedAspectDetails: Record<string, SelectedAspectDetail> = {};
    const availableAspects: AspectName[] = [];
    const matchingSentimentAspects: AspectName[] = [];
    let totalSelectedMentions = 0;
    const metricValues: number[] = [];

    selectedAspects.forEach((asp) => {
      const aspData = lap.aspects[asp];
      const mentions = aspData.mentions;

      if (mentions > 0) {
        availableAspects.push(asp);
        totalSelectedMentions += mentions;
        const dom = aspData.dominant_sentiment as SentimentLabel;

        if (sentimentFilter !== 'All Sentiments' && dom === sentimentFilter) {
          matchingSentimentAspects.push(asp);
        }

        const matchingExcerpts: SelectedAspectDetail['excerpts'] = [];
        const otherExcerpts: SelectedAspectDetail['excerpts'] = [];

        for (const rev of modelReviews) {
          const revAsp = rev.aspectSentiments?.[asp];
          if (!revAsp?.mentioned) continue;
          const label = (
            revAsp.label === 'Positive' ||
            revAsp.label === 'Neutral' ||
            revAsp.label === 'Negative'
              ? revAsp.label
              : 'Neutral'
          ) as SentimentLabel;
          const excerptObj = {
            review_id: rev.id,
            title: rev.title,
            snippet: revAsp.snippet || rev.reviewText.slice(0, 180),
            sentiment: label,
            rating: rev.rating,
          };
          if (sentimentFilter !== 'All Sentiments' && label === sentimentFilter) {
            if (matchingExcerpts.length < 2) matchingExcerpts.push(excerptObj);
          } else if (otherExcerpts.length < 2) {
            otherExcerpts.push(excerptObj);
          }
          if (matchingExcerpts.length >= 2) break;
        }

        const excerpts = [...matchingExcerpts, ...otherExcerpts].slice(0, 2);

        let aspMetric = aspData.score;
        if (sentimentFilter === 'Negative') {
          aspMetric = aspData.negative_pct * (mentions / (mentions + 2.0));
        } else if (sentimentFilter === 'Neutral') {
          aspMetric = aspData.neutral_pct * (mentions / (mentions + 2.0));
        }
        metricValues.push(aspMetric);

        selectedAspectDetails[asp] = {
          available: true,
          sentiment: dom,
          mentions,
          positive_count: aspData.positive,
          neutral_count: aspData.neutral,
          negative_count: aspData.negative,
          positive_pct: aspData.positive_pct,
          neutral_pct: aspData.neutral_pct,
          negative_pct: aspData.negative_pct,
          score: aspData.score,
          excerpts,
        };
      } else {
        selectedAspectDetails[asp] = {
          available: false,
          sentiment: 'Unavailable',
          mentions: 0,
          positive_count: 0,
          neutral_count: 0,
          negative_count: 0,
          positive_pct: 0,
          neutral_pct: 0,
          negative_pct: 0,
          score: null,
          excerpts: [],
        };
      }
    });

    if (availableAspects.length === 0) return;
    if (sentimentFilter !== 'All Sentiments' && matchingSentimentAspects.length === 0) {
      return;
    }

    const coverageRatio = availableAspects.length / selectedAspects.length;
    const avgMetric = metricValues.reduce((s, v) => s + v, 0) / metricValues.length;
    const coverageFactor = 0.72 + 0.28 * coverageRatio;
    const evidenceFactor = Math.min(
      1.0,
      0.86 + 0.14 * (Math.min(totalSelectedMentions, 20) / 20.0)
    );
    const finalScore = round1(Math.min(100.0, avgMetric * coverageFactor * evidenceFactor));

    const reasons = selectedAspects.map((asp) => {
      const det = selectedAspectDetails[asp];
      if (det.available) {
        return `${asp}: ${det.sentiment} (${det.mentions} review mentions · ${det.positive_pct}% Pos / ${det.neutral_pct}% Neu / ${det.negative_pct}% Neg)`;
      }
      return `${asp}: Unavailable (no aspect-specific mentions in customer reviews)`;
    });

    const totalRevCount = getLaptopReviewCount(lap);
    const summary =
      sentimentFilter === 'All Sentiments'
        ? `Covers ${availableAspects.length} of ${selectedAspects.length} selected aspect${
            selectedAspects.length === 1 ? '' : 's'
          } across ${totalSelectedMentions} aspect mentions (${totalRevCount} customer review${
            totalRevCount === 1 ? '' : 's'
          }, ${lap.overall_rating}/5 rating).`
        : `Matches ${sentimentFilter} sentiment on ${matchingSentimentAspects.join(', ')} (${
            availableAspects.length
          }/${selectedAspects.length} selected aspects reviewed across ${totalRevCount} customer review${
            totalRevCount === 1 ? '' : 's'
          }).`;

    const aspectContributions = ASPECTS.reduce(
      (acc, asp) => {
        const isAvailable = Boolean(selectedAspectDetails[asp]?.available);
        acc[asp] = round1(normWeights[asp] * (isAvailable ? lap.aspects[asp].score : 0));
        return acc;
      },
      {} as Record<AspectName, number>
    );

    results.push({
      laptop: lap,
      recommendation_score: finalScore,
      aspect_contributions: aspectContributions,
      reasons,
      sentiment_summary: summary,
      selected_aspect_details: selectedAspectDetails,
      covered_aspects_count: availableAspects.length,
      selected_aspects_count: selectedAspects.length,
    });
  });

  return results;
}

export function sortRecommendations(
  items: RecommendationItem[],
  sortBy: RecommendationSortOption
): RecommendationItem[] {
  return [...items].sort((a, b) => {
    const revA = getLaptopReviewCount(a.laptop);
    const revB = getLaptopReviewCount(b.laptop);
    if (sortBy === 'rating_asc') {
      return (
        a.laptop.overall_rating - b.laptop.overall_rating ||
        b.recommendation_score - a.recommendation_score ||
        revB - revA
      );
    }
    if (sortBy === 'rating_desc') {
      return (
        b.laptop.overall_rating - a.laptop.overall_rating ||
        b.recommendation_score - a.recommendation_score ||
        revB - revA
      );
    }
    return (
      b.recommendation_score - a.recommendation_score ||
      (b.covered_aspects_count ?? 0) - (a.covered_aspects_count ?? 0) ||
      revB - revA
    );
  });
}

export function computeEqualWeightBestChoice(
  laptops: LaptopSummary[]
): CompareBestChoice | null {
  if (laptops.length < 2) return null;

  const ranked = laptops
    .map((lap) => {
      const aspectScores = ASPECTS.reduce(
        (acc, asp) => {
          acc[asp] = Number(lap.aspects[asp].score.toFixed(1));
          return acc;
        },
        {} as Record<AspectName, number>
      );
      const sum = ASPECTS.reduce((total, asp) => total + aspectScores[asp], 0);
      return {
        laptop_id: lap.laptop_id,
        product_name: lap.product_name,
        brand: lap.brand,
        model: lap.model,
        overall_aspect_score: Number((sum / ASPECTS.length).toFixed(1)),
        aspect_scores: aspectScores,
      };
    })
    .sort((a, b) => b.overall_aspect_score - a.overall_aspect_score);

  const topScore = ranked[0].overall_aspect_score;
  const winners = ranked.filter(
    (r) => Math.abs(r.overall_aspect_score - topScore) < 1e-6
  );
  const isTie = winners.length > 1;
  const winnerIds = winners.map((w) => w.laptop_id);
  const others = ranked.filter((r) => !winnerIds.includes(r.laptop_id));

  const aspectLeads: Record<string, AspectName[]> = {};
  winners.forEach((w) => {
    aspectLeads[w.laptop_id] = ASPECTS.filter(
      (asp) =>
        w.aspect_scores[asp] >=
        Math.max(...ranked.map((r) => r.aspect_scores[asp])) - 1e-6
    );
  });

  const primary = winners[0];
  let selectionReason = '';
  if (isTie) {
    const names = winners.map((w) => w.model).join(' and ');
    const tieNotes = winners.map((w) => {
      const strongest = [...ASPECTS].sort(
        (a, b) => w.aspect_scores[b] - w.aspect_scores[a]
      )[0];
      return `${w.model} leads in ${strongest} (${w.aspect_scores[strongest]}/100)`;
    });
    selectionReason = `${names} are tied with an equal overall 6-aspect ABSA score of ${topScore}/100. ${tieNotes.join('; ')}.`;
  } else {
    const topAspects = [...ASPECTS].sort(
      (a, b) => primary.aspect_scores[b] - primary.aspect_scores[a]
    );
    const standout = topAspects
      .slice(0, 2)
      .map((a) => `${a} (${primary.aspect_scores[a]}/100)`)
      .join(', ');
    const runnerUp = others[0];
    const margin = runnerUp ? round1(topScore - runnerUp.overall_aspect_score) : 0;
    selectionReason = runnerUp
      ? `${primary.model} achieved the highest equal-weight 6-aspect ABSA score at ${topScore}/100 (+${margin} pts ahead of ${runnerUp.model}), leading or tying in ${aspectLeads[primary.laptop_id].length} of 6 aspects with standout performance in ${standout}.`
      : `${primary.model} achieved an overall 6-aspect ABSA score of ${topScore}/100.`;
  }

  const headToHead = others.map((other) => {
    const deltas = ASPECTS.reduce(
      (acc, asp) => {
        acc[asp] = round1(primary.aspect_scores[asp] - other.aspect_scores[asp]);
        return acc;
      },
      {} as Record<AspectName, number>
    );
    const better = ASPECTS.filter((a) => deltas[a] > 0).sort(
      (a, b) => deltas[b] - deltas[a]
    );
    const trailing = ASPECTS.filter((a) => deltas[a] < 0);
    const margin = round1(topScore - other.overall_aspect_score);
    const betterText = better
      .slice(0, 3)
      .map((a) => `${a} (+${deltas[a]} pts)`)
      .join(', ');
    const subject = isTie ? 'The tied Best Choice laptops' : primary.model;
    const explanation = betterText
      ? `${subject} scored ${margin} pts higher overall than ${other.model} (${topScore} vs ${other.overall_aspect_score}), outperforming it in ${betterText}.`
      : `${subject} ranked higher overall (${topScore} vs ${other.overall_aspect_score}).`;

    return {
      laptop_id: other.laptop_id,
      product_name: other.product_name,
      brand: other.brand,
      model: other.model,
      overall_aspect_score: other.overall_aspect_score,
      overall_margin: margin,
      aspect_deltas: deltas,
      better_aspects: better,
      trailing_aspects: trailing,
      explanation,
    };
  });

  return {
    is_tie: isTie,
    top_score: topScore,
    winner_ids: winnerIds,
    ranked,
    aspect_leads: aspectLeads,
    selection_reason: selectionReason,
    head_to_head: headToHead,
  };
}

export function buildCompareResponse(laptops: LaptopSummary[]): CompareResponse {
  const aspectWinners = {} as Record<AspectName, string>;
  const aspectSpreads = {} as Record<AspectName, number>;

  ASPECTS.forEach((asp) => {
    let bestLap = laptops[0];
    let worstScore = laptops[0].aspects[asp].score;
    laptops.forEach((l) => {
      const s = l.aspects[asp].score;
      if (s > bestLap.aspects[asp].score) {
        bestLap = l;
      }
      if (s < worstScore) {
        worstScore = s;
      }
    });
    aspectWinners[asp] = bestLap.laptop_id;
    aspectSpreads[asp] = round1(bestLap.aspects[asp].score - worstScore);
  });

  const bestChoice = computeEqualWeightBestChoice(laptops) ?? undefined;

  return {
    laptops,
    aspect_winners: aspectWinners,
    aspect_spreads: aspectSpreads,
    best_choice: bestChoice,
  };
}

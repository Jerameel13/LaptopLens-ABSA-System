export const ASPECTS = [
  'Battery Life',
  'Performance',
  'Gaming Capability',
  'Display Quality',
  'Portability',
  'Durability',
] as const;

export type AspectName = (typeof ASPECTS)[number];
export type SentimentLabel = 'Positive' | 'Neutral' | 'Negative';
export type SentimentFilterOption = 'All Sentiments' | SentimentLabel;
export type RecommendationSortOption = 'absa_match' | 'rating_asc' | 'rating_desc';

export interface AspectStats {
  mentions: number;
  positive: number;
  neutral: number;
  negative: number;
  positive_pct: number;
  neutral_pct: number;
  negative_pct: number;
  score: number;
  dominant_sentiment: SentimentLabel | 'No Mentions';
}

export interface LaptopSummary {
  laptop_id: string;
  product_name: string;
  brand: string;
  model: string;
  cpu: string;
  ram: string;
  storage: string;
  os: string;
  overall_rating: number;
  avg_review_rating: number;
  dataset_review_count: number;
  sentiment_counts: Record<SentimentLabel, number>;
  sentiment_pct: Record<SentimentLabel, number>;
  absa_score: number;
  aspects: Record<AspectName, AspectStats>;
  isCustom?: boolean;
  isUserSubmitted?: boolean;
  user_review_count?: number;
  hidden?: boolean;
}

export interface ReviewAspectPrediction {
  mentioned: boolean;
  label: SentimentLabel | 'Not Mentioned';
  confidence: number | null;
  snippet: string | null;
}

export interface DatasetReviewItem {
  review_id: string;
  laptop_id: string;
  product_name: string;
  overall_rating: number;
  rating: number;
  title: string;
  review: string;
  clean_text: string;
  word_count: number;
  overall_sentiment: SentimentLabel;
  overall_confidence: number;
  overall_scores: Record<SentimentLabel, number>;
  aspects: Record<AspectName, ReviewAspectPrediction>;
}

export interface ABSAPredictionResult {
  text: string;
  overall: {
    label: SentimentLabel;
    scores: Record<SentimentLabel, number>;
    confidence: number;
  };
  aspects: Record<AspectName, ReviewAspectPrediction>;
}

export interface RatingDistributionRow {
  rating: number;
  label: string;
  count: number;
  percentage: number;
}

export interface DatasetRatingSummary {
  total_valid_ratings: number;
  dataset_filename: string;
  distribution: RatingDistributionRow[];
}

export interface DashboardData {
  total_laptops: number;
  total_reviews: number;
  total_brands: number;
  avg_rating: number;
  sentiment_distribution: {
    Positive: number;
    Neutral: number;
    Negative: number;
    positive_pct: number;
    neutral_pct: number;
    negative_pct: number;
  };
  aspects: Array<{
    aspect: AspectName;
    mentions: number;
    positive: number;
    neutral: number;
    negative: number;
    positive_pct: number;
    neutral_pct: number;
    negative_pct: number;
  }>;
  brands: Array<{
    brand: string;
    laptops: number;
    reviews: number;
    avg_rating: number;
    positive: number;
    neutral: number;
    negative: number;
    positive_pct: number;
  }>;
  rating_distribution: RatingDistributionRow[];
  dataset_rating_summary?: DatasetRatingSummary;
  top_laptops: LaptopSummary[];
  model_metrics: {
    accuracy: number;
    macro_precision: number;
    macro_recall: number;
    macro_f1: number;
  };
}

export interface AspectRecommendationExcerpt {
  review_id: string;
  title: string;
  snippet: string;
  sentiment: SentimentLabel;
  rating: number;
}

export interface SelectedAspectDetail {
  available: boolean;
  sentiment: SentimentLabel | 'Unavailable';
  mentions: number;
  positive_count: number;
  neutral_count: number;
  negative_count: number;
  positive_pct: number;
  neutral_pct: number;
  negative_pct: number;
  score: number | null;
  excerpts: AspectRecommendationExcerpt[];
}

export interface RecommendationItem {
  laptop: LaptopSummary;
  recommendation_score: number;
  aspect_contributions: Record<AspectName, number>;
  reasons: string[];
  sentiment_summary: string;
  selected_aspect_details?: Record<string, SelectedAspectDetail>;
  covered_aspects_count?: number;
  selected_aspects_count?: number;
}

export interface CompareRankedLaptop {
  laptop_id: string;
  product_name: string;
  brand: string;
  model: string;
  overall_aspect_score: number;
  aspect_scores: Record<AspectName, number>;
}

export interface CompareHeadToHead {
  laptop_id: string;
  product_name: string;
  brand: string;
  model: string;
  overall_aspect_score: number;
  overall_margin: number;
  aspect_deltas: Record<AspectName, number>;
  better_aspects: AspectName[];
  trailing_aspects: AspectName[];
  explanation: string;
}

export interface CompareBestChoice {
  is_tie: boolean;
  top_score: number;
  winner_ids: string[];
  ranked: CompareRankedLaptop[];
  aspect_leads: Record<string, AspectName[]>;
  selection_reason: string;
  head_to_head: CompareHeadToHead[];
}

export interface CompareResponse {
  laptops: LaptopSummary[];
  aspect_winners: Record<AspectName, string>;
  aspect_spreads: Record<AspectName, number>;
  best_choice?: CompareBestChoice;
}

export interface ModelStatus {
  repo: string;
  subfolder: string;
  architecture: string;
  loaded: boolean;
  load_error: string | null;
  device: string;
  labels: Record<string, string>;
  aspects: AspectName[];
  metrics: {
    accuracy: number;
    macro_precision: number;
    macro_recall: number;
    macro_f1: number;
  };
  dataset_path: string;
  total_laptops: number;
  total_reviews: number;
}

export type AspectWeights = Record<AspectName, number>;

export interface UserProfile {
  uid: string;
  displayName: string;
  photoURL?: string;
  role: 'user' | 'admin';
  preferredWeights?: AspectWeights;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirestoreReview {
  id: string;
  userId: string;
  authorName: string;
  laptopId: string;
  laptopName: string;
  laptopSource?: 'catalog' | 'user_submitted';
  rating: number;
  title: string;
  reviewText: string;
  overallSentiment: SentimentLabel;
  overallConfidence: number;
  aspectSentiments: Record<AspectName, ReviewAspectPrediction>;
  status: 'active' | 'flagged' | 'removed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserLaptopModel {
  id: string;
  modelId: string;
  userId: string;
  authorName: string;
  brand: string;
  modelName: string;
  cpu: string;
  ram: string;
  storage: string;
  os: string;
  status: 'active' | 'removed';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LaptopOverride {
  laptopId: string;
  productName: string;
  brand: string;
  cpu: string;
  ram: string;
  storage: string;
  os: string;
  hidden: boolean;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ModerationEntry {
  reviewId: string;
  isPublic: boolean;
  reason: string;
  moderatedBy: string;
  createdAt?: unknown;
}

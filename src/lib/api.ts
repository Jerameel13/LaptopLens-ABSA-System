import {
  ABSAPredictionResult,
  AspectName,
  AspectWeights,
  CompareResponse,
  DashboardData,
  DatasetRatingSummary,
  DatasetReviewItem,
  LaptopSummary,
  ModelStatus,
  RecommendationItem,
  RecommendationSortOption,
  SentimentFilterOption,
} from '../types';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRY_DELAYS_MS = [350, 650, 1000, 1400, 1800];
const DEFAULT_CACHE_TTL_MS = 120_000;

export interface LaptopsPageResponse {
  total: number;
  page: number;
  limit: number;
  total_pages: number;
  brands: string[];
  items: LaptopSummary[];
}

export interface LaptopDetailResponse {
  laptop: LaptopSummary;
  reviews: DatasetReviewItem[];
  total_reviews: number;
}

const responseCache = new Map<string, { data: unknown; ts: number }>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function invalidateApiCache(): void {
  responseCache.clear();
}

function getFromCache<T>(key: string, ttlMs = DEFAULT_CACHE_TTL_MS): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > ttlMs) {
    responseCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function isRetryableRequest(url: string, init?: RequestInit): boolean {
  const method = (init?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return true;
  return url.startsWith('/api/recommendations') || url.startsWith('/api/compare');
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const canRetry = isRetryableRequest(url, init);
  const maxAttempts = canRetry ? RETRY_DELAYS_MS.length + 1 : 1;
  let lastError: Error = new Error('ABSA backend is still warming up. Retry in a few seconds.');

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, init);
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();
      const trimmed = rawText.trimStart();
      const looksLikeHtml = trimmed.startsWith('<') || contentType.includes('text/html');

      if (!res.ok) {
        let detail = `Request failed (${res.status})`;
        if (!looksLikeHtml && trimmed) {
          try {
            const body = JSON.parse(rawText) as { detail?: string };
            if (body.detail) detail = body.detail;
          } catch {
            // ignore non-JSON error body
          }
        } else if (looksLikeHtml) {
          detail = 'ABSA backend is starting up or proxy is still warming up.';
        }

        const retryableStatus = res.status === 502 || res.status === 503 || res.status === 504;
        if (canRetry && (retryableStatus || looksLikeHtml) && attempt < maxAttempts) {
          lastError = new Error(detail);
          await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 1500);
          continue;
        }
        throw new Error(detail);
      }

      if (looksLikeHtml || (!contentType.includes('application/json') && trimmed.startsWith('<'))) {
        lastError = new Error('ABSA backend is still warming up. Retry in a few seconds.');
        if (canRetry && attempt < maxAttempts) {
          await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 1500);
          continue;
        }
        throw lastError;
      }

      try {
        return JSON.parse(rawText) as T;
      } catch {
        throw new Error('Received an invalid JSON response from the ABSA backend.');
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('ABSA backend unavailable');
      if (canRetry && attempt < maxAttempts) {
        await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 1500);
        continue;
      }
      throw lastError;
    }
  }

  throw lastError;
}

function cachedRequest<T>(
  cacheKey: string,
  fetcher: () => Promise<T>,
  options?: { ttlMs?: number; bypassCache?: boolean }
): Promise<T> {
  const ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  if (!options?.bypassCache) {
    const cached = getFromCache<T>(cacheKey, ttlMs);
    if (cached !== null) {
      return Promise.resolve(cached);
    }
  }

  const inflight = inFlightRequests.get(cacheKey);
  if (inflight) {
    return inflight as Promise<T>;
  }

  const promise = fetcher()
    .then((data) => {
      responseCache.set(cacheKey, { data, ts: Date.now() });
      return data;
    })
    .finally(() => {
      inFlightRequests.delete(cacheKey);
    });

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

const DASHBOARD_CACHE_KEY = 'GET:/api/dashboard';
const CATALOG_ALL_CACHE_KEY = 'GET:/api/laptops?limit=400&page=1&sort=score';

export function getCachedDashboard(): DashboardData | null {
  return getFromCache<DashboardData>(DASHBOARD_CACHE_KEY, 300_000);
}

export function getCachedCatalogAll(): LaptopsPageResponse | null {
  return getFromCache<LaptopsPageResponse>(CATALOG_ALL_CACHE_KEY, 300_000);
}

export const api = {
  getHealth: () =>
    requestJson<{
      status: string;
      uptime_seconds: number;
      model_loaded: boolean;
      dataset_rows: number;
      laptop_count: number;
      cache_warming?: boolean;
      warm_remaining?: number;
    }>('/api/health'),

  getModelStatus: () =>
    cachedRequest<ModelStatus>(
      'GET:/api/model/status',
      () => requestJson<ModelStatus>('/api/model/status'),
      { ttlMs: 30_000 }
    ),

  getDashboard: (bypassCache = false) =>
    cachedRequest<DashboardData>(
      DASHBOARD_CACHE_KEY,
      () => requestJson<DashboardData>('/api/dashboard'),
      { ttlMs: 60_000, bypassCache }
    ),

  getRatingDistribution: () =>
    cachedRequest<DatasetRatingSummary>(
      'GET:/api/dashboard/rating-distribution',
      () => requestJson<DatasetRatingSummary>('/api/dashboard/rating-distribution'),
      { ttlMs: 60_000 }
    ),

  getCatalogAll: (bypassCache = false) =>
    cachedRequest<LaptopsPageResponse>(
      CATALOG_ALL_CACHE_KEY,
      () =>
        requestJson<LaptopsPageResponse>(
          '/api/laptops?sort=score&page=1&limit=400'
        ),
      { ttlMs: 120_000, bypassCache }
    ),

  getLaptops: (params: {
    q?: string;
    brand?: string;
    aspect?: string;
    min_aspect_sentiment?: string;
    min_rating?: number;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const sp = new URLSearchParams();
    Object.entries(params)
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '' && v !== 'All') {
          sp.set(k, String(v));
        }
      });
    const url = `/api/laptops?${sp.toString()}`;
    return cachedRequest<LaptopsPageResponse>(`GET:${url}`, () =>
      requestJson<LaptopsPageResponse>(url)
    );
  },

  getLaptopDetail: (laptopId: string, reviewLimit = 50) => {
    const url = `/api/laptops/${encodeURIComponent(laptopId)}?review_limit=${reviewLimit}`;
    return cachedRequest<LaptopDetailResponse>(`GET:${url}`, () =>
      requestJson<LaptopDetailResponse>(url)
    );
  },

  predictABSA: (title: string, review: string) =>
    requestJson<ABSAPredictionResult>('/api/absa/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, review }),
    }),

  predictBatchABSA: (items: Array<{ title: string; review: string }>) =>
    requestJson<{ count: number; results: ABSAPredictionResult[] }>('/api/absa/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }),

  getRecommendations: (payload: {
    selected_aspects?: AspectName[];
    sentiment_filter?: SentimentFilterOption;
    weights?: AspectWeights;
    brand?: string;
    min_rating?: number;
    query?: string;
    sort_by?: RecommendationSortOption;
    limit?: number;
  }) => {
    const body = JSON.stringify(payload);
    return cachedRequest<{
      selected_aspects: AspectName[];
      sentiment_filter: SentimentFilterOption;
      sort_by?: RecommendationSortOption;
      weights_normalized: AspectWeights;
      total_candidates: number;
      recommendations: RecommendationItem[];
    }>(
      `POST:/api/recommendations:${body}`,
      () =>
        requestJson('/api/recommendations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        }),
      { ttlMs: 60_000 }
    );
  },

  compareLaptops: (laptopIds: string[]) => {
    const body = JSON.stringify({ laptop_ids: laptopIds });
    return cachedRequest<CompareResponse>(
      `POST:/api/compare:${body}`,
      () =>
        requestJson<CompareResponse>('/api/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        }),
      { ttlMs: 120_000 }
    );
  },

  getReviews: (params: {
    q?: string;
    laptop_id?: string;
    sentiment?: string;
    aspect?: string;
    rating?: number;
    page?: number;
    limit?: number;
  }) => {
    const sp = new URLSearchParams();
    Object.entries(params)
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '' && v !== 'All') {
          sp.set(k, String(v));
        }
      });
    const url = `/api/reviews?${sp.toString()}`;
    return cachedRequest<{
      total: number;
      page: number;
      limit: number;
      total_pages: number;
      items: DatasetReviewItem[];
    }>(`GET:${url}`, () => requestJson(url), { ttlMs: 60_000 });
  },

  getDatasetInfo: () =>
    cachedRequest<{
      dataset_path: string;
      exists: boolean;
      size_bytes: number;
      total_rows: number;
      unique_laptops: number;
      columns: string[];
    }>('GET:/api/admin/dataset-info', () => requestJson('/api/admin/dataset-info'), {
      ttlMs: 30_000,
    }),

  reloadDataset: async (idToken: string) => {
    const res = await requestJson<{ status: string; total_rows: number; unique_laptops: number }>(
      '/api/admin/reload-dataset',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      }
    );
    invalidateApiCache();
    return res;
  },

  uploadDataset: async (file: File, idToken: string) => {
    const form = new FormData();
    form.append('file', file);
    const res = await requestJson<{ status: string; total_rows: number; unique_laptops: number }>(
      '/api/admin/upload-dataset',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      body: form,
      }
    );
    invalidateApiCache();
    return res;
  },
};

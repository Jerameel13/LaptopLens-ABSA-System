import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Laptop,
  Loader2,
  Plus,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { SentimentTag } from '../components/SentimentTag';
import { useAppData } from '../context/AppDataContext';
import { useAuth } from '../context/AuthContext';
import { api, getCachedCatalogAll } from '../lib/api';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ABSAPredictionResult,
  AspectName,
  ASPECTS,
  DatasetReviewItem,
  FirestoreReview,
  LaptopSummary,
  ReviewAspectPrediction,
  UserLaptopModel,
} from '../types';

interface OwnModelFormState {
  brand: string;
  modelName: string;
  cpu: string;
  ram: string;
  storage: string;
  os: string;
}

const EMPTY_OWN_MODEL: OwnModelFormState = {
  brand: '',
  modelName: '',
  cpu: '',
  ram: '',
  storage: '',
  os: '',
};

interface SubmittedAnalysisView {
  laptopBrand: string;
  laptopModel: string;
  isUserSubmitted: boolean;
  specs: {
    cpu: string;
    ram: string;
    storage: string;
    os: string;
  };
  title: string;
  rating: number;
  reviewText: string;
  prediction: ABSAPredictionResult;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatSubmissionDate(ts: unknown): string {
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

function sanitizeAspectSentiments(
  rawAspects: ABSAPredictionResult['aspects']
): Record<AspectName, ReviewAspectPrediction> {
  const sanitized = {} as Record<AspectName, ReviewAspectPrediction>;
  for (const asp of ASPECTS) {
    const entry = rawAspects?.[asp];
    const mentioned = Boolean(entry?.mentioned);
    const label =
      entry?.label === 'Positive' ||
      entry?.label === 'Neutral' ||
      entry?.label === 'Negative' ||
      entry?.label === 'Not Mentioned'
        ? entry.label
        : 'Not Mentioned';
    const confidence =
      typeof entry?.confidence === 'number' && Number.isFinite(entry.confidence)
        ? Math.min(1, Math.max(0, entry.confidence))
        : null;
    const snippet =
      typeof entry?.snippet === 'string' && entry.snippet.length > 0
        ? entry.snippet.slice(0, 512)
        : null;
    sanitized[asp] = {
      mentioned,
      label,
      confidence,
      snippet,
    };
  }
  return sanitized;
}

export function ReviewsPage() {
  const { user, profile, setAuthModalOpen } = useAuth();
  const {
    communityReviews,
    userLaptopModels,
    moderatedReviews,
    selectedLaptopId,
    setSelectedLaptopId,
  } = useAppData();

  // Predefined Catalog Laptops (strictly separate from user-submitted models)
  const initialCatalog = getCachedCatalogAll();
  const [catalogRaw, setCatalogRaw] = useState<LaptopSummary[]>(
    () => initialCatalog?.items ?? []
  );
  const laptopOptions = useMemo(
    () =>
      [...catalogRaw]
        .sort(
          (a, b) =>
            b.dataset_review_count - a.dataset_review_count || b.absa_score - a.absa_score
        )
        .slice(0, 200),
    [catalogRaw]
  );
  const [selectedLaptop, setSelectedLaptop] = useState(
    () => initialCatalog?.items?.[0]?.laptop_id ?? ''
  );

  // Add to Own Model Mode & 6 Required Specs
  const [isOwnModelMode, setIsOwnModelMode] = useState(false);
  const [ownModelForm, setOwnModelForm] = useState<OwnModelFormState>(EMPTY_OWN_MODEL);
  const [ownModelErrors, setOwnModelErrors] = useState<
    Partial<Record<keyof OwnModelFormState, string>>
  >({});

  // Review Submission & Live DistilBERT Analyzer State
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [reviewFormErr, setReviewFormErr] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [liveAnalysis, setLiveAnalysis] = useState<ABSAPredictionResult | null>(null);
  const [submittedAnalysis, setSubmittedAnalysis] = useState<SubmittedAnalysisView | null>(
    null
  );
  const [submitStatus, setSubmitStatus] = useState<string | null>(null);

  // Review Explorer & Owner Deletion State
  const [searchQ, setSearchQ] = useState('');
  const [sentimentFilter, setSentimentFilter] = useState('All');
  const [aspectFilter, setAspectFilter] = useState('All');
  const [ratingFilter, setRatingFilter] = useState<number>(0);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'user_submitted' | 'catalog'>(
    'all'
  );
  const [page, setPage] = useState(1);
  const [datasetReviews, setDatasetReviews] = useState<DatasetReviewItem[]>([]);
  const [totalReviews, setTotalReviews] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingList, setLoadingList] = useState(true);
  const [reviewToDelete, setReviewToDelete] = useState<FirestoreReview | null>(null);
  const [deletingReview, setDeletingReview] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);

  const userModelMap = useMemo(() => {
    const map: Record<string, UserLaptopModel> = {};
    userLaptopModels.forEach((m) => {
      if (m.status === 'active') {
        map[m.modelId] = m;
      }
    });
    return map;
  }, [userLaptopModels]);

  useEffect(() => {
    let active = true;
    api
      .getCatalogAll()
      .then((res) => {
        if (!active) return;
        setCatalogRaw(res.items);
        if (res.items.length > 0) {
          const top = [...res.items].sort(
            (a, b) =>
              b.dataset_review_count - a.dataset_review_count || b.absa_score - a.absa_score
          )[0];
          setSelectedLaptop((prev) => prev || top.laptop_id);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (sourceFilter === 'user_submitted') {
      setDatasetReviews([]);
      setTotalReviews(0);
      setTotalPages(1);
      setLoadingList(false);
      return;
    }

    const delayMs = searchQ.trim() ? 150 : 0;
    const timer = setTimeout(() => {
      setLoadingList(true);
      api
        .getReviews({
          q: searchQ,
          sentiment: sentimentFilter,
          aspect: aspectFilter,
          rating: ratingFilter > 0 ? ratingFilter : undefined,
          page,
          limit: 15,
        })
        .then((res) => {
          setDatasetReviews(
            res.items.filter(
              (r) => !moderatedReviews[r.review_id] || moderatedReviews[r.review_id].isPublic
            )
          );
          setTotalReviews(res.total);
          setTotalPages(res.total_pages);
        })
        .catch(() => undefined)
        .finally(() => setLoadingList(false));
    }, delayMs);

    return () => clearTimeout(timer);
  }, [searchQ, sentimentFilter, aspectFilter, ratingFilter, sourceFilter, page, moderatedReviews]);

  const selectedCatalogLaptop = useMemo(
    () => laptopOptions.find((l) => l.laptop_id === selectedLaptop),
    [laptopOptions, selectedLaptop]
  );

  const handleOwnModelFieldChange = (field: keyof OwnModelFormState, value: string) => {
    setOwnModelForm((prev) => ({ ...prev, [field]: value }));
    if (ownModelErrors[field]) {
      setOwnModelErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (reviewFormErr) setReviewFormErr(null);
  };

  const handleAnalyzeOnly = async () => {
    if (!reviewText.trim()) {
      setReviewFormErr('Please enter a customer review before running analysis.');
      return;
    }
    setAnalyzing(true);
    setReviewFormErr(null);
    setSubmitStatus(null);
    try {
      const effectiveTitle = title.trim() || reviewText.trim().slice(0, 80);
      const res = await api.predictABSA(effectiveTitle, reviewText.trim());
      setLiveAnalysis(res);
      setSubmittedAnalysis(null);
    } catch (err) {
      setReviewFormErr(err instanceof Error ? err.message : 'Prediction failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePublishReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewFormErr(null);
    setSubmitStatus(null);

    if (isOwnModelMode) {
      const errors: Partial<Record<keyof OwnModelFormState, string>> = {};
      if (!ownModelForm.brand.trim()) errors.brand = 'Brand is required.';
      if (!ownModelForm.modelName.trim()) errors.modelName = 'Laptop Model Name is required.';
      if (!ownModelForm.cpu.trim()) errors.cpu = 'Processor / CPU is required.';
      if (!ownModelForm.ram.trim()) errors.ram = 'Memory (RAM) is required.';
      if (!ownModelForm.storage.trim()) errors.storage = 'Storage is required.';
      if (!ownModelForm.os.trim()) errors.os = 'Operating System is required.';

      if (Object.keys(errors).length > 0) {
        setOwnModelErrors(errors);
        setReviewFormErr(
          'Please complete all six required laptop specification fields before publishing.'
        );
        return;
      }
    } else if (!selectedLaptop) {
      setReviewFormErr('Please select a laptop or click Add to Own Model.');
      return;
    }

    if (!reviewText.trim()) {
      setReviewFormErr('Please enter your customer review before publishing.');
      return;
    }

    if (!user || !profile) {
      setReviewFormErr('Please sign in to publish your review.');
      setAuthModalOpen(true);
      return;
    }

    const effectiveTitle = (title.trim() || reviewText.trim().slice(0, 80)).slice(0, 150);
    const cleanReview = reviewText.trim().slice(0, 3000);
    const cleanRating = Math.min(5, Math.max(1, Math.round(rating)));
    const cleanAuthorName =
      (profile.displayName || user.displayName || 'LaptopLens User').trim().slice(0, 80) ||
      'LaptopLens User';

    setSubmitting(true);

    try {
      // 1. Run real DistilBERT ABSA inference using the existing trained model & pipeline
      const prediction = await api.predictABSA(effectiveTitle, cleanReview);
      setLiveAnalysis(prediction);

      const cleanOverallSentiment =
        prediction.overall?.label === 'Positive' ||
        prediction.overall?.label === 'Neutral' ||
        prediction.overall?.label === 'Negative'
          ? prediction.overall.label
          : 'Neutral';
      const cleanOverallConfidence =
        typeof prediction.overall?.confidence === 'number' &&
        Number.isFinite(prediction.overall.confidence)
          ? Math.min(1, Math.max(0, prediction.overall.confidence))
          : 0;
      const sanitizedAspects = sanitizeAspectSentiments(prediction.aspects);

      const batch = writeBatch(db);
      const reviewRef = doc(collection(db, 'reviews'));

      if (isOwnModelMode) {
        const cleanBrand = ownModelForm.brand.trim().slice(0, 60);
        const cleanModelName = ownModelForm.modelName.trim().slice(0, 150);
        const cleanCpu = ownModelForm.cpu.trim().slice(0, 100);
        const cleanRam = ownModelForm.ram.trim().slice(0, 40);
        const cleanStorage = ownModelForm.storage.trim().slice(0, 60);
        const cleanOs = ownModelForm.os.trim().slice(0, 60);

        // Reuse existing user-submitted model if this user already submitted identical specs
        const existingModel = userLaptopModels.find(
          (m) =>
            m.status === 'active' &&
            m.userId === user.uid &&
            normalizeText(m.brand) === normalizeText(cleanBrand) &&
            normalizeText(m.modelName) === normalizeText(cleanModelName) &&
            normalizeText(m.cpu) === normalizeText(cleanCpu) &&
            normalizeText(m.ram) === normalizeText(cleanRam) &&
            normalizeText(m.storage) === normalizeText(cleanStorage) &&
            normalizeText(m.os) === normalizeText(cleanOs)
        );

        let modelId: string;
        if (existingModel) {
          modelId = existingModel.modelId;
        } else {
          const modelRef = doc(collection(db, 'userLaptopModels'));
          modelId = modelRef.id;
          batch.set(modelRef, {
            modelId,
            userId: user.uid,
            authorName: cleanAuthorName,
            brand: cleanBrand,
            modelName: cleanModelName,
            cpu: cleanCpu,
            ram: cleanRam,
            storage: cleanStorage,
            os: cleanOs,
            status: 'active',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const laptopName = `${cleanBrand} ${cleanModelName}`.slice(0, 240);
        batch.set(reviewRef, {
          userId: user.uid,
          authorName: cleanAuthorName,
          laptopId: modelId,
          laptopName,
          laptopSource: 'user_submitted',
          rating: cleanRating,
          title: effectiveTitle,
          reviewText: cleanReview,
          overallSentiment: cleanOverallSentiment,
          overallConfidence: cleanOverallConfidence,
          aspectSentiments: sanitizedAspects,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        try {
          await batch.commit();
        } catch (fsErr) {
          handleFirestoreError(fsErr, OperationType.WRITE, `userLaptopModels/${modelId}`);
        }

        setSubmittedAnalysis({
          laptopBrand: cleanBrand,
          laptopModel: cleanModelName,
          isUserSubmitted: true,
          specs: {
            cpu: cleanCpu,
            ram: cleanRam,
            storage: cleanStorage,
            os: cleanOs,
          },
          title: effectiveTitle,
          rating: cleanRating,
          reviewText: cleanReview,
          prediction,
        });

        setOwnModelForm(EMPTY_OWN_MODEL);
        setOwnModelErrors({});
        setIsOwnModelMode(false);
        setTitle('');
        setReviewText('');
        setSubmitStatus(
          `Published review and saved "${cleanBrand} ${cleanModelName}" with DistilBERT ABSA results.`
        );
      } else {
        const catalogObj = laptopOptions.find((l) => l.laptop_id === selectedLaptop);
        const laptopName = (catalogObj?.product_name || selectedLaptop).slice(0, 240);

        batch.set(reviewRef, {
          userId: user.uid,
          authorName: cleanAuthorName,
          laptopId: selectedLaptop,
          laptopName,
          laptopSource: 'catalog',
          rating: cleanRating,
          title: effectiveTitle,
          reviewText: cleanReview,
          overallSentiment: cleanOverallSentiment,
          overallConfidence: cleanOverallConfidence,
          aspectSentiments: sanitizedAspects,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        try {
          await batch.commit();
        } catch (fsErr) {
          handleFirestoreError(fsErr, OperationType.CREATE, 'reviews');
        }

        setSubmittedAnalysis({
          laptopBrand: catalogObj?.brand || 'Laptop',
          laptopModel: catalogObj?.model || laptopName,
          isUserSubmitted: false,
          specs: {
            cpu: catalogObj?.cpu || 'Standard Processor',
            ram: catalogObj?.ram || 'N/A',
            storage: catalogObj?.storage || 'N/A',
            os: catalogObj?.os || 'N/A',
          },
          title: effectiveTitle,
          rating: cleanRating,
          reviewText: cleanReview,
          prediction,
        });

        setTitle('');
        setReviewText('');
        setSubmitStatus('Published review and saved DistilBERT ABSA results.');
      }
    } catch (err) {
      setReviewFormErr(err instanceof Error ? err.message : 'Failed to publish review');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDeleteReview = async () => {
    if (!reviewToDelete) return;
    if (!user || reviewToDelete.userId !== user.uid) {
      setDeleteError('Only the user who originally submitted this review can delete it.');
      return;
    }

    setDeletingReview(true);
    setDeleteError(null);
    setDeleteFeedback(null);

    const target = reviewToDelete;
    const linkedUserModel = userModelMap[target.laptopId];
    const isUserSubmitted =
      target.laptopSource === 'user_submitted' || Boolean(linkedUserModel);

    try {
      // Check Firestore for any other active reviews linked to this laptop
      let hasOtherReviews = false;
      if (isUserSubmitted) {
        const otherSnap = await getDocs(
          query(
            collection(db, 'reviews'),
            where('laptopId', '==', target.laptopId),
            where('status', '==', 'active')
          )
        );
        hasOtherReviews = otherSnap.docs.some((d) => d.id !== target.id);
      }

      const batch = writeBatch(db);
      // Deleting the review document also removes its associated ABSA analysis results
      batch.delete(doc(db, 'reviews', target.id));

      // Preserve user-submitted laptop record if other reviews exist; never delete catalog/dataset records
      const shouldDeleteUserModel =
        isUserSubmitted &&
        Boolean(linkedUserModel) &&
        linkedUserModel.userId === user.uid &&
        !hasOtherReviews;

      if (shouldDeleteUserModel) {
        batch.delete(doc(db, 'userLaptopModels', target.laptopId));
      }

      try {
        await batch.commit();
      } catch (fsErr) {
        handleFirestoreError(fsErr, OperationType.DELETE, `reviews/${target.id}`);
      }

      if (shouldDeleteUserModel && selectedLaptopId === target.laptopId) {
        setSelectedLaptopId(null);
      }
      if (
        submittedAnalysis &&
        submittedAnalysis.reviewText === target.reviewText &&
        submittedAnalysis.title === target.title
      ) {
        setSubmittedAnalysis(null);
        setSubmitStatus(null);
      }

      setReviewToDelete(null);
      setDeleteFeedback(
        shouldDeleteUserModel
          ? 'Review, associated ABSA analysis results, and unused user-submitted laptop record were deleted.'
          : isUserSubmitted && hasOtherReviews
          ? 'Review and its ABSA analysis results were deleted. The user-submitted laptop record was preserved because other reviews still reference it.'
          : 'Review and its associated ABSA analysis results were deleted.'
      );
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete review.');
    } finally {
      setDeletingReview(false);
    }
  };

  const filteredCommunity = useMemo(() => {
    return communityReviews.filter((cr) => {
      if (cr.status !== 'active') return false;
      const um = userModelMap[cr.laptopId];
      const isUserModel = cr.laptopSource === 'user_submitted' || Boolean(um);
      if (sourceFilter === 'user_submitted' && !isUserModel) return false;
      if (sourceFilter === 'catalog' && isUserModel) return false;
      if (sentimentFilter !== 'All' && cr.overallSentiment !== sentimentFilter) return false;
      if (
        aspectFilter !== 'All' &&
        !cr.aspectSentiments?.[aspectFilter as keyof typeof cr.aspectSentiments]?.mentioned
      ) {
        return false;
      }
      if (ratingFilter > 0 && cr.rating !== ratingFilter) return false;
      if (searchQ.trim()) {
        const ql = searchQ.trim().toLowerCase();
        const specText = um
          ? `${um.brand} ${um.modelName} ${um.cpu} ${um.ram} ${um.storage} ${um.os}`.toLowerCase()
          : '';
        if (
          !cr.title.toLowerCase().includes(ql) &&
          !cr.reviewText.toLowerCase().includes(ql) &&
          !cr.laptopName.toLowerCase().includes(ql) &&
          !cr.authorName.toLowerCase().includes(ql) &&
          !specText.includes(ql)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    communityReviews,
    userModelMap,
    sourceFilter,
    sentimentFilter,
    aspectFilter,
    ratingFilter,
    searchQ,
  ]);

  return (
    <>
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Submit Review (Catalog or Add to Own Model) & ABSA Analysis */}
      <div className="xl:col-span-5 space-y-5">
        <div className="glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Submit Review & Live ABSA Analysis
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Review a catalog laptop or enter your own laptop model and publish for real-time ABSA scoring
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsOwnModelMode((prev) => !prev);
                setOwnModelErrors({});
                setReviewFormErr(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-500 to-indigo-600 hover:from-violet-400 hover:to-indigo-500 text-white text-xs font-medium transition-all whitespace-nowrap shrink-0"
            >
              {isOwnModelMode ? (
                <>
                  <X className="w-3.5 h-3.5" />
                  <span>Use Catalog Laptop</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add to Own Model</span>
                </>
              )}
            </button>
          </div>

          <form noValidate onSubmit={handlePublishReview} className="space-y-4">
            {isOwnModelMode ? (
              <div className="glass-subtle rounded-xl p-4 space-y-3.5 border border-violet-400/30">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <Laptop className="w-4 h-4 text-violet-300" />
                    <h3 className="font-display text-sm font-semibold text-white">
                      Submit a Laptop Model & Specifications
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-400">All 6 fields required</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="own-brand"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Brand <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="own-brand"
                      type="text"
                      maxLength={60}
                      value={ownModelForm.brand}
                      onChange={(e) => handleOwnModelFieldChange('brand', e.target.value)}
                      placeholder="e.g. Lenovo"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    {ownModelErrors.brand && (
                      <p className="text-[11px] text-rose-400">{ownModelErrors.brand}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="own-model"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Laptop Model Name <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="own-model"
                      type="text"
                      maxLength={150}
                      value={ownModelForm.modelName}
                      onChange={(e) => handleOwnModelFieldChange('modelName', e.target.value)}
                      placeholder="e.g. ThinkPad X1 Carbon Gen 11"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    {ownModelErrors.modelName && (
                      <p className="text-[11px] text-rose-400">{ownModelErrors.modelName}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="own-cpu"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Processor / CPU <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="own-cpu"
                      type="text"
                      maxLength={100}
                      value={ownModelForm.cpu}
                      onChange={(e) => handleOwnModelFieldChange('cpu', e.target.value)}
                      placeholder="e.g. Intel Core i7-1365U"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    {ownModelErrors.cpu && (
                      <p className="text-[11px] text-rose-400">{ownModelErrors.cpu}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="own-ram"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Memory (RAM) <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="own-ram"
                      type="text"
                      maxLength={40}
                      value={ownModelForm.ram}
                      onChange={(e) => handleOwnModelFieldChange('ram', e.target.value)}
                      placeholder="e.g. 16 GB LPDDR5"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    {ownModelErrors.ram && (
                      <p className="text-[11px] text-rose-400">{ownModelErrors.ram}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="own-storage"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Storage <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="own-storage"
                      type="text"
                      maxLength={60}
                      value={ownModelForm.storage}
                      onChange={(e) => handleOwnModelFieldChange('storage', e.target.value)}
                      placeholder="e.g. 1 TB NVMe SSD"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    {ownModelErrors.storage && (
                      <p className="text-[11px] text-rose-400">{ownModelErrors.storage}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="own-os"
                      className="block text-xs font-medium text-slate-200"
                    >
                      Operating System <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="own-os"
                      type="text"
                      maxLength={60}
                      value={ownModelForm.os}
                      onChange={(e) => handleOwnModelFieldChange('os', e.target.value)}
                      placeholder="e.g. Windows 11 Pro"
                      className="w-full px-3 py-2 rounded-lg bg-slate-950/70 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                    {ownModelErrors.os && (
                      <p className="text-[11px] text-rose-400">{ownModelErrors.os}</p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label
                  htmlFor="review-laptop-select"
                  className="block text-xs font-medium text-slate-300"
                >
                  Select Laptop
                </label>
                <select
                  id="review-laptop-select"
                  value={selectedLaptop}
                  onChange={(e) => setSelectedLaptop(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-sky-400"
                >
                  {laptopOptions.map((l) => (
                    <option key={l.laptop_id} value={l.laptop_id}>
                      {l.brand} — {l.model.slice(0, 52)}
                    </option>
                  ))}
                </select>
                {selectedCatalogLaptop && (
                  <p className="text-[11px] text-slate-400 px-1 pt-0.5">
                    {selectedCatalogLaptop.cpu} · {selectedCatalogLaptop.ram} ·{' '}
                    {selectedCatalogLaptop.storage} · {selectedCatalogLaptop.os}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Review Headline
                </label>
                <input
                  type="text"
                  maxLength={150}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Great battery, crisp display"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Star Rating
                </label>
                <select
                  value={rating}
                  onChange={(e) => setRating(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200"
                >
                  {[5, 4, 3, 2, 1].map((r) => (
                    <option key={r} value={r}>
                      {r} Stars
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="review-content"
                className="block text-xs font-medium text-slate-300"
              >
                Customer Review <span className="text-rose-400">*</span>
              </label>
              <textarea
                id="review-content"
                rows={4}
                maxLength={3000}
                value={reviewText}
                onChange={(e) => {
                  setReviewText(e.target.value);
                  if (reviewFormErr) setReviewFormErr(null);
                }}
                placeholder="Write about battery life, performance, gaming capability, display quality, portability, or durability..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </div>

            {reviewFormErr && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
                {reviewFormErr}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={analyzing || !reviewText.trim()}
                onClick={handleAnalyzeOnly}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-100 text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {analyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                )}
                <span>Run Live DistilBERT Preview</span>
              </button>

              <button
                type="submit"
                disabled={submitting}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white text-xs font-medium transition-all disabled:opacity-50 whitespace-nowrap"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{submitting ? 'Publishing...' : 'Publish Review'}</span>
              </button>
            </div>

            {submitStatus && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{submitStatus}</span>
              </div>
            )}
          </form>

          {/* Live Preview Prediction Breakdown */}
          {liveAnalysis && !submittedAnalysis && (
            <div className="pt-4 border-t border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  Overall DistilBERT Preview
                </span>
                <SentimentTag
                  sentiment={liveAnalysis.overall.label}
                  confidence={liveAnalysis.overall.confidence}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono glass-subtle rounded-xl p-2.5">
                <div>
                  <span className="text-slate-400 block">Positive</span>
                  <span className="text-emerald-400 font-semibold">
                    {(liveAnalysis.overall.scores.Positive * 100).toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Neutral</span>
                  <span className="text-amber-300 font-semibold">
                    {(liveAnalysis.overall.scores.Neutral * 100).toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Negative</span>
                  <span className="text-rose-400 font-semibold">
                    {(liveAnalysis.overall.scores.Negative * 100).toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="divide-y divide-white/10">
                {ASPECTS.map((asp) => {
                  const res = liveAnalysis.aspects[asp];
                  return (
                    <div key={asp} className="py-2 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-200 font-medium">{asp}</span>
                        <SentimentTag
                          sentiment={res.label}
                          confidence={res.confidence}
                        />
                      </div>
                      {res.snippet && (
                        <p className="text-[11px] text-slate-400 italic truncate">
                          &ldquo;{res.snippet}&rdquo;
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Full Processed Submission Analysis Results Card */}
        {submittedAnalysis && (
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={
                      submittedAnalysis.isUserSubmitted
                        ? 'text-violet-300 font-medium'
                        : 'text-sky-300 font-medium'
                    }
                  >
                    {submittedAnalysis.isUserSubmitted
                      ? 'User-Submitted Model'
                      : 'Original Catalog Model'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-300">{submittedAnalysis.laptopBrand}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-amber-300">
                    {submittedAnalysis.rating}/5 Stars
                  </span>
                </div>
                <h3 className="font-display text-base font-semibold text-white">
                  {submittedAnalysis.laptopBrand} {submittedAnalysis.laptopModel}
                </h3>
                <p className="text-xs text-slate-400">
                  {submittedAnalysis.specs.cpu} · {submittedAnalysis.specs.ram} ·{' '}
                  {submittedAnalysis.specs.storage} · {submittedAnalysis.specs.os}
                </p>
              </div>
              <SentimentTag
                sentiment={submittedAnalysis.prediction.overall.label}
                confidence={submittedAnalysis.prediction.overall.confidence}
              />
            </div>

            <div className="pt-3 border-t border-white/10 space-y-1.5">
              <p className="text-xs font-medium text-slate-300">
                Original Customer Review — {submittedAnalysis.title}
              </p>
              <p className="text-sm text-slate-200 leading-relaxed">
                {submittedAnalysis.reviewText}
              </p>
            </div>

            <div className="pt-3 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white">Overall Review Analysis</span>
                <span className="font-mono text-slate-400">
                  {ASPECTS.filter((a) => submittedAnalysis.prediction.aspects[a].mentioned).length} of 6 aspects detected
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs font-mono glass-subtle rounded-xl p-2.5">
                <div>
                  <span className="text-slate-400 block">Positive</span>
                  <span className="text-emerald-400 font-semibold">
                    {(submittedAnalysis.prediction.overall.scores.Positive * 100).toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Neutral</span>
                  <span className="text-amber-300 font-semibold">
                    {(submittedAnalysis.prediction.overall.scores.Neutral * 100).toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Negative</span>
                  <span className="text-rose-400 font-semibold">
                    {(submittedAnalysis.prediction.overall.scores.Negative * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-white/10 space-y-2">
              <p className="text-xs font-semibold text-white">
                Detected ABSA Aspects & Sentiment Classifications
              </p>
              <div className="divide-y divide-white/10">
                {ASPECTS.map((asp) => {
                  const res = submittedAnalysis.prediction.aspects[asp];
                  return (
                    <div key={asp} className="py-2 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className={res.mentioned ? 'text-white font-medium' : 'text-slate-500'}>
                          {asp}
                        </span>
                        <SentimentTag sentiment={res.label} confidence={res.confidence} />
                      </div>
                      {res.snippet && (
                        <p className="text-[11px] text-slate-400 italic">
                          &ldquo;{res.snippet}&rdquo;
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right: Customer Review Explorer */}
      <div className="xl:col-span-7 space-y-4">
        <div className="glass-panel rounded-2xl p-5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => {
                  setSearchQ(e.target.value);
                  setPage(1);
                }}
                placeholder="Search customer reviews or laptop models..."
                className="w-full pl-10 pr-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="sm:col-span-3">
              <select
                value={sentimentFilter}
                onChange={(e) => {
                  setSentimentFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200"
              >
                <option value="All">All Sentiments</option>
                <option value="Positive">Positive</option>
                <option value="Neutral">Neutral</option>
                <option value="Negative">Negative</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <select
                value={aspectFilter}
                onChange={(e) => {
                  setAspectFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-slate-200"
              >
                <option value="All">All Aspects</option>
                {ASPECTS.map((a) => (
                  <option key={a} value={a}>
                    Mentions {a}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span>Rating:</span>
                <select
                  value={ratingFilter}
                  onChange={(e) => {
                    setRatingFilter(Number(e.target.value));
                    setPage(1);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-950/60 border border-white/10 text-slate-200"
                >
                  <option value={0}>Any</option>
                  {[5, 4, 3, 2, 1].map((r) => (
                    <option key={r} value={r}>
                      {r} Stars
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span>Source:</span>
                <select
                  value={sourceFilter}
                  onChange={(e) => {
                    setSourceFilter(e.target.value as 'all' | 'user_submitted' | 'catalog');
                    setPage(1);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-950/60 border border-white/10 text-slate-200"
                >
                  <option value="all">All Reviews</option>
                  <option value="user_submitted">User-Submitted Models Only</option>
                  <option value="catalog">Original Catalog Only</option>
                </select>
              </div>
            </div>
            <span className="font-mono">
              {(totalReviews + filteredCommunity.length).toLocaleString()} reviews
            </span>
          </div>
        </div>

        {deleteFeedback && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{deleteFeedback}</span>
            </div>
            <button
              type="button"
              onClick={() => setDeleteFeedback(null)}
              className="text-emerald-200/80 hover:text-white"
              aria-label="Dismiss message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Community Firestore Reviews (including Public User-Submitted Models) */}
        {(page === 1 || sourceFilter === 'user_submitted') &&
          filteredCommunity.map((cr) => {
            const linkedUserModel = userModelMap[cr.laptopId];
            const isUserSubmitted =
              cr.laptopSource === 'user_submitted' || Boolean(linkedUserModel);
            const isOwner = Boolean(user && cr.userId === user.uid);
            const mentionedAspects = ASPECTS.filter(
              (a) => cr.aspectSentiments?.[a]?.mentioned
            );
            return (
              <div key={cr.id} className="glass-panel rounded-2xl p-5 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={
                          isUserSubmitted
                            ? 'text-violet-300 font-medium'
                            : 'text-slate-400'
                        }
                      >
                        {isUserSubmitted ? 'User-Submitted Model' : 'Catalog Model'}
                      </span>
                      <span aria-hidden="true" className="text-slate-500">·</span>
                      {linkedUserModel && (
                        <>
                          <span className="text-slate-300 font-medium">
                            {linkedUserModel.brand}
                          </span>
                          <span aria-hidden="true" className="text-slate-500">·</span>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedLaptopId(cr.laptopId)}
                        className="text-sky-300 hover:underline truncate text-left font-medium"
                      >
                        {linkedUserModel
                          ? `${linkedUserModel.brand} ${linkedUserModel.modelName}`
                          : cr.laptopName}
                      </button>
                    </div>
                    {linkedUserModel && (
                      <p className="text-[11px] text-slate-400">
                        CPU: {linkedUserModel.cpu} · RAM: {linkedUserModel.ram} · Storage:{' '}
                        {linkedUserModel.storage} · OS: {linkedUserModel.os}
                      </p>
                    )}
                    <h3 className="font-display font-semibold text-white text-sm pt-0.5">
                      {cr.title}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <SentimentTag
                      sentiment={cr.overallSentiment}
                      confidence={cr.overallConfidence}
                    />
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setReviewToDelete(cr);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-medium transition-colors"
                        title="Delete your review"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-sm text-slate-300 leading-relaxed">
                  {cr.reviewText}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs text-slate-400">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span>{cr.authorName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSubmissionDate(cr.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-amber-300">{cr.rating}/5</span>
                  </span>
                  <div className="flex flex-wrap gap-3">
                    {mentionedAspects.length > 0 ? (
                      mentionedAspects.map((a) => (
                        <span key={a}>
                          {a}:{' '}
                          <strong
                            className={
                              cr.aspectSentiments[a].label === 'Positive'
                                ? 'text-emerald-400'
                                : cr.aspectSentiments[a].label === 'Negative'
                                ? 'text-rose-400'
                                : 'text-amber-300'
                            }
                          >
                            {cr.aspectSentiments[a].label}
                          </strong>
                        </span>
                      ))
                    ) : (
                      <span className="text-slate-500">
                        Overall ABSA: {cr.overallSentiment}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

        {sourceFilter === 'user_submitted' && filteredCommunity.length === 0 && (
          <div className="glass-panel rounded-2xl p-8 text-center text-xs text-slate-400">
            No user-submitted laptop model reviews yet. Click Add to Own Model to submit a laptop and publish your review.
          </div>
        )}

        {/* Dataset CSV Reviews */}
        {sourceFilter !== 'user_submitted' &&
          (loadingList ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="glass-panel rounded-2xl h-32 animate-pulse" />
              ))}
            </div>
          ) : (
            datasetReviews.map((rev) => (
              <div
                key={rev.review_id}
                className="glass-panel rounded-2xl p-5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedLaptopId(rev.laptop_id)}
                      className="text-xs text-sky-300 hover:underline truncate block text-left"
                    >
                      {rev.product_name}
                    </button>
                    <h3 className="font-display font-semibold text-white text-sm mt-0.5">
                      {rev.title}
                    </h3>
                  </div>
                  <SentimentTag
                    sentiment={rev.overall_sentiment}
                    confidence={rev.overall_confidence}
                  />
                </div>

                <p className="text-sm text-slate-300 leading-relaxed">{rev.review}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
                  <span className="font-mono text-amber-300 inline-flex items-center gap-1">
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                    {rev.rating}/5
                  </span>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
                    {ASPECTS.filter((a) => rev.aspects[a].mentioned).map((a) => (
                      <span key={a}>
                        {a}:{' '}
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
                </div>
              </div>
            ))
          ))}

        {sourceFilter !== 'user_submitted' && totalPages > 1 && (
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-200 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="font-mono text-xs text-slate-400">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-200 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>

    {reviewToDelete && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-review-dialog-title"
      >
        <div className="glass-panel rounded-2xl max-w-md w-full p-6 space-y-4 border border-rose-500/30">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-rose-500/15 text-rose-300">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3
                  id="delete-review-dialog-title"
                  className="font-display text-base font-semibold text-white"
                >
                  Confirm Review Deletion
                </h3>
                <p className="text-xs text-slate-400">
                  This action cannot be undone.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={deletingReview}
              onClick={() => {
                setReviewToDelete(null);
                setDeleteError(null);
              }}
              aria-label="Close confirmation dialog"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="glass-subtle rounded-xl p-3.5 space-y-1 text-xs">
            <p className="font-semibold text-white">{reviewToDelete.title}</p>
            <p className="text-slate-300">
              Laptop: {reviewToDelete.laptopName}
            </p>
            <p className="text-slate-400 line-clamp-2">
              {reviewToDelete.reviewText}
            </p>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">
            Deleting this review will permanently remove your review and its associated ABSA sentiment analysis results. Official catalog records and other users&apos; reviews remain unaffected.
          </p>

          {deleteError && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
              {deleteError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={deletingReview}
              onClick={() => {
                setReviewToDelete(null);
                setDeleteError(null);
              }}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-slate-200 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingReview}
              onClick={handleConfirmDeleteReview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white disabled:opacity-50"
            >
              {deletingReview ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>{deletingReview ? 'Deleting...' : 'Delete Review'}</span>
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

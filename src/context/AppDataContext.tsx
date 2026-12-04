import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { BOOTSTRAPPED_ADMIN_EMAIL, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { buildUserSubmittedLaptops } from '../lib/userLaptops';
import {
  FirestoreReview,
  LaptopOverride,
  LaptopSummary,
  ModerationEntry,
  UserLaptopModel,
} from '../types';
import { useAuth } from './AuthContext';

interface AppDataContextValue {
  compareIds: string[];
  toggleCompareId: (laptopId: string) => void;
  setCompareIds: React.Dispatch<React.SetStateAction<string[]>>;
  selectedLaptopId: string | null;
  setSelectedLaptopId: (id: string | null) => void;
  communityReviews: FirestoreReview[];
  userLaptopModels: UserLaptopModel[];
  userSubmittedLaptops: LaptopSummary[];
  userSubmittedLaptopMap: Record<string, LaptopSummary>;
  userSubmittedReviewsByModel: Record<string, FirestoreReview[]>;
  laptopOverrides: Record<string, LaptopOverride>;
  moderatedReviews: Record<string, ModerationEntry>;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

function getTimestampMillis(ts: unknown): number {
  if (!ts) return Date.now();
  if (typeof (ts as { toMillis?: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof (ts as { seconds?: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  if (ts instanceof Date) return ts.getTime();
  return 0;
}

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const { user, authReady } = useAuth();
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [selectedLaptopId, setSelectedLaptopId] = useState<string | null>(null);
  const [communityReviews, setCommunityReviews] = useState<FirestoreReview[]>([]);
  const [userLaptopModels, setUserLaptopModels] = useState<UserLaptopModel[]>([]);
  const [laptopOverrides, setLaptopOverrides] = useState<Record<string, LaptopOverride>>({});
  const [moderatedReviews, setModeratedReviews] = useState<Record<string, ModerationEntry>>({});

  const isBootAdmin =
    Boolean(user?.emailVerified && user?.email === BOOTSTRAPPED_ADMIN_EMAIL);

  useEffect(() => {
    if (!authReady) return;

    const reviewsPath = 'reviews';
    const reviewsQuery = isBootAdmin
      ? collection(db, reviewsPath)
      : query(collection(db, reviewsPath), where('status', '==', 'active'));

    const unsubReviews = onSnapshot(
      reviewsQuery,
      (snap) => {
        const list: FirestoreReview[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<FirestoreReview, 'id'>),
          }))
          .sort((a, b) => getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt));
        setCommunityReviews(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, reviewsPath)
    );

    const overridesPath = 'laptopOverrides';
    const overridesQuery = isBootAdmin
      ? collection(db, overridesPath)
      : query(collection(db, overridesPath), where('hidden', '==', false));

    const unsubOverrides = onSnapshot(
      overridesQuery,
      (snap) => {
        const map: Record<string, LaptopOverride> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as LaptopOverride;
        });
        setLaptopOverrides(map);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, overridesPath)
    );

    const modPath = 'moderatedReviews';
    const modQuery = isBootAdmin
      ? collection(db, modPath)
      : query(collection(db, modPath), where('isPublic', '==', true));

    const unsubMod = onSnapshot(
      modQuery,
      (snap) => {
        const map: Record<string, ModerationEntry> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as ModerationEntry;
        });
        setModeratedReviews(map);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, modPath)
    );

    const userModelsPath = 'userLaptopModels';
    const userModelsQuery = isBootAdmin
      ? collection(db, userModelsPath)
      : query(collection(db, userModelsPath), where('status', '==', 'active'));

    const unsubUserModels = onSnapshot(
      userModelsQuery,
      (snap) => {
        const list: UserLaptopModel[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<UserLaptopModel, 'id'>),
        }));
        setUserLaptopModels(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, userModelsPath)
    );

    return () => {
      unsubReviews();
      unsubOverrides();
      unsubMod();
      unsubUserModels();
    };
  }, [authReady, isBootAdmin]);

  const {
    laptops: userSubmittedLaptops,
    laptopMap: userSubmittedLaptopMap,
    reviewsByModelId: userSubmittedReviewsByModel,
  } = useMemo(
    () => buildUserSubmittedLaptops(userLaptopModels, communityReviews),
    [userLaptopModels, communityReviews]
  );

  const toggleCompareId = useCallback((laptopId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(laptopId)) {
        return prev.filter((id) => id !== laptopId);
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), laptopId];
      }
      return [...prev, laptopId];
    });
  }, []);

  const value = useMemo<AppDataContextValue>(
    () => ({
      compareIds,
      toggleCompareId,
      setCompareIds,
      selectedLaptopId,
      setSelectedLaptopId,
      communityReviews,
      userLaptopModels,
      userSubmittedLaptops,
      userSubmittedLaptopMap,
      userSubmittedReviewsByModel,
      laptopOverrides,
      moderatedReviews,
    }),
    [
      compareIds,
      toggleCompareId,
      selectedLaptopId,
      communityReviews,
      userLaptopModels,
      userSubmittedLaptops,
      userSubmittedLaptopMap,
      userSubmittedReviewsByModel,
      laptopOverrides,
      moderatedReviews,
    ]
  );

  return (
    <AppDataContext.Provider value={value}>
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData() {
  const ctx = useContext(AppDataContext);
  if (!ctx) throw new Error('useAppData must be used inside AppDataProvider');
  return ctx;
}

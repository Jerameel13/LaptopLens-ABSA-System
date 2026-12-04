import React, { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Cpu,
  Database,
  EyeOff,
  Laptop,
  MessageSquareText,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { SentimentTag } from '../components/SentimentTag';
import { useAppData } from '../context/AppDataContext';
import { useAuth } from '../context/AuthContext';
import { api, getCachedCatalogAll } from '../lib/api';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ABSAPredictionResult,
  LaptopSummary,
  ModelStatus,
  UserProfile,
} from '../types';

type AdminSubTab = 'monitor' | 'laptops' | 'reviews' | 'users' | 'dataset';

export function AdminPage() {
  const { user, isAdmin, setAuthModalOpen, getIdToken } = useAuth();
  const { communityReviews, laptopOverrides, moderatedReviews } = useAppData();

  const [subTab, setSubTab] = useState<AdminSubTab>('monitor');
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const [datasetInfo, setDatasetInfo] = useState<{
    dataset_path: string;
    exists: boolean;
    size_bytes: number;
    total_rows: number;
    unique_laptops: number;
    columns: string[];
  } | null>(null);
  const [catalogList, setCatalogList] = useState<LaptopSummary[]>(() => {
    const cached = getCachedCatalogAll();
    if (!cached) return [];
    return [...cached.items]
      .sort(
        (a, b) =>
          b.dataset_review_count - a.dataset_review_count || b.absa_score - a.absa_score
      )
      .slice(0, 100);
  });
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [adminUids, setAdminUids] = useState<Set<string>>(new Set());

  // Batch ABSA monitor state
  const [batchInput, setBatchInput] = useState(
    'Battery life lasts 9 hours and the display quality is crisp, while portability makes daily travel easy.\nStrong performance and smooth gaming capability with solid durability.'
  );
  const [batchResults, setBatchResults] = useState<ABSAPredictionResult[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);

  // Laptop add/edit form
  const [newLaptop, setNewLaptop] = useState({
    laptopId: '',
    productName: '',
    brand: 'ASUS',
    cpu: 'Intel Core i5 13th Gen',
    ram: '16 GB',
    storage: '512 GB SSD',
    os: 'Windows 11',
  });
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [reloadingDs, setReloadingDs] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    api.getModelStatus().then(setModelStatus).catch(() => undefined);
    api.getDatasetInfo().then(setDatasetInfo).catch(() => undefined);
    api
      .getCatalogAll()
      .then((res) =>
        setCatalogList(
          [...res.items]
            .sort(
              (a, b) =>
                b.dataset_review_count - a.dataset_review_count || b.absa_score - a.absa_score
            )
            .slice(0, 100)
        )
      )
      .catch(() => undefined);

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        setUsersList(snap.docs.map((d) => d.data() as UserProfile));
      },
      (err) => {
        // Promoted admins without list token claim may fallback safely
        console.warn('Users list listener note:', err.message);
      }
    );

    const unsubAdmins = onSnapshot(
      collection(db, 'admins'),
      (snap) => {
        setAdminUids(new Set(snap.docs.map((d) => d.id)));
      },
      () => undefined
    );

    return () => {
      unsubUsers();
      unsubAdmins();
    };
  }, [isAdmin]);

  if (!user) {
    return (
      <div className="glass-panel rounded-2xl p-10 max-w-xl mx-auto text-center space-y-4">
        <ShieldCheck className="w-10 h-10 text-violet-400 mx-auto" />
        <h2 className="font-display text-xl font-semibold text-white">
          Administrator Sign-In Required
        </h2>
        <p className="text-sm text-slate-300">
          Sign in with an authorized administrator Google account to manage laptop records, customer reviews, users, and dataset reloads.
        </p>
        <button
          type="button"
          onClick={() => setAuthModalOpen(true)}
          className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-sm font-medium"
        >
          Sign In as Administrator
        </button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="glass-panel rounded-2xl p-10 max-w-xl mx-auto text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-amber-400 mx-auto" />
        <h2 className="font-display text-xl font-semibold text-white">
          Administrator Access Restricted
        </h2>
        <p className="text-sm text-slate-300">
          Signed in as <strong className="text-white">{user.email}</strong>. This account does not have administrator privileges.
        </p>
      </div>
    );
  }

  const runBatchTest = async () => {
    const lines = batchInput
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 20);
    if (lines.length === 0) return;
    setBatchLoading(true);
    setActionErr(null);
    try {
      const res = await api.predictBatchABSA(
        lines.map((line) => ({ title: '', review: line }))
      );
      setBatchResults(res.results);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Batch analysis failed');
    } finally {
      setBatchLoading(false);
    }
  };

  const handleSaveLaptopOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionMsg(null);
    setActionErr(null);
    const id =
      newLaptop.laptopId.trim().replace(/[^a-zA-Z0-9_-]/g, '-') ||
      newLaptop.productName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);
    if (!id || !newLaptop.productName.trim()) return;

    const path = `laptopOverrides/${id}`;
    try {
      const existing = laptopOverrides[id];
      const payload = {
        laptopId: id,
        productName: newLaptop.productName.trim().slice(0, 250),
        brand: newLaptop.brand.trim().slice(0, 60),
        cpu: newLaptop.cpu.trim().slice(0, 100),
        ram: newLaptop.ram.trim().slice(0, 40),
        storage: newLaptop.storage.trim().slice(0, 60),
        os: newLaptop.os.trim().slice(0, 60),
        hidden: existing?.hidden ?? false,
        updatedBy: user.uid,
        createdAt: existing?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'laptopOverrides', id), payload);
      setActionMsg(`Saved laptop record "${payload.productName}" to Firestore.`);
      setNewLaptop({
        laptopId: '',
        productName: '',
        brand: 'ASUS',
        cpu: 'Intel Core i5 13th Gen',
        ram: '16 GB',
        storage: '512 GB SSD',
        os: 'Windows 11',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const toggleLaptopHidden = async (lap: LaptopSummary) => {
    const ov = laptopOverrides[lap.laptop_id];
    const nextHidden = !(ov?.hidden ?? false);
    const path = `laptopOverrides/${lap.laptop_id}`;
    try {
      await setDoc(doc(db, 'laptopOverrides', lap.laptop_id), {
        laptopId: lap.laptop_id,
        productName: (ov?.productName || lap.product_name).slice(0, 250),
        brand: (ov?.brand || lap.brand).slice(0, 60),
        cpu: (ov?.cpu || lap.cpu).slice(0, 100),
        ram: (ov?.ram || lap.ram).slice(0, 40),
        storage: (ov?.storage || lap.storage).slice(0, 60),
        os: (ov?.os || lap.os).slice(0, 60),
        hidden: nextHidden,
        updatedBy: user.uid,
        createdAt: ov?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setActionMsg(
        nextHidden
          ? `Hidden "${lap.model}" from public catalog.`
          : `Restored "${lap.model}" to public catalog.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const updateReviewStatus = async (
    reviewId: string,
    status: 'active' | 'flagged' | 'removed'
  ) => {
    const path = `reviews/${reviewId}`;
    try {
      await updateDoc(doc(db, 'reviews', reviewId), {
        status,
        updatedAt: serverTimestamp(),
      });
      setActionMsg(`Updated review ${reviewId} status to ${status}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const deleteReview = async (reviewId: string) => {
    const path = `reviews/${reviewId}`;
    try {
      await deleteDoc(doc(db, 'reviews', reviewId));
      setActionMsg(`Deleted review ${reviewId}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const toggleUserAdmin = async (u: UserProfile) => {
    if (u.uid === user.uid) return;
    const isCurrentlyAdmin = u.role === 'admin' || adminUids.has(u.uid);
    try {
      if (isCurrentlyAdmin) {
        await deleteDoc(doc(db, 'admins', u.uid));
        await updateDoc(doc(db, 'users', u.uid), {
          role: 'user',
          updatedAt: serverTimestamp(),
        });
        setActionMsg(`Revoked admin role from ${u.displayName}.`);
      } else {
        await setDoc(doc(db, 'admins', u.uid), {
          uid: u.uid,
          grantedBy: user.uid,
          createdAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'users', u.uid), {
          role: 'admin',
          updatedAt: serverTimestamp(),
        });
        setActionMsg(`Granted admin role to ${u.displayName}.`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${u.uid}`);
    }
  };

  const handleReloadDataset = async () => {
    setReloadingDs(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication token unavailable');
      const res = await api.reloadDataset(token);
      setActionMsg(
        `Reloaded dataset: ${res.total_rows.toLocaleString()} reviews across ${res.unique_laptops} laptops.`
      );
      api.getDatasetInfo().then(setDatasetInfo).catch(() => undefined);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Reload failed');
    } finally {
      setReloadingDs(false);
    }
  };

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReloadingDs(true);
    setActionMsg(null);
    setActionErr(null);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication token unavailable');
      const res = await api.uploadDataset(file, token);
      setActionMsg(
        `Uploaded and analyzed CSV: ${res.total_rows.toLocaleString()} reviews across ${res.unique_laptops} laptops.`
      );
      api.getDatasetInfo().then(setDatasetInfo).catch(() => undefined);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'CSV upload failed');
    } finally {
      setReloadingDs(false);
    }
  };

  const tabs: Array<{ id: AdminSubTab; label: string; icon: typeof Cpu }> = [
    { id: 'monitor', label: 'ABSA Monitor', icon: Cpu },
    { id: 'laptops', label: 'Laptop Records', icon: Laptop },
    { id: 'reviews', label: 'Review Moderation', icon: MessageSquareText },
    { id: 'users', label: 'Users & Roles', icon: Users },
    { id: 'dataset', label: 'Dataset Management', icon: Database },
  ];

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        <span className="text-xs text-slate-400 px-2">
          Admin: <strong className="text-violet-300">{user.email}</strong>
        </span>
      </div>

      {actionMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
          {actionErr}
        </div>
      )}

      {subTab === 'monitor' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-white">
              DistilBERT Model Telemetry
            </h3>
            {modelStatus ? (
              <div className="divide-y divide-white/10 text-xs">
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-slate-400">Model Repository</span>
                  <span className="font-mono text-sky-300">{modelStatus.repo}</span>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-slate-400">Architecture</span>
                  <span className="font-mono text-slate-200">
                    {modelStatus.architecture}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-slate-400">Runtime Device</span>
                  <span className="font-mono text-slate-200 uppercase">
                    {modelStatus.device} · {modelStatus.loaded ? 'Loaded' : 'Pending'}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-slate-400">Validation Accuracy</span>
                  <span className="font-mono text-emerald-400 font-semibold">
                    {(modelStatus.metrics.accuracy * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-slate-400">Macro F1 / Precision / Recall</span>
                  <span className="font-mono text-violet-300">
                    {(modelStatus.metrics.macro_f1 * 100).toFixed(1)}% /{' '}
                    {(modelStatus.metrics.macro_precision * 100).toFixed(1)}% /{' '}
                    {(modelStatus.metrics.macro_recall * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">Loading model metadata...</p>
            )}
          </div>

          <div className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Batch ABSA Inference Tester
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Enter multiple reviews (one per line) to run batched PyTorch DistilBERT inference
              </p>
            </div>
            <textarea
              rows={4}
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white font-mono focus:outline-none focus:border-sky-400"
            />
            <button
              type="button"
              disabled={batchLoading}
              onClick={runBatchTest}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50"
            >
              {batchLoading ? 'Running Batch Inference...' : 'Run Batch ABSA'}
            </button>

            {batchResults.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-white/10">
                {batchResults.map((res, idx) => (
                  <div key={idx} className="glass-subtle rounded-xl p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-200 truncate">{res.text}</span>
                      <SentimentTag
                        sentiment={res.overall.label}
                        confidence={res.overall.confidence}
                      />
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] text-slate-400">
                      {Object.entries(res.aspects)
                        .filter(([, v]) => v.mentioned)
                        .map(([k, v]) => (
                          <span key={k}>
                            {k}: <strong className="text-slate-200">{v.label}</strong>
                          </span>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'laptops' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveLaptopOverride}
            className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-3.5"
          >
            <h3 className="font-display text-base font-semibold text-white">
              Add or Override Laptop Record
            </h3>
            <input
              type="text"
              required
              placeholder="Full Product Name"
              value={newLaptop.productName}
              onChange={(e) =>
                setNewLaptop((p) => ({ ...p, productName: e.target.value }))
              }
              className="w-full px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder="Brand (e.g. ASUS)"
                value={newLaptop.brand}
                onChange={(e) => setNewLaptop((p) => ({ ...p, brand: e.target.value }))}
                className="px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white"
              />
              <input
                type="text"
                required
                placeholder="CPU"
                value={newLaptop.cpu}
                onChange={(e) => setNewLaptop((p) => ({ ...p, cpu: e.target.value }))}
                className="px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white"
              />
              <input
                type="text"
                required
                placeholder="RAM (e.g. 16 GB)"
                value={newLaptop.ram}
                onChange={(e) => setNewLaptop((p) => ({ ...p, ram: e.target.value }))}
                className="px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white"
              />
              <input
                type="text"
                required
                placeholder="Storage (e.g. 512 GB SSD)"
                value={newLaptop.storage}
                onChange={(e) =>
                  setNewLaptop((p) => ({ ...p, storage: e.target.value }))
                }
                className="px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white"
              />
            </div>
            <input
              type="text"
              required
              placeholder="OS"
              value={newLaptop.os}
              onChange={(e) => setNewLaptop((p) => ({ ...p, os: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-950/60 border border-white/10 text-xs text-white"
            />
            <button
              type="submit"
              className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
            >
              <Plus className="w-4 h-4" />
              <span>Save Laptop Record</span>
            </button>
          </form>

          <div className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-3">
            <h3 className="font-display text-base font-semibold text-white">
              Catalog Visibility & Overrides ({catalogList.length} dataset models)
            </h3>
            <div className="divide-y divide-white/10 max-h-[480px] overflow-y-auto pr-1">
              {catalogList.map((lap) => {
                const isHidden = Boolean(laptopOverrides[lap.laptop_id]?.hidden);
                return (
                  <div
                    key={lap.laptop_id}
                    className="py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p
                        className={`font-medium truncate ${
                          isHidden ? 'text-slate-500 line-through' : 'text-white'
                        }`}
                      >
                        {lap.model}
                      </p>
                      <p className="text-slate-400">
                        {lap.brand} · {lap.dataset_review_count} reviews · ABSA {lap.absa_score}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleLaptopHidden(lap)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 ${
                        isHidden
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300'
                      }`}
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>{isHidden ? 'Restore' : 'Hide'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {subTab === 'reviews' && (
        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-white">
              Community Review Moderation ({communityReviews.length})
            </h3>
            <span className="text-xs text-slate-400 font-mono">
              {Object.keys(moderatedReviews).length} dataset flags
            </span>
          </div>

          {communityReviews.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">
              No user-submitted reviews in Firestore yet. Submit a review in the Customer Reviews tab to moderate it here.
            </p>
          ) : (
            <div className="divide-y divide-white/10">
              {communityReviews.map((rev) => (
                <div
                  key={rev.id}
                  className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{rev.title}</span>
                      <span className="text-slate-400">by {rev.authorName}</span>
                      <span className="font-mono text-violet-300">
                        [{rev.status}]
                      </span>
                    </div>
                    <p className="text-slate-300 line-clamp-2">{rev.reviewText}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateReviewStatus(rev.id, 'active')}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => updateReviewStatus(rev.id, 'flagged')}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-300"
                    >
                      Flag
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        rev.userId === user.uid
                          ? deleteReview(rev.id)
                          : updateReviewStatus(rev.id, 'removed')
                      }
                      className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300"
                      aria-label="Remove review"
                      title={rev.userId === user.uid ? 'Delete review' : 'Remove from public view'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'users' && (
        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-white">
            Registered Users ({usersList.length})
          </h3>
          {usersList.length === 0 ? (
            <p className="text-sm text-slate-400">
              No registered user profiles loaded yet.
            </p>
          ) : (
            <div className="divide-y divide-white/10">
              {usersList.map((u) => {
                const isAdm = u.role === 'admin' || adminUids.has(u.uid);
                return (
                  <div
                    key={u.uid}
                    className="py-3 flex items-center justify-between gap-4 text-xs"
                  >
                    <div>
                      <p className="font-medium text-white">{u.displayName}</p>
                      <p className="font-mono text-slate-400">
                        {u.uid} · role: {isAdm ? 'admin' : 'user'}
                      </p>
                    </div>
                    {u.uid !== user.uid && (
                      <button
                        type="button"
                        onClick={() => toggleUserAdmin(u)}
                        className={`px-3 py-1.5 rounded-lg font-medium ${
                          isAdm
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-indigo-600/30 text-indigo-200'
                        }`}
                      >
                        {isAdm ? 'Revoke Admin' : 'Promote to Admin'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'dataset' && (
        <div className="glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Dataset Management (`preprocessed_laptops_dataset.csv`)
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Inspect active CSV schema, reload cached records, or upload an updated dataset CSV
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={reloadingDs}
                onClick={handleReloadDataset}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reloadingDs ? 'animate-spin' : ''}`} />
                <span>Reload Dataset</span>
              </button>
              <label className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload CSV</span>
                <input
                  type="file"
                  accept=".csv"
                  onChange={handleUploadCsv}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {datasetInfo && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-slate-400">Active Rows</p>
                <p className="font-mono text-xl font-bold text-white mt-1">
                  {datasetInfo.total_rows.toLocaleString()}
                </p>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-slate-400">Unique Laptops</p>
                <p className="font-mono text-xl font-bold text-sky-300 mt-1">
                  {datasetInfo.unique_laptops}
                </p>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <p className="text-slate-400">CSV Size</p>
                <p className="font-mono text-xl font-bold text-violet-300 mt-1">
                  {(datasetInfo.size_bytes / (1024 * 1024)).toFixed(2)} MB
                </p>
              </div>
            </div>
          )}

          {datasetInfo && (
            <div className="text-xs text-slate-300 space-y-1">
              <p className="font-medium text-slate-200">Detected Dataset Columns:</p>
              <p className="font-mono text-slate-400">
                {datasetInfo.columns.join(' · ')}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

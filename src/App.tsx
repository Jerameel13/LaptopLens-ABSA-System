import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NavTab, Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AppDataProvider, useAppData } from './context/AppDataContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { api } from './lib/api';
import { DashboardPage } from './pages/DashboardPage';

const loadCatalogPage = () =>
  import('./pages/CatalogPage').then((m) => ({ default: m.CatalogPage }));
const loadRecommendationsPage = () =>
  import('./pages/RecommendationsPage').then((m) => ({ default: m.RecommendationsPage }));
const loadComparePage = () =>
  import('./pages/ComparePage').then((m) => ({ default: m.ComparePage }));
const loadReviewsPage = () =>
  import('./pages/ReviewsPage').then((m) => ({ default: m.ReviewsPage }));
const loadAdminPage = () =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }));
const loadLaptopDetailModal = () =>
  import('./components/LaptopDetailModal').then((m) => ({ default: m.LaptopDetailModal }));
const loadAuthModal = () =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }));

const CatalogPage = lazy(loadCatalogPage);
const RecommendationsPage = lazy(loadRecommendationsPage);
const ComparePage = lazy(loadComparePage);
const ReviewsPage = lazy(loadReviewsPage);
const AdminPage = lazy(loadAdminPage);
const LaptopDetailModal = lazy(loadLaptopDetailModal);
const AuthModal = lazy(loadAuthModal);

const PAGE_PREFETCHERS: Partial<Record<NavTab, () => Promise<unknown>>> = {
  catalog: loadCatalogPage,
  recommendations: loadRecommendationsPage,
  compare: loadComparePage,
  reviews: loadReviewsPage,
  admin: loadAdminPage,
};

function PageSkeleton() {
  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-2xl p-5 h-24 animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="glass-panel rounded-2xl p-5 h-56 animate-pulse" />
        ))}
      </div>
    </div>
  );
}

function Shell() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const { selectedLaptopId } = useAppData();
  const { authModalOpen } = useAuth();

  const handlePrefetchTab = useCallback((tab: NavTab) => {
    const loader = PAGE_PREFETCHERS[tab];
    if (loader) {
      void loader();
    }
    if (tab === 'catalog' || tab === 'compare' || tab === 'recommendations' || tab === 'reviews') {
      void api.getCatalogAll().catch(() => undefined);
    }
  }, []);

  // Warm lazy route chunks & shared catalog cache quietly after initial paint
  useEffect(() => {
    const warm = () => {
      void loadCatalogPage();
      void loadRecommendationsPage();
      void loadComparePage();
      void loadReviewsPage();
      void api.getCatalogAll().catch(() => undefined);
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const id = (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
          cancelIdleCallback: (id: number) => void;
        }
      ).requestIdleCallback(warm, { timeout: 2200 });
      return () => {
        (
          window as Window & { cancelIdleCallback: (id: number) => void }
        ).cancelIdleCallback(id);
      };
    }
    const timer = setTimeout(warm, 1400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="min-h-screen aurora-canvas flex text-slate-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onPrefetchTab={handlePrefetchTab}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeTab={activeTab}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && <DashboardPage onNavigate={setActiveTab} />}
          {activeTab !== 'dashboard' && (
            <Suspense fallback={<PageSkeleton />}>
              {activeTab === 'catalog' && <CatalogPage />}
              {activeTab === 'recommendations' && <RecommendationsPage />}
              {activeTab === 'compare' && <ComparePage />}
              {activeTab === 'reviews' && <ReviewsPage />}
              {activeTab === 'admin' && <AdminPage />}
            </Suspense>
          )}
        </main>
      </div>

      {selectedLaptopId !== null && (
        <Suspense fallback={null}>
          <LaptopDetailModal />
        </Suspense>
      )}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppDataProvider>
          <Shell />
        </AppDataProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

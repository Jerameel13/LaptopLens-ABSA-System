import { LogIn, Menu, User as UserIcon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { NavTab } from './Sidebar';

const TAB_TITLES: Record<NavTab, string> = {
  dashboard: 'ABSA Analytics Dashboard',
  catalog: 'Laptop Catalog & Sentiment Explorer',
  recommendations: 'Preference-Weighted Recommendations',
  compare: 'Side-by-Side Laptop Comparison',
  reviews: 'Customer Review Management & Live ABSA',
  admin: 'Admin Operations & Dataset Console',
};

export function TopBar({
  activeTab,
  onOpenMobileMenu,
}: {
  activeTab: NavTab;
  onOpenMobileMenu: () => void;
}) {
  const { user, profile, isAdmin, setAuthModalOpen } = useAuth();

  return (
    <header className="sticky top-0 z-30 glass-panel border-t-0 border-x-0 px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="min-w-0">
          <h1 className="font-display text-base sm:text-lg font-semibold text-white truncate">
            {TAB_TITLES[activeTab]}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {user ? (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            {profile?.photoURL || user.photoURL ? (
              <img
                src={profile?.photoURL || user.photoURL || ''}
                alt={profile?.displayName || 'User avatar'}
                referrerPolicy="no-referrer"
                className="w-6 h-6 rounded-full object-cover"
              />
            ) : (
              <UserIcon className="w-4 h-4 text-sky-400" />
            )}
            <span className="max-w-[140px] truncate">
              {profile?.displayName || user.displayName || 'Account'}
            </span>
            {isAdmin && (
              <span className="text-xs text-violet-300 font-medium">· Admin</span>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white text-sm font-medium transition-all shadow-md shadow-indigo-950/50 whitespace-nowrap shrink-0"
          >
            <LogIn className="w-4 h-4 shrink-0" />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}

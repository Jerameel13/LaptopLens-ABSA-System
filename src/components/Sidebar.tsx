import {
  BarChart3,
  GitCompareArrows,
  Laptop,
  MessageSquareText,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAppData } from '../context/AppDataContext';
import { useAuth } from '../context/AuthContext';

export type NavTab =
  | 'dashboard'
  | 'catalog'
  | 'recommendations'
  | 'compare'
  | 'reviews'
  | 'admin';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: typeof BarChart3;
  adminOnly?: boolean;
}> = [
  { id: 'dashboard', label: 'ABSA Dashboard', icon: BarChart3 },
  { id: 'catalog', label: 'Laptop Catalog', icon: Laptop },
  { id: 'recommendations', label: 'Recommendations', icon: SlidersHorizontal },
  { id: 'compare', label: 'Compare Laptops', icon: GitCompareArrows },
  { id: 'reviews', label: 'Customer Reviews', icon: MessageSquareText },
  { id: 'admin', label: 'Admin Console', icon: ShieldCheck },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  onPrefetchTab,
  mobileOpen,
  onCloseMobile,
}: {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onPrefetchTab?: (tab: NavTab) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const { compareIds } = useAppData();
  const { isAdmin } = useAuth();

  const content = (
    <div className="h-full flex flex-col justify-between p-5">
      <div className="space-y-8">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-950/50 shrink-0">
              <Laptop className="w-5 h-5 text-white" />
            </div>
            <span className="font-display font-bold text-lg tracking-tight text-white truncate">
              LaptopLens
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation"
            className="lg:hidden p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="space-y-1.5" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => onPrefetchTab?.(item.id)}
                onFocus={() => onPrefetchTab?.(item.id)}
                onClick={() => {
                  onSelectTab(item.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 whitespace-nowrap ${
                  active
                    ? 'bg-gradient-to-r from-sky-500/20 via-indigo-500/20 to-violet-500/20 text-white border border-indigo-400/30 shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-sky-400' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'compare' && compareIds.length > 0 && (
                  <span className="font-mono text-xs text-sky-300">
                    {compareIds.length}/4
                  </span>
                )}
                {item.id === 'admin' && isAdmin && (
                  <span className="text-[11px] font-medium text-violet-300">
                    Admin
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-5 border-t border-white/10 space-y-3">
        <div className="text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-300">DistilBERT ABSA Engine</p>
          <p className="text-slate-400">6-Aspect Review Intelligence</p>
        </div>
        {compareIds.length >= 2 && (
          <button
            type="button"
            onClick={() => {
              onSelectTab('compare');
              onCloseMobile();
            }}
            className="w-full py-2 px-3 rounded-xl bg-indigo-600/80 hover:bg-indigo-500 text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            Compare {compareIds.length} Selected
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 glass-panel border-y-0 border-l-0 min-h-screen sticky top-0 h-screen">
        {content}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] glass-panel h-full">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}

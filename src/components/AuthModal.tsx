import React, { useEffect, useState } from 'react';
import { LogOut, ShieldCheck, UserCheck, X } from 'lucide-react';
import { DEFAULT_WEIGHTS, useAuth } from '../context/AuthContext';
import { ASPECTS, AspectWeights } from '../types';

export function AuthModal() {
  const {
    user,
    profile,
    isAdmin,
    needsRegistration,
    authModalOpen,
    setAuthModalOpen,
    signInWithGoogle,
    completeRegistration,
    updateProfilePreferences,
    signOut,
    authError,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [weights, setWeights] = useState<AspectWeights>(DEFAULT_WEIGHTS);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName);
      setWeights(profile.preferredWeights || DEFAULT_WEIGHTS);
    } else if (user) {
      setDisplayName(user.displayName || 'LaptopLens User');
      setWeights(DEFAULT_WEIGHTS);
    }
    setStatusMsg(null);
  }, [profile, user, authModalOpen]);

  if (!authModalOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      if (needsRegistration) {
        await completeRegistration(displayName, weights);
      } else {
        await updateProfilePreferences(displayName, weights);
        setStatusMsg('Profile and aspect preferences saved.');
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-md">
      <div className="glass-panel rounded-2xl max-w-lg w-full p-6 sm:p-7 space-y-6 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-white">
              {!user
                ? 'Sign In or Register'
                : needsRegistration
                ? 'Complete Profile Registration'
                : 'Account Profile & Preferences'}
            </h2>
            <p className="text-sm text-slate-300 mt-1">
              {!user
                ? 'Authenticate with Google to submit verified reviews and sync your recommendation priorities.'
                : needsRegistration
                ? 'Confirm your display name and default 6-aspect priorities to create your Firestore profile.'
                : 'Manage your display name, role status, and saved aspect weights.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            aria-label="Close modal"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!user ? (
          <div className="space-y-4">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await signInWithGoogle();
                } finally {
                  setBusy(false);
                }
              }}
              className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white font-medium text-sm transition-all shadow-lg shadow-indigo-950/50 disabled:opacity-60"
            >
              {busy ? 'Opening Google Sign-In...' : 'Continue with Google'}
            </button>
            {authError && (
              <p className="text-xs text-rose-400">{authError}</p>
            )}
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-5">
            <div className="flex items-center justify-between gap-3 py-3 px-4 rounded-xl bg-white/5 border border-white/10 text-sm">
              <div className="min-w-0">
                <p className="text-white font-medium truncate">{user.email}</p>
                <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                  {isAdmin ? (
                    <span className="inline-flex items-center gap-1 text-violet-300">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Administrator
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-sky-300">
                      <UserCheck className="w-3.5 h-3.5" />
                      Verified Reviewer
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  setAuthModalOpen(false);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-xs font-medium transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                Display Name
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-white/15 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="space-y-3">
              <p className="text-xs font-medium text-slate-300">
                Saved Aspect Recommendation Priorities
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ASPECTS.map((asp) => (
                  <div key={asp} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">{asp}</span>
                      <span className="font-mono text-sky-300">{weights[asp]}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={weights[asp]}
                      onChange={(e) =>
                        setWeights((prev) => ({
                          ...prev,
                          [asp]: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-indigo-500"
                    />
                  </div>
                ))}
              </div>
            </div>

            {statusMsg && (
              <p className="text-xs text-emerald-400">{statusMsg}</p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 text-white text-sm font-medium transition-all disabled:opacity-60"
              >
                {busy
                  ? 'Saving...'
                  : needsRegistration
                  ? 'Complete Registration'
                  : 'Save Profile'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

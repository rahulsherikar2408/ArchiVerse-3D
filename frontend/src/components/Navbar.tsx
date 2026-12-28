import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Box, LayoutDashboard, Upload, LogOut, User, Menu, X } from 'lucide-react';
import { UserButton } from '@clerk/react';
import { IS_CLERK_CONFIGURED, useAppAuth } from '../contexts/AuthContext';

export const Navbar: React.FC = () => {
  const { isSignedIn, authMode, user, signOutApp } = useAppAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const isLanding = location.pathname === '/';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/70 bg-[#06090e]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link to="/" className="flex items-center gap-2.5 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-amber-400/35 bg-gradient-to-br from-amber-400/20 to-blue-500/15 text-amber-300 transition group-hover:border-amber-300/60">
            <Box className="h-5 w-5" />
          </div>
          <div className="leading-tight">
            <span className="font-display text-lg font-semibold tracking-tight text-slate-50">
              ArchiVerse <span className="text-amber-400">3D</span>
            </span>
            <p className="hidden text-[10px] uppercase tracking-[0.2em] text-slate-400 sm:block">
              Blueprint → Reality
            </p>
          </div>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {isLanding ? (
            <>
              <a href="#how-it-works" className="rounded-md px-3 py-2 text-sm text-slate-300 transition hover:text-white">
                How It Works
              </a>
              <a href="#features" className="rounded-md px-3 py-2 text-sm text-slate-300 transition hover:text-white">
                Features
              </a>
              <a href="#walkthrough" className="rounded-md px-3 py-2 text-sm text-slate-300 transition hover:text-white">
                Walkthrough
              </a>
              <a href="#faq" className="rounded-md px-3 py-2 text-sm text-slate-300 transition hover:text-white">
                FAQ
              </a>
            </>
          ) : (
            <>
              <Link
                to="/dashboard"
                className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-sm transition ${
                  location.pathname === '/dashboard' ? 'bg-slate-800/80 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <LayoutDashboard className="h-4 w-4" />
                Dashboard
              </Link>
              <Link
                to="/upload"
                className={`flex items-center gap-1.5 rounded-md px-3 py-2 text-sm transition ${
                  location.pathname === '/upload' ? 'bg-slate-800/80 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Upload className="h-4 w-4" />
                Upload Blueprint
              </Link>
            </>
          )}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          {authMode === 'dev' && (
            <span
              title="CLERK_SECRET_KEY / VITE_CLERK_PUBLISHABLE_KEY not set. Running in explicit local development mode."
              className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 font-mono text-[10px] font-medium uppercase tracking-wider text-amber-300"
            >
              Dev Mode
            </span>
          )}

          {isSignedIn ? (
            <div className="flex items-center gap-2.5">
              {isLanding && (
                <Link
                  to="/dashboard"
                  className="rounded-lg bg-amber-400 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
                >
                  Open Studio
                </Link>
              )}
              {IS_CLERK_CONFIGURED ? (
                <UserButton />
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-slate-700/70 bg-slate-900/80 px-2.5 py-1.5">
                  <User className="h-3.5 w-3.5 text-amber-300" />
                  <span className="max-w-[140px] truncate text-xs text-slate-200">{user?.name}</span>
                  <button
                    onClick={async () => {
                      await signOutApp();
                      navigate('/');
                    }}
                    className="ml-1 text-slate-400 transition hover:text-rose-300"
                    title="Sign out"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link to="/auth" className="rounded-lg px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:text-white">
                Sign In
              </Link>
              <Link
                to="/dashboard"
                className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
              >
                Start Exploring
              </Link>
            </div>
          )}
        </div>

        <button
          onClick={() => setMobileOpen((v) => !v)}
          className="rounded-md p-2 text-slate-300 hover:bg-slate-800 md:hidden"
          aria-label="Toggle menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-slate-800 bg-[#080c13] px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1.5">
            <Link to="/dashboard" onClick={() => setMobileOpen(false)} className="rounded-md px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">
              Dashboard
            </Link>
            <Link to="/upload" onClick={() => setMobileOpen(false)} className="rounded-md px-3 py-2 text-sm text-slate-200 hover:bg-slate-800">
              Upload Blueprint
            </Link>
            {!isSignedIn && (
              <Link to="/auth" onClick={() => setMobileOpen(false)} className="rounded-md bg-amber-400 px-3 py-2 text-center text-sm font-semibold text-slate-950">
                Sign In
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
};

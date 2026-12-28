import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SignIn, SignUp } from '@clerk/react';
import { ShieldAlert, ArrowRight, Box } from 'lucide-react';
import { DEV_AUTH_ENABLED, IS_CLERK_CONFIGURED, useAppAuth } from '../contexts/AuthContext';

export const AuthPage: React.FC = () => {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [devName, setDevName] = useState('Local Dev Architect');
  const { signInDev } = useAppAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string })?.from || '/dashboard';

  if (IS_CLERK_CONFIGURED) {
    return (
      <div className="blueprint-grid flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center px-4 py-12">
        <div className="mb-6 flex gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-1">
          <button
            onClick={() => setMode('sign-in')}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${
              mode === 'sign-in' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            onClick={() => setMode('sign-up')}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${
              mode === 'sign-up' ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
        </div>
        {mode === 'sign-in' ? (
          <SignIn routing="hash" fallbackRedirectUrl={from} />
        ) : (
          <SignUp routing="hash" fallbackRedirectUrl={from} />
        )}
      </div>
    );
  }

  return (
    <div className="blueprint-grid flex min-h-[calc(100vh-4rem)] items-center justify-center px-4 py-12">
      <div className="surface-card w-full max-w-md rounded-2xl p-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/15 text-amber-300">
            <Box className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-white">ArchiVerse 3D Studio</h1>
            <p className="text-xs text-slate-400">Authentication Configuration Notice</p>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-amber-400/30 bg-amber-400/8 p-4 text-sm text-amber-100">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div>
              <p className="font-semibold text-amber-200">Clerk Keys Not Configured</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-100/80">
                Set <code className="rounded bg-slate-950 px-1.5 py-0.5">VITE_CLERK_PUBLISHABLE_KEY</code> and{' '}
                <code className="rounded bg-slate-950 px-1.5 py-0.5">CLERK_SECRET_KEY</code> for production Clerk &amp; Google sign-in.
              </p>
            </div>
          </div>
        </div>

        {DEV_AUTH_ENABLED ? (
          <form
            className="mt-6 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              signInDev(devName);
              navigate(from, { replace: true });
            }}
          >
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Development Profile Name</label>
              <input
                value={devName}
                onChange={(e) => setDevName(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
            >
              Continue in Local Dev Mode
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        ) : (
          <p className="mt-6 text-sm text-slate-400">
            Development bypass is disabled. Please configure Clerk credentials in your environment.
          </p>
        )}
      </div>
    </div>
  );
};

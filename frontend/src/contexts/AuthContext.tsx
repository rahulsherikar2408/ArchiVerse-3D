import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ClerkProvider, useAuth as useClerkAuth, useUser as useClerkUser } from '@clerk/react';
import { configureApiAuth } from '../services/api';

const publishableKey = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '').trim();
export const IS_CLERK_CONFIGURED = Boolean(publishableKey && !publishableKey.includes('your_clerk'));
export const DEV_AUTH_ENABLED =
  !IS_CLERK_CONFIGURED && String(import.meta.env.VITE_DEV_AUTH_MODE || 'true').toLowerCase() === 'true';

export interface AppUser {
  id: string;
  name: string;
  email: string;
  imageUrl?: string;
}

interface AuthContextValue {
  isLoaded: boolean;
  isSignedIn: boolean;
  authMode: 'clerk' | 'dev' | 'unconfigured';
  user: AppUser | null;
  signInDev: (name?: string) => void;
  signOutApp: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  isLoaded: false,
  isSignedIn: false,
  authMode: 'unconfigured',
  user: null,
  signInDev: () => {},
  signOutApp: async () => {},
});

function ClerkAuthBridge({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn, getToken, signOut } = useClerkAuth();
  const { user } = useClerkUser();

  useEffect(() => {
    configureApiAuth(async () => {
      if (!isSignedIn) return null;
      return getToken();
    }, null);
  }, [isSignedIn, getToken]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      authMode: 'clerk',
      user: user
        ? {
            id: user.id,
            name: user.fullName || user.username || 'Architect',
            email: user.primaryEmailAddress?.emailAddress || '',
            imageUrl: user.imageUrl,
          }
        : null,
      signInDev: () => {},
      signOutApp: async () => {
        await signOut();
      },
    }),
    [isLoaded, isSignedIn, user, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

const DEV_STORAGE_KEY = 'archiverse_dev_session';

function DevAuthProvider({ children }: { children: React.ReactNode }) {
  const [devUser, setDevUser] = useState<AppUser | null>(() => {
    if (!DEV_AUTH_ENABLED) return null;
    try {
      const saved = localStorage.getItem(DEV_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return {
      id: 'dev_architect_local',
      name: 'Local Dev Architect',
      email: 'dev@archiverse3d.local',
    };
  });

  useEffect(() => {
    if (devUser) {
      configureApiAuth(async () => null, { id: devUser.id, name: devUser.name });
    } else {
      configureApiAuth(async () => null, null);
    }
  }, [devUser]);

  const value = useMemo<AuthContextValue>(
    () => ({
      isLoaded: true,
      isSignedIn: Boolean(devUser),
      authMode: DEV_AUTH_ENABLED ? 'dev' : 'unconfigured',
      user: devUser,
      signInDev: (name = 'Local Dev Architect') => {
        const u: AppUser = {
          id: 'dev_architect_local',
          name: name.trim() || 'Local Dev Architect',
          email: 'dev@archiverse3d.local',
        };
        localStorage.setItem(DEV_STORAGE_KEY, JSON.stringify(u));
        setDevUser(u);
      },
      signOutApp: async () => {
        localStorage.removeItem(DEV_STORAGE_KEY);
        setDevUser(null);
      },
    }),
    [devUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function AppAuthProvider({ children }: { children: React.ReactNode }) {
  if (IS_CLERK_CONFIGURED) {
    return (
      <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/">
        <ClerkAuthBridge>{children}</ClerkAuthBridge>
      </ClerkProvider>
    );
  }
  return <DevAuthProvider>{children}</DevAuthProvider>;
}

export function useAppAuth() {
  return useContext(AuthContext);
}

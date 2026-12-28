import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppAuthProvider } from './contexts/AuthContext';
import { Navbar } from './components/Navbar';
import { ProtectedRoute } from './components/ProtectedRoute';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { UploadPage } from './pages/UploadPage';
import { ProcessingPage } from './pages/ProcessingPage';

// Code-split heavy 3D viewer & Rapier physics walkthrough routes
const ModelPreviewPage = lazy(() =>
  import('./pages/ModelPreviewPage').then((m) => ({ default: m.ModelPreviewPage }))
);
const WalkthroughPage = lazy(() =>
  import('./pages/WalkthroughPage').then((m) => ({ default: m.WalkthroughPage }))
);

function RouteLoader() {
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center bg-[#06090e]">
      <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
      <p className="mt-3 font-mono text-xs uppercase tracking-widest text-slate-400">Loading 3D Studio...</p>
    </div>
  );
}

function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#06090e] text-slate-100">
      <Navbar />
      <main>{children}</main>
    </div>
  );
}

export default function App() {
  return (
    <AppAuthProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoader />}>
          <Routes>
            <Route path="/" element={<AppLayout><LandingPage /></AppLayout>} />
            <Route path="/auth" element={<AppLayout><AuthPage /></AppLayout>} />
            <Route
              path="/dashboard"
              element={
                <AppLayout>
                  <ProtectedRoute><DashboardPage /></ProtectedRoute>
                </AppLayout>
              }
            />
            <Route
              path="/upload"
              element={
                <AppLayout>
                  <ProtectedRoute><UploadPage /></ProtectedRoute>
                </AppLayout>
              }
            />
            <Route
              path="/projects/:projectId/processing"
              element={
                <AppLayout>
                  <ProtectedRoute><ProcessingPage /></ProtectedRoute>
                </AppLayout>
              }
            />
            <Route
              path="/projects/:projectId/preview"
              element={
                <AppLayout>
                  <ProtectedRoute><ModelPreviewPage /></ProtectedRoute>
                </AppLayout>
              }
            />
            {/* Full-screen dedicated walkthrough interface — NO dashboard navbar chrome */}
            <Route
              path="/projects/:projectId/walkthrough"
              element={<ProtectedRoute><WalkthroughPage /></ProtectedRoute>}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AppAuthProvider>
  );
}

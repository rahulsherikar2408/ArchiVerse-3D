import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Compass,
  Eye,
  EyeOff,
  Gamepad2,
  Layers,
  Loader2,
  RotateCcw,
  Ruler,
  ShieldCheck,
} from 'lucide-react';
import { archiverseApi, resolveAssetUrl } from '../services/api';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { GlbPreviewScene } from '../three/scenes/GlbPreviewScene';
import type { WalkthroughPayload } from '../types/archiverse';

export const ModelPreviewPage: React.FC = () => {
  const { projectId = '' } = useParams();
  const [payload, setPayload] = useState<WalkthroughPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [cameraMode, setCameraMode] = useState<'perspective' | 'orthographic'>('perspective');
  const [showRoof, setShowRoof] = useState(false);
  const [showCeiling, setShowCeiling] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [glbPct, setGlbPct] = useState(0);
  const [glbState, setGlbState] = useState<{ loading: boolean; error: string | null }>({ loading: true, error: null });

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoading(true);
        const data = await archiverseApi.getWalkthrough(projectId);
        if (mounted) setPayload(data);
      } catch (err) {
        if (mounted) {
          setError((err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message || 'Unable to load 3D model preview.');
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [projectId]);

  if (loading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-400" />
        <h2 className="mt-4 font-display text-2xl font-bold text-white">Model Preview Unavailable</h2>
        <p className="mt-2 text-sm text-slate-400">{error || 'Reconstruction is not complete yet.'}</p>
        <Link to="/dashboard" className="mt-6 inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950">
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </Link>
      </div>
    );
  }

  const s = payload.reconstruction.structuralJSON;
  const warnings = payload.reconstruction.validationWarnings || s.warnings || [];
  const glbUrl = resolveAssetUrl(payload.model?.proxyUrl || payload.model?.secureUrl);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Top Bar */}
      <div className="mb-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-amber-300">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Projects
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">{payload.project.projectName}</h1>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                s.scale.verified
                  ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-400/35 bg-amber-400/10 text-amber-300'
              }`}
            >
              {s.scale.verified ? 'Calibrated Scale' : 'Estimated Scale'}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
              {s.metadata.geminiUsed ? 'Gemini + CV' : 'CV-Only'}
            </span>
          </div>
        </div>
        <Link
          to={`/projects/${projectId}/walkthrough`}
          className="brass-glow inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
        >
          <Gamepad2 className="h-4 w-4" />
          Enter Virtual Walkthrough
        </Link>
      </div>

      {/* Main Split View */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 3D GLB Canvas */}
        <div className="relative overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0b111b] lg:col-span-8">
          <div className="h-[520px] sm:h-[620px]">
            <ErrorBoundary label="GLB 3D Viewer">
              {glbUrl ? (
                <GlbPreviewScene
                  glbUrl={glbUrl}
                  structural={s}
                  cameraMode={cameraMode}
                  showRoof={showRoof}
                  showCeiling={showCeiling}
                  resetSignal={resetSignal}
                  onLoadProgress={setGlbPct}
                  onLoadStateChange={setGlbState}
                />
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-slate-400">
                  No GLB asset attached to this project.
                </div>
              )}
            </ErrorBoundary>
          </div>

          {/* Loading Progress Overlay */}
          {glbUrl && glbState.loading && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#080d16]/75 backdrop-blur-sm">
              <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
              <p className="mt-3 font-mono text-xs text-slate-200">Loading generated GLB 2.0 model... {glbPct}%</p>
              <div className="mt-2 h-1.5 w-48 overflow-hidden rounded-full bg-slate-800">
                <div className="h-full bg-amber-400 transition-all" style={{ width: `${glbPct}%` }} />
              </div>
            </div>
          )}

          {glbState.error && (
            <div className="absolute inset-x-4 top-4 rounded-xl border border-rose-500/40 bg-rose-950/90 px-4 py-3 text-sm text-rose-200">
              {glbState.error}
            </div>
          )}

          {/* Floating Viewport Controls */}
          <div className="glass-panel absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setCameraMode('perspective')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  cameraMode === 'perspective' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                Perspective
              </button>
              <button
                onClick={() => setCameraMode('orthographic')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  cameraMode === 'orthographic' ? 'bg-amber-400 text-slate-950' : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Top Plan
              </button>
              <button
                onClick={() => setShowRoof((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200 hover:border-amber-400/40"
              >
                {showRoof ? <Eye className="h-3.5 w-3.5 text-amber-300" /> : <EyeOff className="h-3.5 w-3.5 text-slate-400" />}
                Roof
              </button>
              <button
                onClick={() => setShowCeiling((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200 hover:border-amber-400/40"
              >
                {showCeiling ? <Eye className="h-3.5 w-3.5 text-amber-300" /> : <EyeOff className="h-3.5 w-3.5 text-slate-400" />}
                Ceiling
              </button>
            </div>
            <button
              onClick={() => setResetSignal((n) => n + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200 hover:border-amber-400/40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset View
            </button>
          </div>
        </div>

        {/* Architectural Specs Sidebar */}
        <div className="space-y-4 lg:col-span-4">
          {/* Dimensions Card */}
          <div className="surface-card rounded-2xl p-5">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <Ruler className="h-4 w-4 text-amber-400" />
              House Dimensions
            </h2>
            <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <p className="font-display text-lg font-bold text-white">{s.bounds.width.toFixed(1)}m</p>
                <p className="text-[11px] text-slate-400">Width</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <p className="font-display text-lg font-bold text-white">{s.bounds.length.toFixed(1)}m</p>
                <p className="text-[11px] text-slate-400">Length</p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <p className="font-display text-lg font-bold text-white">{(s.floors?.[0]?.wallHeight || 2.8).toFixed(1)}m</p>
                <p className="text-[11px] text-slate-400">Wall Ht</p>
              </div>
            </div>
            <div className="mt-3 space-y-1.5 text-xs text-slate-400">
              <div className="flex justify-between">
                <span>Scale Source</span>
                <span className="font-mono text-slate-200">{s.scale.source}</span>
              </div>
              <div className="flex justify-between">
                <span>Walls / Doors / Windows</span>
                <span className="font-mono text-slate-200">
                  {s.walls.length} / {s.doors.length} / {s.windows.length}
                </span>
              </div>
              {payload.model && (
                <div className="flex justify-between">
                  <span>GLB Asset ({payload.model.storageProvider})</span>
                  <span className="font-mono text-slate-200">
                    {(payload.model.fileSize / 1024).toFixed(1)} KB • {payload.model.modelMetadata?.triangleCount || 0} tris
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Detected Rooms */}
          <div className="surface-card rounded-2xl p-5">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <Box className="h-4 w-4 text-blue-400" />
              Detected Rooms ({s.rooms.length})
            </h2>
            <div className="mt-3 max-h-52 space-y-2 overflow-y-auto pr-1">
              {s.rooms.length === 0 ? (
                <p className="text-xs text-slate-500">No enclosed room regions were detected.</p>
              ) : (
                s.rooms.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">{r.name}</p>
                      <p className="font-mono text-[11px] text-slate-400">
                        {r.width.toFixed(1)}m × {r.length.toFixed(1)}m • {r.dimensionSource === 'explicit_annotation' ? 'Measured' : 'Est.'}
                      </p>
                    </div>
                    <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-amber-300">
                      {r.area.toFixed(1)} m²
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Reconstruction Warnings */}
          <div className="surface-card rounded-2xl p-5">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              {warnings.some((w) => w.severity === 'error' || w.severity === 'warning') ? (
                <AlertTriangle className="h-4 w-4 text-amber-400" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              )}
              Reconstruction Notes ({warnings.length})
            </h2>
            <div className="mt-3 max-h-48 space-y-2 overflow-y-auto pr-1">
              {warnings.length === 0 ? (
                <p className="text-xs text-emerald-300">All geometric integrity checks passed cleanly.</p>
              ) : (
                warnings.map((w, idx) => (
                  <div
                    key={`${w.code}_${idx}`}
                    className={`rounded-xl border p-3 text-xs leading-relaxed ${
                      w.severity === 'error'
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                        : w.severity === 'warning'
                          ? 'border-amber-400/25 bg-amber-400/8 text-amber-100'
                          : 'border-blue-400/25 bg-blue-500/8 text-blue-100'
                    }`}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-wider opacity-80">{w.code}</p>
                    <p className="mt-0.5">{w.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

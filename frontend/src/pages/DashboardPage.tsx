import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  Box,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FolderPlus,
  Loader2,
  Play,
  Search,
  Trash2,
  AlertTriangle,
  X,
} from 'lucide-react';
import { archiverseApi, resolveAssetUrl } from '../services/api';
import { useAppAuth } from '../contexts/AuthContext';
import type { Project, ProjectStatus } from '../types/archiverse';

const STATUS_META: Record<ProjectStatus, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'border-slate-600/60 bg-slate-800/70 text-slate-300' },
  uploaded: { label: 'Blueprint Ready', cls: 'border-blue-400/40 bg-blue-500/10 text-blue-300' },
  queued: { label: 'Queued', cls: 'border-amber-400/40 bg-amber-400/10 text-amber-300' },
  processing: { label: 'Reconstructing', cls: 'border-amber-400/50 bg-amber-400/15 text-amber-200 animate-pulse' },
  completed: { label: '3D Ready', cls: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300' },
  failed: { label: 'Failed', cls: 'border-rose-400/40 bg-rose-500/10 text-rose-300' },
};

export const DashboardPage: React.FC = () => {
  const { user } = useAppAuth();
  const navigate = useNavigate();

  const [projects, setProjects] = useState<Project[]>([]);
  const [summary, setSummary] = useState({ totalProjects: 0, completedReconstructions: 0, processingProjects: 0, failedProjects: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sort, setSort] = useState('newest');

  const [renaming, setRenaming] = useState<Project | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    try {
      setError(null);
      const data = await archiverseApi.listProjects({ search, status: statusFilter, sort });
      setProjects(data.projects);
      setSummary(data.summary);
    } catch (err) {
      setError((err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message || 'Unable to load projects. Ensure the backend API and MongoDB are running.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, sort]);

  useEffect(() => {
    const t = window.setTimeout(loadProjects, 180);
    return () => window.clearTimeout(t);
  }, [loadProjects]);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renaming || !renameVal.trim()) return;
    try {
      setBusyId(renaming._id);
      await archiverseApi.updateProject(renaming._id, { projectName: renameVal.trim() });
      setRenaming(null);
      await loadProjects();
    } catch {
      setError('Failed to rename project.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleting) return;
    try {
      setBusyId(deleting._id);
      await archiverseApi.deleteProject(deleting._id);
      setDeleting(null);
      await loadProjects();
    } catch {
      setError('Failed to delete project.');
    } finally {
      setBusyId(null);
    }
  };

  const openProjectTarget = (p: Project) => {
    if (p.status === 'completed') navigate(`/projects/${p._id}/preview`);
    else if (p.status === 'processing' || p.status === 'queued' || p.status === 'failed') navigate(`/projects/${p._id}/processing`);
    else navigate(`/upload?projectId=${p._id}`);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-400">Architectural Workspace</p>
          <h1 className="mt-1 font-display text-3xl font-bold text-white">
            Welcome back, {user?.name?.split(' ')[0] || 'Architect'}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage blueprint reconstructions, inspect structural geometry, and launch interactive walkthroughs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a
            href="/samples/sample_house_floorplan.pdf"
            download="sample_house_floorplan.pdf"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm font-medium text-slate-100 transition hover:border-amber-400/50 hover:text-amber-200"
          >
            <Download className="h-4 w-4 text-amber-300" />
            Sample PDF
          </a>
          <Link
            to="/upload"
            className="brass-glow inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
          >
            <FolderPlus className="h-4 w-4" />
            Create New Project
          </Link>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="surface-card flex items-center justify-between rounded-2xl p-5">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-400">Total Projects</p>
            <p className="mt-1.5 font-display text-3xl font-bold text-white">{summary.totalProjects}</p>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-500/15 text-blue-300">
            <Box className="h-5 w-5" />
          </div>
        </div>
        <div className="surface-card flex items-center justify-between rounded-2xl p-5">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-400">Completed Reconstructions</p>
            <p className="mt-1.5 font-display text-3xl font-bold text-emerald-300">{summary.completedReconstructions}</p>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>
        <div className="surface-card flex items-center justify-between rounded-2xl p-5">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-400">Processing Projects</p>
            <p className="mt-1.5 font-display text-3xl font-bold text-amber-300">{summary.processingProjects}</p>
          </div>
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
            <Activity className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Search / Filter / Sort Bar */}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects by name or description..."
            className="w-full rounded-xl border border-slate-700/80 bg-[#0d131f] py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400/70"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-700/80 bg-[#0d131f] px-3.5 py-2.5 text-sm text-slate-200 outline-none focus:border-amber-400/70"
        >
          <option value="all">All Statuses</option>
          <option value="completed">3D Ready</option>
          <option value="processing">Processing</option>
          <option value="queued">Queued</option>
          <option value="uploaded">Blueprint Uploaded</option>
          <option value="failed">Failed</option>
        </select>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="rounded-xl border border-slate-700/80 bg-[#0d131f] px-3.5 py-2.5 text-sm text-slate-200 outline-none focus:border-amber-400/70"
        >
          <option value="newest">Newest First</option>
          <option value="oldest">Oldest First</option>
          <option value="name_asc">Name A → Z</option>
          <option value="name_desc">Name Z → A</option>
          <option value="updated">Recently Updated</option>
        </select>
      </div>

      {error && (
        <div className="mt-6 flex items-center gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Projects Grid */}
      {loading ? (
        <div className="flex min-h-[260px] items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
        </div>
      ) : projects.length === 0 ? (
        <div className="surface-card mt-8 flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-700 bg-slate-900 text-slate-400">
            <Box className="h-7 w-7" />
          </div>
          <h3 className="mt-4 font-display text-xl font-semibold text-white">No house projects yet</h3>
          <p className="mt-2 max-w-md text-sm text-slate-400">
            Upload your first 2D architectural floor plan (PDF, JPG, or PNG) to reconstruct a dimensionally aware 3D residence and explore it interactively.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <a
              href="/samples/sample_house_floorplan.pdf"
              download="sample_house_floorplan.pdf"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:border-amber-400/50 hover:text-amber-200"
            >
              <Download className="h-4 w-4 text-amber-300" />
              Download Sample PDF
            </a>
            <Link
              to="/upload"
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-300"
            >
              <FolderPlus className="h-4 w-4" />
              Upload Your First Blueprint
            </Link>
          </div>
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => {
            const meta = STATUS_META[p.status] || STATUS_META.draft;
            const thumb = resolveAssetUrl(p.previewThumbnailUrl || p.blueprintThumbnailUrl);
            return (
              <article key={p._id} className="surface-card group flex flex-col overflow-hidden rounded-2xl transition">
                <div
                  onClick={() => openProjectTarget(p)}
                  className="relative h-44 cursor-pointer overflow-hidden border-b border-slate-800/80 bg-[#070b12]"
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={`${p.projectName} preview`}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="blueprint-grid flex h-full w-full flex-col items-center justify-center gap-2 text-slate-500">
                      <Box className="h-9 w-9 text-slate-600" />
                      <span className="font-mono text-[11px] uppercase tracking-wider">No preview yet</span>
                    </div>
                  )}
                  <span className={`absolute left-3 top-3 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${meta.cls}`}>
                    {meta.label}
                  </span>
                  {p.stats?.scaleVerified && p.status === 'completed' && (
                    <span className="absolute right-3 top-3 rounded-full border border-blue-400/40 bg-slate-950/80 px-2 py-0.5 font-mono text-[10px] text-blue-300">
                      Calibrated
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <h3 className="truncate font-display text-lg font-semibold text-white">{p.projectName}</h3>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                    <Clock className="h-3.5 w-3.5" />
                    {new Date(p.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
                    {p.stats?.areaSqM ? ` • ${p.stats.areaSqM} m² • ${p.stats.roomsCount} rooms` : ''}
                  </p>

                  <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-4">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => openProjectTarget(p)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-amber-400 hover:text-slate-950"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Open
                      </button>
                      {p.status === 'completed' && (
                        <Link
                          to={`/projects/${p._id}/walkthrough`}
                          className="rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/20"
                        >
                          Walkthrough
                        </Link>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => {
                          setRenaming(p);
                          setRenameVal(p.projectName);
                        }}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                        title="Rename project"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setDeleting(p)}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
                        title="Delete project"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Rename Modal */}
      {renaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleRenameSubmit} className="surface-card w-full max-w-md rounded-2xl p-6">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-white">Rename Project</h3>
              <button type="button" onClick={() => setRenaming(null)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              autoFocus
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              className="mt-4 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setRenaming(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === renaming._id}
                className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-60"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="surface-card w-full max-w-md rounded-2xl p-6">
            <h3 className="font-display text-lg font-semibold text-white">Delete Project?</h3>
            <p className="mt-2 text-sm text-slate-400">
              Permanently delete <strong className="text-slate-100">{deleting.projectName}</strong>, its blueprint asset, structural reconstruction, and generated GLB model?
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button onClick={() => setDeleting(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300">
                Cancel
              </button>
              <button
                onClick={handleDeleteConfirm}
                disabled={busyId === deleting._id}
                className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-400 disabled:opacity-60"
              >
                {busyId === deleting._id ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

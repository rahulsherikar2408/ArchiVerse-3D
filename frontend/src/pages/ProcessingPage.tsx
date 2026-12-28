import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  Loader2,
  RefreshCw,
  Terminal,
  XCircle,
} from 'lucide-react';
import { archiverseApi, connectReconstructionSSE } from '../services/api';
import type { JobLogEntry, ProcessingJob } from '../types/archiverse';

const PIPELINE_STAGES = [
  { key: 'uploading_blueprint', label: 'Uploading blueprint' },
  { key: 'preprocessing_blueprint', label: 'Preprocessing blueprint' },
  { key: 'detecting_walls', label: 'Detecting walls and boundaries' },
  { key: 'identifying_rooms', label: 'Identifying rooms' },
  { key: 'detecting_doors_windows', label: 'Detecting doors and windows' },
  { key: 'extracting_dimensions', label: 'Extracting architectural dimensions' },
  { key: 'generating_structural_representation', label: 'Generating structural representation' },
  { key: 'constructing_3d_geometry', label: 'Constructing 3D geometry' },
  { key: 'applying_materials', label: 'Applying materials' },
  { key: 'validating_generated_model', label: 'Validating generated model' },
];

export const ProcessingPage: React.FC = () => {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();

  const [job, setJob] = useState<ProcessingJob | null>(null);
  const [projectStatus, setProjectStatus] = useState<string>('queued');
  const [queueMode, setQueueMode] = useState<string>('');
  const [logs, setLogs] = useState<JobLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await archiverseApi.getReconstructionStatus(projectId);
      setProjectStatus(data.projectStatus);
      setQueueMode(data.queueMode);
      if (data.job) {
        setJob(data.job);
        setLogs(data.job.processingLogs || []);
        if (data.job.errorMessage) setError(data.job.errorMessage);
      }
    } catch {
      // handled silently on poll ticks
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    fetchStatus();

    const disconnect = connectReconstructionSSE(projectId, {
      onSnapshot: (snap) => {
        setProjectStatus(snap.projectStatus);
        if (snap.job) {
          setJob(snap.job);
          setLogs(snap.job.processingLogs || []);
          setError(snap.job.errorMessage || null);
        }
      },
      onProgress: (evt) => {
        const status = String(evt.jobStatus || 'active');
        const stage = String(evt.currentStage || '');
        const pct = Number(evt.progress ?? 0);
        const log = evt.log as JobLogEntry | undefined;
        setJob((prev) => ({
          ...(prev || {
            _id: String(evt.jobId || ''),
            projectId,
            processingLogs: [],
          }),
          jobStatus: status as ProcessingJob['jobStatus'],
          currentStage: stage,
          progress: pct,
          errorMessage: (evt.errorMessage as string) || null,
        }));
        if (status === 'completed') setProjectStatus('completed');
        if (status === 'failed') {
          setProjectStatus('failed');
          setError(String(evt.errorMessage || 'Reconstruction failed.'));
        }
        if (log) {
          setLogs((prev) => [...prev, log]);
        }
      },
    });

    // Authoritative fallback poll every 3s in case proxy buffers SSE
    const poll = window.setInterval(fetchStatus, 3000);
    return () => {
      disconnect();
      window.clearInterval(poll);
    };
  }, [projectId, fetchStatus]);

  const handleRetry = async () => {
    try {
      setRetrying(true);
      setError(null);
      setLogs([]);
      await archiverseApi.retryReconstruction(projectId);
      await fetchStatus();
    } catch (err) {
      setError((err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message || 'Retry failed.');
    } finally {
      setRetrying(false);
    }
  };

  const progress = projectStatus === 'completed' ? 100 : job?.progress ?? 0;
  const activeStageKey = job?.currentStage || 'uploading_blueprint';
  const activeIdx =
    projectStatus === 'completed'
      ? PIPELINE_STAGES.length
      : Math.max(0, PIPELINE_STAGES.findIndex((s) => s.key === activeStageKey));

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-400">
            Live Reconstruction Telemetry {queueMode ? `• ${queueMode}` : ''}
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold text-white">
            {projectStatus === 'completed'
              ? '3D House Ready to Explore'
              : projectStatus === 'failed'
                ? 'Reconstruction Halted'
                : 'Reconstructing Your Blueprint'}
          </h1>
        </div>
        <div className="flex gap-2.5">
          {projectStatus === 'completed' && (
            <>
              <Link
                to={`/projects/${projectId}/preview`}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:border-amber-400/50"
              >
                Inspect 3D Model
              </Link>
              <button
                onClick={() => navigate(`/projects/${projectId}/walkthrough`)}
                className="brass-glow inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-300"
              >
                Enter Walkthrough
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          )}
          {projectStatus === 'failed' && (
            <button
              onClick={handleRetry}
              disabled={retrying}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
              Retry Reconstruction
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar Card */}
      <div className="surface-card mt-8 rounded-2xl p-6">
        <div className="mb-3 flex items-center justify-between text-sm">
          <span className="font-medium text-slate-200">
            {projectStatus === 'completed'
              ? 'All 10 stages completed & GLB verified'
              : projectStatus === 'failed'
                ? 'Pipeline encountered an error'
                : PIPELINE_STAGES[activeIdx]?.label || 'Processing...'}
          </span>
          <span className="font-mono text-lg font-bold text-amber-300">{progress}%</span>
        </div>
        <div className="h-3 overflow-hidden rounded-full bg-slate-800/90">
          <div
            className={`h-full transition-all duration-500 ${
              projectStatus === 'failed'
                ? 'bg-rose-500'
                : projectStatus === 'completed'
                  ? 'bg-emerald-400'
                  : 'bg-gradient-to-r from-amber-500 via-amber-400 to-blue-400'
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>

        {error && (
          <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <p className="font-semibold">Error Details</p>
              <p className="mt-1 text-xs leading-relaxed text-rose-100/90">{error}</p>
            </div>
          </div>
        )}
      </div>

      {/* Stages Checklist + Real-Time Log Console */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="surface-card rounded-2xl p-6 lg:col-span-5">
          <h2 className="font-display text-base font-semibold text-white">Processing Stages</h2>
          <ol className="mt-4 space-y-2.5">
            {PIPELINE_STAGES.map((stage, i) => {
              const done = projectStatus === 'completed' || i < activeIdx;
              const current = projectStatus !== 'completed' && i === activeIdx && projectStatus !== 'failed';
              const failed = projectStatus === 'failed' && i === activeIdx;
              return (
                <li
                  key={stage.key}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                    current ? 'bg-amber-400/10 text-amber-200' : done ? 'text-emerald-300' : failed ? 'bg-rose-500/10 text-rose-300' : 'text-slate-500'
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  ) : current ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
                  ) : failed ? (
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-slate-600" />
                  )}
                  <span className="font-medium">{stage.label}</span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="surface-card flex flex-col rounded-2xl p-6 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-white">
              <Terminal className="h-4 w-4 text-blue-400" />
              Engine Logs
            </h2>
            <span className="font-mono text-[11px] text-slate-500">{logs.length} event(s)</span>
          </div>
          <div className="mt-4 h-[370px] overflow-y-auto rounded-xl border border-slate-800 bg-[#05080d] p-4 font-mono text-xs leading-relaxed">
            {logs.length === 0 ? (
              <p className="text-slate-500">Waiting for real-time worker stream...</p>
            ) : (
              logs.map((entry, idx) => (
                <div key={idx} className="mb-2 border-b border-slate-900/80 pb-2 last:border-0">
                  <span className="mr-2 text-slate-600">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className={`mr-2 uppercase ${
                      entry.level === 'error' ? 'text-rose-400' : entry.level === 'warning' ? 'text-amber-400' : 'text-blue-400'
                    }`}
                  >
                    [{entry.stage}]
                  </span>
                  <span className="text-slate-200">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

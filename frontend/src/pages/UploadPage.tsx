import React, { useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Download, FileText, Info, Loader2, XCircle } from 'lucide-react';
import { BlueprintDropzone } from '../components/BlueprintDropzone';
import { archiverseApi } from '../services/api';

export const UploadPage: React.FC = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const existingProjectId = params.get('projectId') || '';

  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  const [referenceWidth, setReferenceWidth] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select a PDF, JPG, JPEG, or PNG blueprint file.');
      return;
    }
    if (!existingProjectId && projectName.trim().length < 2) {
      setError('Please enter a project name (at least 2 characters).');
      return;
    }

    setError(null);
    setSuccessMsg(null);
    setUploading(true);
    setProgress(0);
    abortRef.current = new AbortController();

    try {
      const form = new FormData();
      form.append('blueprint', file);
      if (existingProjectId) form.append('projectId', existingProjectId);
      else form.append('projectName', projectName.trim());
      if (description.trim()) form.append('description', description.trim());
      if (referenceWidth.trim()) form.append('referenceWidthMeters', referenceWidth.trim());

      const uploaded = await archiverseApi.uploadBlueprint(form, {
        onProgress: setProgress,
        signal: abortRef.current.signal,
      });

      const pid = uploaded.project._id;
      setSuccessMsg(`Blueprint stored via ${uploaded.storageProvider}. Launching AI reconstruction...`);

      // Kick off real background reconstruction job
      await archiverseApi.startReconstruction(pid);
      navigate(`/projects/${pid}/processing`);
    } catch (err) {
      setSuccessMsg(null);
      const e2 = err as { name?: string; code?: string; response?: { data?: { error?: { message?: string } } }; message?: string };
      if (e2.name === 'CanceledError' || e2.code === 'ERR_CANCELED') {
        setError('Upload canceled.');
      } else {
        setError(e2.response?.data?.error?.message || e2.message || 'Upload failed.');
      }
      setUploading(false);
    } finally {
      abortRef.current = null;
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <div>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-400">New Reconstruction</p>
        <h1 className="mt-1 font-display text-3xl font-bold text-white">Upload House Blueprint</h1>
        <p className="mt-2 text-sm text-slate-400">
          Provide a high-contrast 2D architectural floor plan. We validate the file signature, upload it securely, and start the automated OpenCV + Gemini Vision reconstruction pipeline.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="surface-card mt-8 space-y-6 rounded-2xl p-6 sm:p-8">
        {!existingProjectId && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Project Name *</label>
              <input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                disabled={uploading}
                placeholder="e.g. Modern Courtyard Residence"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Known Overall Width (meters, optional)
              </label>
              <input
                type="number"
                step="0.1"
                min="2.5"
                max="80"
                value={referenceWidth}
                onChange={(e) => setReferenceWidth(e.target.value)}
                disabled={uploading}
                placeholder="e.g. 12.0"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400"
              />
            </div>
          </div>
        )}

        {!existingProjectId && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">Description (optional)</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={uploading}
              placeholder="Single-story 2BHK residential floor plan with kitchen and living room..."
              className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400"
            />
          </div>
        )}

        <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-400/25 bg-amber-400/8 px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <div className="text-xs leading-relaxed">
              <p className="font-semibold text-amber-200">Need a blueprint to test?</p>
              <p className="text-slate-300">
                Download <span className="font-mono text-slate-100">sample_house_floorplan.pdf</span> (12.0 m × 10.0 m, 5 rooms, 5 doors, 8 windows) and upload it below.
              </p>
            </div>
          </div>
          <a
            href="/samples/sample_house_floorplan.pdf"
            download="sample_house_floorplan.pdf"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/15 px-3.5 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400 hover:text-slate-950"
          >
            <Download className="h-3.5 w-3.5" />
            Download Sample PDF
          </a>
        </div>

        <BlueprintDropzone file={file} onFileSelect={setFile} disabled={uploading} />

        <div className="flex items-start gap-2.5 rounded-xl border border-blue-400/20 bg-blue-500/8 px-4 py-3 text-xs leading-relaxed text-blue-100/90">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
          <span>
            If your blueprint lacks printed dimensions (or <code className="rounded bg-slate-950 px-1">GEMINI_API_KEY</code> is not set), supply the known exterior house width above to calibrate scale cleanly. Otherwise ArchiVerse marks dimensions transparently as <strong>estimated</strong>.
          </span>
        </div>

        {uploading && (
          <div className="rounded-xl border border-slate-700 bg-slate-950/80 p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 text-amber-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Uploading blueprint...
              </span>
              <span className="font-mono text-white">{progress}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full bg-gradient-to-r from-amber-500 to-blue-400 transition-all" style={{ width: `${progress}%` }} />
            </div>
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="mt-3 inline-flex items-center gap-1.5 text-xs text-rose-300 hover:text-rose-200"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel Upload
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {successMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={uploading}
            onClick={() => navigate('/dashboard')}
            className="rounded-xl border border-slate-700 px-5 py-3 text-sm font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={uploading || !file}
            className="brass-glow inline-flex items-center gap-2 rounded-xl bg-amber-400 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            {uploading ? 'Processing...' : 'Upload & Reconstruct 3D'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </form>
    </div>
  );
};

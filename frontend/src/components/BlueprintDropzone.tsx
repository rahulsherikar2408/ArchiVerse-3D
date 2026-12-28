import React, { useRef, useState } from 'react';
import { FileImage, FileText, UploadCloud, X, AlertCircle } from 'lucide-react';

const ACCEPTED_EXTS = ['.pdf', '.jpg', '.jpeg', '.png'];
const ACCEPTED_MIMES = ['application/pdf', 'image/jpeg', 'image/png'];
const MAX_SIZE_MB = 20;

interface BlueprintDropzoneProps {
  file: File | null;
  onFileSelect: (file: File | null) => void;
  disabled?: boolean;
}

export const BlueprintDropzone: React.FC<BlueprintDropzoneProps> = ({ file, onFileSelect, disabled }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const handleCandidate = (candidate: File | null) => {
    setError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    if (!candidate) {
      onFileSelect(null);
      return;
    }

    const lower = candidate.name.toLowerCase();
    const validExt = ACCEPTED_EXTS.some((ext) => lower.endsWith(ext));
    const validMime = ACCEPTED_MIMES.includes(candidate.type.toLowerCase());
    if (!validExt || (candidate.type && !validMime)) {
      setError('Unsupported file format. Please upload a PDF, JPG, JPEG, or PNG floor plan.');
      return;
    }
    if (candidate.size > MAX_SIZE_MB * 1024 * 1024) {
      setError(`File exceeds the ${MAX_SIZE_MB} MB limit.`);
      return;
    }
    if (candidate.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(candidate));
    }
    onFileSelect(candidate);
  };

  return (
    <div>
      {!file ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (disabled) return;
            handleCandidate(e.dataTransfer.files?.[0] || null);
          }}
          onClick={() => !disabled && inputRef.current?.click()}
          className={`group relative cursor-pointer overflow-hidden rounded-2xl border-2 border-dashed p-10 text-center transition ${
            dragging
              ? 'border-amber-400 bg-amber-400/10'
              : 'border-slate-700 bg-[#0c121d] hover:border-amber-400/60 hover:bg-[#101827]'
          } ${disabled ? 'pointer-events-none opacity-60' : ''}`}
        >
          <div className="blueprint-grid pointer-events-none absolute inset-0 opacity-40" />
          <div className="relative z-10 flex flex-col items-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300 transition group-hover:scale-105">
              <UploadCloud className="h-7 w-7" />
            </div>
            <p className="font-display text-lg font-semibold text-white">
              Drop your architectural blueprint here
            </p>
            <p className="mt-1.5 text-sm text-slate-400">
              or click to browse from your computer
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2 font-mono text-[11px] uppercase tracking-wider text-slate-400">
              <span className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1">PDF</span>
              <span className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1">PNG</span>
              <span className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1">JPG</span>
              <span className="rounded-md border border-slate-700 bg-slate-900/80 px-2.5 py-1">Max {MAX_SIZE_MB} MB</span>
            </div>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => handleCandidate(e.target.files?.[0] || null)}
          />
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-700/80 bg-[#0d131f] p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-400/30 bg-blue-500/10 text-blue-300">
                {file.type === 'application/pdf' ? <FileText className="h-5 w-5" /> : <FileImage className="h-5 w-5" />}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">{file.name}</p>
                <p className="font-mono text-xs text-slate-400">
                  {(file.size / (1024 * 1024)).toFixed(2)} MB • {file.type || 'blueprint'}
                </p>
              </div>
            </div>
            {!disabled && (
              <button
                type="button"
                onClick={() => handleCandidate(null)}
                className="rounded-lg border border-slate-700 p-1.5 text-slate-400 transition hover:border-rose-400/50 hover:text-rose-300"
                title="Remove file"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {previewUrl && (
            <div className="mt-4 overflow-hidden rounded-xl border border-slate-800 bg-white/95 p-2">
              <img src={previewUrl} alt="Selected blueprint preview" className="mx-auto max-h-72 object-contain" />
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};

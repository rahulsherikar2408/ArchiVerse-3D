import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Box,
  ChevronDown,
  Cpu,
  Eye,
  Gamepad2,
  Layers,
  Ruler,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
} from 'lucide-react';
import { HeroShowcaseScene } from '../three/scenes/HeroShowcaseScene';
import { ErrorBoundary } from '../components/ErrorBoundary';

const HOW_IT_WORKS = [
  {
    step: '01',
    icon: Upload,
    title: 'Upload Any 2D Blueprint',
    desc: 'Drag and drop architectural floor plans in PDF, JPG, JPEG, or PNG format. Files are validated by signature and stored securely.',
  },
  {
    step: '02',
    icon: ScanLine,
    title: 'OpenCV + Gemini Vision Analysis',
    desc: 'Deterministic computer vision extracts walls, rooms, door swings, and glazing while Gemini Vision interprets room labels and printed dimensions.',
  },
  {
    step: '03',
    icon: Layers,
    title: 'Procedural 3D & GLB Synthesis',
    desc: 'Validated structural JSON builds real wall cutouts for doors and windows, PBR materials, roof geometry, and room-aware furniture exported to GLB 2.0.',
  },
  {
    step: '04',
    icon: Gamepad2,
    title: 'Playable Walkthrough',
    desc: 'Enter your house with Rapier physics, capsule collision, and instant first-person or third-person camera switching.',
  },
];

const FEATURES = [
  {
    icon: Ruler,
    title: 'Measured vs. Estimated Transparency',
    desc: 'ArchiVerse clearly separates printed blueprint dimensions from estimated geometry — never fabricating architectural accuracy.',
  },
  {
    icon: Cpu,
    title: 'Hybrid Geometric + AI Engine',
    desc: 'Never leaves coordinates purely to an LLM. OpenCV morphological detection and Pydantic geometry checks enforce valid structure.',
  },
  {
    icon: Box,
    title: 'True Cutout Openings',
    desc: 'Doors and windows carve real structural voids into wall segments — with matching physics colliders you can actually walk through.',
  },
  {
    icon: Eye,
    title: 'First & Third-Person Cameras',
    desc: 'Toggle perspectives instantly with V while preserving exact character position, movement state, and active physics.',
  },
  {
    icon: Sparkles,
    title: 'PBR Materials & Interiors',
    desc: 'Procedural wood planks, marble, tiles, glass, plaster, and slate shingles paired with space-aware furniture layouts.',
  },
  {
    icon: ShieldCheck,
    title: 'Production Cloud Architecture',
    desc: 'Clerk auth, MongoDB Atlas, Cloudinary RAW/IMAGE storage, Redis + BullMQ background jobs, and real-time SSE updates.',
  },
];

const STACK = [
  { name: 'React + TypeScript + Vite', role: 'Frontend SaaS' },
  { name: 'Three.js + R3F + Drei', role: '3D Visualization' },
  { name: 'Rapier Physics', role: 'Character Collision' },
  { name: 'Python + FastAPI + OpenCV', role: 'CV Blueprint Engine' },
  { name: 'Google Gemini Vision', role: 'Semantic OCR' },
  { name: 'Node.js + Express + BullMQ', role: 'API & Job Queue' },
  { name: 'MongoDB Atlas + Mongoose', role: 'Persistence' },
  { name: 'Cloudinary + Clerk', role: 'Storage & Auth' },
];

const FAQS = [
  {
    q: 'Which blueprint formats are supported?',
    a: 'You can upload PDF, JPG, JPEG, and PNG floor plans. Multi-page PDFs are rendered at high resolution via PyMuPDF to preserve fine architectural dimension labels.',
  },
  {
    q: 'Does ArchiVerse invent dimensions if my floor plan lacks measurements?',
    a: 'No. When explicit printed annotations or a user-supplied reference width are unavailable, the system flags scale as unverified/estimated and lists explicit reconstruction warnings.',
  },
  {
    q: 'Can I walk through doors without colliding with walls?',
    a: 'Yes. Both the GLB exporter and the interactive Rapier walkthrough split walls into solid piers, lintels, and sills around every detected opening, so doorways are genuine open voids.',
  },
  {
    q: 'How do I switch between first-person and third-person perspectives?',
    a: 'Press V on your keyboard (or click the camera switch pill inside the walkthrough). Switching preserves your exact position, facing angle, and velocity.',
  },
];

export const LandingPage: React.FC = () => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="relative overflow-x-clip">
      {/* HERO */}
      <section className="relative border-b border-slate-800/70 bg-[#06090e]">
        <div className="blueprint-grid pointer-events-none absolute inset-0 opacity-60" />
        <div className="pointer-events-none absolute -top-40 right-0 h-[520px] w-[520px] rounded-full bg-amber-500/8 blur-[120px]" />
        <div className="pointer-events-none absolute bottom-0 left-0 h-[420px] w-[420px] rounded-full bg-blue-600/10 blur-[120px]" />

        <div className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:py-24 lg:px-8">
          <div className="lg:col-span-6">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-amber-400/25 bg-amber-400/8 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-amber-300">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              AI Architectural Reconstruction Engine
            </div>
            <h1 className="font-display text-4xl font-bold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.55rem]">
              Transform Your Blueprint Into a World You Can Explore.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
              Upload any 2D floor plan in PDF, JPG, or PNG. ArchiVerse 3D combines OpenCV geometry,
              Gemini Vision, procedural GLB synthesis, and Rapier physics to generate an interactive
              residence ready for first-person and third-person walkthroughs.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link
                to="/dashboard"
                className="brass-glow inline-flex items-center gap-2 rounded-xl bg-amber-400 px-6 py-3.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-300"
              >
                Start Exploring
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/70 px-6 py-3.5 text-sm font-medium text-slate-100 transition hover:border-slate-500 hover:bg-slate-800"
              >
                See How It Works
              </a>
            </div>
            <div className="mt-8 grid max-w-lg grid-cols-3 gap-4 border-t border-slate-800/80 pt-6">
              <div>
                <p className="font-display text-2xl font-bold text-white">10</p>
                <p className="text-xs text-slate-400">Pipeline stages tracked live</p>
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-white">GLB 2.0</p>
                <p className="text-xs text-slate-400">Verified PBR model export</p>
              </div>
              <div>
                <p className="font-display text-2xl font-bold text-white">1st / 3rd</p>
                <p className="text-xs text-slate-400">Seamless camera switching</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative overflow-hidden rounded-2xl border border-slate-700/70 bg-[#090f1a] shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400/70" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
                  <span className="ml-2 font-mono text-[11px] text-slate-400">interactive-preview.scene</span>
                </div>
                <span className="font-mono text-[10px] uppercase tracking-widest text-amber-300/90">Drag to Orbit</span>
              </div>
              <div className="h-[380px] sm:h-[440px]">
                <ErrorBoundary label="Interactive 3D Preview">
                  <HeroShowcaseScene />
                </ErrorBoundary>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800/80 bg-[#080d16] px-4 py-2.5 text-xs text-slate-400">
                <span>2D Blueprint Layer → Extruded Cutaway Walls</span>
                <span className="font-mono text-blue-300">Y-up • Meters</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section id="how-it-works" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-400">Automated Pipeline</p>
          <h2 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
            From Flat Drawings to Walkable Architecture
          </h2>
          <p className="mt-3 text-slate-400">
            Every blueprint runs through deterministic preprocessing, computer vision, semantic AI, geometry validation, and real-time 3D compilation.
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          {HOW_IT_WORKS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.step} className="surface-card rounded-2xl p-6 transition">
                <div className="flex items-center justify-between">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/10 text-amber-300">
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="font-mono text-xs font-medium text-slate-500">{item.step}</span>
                </div>
                <h3 className="mt-5 font-display text-lg font-semibold text-white">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* FEATURES */}
      <section id="features" className="border-y border-slate-800/70 bg-[#090e16]">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-blue-400">Engineering Rigor</p>
            <h2 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
              Built Like CAD Software. Plays Like a 3D Engine.
            </h2>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.title} className="surface-card rounded-2xl p-6 transition">
                  <Icon className="h-6 w-6 text-amber-400" />
                  <h3 className="mt-4 font-display text-lg font-semibold text-white">{f.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-400">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* FIRST-PERSON VS THIRD-PERSON */}
      <section id="walkthrough" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="surface-card relative overflow-hidden rounded-2xl p-8">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-blue-300">
              <Eye className="h-3.5 w-3.5" />
              First-Person Perspective
            </span>
            <h3 className="mt-4 font-display text-2xl font-bold text-white">Feel True Room Scale at Eye Level</h3>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Navigate interiors from a realistic 1.6m eye height with smooth mouse pointer-lock look, WASD movement, Shift sprinting, Space jumping, and accurate doorway clearances.
            </p>
            <div className="mt-6 flex flex-wrap gap-2 font-mono text-xs text-slate-300">
              {['WASD Move', 'Mouse Look', 'SHIFT Run', 'SPACE Jump', 'ESC Release'].map((k) => (
                <span key={k} className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1">
                  {k}
                </span>
              ))}
            </div>
          </div>

          <div className="surface-card relative overflow-hidden rounded-2xl p-8">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-amber-300">
              <UserCheck className="h-3.5 w-3.5" />
              Third-Person Perspective
            </span>
            <h3 className="mt-4 font-display text-2xl font-bold text-white">Articulated Avatar & Smart Camera</h3>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Explore spatial flow with a rigged humanoid character featuring blended Idle, Walk, Run, and Jump animations. Our follow camera actively avoids walls so views never clip.
            </p>
            <div className="mt-6 inline-flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3.5 py-2 text-xs text-amber-200">
              Press <kbd className="rounded bg-slate-900 px-2 py-0.5 font-mono text-amber-300">V</kbd> anytime to switch perspectives without resetting position.
            </div>
          </div>
        </div>
      </section>

      {/* TECH STACK */}
      <section className="border-y border-slate-800/70 bg-[#090e16]">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-400">Platform Architecture</p>
          <h2 className="mt-2 font-display text-2xl font-bold text-white sm:text-3xl">Production Technology Stack</h2>
          <div className="mt-8 grid grid-cols-2 gap-3.5 sm:grid-cols-4">
            {STACK.map((s) => (
              <div key={s.name} className="rounded-xl border border-slate-800 bg-[#0c121e] px-4 py-3.5">
                <p className="text-sm font-semibold text-slate-100">{s.name}</p>
                <p className="mt-0.5 font-mono text-[11px] text-slate-400">{s.role}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
        <h2 className="text-center font-display text-3xl font-bold text-white">Frequently Asked Questions</h2>
        <div className="mt-10 space-y-3">
          {FAQS.map((item, idx) => {
            const open = openFaq === idx;
            return (
              <div key={item.q} className="surface-card overflow-hidden rounded-xl">
                <button
                  onClick={() => setOpenFaq(open ? null : idx)}
                  className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold text-white"
                >
                  {item.q}
                  <ChevronDown className={`h-4 w-4 text-slate-400 transition ${open ? 'rotate-180 text-amber-300' : ''}`} />
                </button>
                {open && <p className="border-t border-slate-800/80 px-5 py-4 text-sm leading-relaxed text-slate-400">{item.a}</p>}
              </div>
            );
          })}
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-slate-800/80 bg-[#05080d] py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-2 text-sm text-slate-300">
            <Box className="h-4 w-4 text-amber-400" />
            <span className="font-display font-semibold">ArchiVerse 3D</span>
            <span className="text-slate-600">•</span>
            <span className="text-slate-500">AI Blueprint-to-3D Reconstruction Platform</span>
          </div>
          <div className="flex items-center gap-5 text-xs text-slate-500">
            <Link to="/dashboard" className="hover:text-slate-300">Dashboard</Link>
            <Link to="/upload" className="hover:text-slate-300">Upload Blueprint</Link>
            <span>© {new Date().getFullYear()} ArchiVerse 3D</span>
          </div>
        </div>
      </footer>
    </div>
  );
};

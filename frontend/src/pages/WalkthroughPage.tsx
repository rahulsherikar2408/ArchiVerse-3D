import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  DoorOpen,
  Eye,
  HelpCircle,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  UserCheck,
  Home,
} from 'lucide-react';
import { archiverseApi } from '../services/api';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Minimap } from '../components/Minimap';
import { TouchControls } from '../components/TouchControls';
import { WalkthroughScene } from '../three/scenes/WalkthroughScene';
import type { DoorOpenState } from '../three/components/ProceduralHouse';
import { computePushAwayOpenDelta, type NearbyDoorInfo, type PerspectiveMode, type PlayerTelemetry, type TouchInputState } from '../three/character/CharacterController';
import { wallBasis } from '../three/geometry/wallMath';
import type { WalkthroughPayload } from '../types/archiverse';

export const WalkthroughPage: React.FC = () => {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);

  const [payload, setPayload] = useState<WalkthroughPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [perspective, setPerspective] = useState<PerspectiveMode>('first');
  const [pointerLocked, setPointerLocked] = useState(false);
  const [currentRoom, setCurrentRoom] = useState('Main Entrance');
  const [showControls, setShowControls] = useState(true);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showRoof, setShowRoof] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [doorStates, setDoorStates] = useState<Record<string, DoorOpenState>>({});
  const [nearbyDoor, setNearbyDoor] = useState<NearbyDoorInfo | null>(null);

  const telemetryRef = useRef<PlayerTelemetry>({ x: 0, y: 0, z: 0, yaw: 0, roomName: 'Main Entrance', speed: 0 });
  const touchInputRef = useRef<TouchInputState>({ moveX: 0, moveY: 0, run: false, jumpPressed: false });

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await archiverseApi.getWalkthrough(projectId);
        if (active) setPayload(data);
      } catch (err) {
        if (active) {
          setError((err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message || 'Unable to load walkthrough environment.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePerspective = useCallback(() => {
    setPerspective((p) => (p === 'first' ? 'third' : 'first'));
  }, []);

  const toggleDoor = useCallback((doorId: string, openDelta: number) => {
    setDoorStates((prev) => {
      const current = prev[doorId];
      if (current?.open) {
        // Keep last swing direction while closing smoothly back to 0°
        return { ...prev, [doorId]: { open: false, openDelta: current.openDelta } };
      }
      // Always open away from player's current side by full ±90°
      return { ...prev, [doorId]: { open: true, openDelta } };
    });
  }, []);

  const toggleNearbyDoorFromUi = useCallback(() => {
    if (!nearbyDoor || !payload) return;
    const s = payload.reconstruction.structuralJSON;
    const door = (s.doors || []).find((d) => d.id === nearbyDoor.id);
    const wall = door ? (s.walls || []).find((w) => w.id === door.wallId) : undefined;
    const angleY = wall ? wallBasis(wall).angleY : 0;
    const delta = door
      ? computePushAwayOpenDelta(
          telemetryRef.current.x,
          telemetryRef.current.z,
          door.position.x,
          door.position.z,
          angleY,
          door.hingeSide === 'end' ? 'end' : 'start'
        )
      : Math.PI / 2;
    toggleDoor(nearbyDoor.id, delta);
  }, [nearbyDoor, payload, toggleDoor]);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) await document.exitFullscreen?.();
    else await containerRef.current.requestFullscreen?.();
  };

  if (loading) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-[#06090e]">
        <Loader2 className="h-9 w-9 animate-spin text-amber-400" />
        <p className="mt-4 font-mono text-xs uppercase tracking-widest text-slate-300">
          Initializing Physics &amp; Virtual House...
        </p>
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-[#06090e] px-4 text-center">
        <h2 className="font-display text-2xl font-bold text-white">Walkthrough Unavailable</h2>
        <p className="mt-2 max-w-md text-sm text-slate-400">{error || 'Project reconstruction has not finished.'}</p>
        <Link to="/dashboard" className="mt-6 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-slate-950">
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const structural = payload.reconstruction.structuralJSON;

  return (
    <div ref={containerRef} className="relative h-screen w-screen overflow-hidden bg-[#06090e] select-none">
      {/* Full-Screen 3D Walkthrough Canvas */}
      <ErrorBoundary label="Virtual Walkthrough Engine">
        <WalkthroughScene
          structural={structural}
          perspective={perspective}
          showRoof={showRoof}
          doorStates={doorStates}
          onTogglePerspective={togglePerspective}
          onPointerLockChange={setPointerLocked}
          onRoomChange={setCurrentRoom}
          onNearbyDoorChange={setNearbyDoor}
          onToggleDoor={toggleDoor}
          telemetryRef={telemetryRef}
          touchInputRef={touchInputRef}
        />
      </ErrorBoundary>

      {/* First-Person Crosshair Dot */}
      {perspective === 'first' && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2">
          <div className="h-1.5 w-1.5 rounded-full bg-white/80 ring-2 ring-slate-950/50" />
        </div>
      )}

      {/* TOP LEFT: Room Indicator + Camera Perspective */}
      <div className="pointer-events-none fixed left-4 top-4 z-30 flex flex-wrap items-center gap-2.5">
        <button
          onClick={() => navigate(`/projects/${projectId}/preview`)}
          className="pointer-events-auto glass-panel inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-slate-100 transition hover:border-amber-400/50 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Exit
        </button>

        <div className="glass-panel inline-flex items-center gap-2 rounded-xl px-3.5 py-2">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="font-display text-xs font-semibold tracking-wide text-white">{currentRoom}</span>
        </div>

        <button
          onClick={(e) => {
            e.currentTarget.blur();
            togglePerspective();
          }}
          className="pointer-events-auto glass-panel inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider text-amber-300 transition hover:border-amber-400/60"
        >
          {perspective === 'first' ? <Eye className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
          {perspective === 'first' ? '1st Person' : '3rd Person'}
          <kbd className="ml-1 rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300">V</kbd>
        </button>
      </div>

      {/* TOP RIGHT: Quick HUD Toggles */}
      <div className="fixed right-4 top-4 z-30 flex items-center gap-2">
        <button
          onClick={(e) => {
            e.currentTarget.blur();
            setShowRoof((v) => !v);
          }}
          className={`glass-panel inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs transition ${
            showRoof ? 'text-slate-200' : 'border-amber-400/40 text-amber-300'
          }`}
          title="Toggle roof cutaway"
        >
          <Home className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{showRoof ? 'Roof On' : 'Cutaway'}</span>
        </button>
        <button
          onClick={() => setShowMinimap((v) => !v)}
          className={`glass-panel rounded-xl p-2 transition ${showMinimap ? 'text-amber-300' : 'text-slate-400'}`}
          title="Toggle minimap"
        >
          <MapIcon className="h-4 w-4" />
        </button>
        <button
          onClick={() => setShowControls((v) => !v)}
          className={`glass-panel rounded-xl p-2 transition ${showControls ? 'text-amber-300' : 'text-slate-400'}`}
          title="Toggle controls guide"
        >
          <HelpCircle className="h-4 w-4" />
        </button>
        <button
          onClick={toggleFullscreen}
          className="glass-panel rounded-xl p-2 text-slate-200 transition hover:text-amber-300"
          title="Toggle fullscreen"
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      {/* Door Interaction Prompt ([F] to Open Away 90° / Close) */}
      {nearbyDoor && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-30 -translate-x-1/2">
          <button
            onClick={(e) => {
              e.currentTarget.blur();
              toggleNearbyDoorFromUi();
            }}
            className="pointer-events-auto glass-panel inline-flex items-center gap-2.5 rounded-full border border-amber-400/50 bg-[#0b1018]/90 px-4 py-2 text-xs font-semibold text-white shadow-xl transition hover:border-amber-300"
          >
            <DoorOpen className="h-4 w-4 text-amber-300" />
            <kbd className="rounded bg-amber-400 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-950">F</kbd>
            <span>{doorStates[nearbyDoor.id]?.open ? `Close ${nearbyDoor.label}` : `Open ${nearbyDoor.label}`}</span>
          </button>
        </div>
      )}

      {/* Pointer Lock Hint (Desktop) */}
      {!pointerLocked && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-20 hidden -translate-x-1/2 md:block">
          <div className="glass-panel inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs text-slate-200 shadow-lg">
            <Camera className="h-3.5 w-3.5 text-amber-400" />
            Click scene to lock mouse look (or drag to look around) • <kbd className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px]">ESC</kbd> releases cursor
          </div>
        </div>
      )}

      {/* Optional Controls Overlay (Bottom Left Desktop) */}
      {showControls && (
        <div className="glass-panel pointer-events-none fixed bottom-4 left-4 z-20 hidden rounded-xl p-3.5 md:block">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-amber-300">Controls</p>
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
            <kbd className="font-mono text-white">W A S D</kbd>
            <span className="text-slate-400">Move</span>
            <kbd className="font-mono text-white">Mouse</kbd>
            <span className="text-slate-400">Look around</span>
            <kbd className="font-mono text-white">SPACE</kbd>
            <span className="text-slate-400">Jump</span>
            <kbd className="font-mono text-white">SHIFT</kbd>
            <span className="text-slate-400">Run</span>
            <kbd className="font-mono text-white">F</kbd>
            <span className="text-slate-400">Open / Close door</span>
            <kbd className="font-mono text-white">V</kbd>
            <span className="text-slate-400">Switch camera</span>
            <kbd className="font-mono text-white">ESC</kbd>
            <span className="text-slate-400">Release mouse</span>
          </div>
        </div>
      )}

      {/* Optional Minimap (Bottom Right Desktop) */}
      {showMinimap && (
        <div className="pointer-events-none fixed bottom-4 right-4 z-20 hidden md:block">
          <Minimap structural={structural} telemetryRef={telemetryRef} />
        </div>
      )}

      {/* Mobile Touch Controls */}
      <TouchControls
        touchInputRef={touchInputRef}
        canToggleDoor={Boolean(nearbyDoor)}
        isDoorOpen={Boolean(nearbyDoor && doorStates[nearbyDoor.id]?.open)}
        onToggleDoor={nearbyDoor ? toggleNearbyDoorFromUi : undefined}
      />
    </div>
  );
};

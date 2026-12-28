import React from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Footprints } from 'lucide-react';
import type { TouchInputState } from '../three/character/CharacterController';

interface TouchControlsProps {
  touchInputRef: React.MutableRefObject<TouchInputState>;
}

export const TouchControls: React.FC<TouchControlsProps> = ({ touchInputRef }) => {
  const setMove = (x: number, y: number) => {
    touchInputRef.current.moveX = x;
    touchInputRef.current.moveY = y;
  };

  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-30 flex items-end justify-between md:hidden">
      {/* Directional Pad */}
      <div className="pointer-events-auto grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-950/60 p-2 backdrop-blur-md">
        <div />
        <button
          onTouchStart={() => setMove(0, 1)}
          onTouchEnd={() => setMove(0, 0)}
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800/80 text-white active:bg-amber-400 active:text-slate-950"
          aria-label="Move forward"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
        <div />
        <button
          onTouchStart={() => setMove(-1, 0)}
          onTouchEnd={() => setMove(0, 0)}
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800/80 text-white active:bg-amber-400 active:text-slate-950"
          aria-label="Move left"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <button
          onTouchStart={() => setMove(0, -1)}
          onTouchEnd={() => setMove(0, 0)}
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800/80 text-white active:bg-amber-400 active:text-slate-950"
          aria-label="Move backward"
        >
          <ArrowDown className="h-5 w-5" />
        </button>
        <button
          onTouchStart={() => setMove(1, 0)}
          onTouchEnd={() => setMove(0, 0)}
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-800/80 text-white active:bg-amber-400 active:text-slate-950"
          aria-label="Move right"
        >
          <ArrowRight className="h-5 w-5" />
        </button>
      </div>

      {/* Action Buttons */}
      <div className="pointer-events-auto flex flex-col gap-2">
        <button
          onTouchStart={() => { touchInputRef.current.run = true; }}
          onTouchEnd={() => { touchInputRef.current.run = false; }}
          className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-600/60 bg-slate-950/70 text-amber-300 backdrop-blur-md active:bg-amber-400 active:text-slate-950"
          aria-label="Run"
        >
          <Footprints className="h-5 w-5" />
        </button>
        <button
          onTouchStart={() => { touchInputRef.current.jumpPressed = true; }}
          className="flex h-12 w-16 items-center justify-center rounded-full border border-amber-400/50 bg-amber-400/20 text-xs font-semibold text-amber-200 backdrop-blur-md active:bg-amber-400 active:text-slate-950"
        >
          JUMP
        </button>
      </div>
    </div>
  );
};

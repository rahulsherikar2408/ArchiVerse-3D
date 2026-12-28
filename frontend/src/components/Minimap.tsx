import React, { useEffect, useState } from 'react';
import type { StructuralReconstruction } from '../types/archiverse';
import type { PlayerTelemetry } from '../three/character/CharacterController';

interface MinimapProps {
  structural: StructuralReconstruction;
  telemetryRef: React.MutableRefObject<PlayerTelemetry>;
}

export const Minimap: React.FC<MinimapProps> = ({ structural, telemetryRef }) => {
  const [player, setPlayer] = useState({ x: 0, z: 0, yaw: 0 });

  useEffect(() => {
    const id = window.setInterval(() => {
      const t = telemetryRef.current;
      setPlayer({ x: t.x, z: t.z, yaw: t.yaw });
    }, 80);
    return () => window.clearInterval(id);
  }, [telemetryRef]);

  const pad = 1.5;
  const bw = Math.max(4, structural.bounds.width) + pad * 2;
  const bl = Math.max(4, structural.bounds.length) + pad * 2;
  const minX = -bw * 0.5;
  const minZ = -bl * 0.5;
  const wallMap = new Map(structural.walls.map((w) => [w.id, w]));

  const dirX = -Math.sin(player.yaw);
  const dirZ = -Math.cos(player.yaw);

  return (
    <div className="glass-panel overflow-hidden rounded-xl p-2 shadow-2xl">
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="font-mono text-[10px] uppercase tracking-widest text-slate-400">Minimap</span>
        <span className="font-mono text-[10px] text-amber-300/90">
          {structural.bounds.width.toFixed(1)}×{structural.bounds.length.toFixed(1)}m
        </span>
      </div>
      <svg
        viewBox={`${minX} ${minZ} ${bw} ${bl}`}
        className="h-36 w-44 rounded-lg bg-[#070b12]"
      >
        {/* Rooms */}
        {structural.rooms.map((r) => (
          <polygon
            key={r.id}
            points={r.polygon.map((p) => `${p.x},${p.z}`).join(' ')}
            fill="rgba(59, 130, 246, 0.14)"
            stroke="rgba(148, 163, 184, 0.22)"
            strokeWidth={0.08}
          />
        ))}
        {/* Walls */}
        {structural.walls.map((w) => (
          <line
            key={w.id}
            x1={w.start.x}
            y1={w.start.z}
            x2={w.end.x}
            y2={w.end.z}
            stroke={w.isExterior ? '#e2e8f0' : '#94a3b8'}
            strokeWidth={Math.max(0.14, w.thickness)}
            strokeLinecap="square"
          />
        ))}
        {/* Doors */}
        {structural.doors.map((d) => {
          const wl = wallMap.get(d.wallId);
          if (!wl) return null;
          const len = Math.hypot(wl.end.x - wl.start.x, wl.end.z - wl.start.z) || 1;
          const ux = (wl.end.x - wl.start.x) / len;
          const uz = (wl.end.z - wl.start.z) / len;
          return (
            <line
              key={d.id}
              x1={wl.start.x + ux * d.offsetAlongWall}
              y1={wl.start.z + uz * d.offsetAlongWall}
              x2={wl.start.x + ux * (d.offsetAlongWall + d.width)}
              y2={wl.start.z + uz * (d.offsetAlongWall + d.width)}
              stroke="#eab354"
              strokeWidth={0.28}
            />
          );
        })}
        {/* Player Facing Indicator */}
        <line
          x1={player.x}
          y1={player.z}
          x2={player.x + dirX * 1.1}
          y2={player.z + dirZ * 1.1}
          stroke="#60a5fa"
          strokeWidth={0.18}
          strokeLinecap="round"
        />
        <circle cx={player.x} cy={player.z} r={0.34} fill="#eab354" stroke="#06090e" strokeWidth={0.12} />
      </svg>
    </div>
  );
};

import React, { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import type { StructuralReconstruction } from '../../types/archiverse';
import { ProceduralHouse, type DoorOpenState } from '../components/ProceduralHouse';
import {
  CharacterController,
  type NearbyDoorInfo,
  type PerspectiveMode,
  type PlayerTelemetry,
  type TouchInputState,
} from '../character/CharacterController';

interface WalkthroughSceneProps {
  structural: StructuralReconstruction;
  perspective: PerspectiveMode;
  showRoof: boolean;
  doorStates: Record<string, DoorOpenState>;
  onTogglePerspective: () => void;
  onPointerLockChange: (locked: boolean) => void;
  onRoomChange: (roomName: string) => void;
  onNearbyDoorChange: (door: NearbyDoorInfo | null) => void;
  onToggleDoor: (doorId: string, openDelta: number) => void;
  telemetryRef?: React.MutableRefObject<PlayerTelemetry>;
  touchInputRef?: React.MutableRefObject<TouchInputState>;
}

export const WalkthroughScene: React.FC<WalkthroughSceneProps> = ({
  structural,
  perspective,
  showRoof,
  doorStates,
  onTogglePerspective,
  onPointerLockChange,
  onRoomChange,
  onNearbyDoorChange,
  onToggleDoor,
  telemetryRef,
  touchInputRef,
}) => {
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ fov: 68, near: 0.08, far: 160 }}
      className="h-full w-full"
      onClick={(e) => {
        // Request pointer lock cleanly when user clicks viewport in desktop walkthrough
        const target = e.target as HTMLCanvasElement;
        if (target?.requestPointerLock && document.pointerLockElement !== target && window.innerWidth >= 768) {
          target.requestPointerLock();
        }
      }}
    >
      <color attach="background" args={['#b7cce2']} />
      <fog attach="fog" args={['#b7cce2', 26, 75]} />

      {/* Natural daylight architectural lighting rig (100% offline, zero HDR CDN deps) */}
      <ambientLight intensity={0.48} />
      <hemisphereLight args={['#dcebff', '#4a4035', 0.85]} />
      <directionalLight
        position={[18, 24, 14]}
        intensity={2.1}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-camera-left={-22}
        shadow-camera-right={22}
        shadow-camera-top={22}
        shadow-camera-bottom={-22}
        color="#fff4df"
      />
      <directionalLight position={[-14, 12, -12]} intensity={0.55} color="#8db9f2" />

      <Suspense fallback={null}>
        <Physics gravity={[0, -14.5, 0]} timeStep="vary">
          <ProceduralHouse
            structural={structural}
            showRoof={showRoof}
            showCeiling={true}
            showFurniture={true}
            enablePhysics={true}
            doorStates={doorStates}
          />
          <CharacterController
            structural={structural}
            perspective={perspective}
            onTogglePerspective={onTogglePerspective}
            onPointerLockChange={onPointerLockChange}
            onRoomChange={onRoomChange}
            onNearbyDoorChange={onNearbyDoorChange}
            onToggleDoor={onToggleDoor}
            telemetryRef={telemetryRef}
            touchInputRef={touchInputRef}
          />
        </Physics>
      </Suspense>
    </Canvas>
  );
};

import React, { useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

/**
 * Interactive architectural showcase scene for the Landing Page hero.
 * Visually demonstrates a 2D floor plan extruding into a sunlit 3D residence.
 */
function ArchitecturalShowcaseModel() {
  const groupRef = useRef<THREE.Group>(null);
  const scanRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (groupRef.current) {
      groupRef.current.rotation.y = Math.sin(t * 0.22) * 0.35 + 0.55;
    }
    if (scanRef.current) {
      scanRef.current.position.y = 0.05 + ((Math.sin(t * 0.9) + 1) * 0.5) * 2.5;
    }
  });

  return (
    <group ref={groupRef} position={[0, -0.8, 0]}>
      {/* Blueprint Grid Base Plane */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
        <planeGeometry args={[11, 9.5]} />
        <meshStandardMaterial color="#0b1829" roughness={0.85} />
      </mesh>
      <gridHelper args={[11, 22, '#3b82f6', '#1a365d']} position={[0, -0.01, 0]} />

      {/* Floor Slab */}
      <RoundedBox args={[7.2, 0.16, 5.6]} radius={0.03} position={[0, 0.08, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#c8c2b7" roughness={0.7} />
      </RoundedBox>

      {/* Interior Wood & Tile Zones */}
      <mesh position={[-1.4, 0.17, 0.8]} receiveShadow>
        <boxGeometry args={[4.1, 0.02, 3.6]} />
        <meshStandardMaterial color="#9c734b" roughness={0.55} />
      </mesh>
      <mesh position={[2.0, 0.17, -1.0]} receiveShadow>
        <boxGeometry args={[2.9, 0.02, 3.3]} />
        <meshStandardMaterial color="#cfd7dc" roughness={0.35} />
      </mesh>
      <mesh position={[-1.4, 0.17, -1.7]} receiveShadow>
        <boxGeometry args={[4.1, 0.02, 1.9]} />
        <meshStandardMaterial color="#a6815b" roughness={0.56} />
      </mesh>
      <mesh position={[2.0, 0.17, 1.7]} receiveShadow>
        <boxGeometry args={[2.9, 0.02, 1.9]} />
        <meshStandardMaterial color="#d8d3c9" roughness={0.3} />
      </mesh>

      {/* Exterior Cutaway Walls (showing real openings & interior!) */}
      {/* North Wall */}
      <mesh position={[-1.9, 1.05, -2.72]} castShadow receiveShadow>
        <boxGeometry args={[3.4, 1.8, 0.18]} />
        <meshStandardMaterial color="#ebe5db" roughness={0.86} />
      </mesh>
      <mesh position={[2.3, 1.05, -2.72]} castShadow receiveShadow>
        <boxGeometry args={[2.6, 1.8, 0.18]} />
        <meshStandardMaterial color="#ebe5db" roughness={0.86} />
      </mesh>
      {/* Window Glass North */}
      <mesh position={[0.4, 1.12, -2.72]}>
        <boxGeometry args={[1.2, 1.05, 0.05]} />
        <meshPhysicalMaterial color="#8fd3ff" transparent opacity={0.42} roughness={0.08} metalness={0.1} />
      </mesh>

      {/* West Wall */}
      <mesh position={[-3.52, 1.05, -1.1]} castShadow receiveShadow>
        <boxGeometry args={[0.18, 1.8, 3.4]} />
        <meshStandardMaterial color="#e6dfd3" roughness={0.86} />
      </mesh>
      <mesh position={[-3.52, 1.05, 2.0]} castShadow receiveShadow>
        <boxGeometry args={[0.18, 1.8, 1.6]} />
        <meshStandardMaterial color="#e6dfd3" roughness={0.86} />
      </mesh>
      {/* West Window Glass */}
      <mesh position={[-3.52, 1.1, 0.9]}>
        <boxGeometry args={[0.05, 1.1, 1.2]} />
        <meshPhysicalMaterial color="#8fd3ff" transparent opacity={0.42} roughness={0.08} />
      </mesh>

      {/* East low architectural cutaway wall */}
      <mesh position={[3.52, 0.65, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.18, 1.0, 5.6]} />
        <meshStandardMaterial color="#e6dfd3" roughness={0.86} />
      </mesh>

      {/* South Entrance Frame */}
      <mesh position={[-2.6, 1.05, 2.72]} castShadow receiveShadow>
        <boxGeometry args={[2.0, 1.8, 0.18]} />
        <meshStandardMaterial color="#ece6dc" roughness={0.85} />
      </mesh>
      <mesh position={[1.7, 0.65, 2.72]} castShadow receiveShadow>
        <boxGeometry args={[3.8, 1.0, 0.18]} />
        <meshStandardMaterial color="#ece6dc" roughness={0.85} />
      </mesh>
      {/* Front Door (warm walnut) */}
      <mesh position={[-1.1, 0.92, 2.52]} rotation={[0, 0.72, 0]} castShadow>
        <boxGeometry args={[0.88, 1.54, 0.06]} />
        <meshStandardMaterial color="#6e4728" roughness={0.48} />
      </mesh>

      {/* Interior Partitions */}
      <mesh position={[0.55, 0.92, -1.2]} castShadow receiveShadow>
        <boxGeometry args={[0.12, 1.56, 3.0]} />
        <meshStandardMaterial color="#f2eee7" roughness={0.85} />
      </mesh>
      <mesh position={[-1.7, 0.92, -0.75]} castShadow receiveShadow>
        <boxGeometry args={[3.4, 1.56, 0.12]} />
        <meshStandardMaterial color="#f2eee7" roughness={0.85} />
      </mesh>

      {/* Living Room Sofa & Table */}
      <mesh position={[-1.8, 0.36, 0.3]} castShadow>
        <boxGeometry args={[1.9, 0.36, 0.72]} />
        <meshStandardMaterial color="#3c5268" roughness={0.88} />
      </mesh>
      <mesh position={[-1.8, 0.62, 0.02]} castShadow>
        <boxGeometry args={[1.9, 0.38, 0.16]} />
        <meshStandardMaterial color="#3c5268" roughness={0.88} />
      </mesh>
      <mesh position={[-1.8, 0.34, 1.15]} castShadow>
        <boxGeometry args={[0.95, 0.28, 0.5]} />
        <meshStandardMaterial color="#6e4c2e" roughness={0.5} />
      </mesh>

      {/* Bedroom Bed */}
      <mesh position={[-1.8, 0.34, -1.9]} castShadow>
        <boxGeometry args={[1.45, 0.32, 1.5]} />
        <meshStandardMaterial color="#e5dfd6" roughness={0.92} />
      </mesh>
      <mesh position={[-1.8, 0.52, -2.56]} castShadow>
        <boxGeometry args={[1.45, 0.62, 0.08]} />
        <meshStandardMaterial color="#593c26" roughness={0.5} />
      </mesh>

      {/* Kitchen Island */}
      <mesh position={[2.0, 0.52, -1.1]} castShadow>
        <boxGeometry args={[1.65, 0.72, 0.68]} />
        <meshStandardMaterial color="#ded8cd" roughness={0.42} />
      </mesh>

      {/* Subtle floating AI scan wireframe plane */}
      <mesh ref={scanRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 1.2, 0]}>
        <planeGeometry args={[7.7, 6.1]} />
        <meshBasicMaterial color="#eab354" transparent opacity={0.07} side={THREE.DoubleSide} wireframe={false} />
      </mesh>

      {/* Subtle wireframe roof silhouette hovering slightly above cutaway */}
      <mesh position={[0, 2.38, 0]}>
        <boxGeometry args={[7.4, 0.04, 5.8]} />
        <meshBasicMaterial color="#60a5fa" transparent opacity={0.28} wireframe />
      </mesh>

      {/* Subtle warm living room light */}
      <pointLight position={[-1.5, 1.6, 0.8]} intensity={1.8} distance={7} color="#ffe4b5" />
    </group>
  );
}

export const HeroShowcaseScene: React.FC = () => {
  return (
    <div className="h-full w-full">
      <Canvas shadows dpr={[1, 2]} camera={{ position: [7.6, 5.6, 8.2], fov: 36 }}>
        <color attach="background" args={['#090f1a']} />
        <fog attach="fog" args={['#090f1a', 14, 30]} />
        <ambientLight intensity={0.45} />
        <hemisphereLight args={['#b8d4ff', '#27201a', 0.65]} />
        <directionalLight
          position={[8, 12, 7]}
          intensity={2.0}
          castShadow
          shadow-mapSize={[1024, 1024]}
          color="#fff4e0"
        />
        <directionalLight position={[-7, 6, -6]} intensity={0.6} color="#7db4ff" />
        <ArchitecturalShowcaseModel />
        <OrbitControls enablePan={false} enableZoom={false} maxPolarAngle={Math.PI * 0.46} minPolarAngle={Math.PI * 0.2} />
      </Canvas>
    </div>
  );
};

import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

export type CharacterAnimState = 'idle' | 'walk' | 'run' | 'jump';

interface RiggedAvatarProps {
  animStateRef: React.MutableRefObject<CharacterAnimState>;
  visible: boolean;
}

/**
 * Articulated architectural explorer character rig with smooth procedural
 * joint animation blending across Idle, Walk, Run, and Jump states.
 * Built locally with zero external CDN dependencies or licensing risk.
 */
export const RiggedAvatar: React.FC<RiggedAvatarProps> = ({ animStateRef, visible }) => {
  const rootRef = useRef<THREE.Group>(null);
  const hipsRef = useRef<THREE.Group>(null);
  const spineRef = useRef<THREE.Group>(null);
  const headRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftForearmRef = useRef<THREE.Group>(null);
  const rightForearmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);
  const leftShinRef = useRef<THREE.Group>(null);
  const rightShinRef = useRef<THREE.Group>(null);

  const phaseRef = useRef(0);
  const weightsRef = useRef({ idle: 1, walk: 0, run: 0, jump: 0 });

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const target = animStateRef.current;
    const w = weightsRef.current;
    const rate = 10;

    w.idle = THREE.MathUtils.damp(w.idle, target === 'idle' ? 1 : 0, rate, dt);
    w.walk = THREE.MathUtils.damp(w.walk, target === 'walk' ? 1 : 0, rate, dt);
    w.run = THREE.MathUtils.damp(w.run, target === 'run' ? 1 : 0, rate, dt);
    w.jump = THREE.MathUtils.damp(w.jump, target === 'jump' ? 1 : 0, rate, dt);

    const speed = w.idle * 1.4 + w.walk * 6.8 + w.run * 11.5 + w.jump * 2.0;
    phaseRef.current += dt * speed;
    const t = phaseRef.current;
    const s = Math.sin(t);
    const c = Math.cos(t);

    if (hipsRef.current) {
      const bob =
        w.idle * Math.sin(t) * 0.008 +
        w.walk * Math.abs(s) * 0.042 +
        w.run * Math.abs(s) * 0.085 +
        w.jump * 0.06;
      hipsRef.current.position.y = 0.88 + bob;
    }

    if (spineRef.current) {
      spineRef.current.rotation.x = w.walk * 0.07 + w.run * 0.24 + w.jump * 0.14;
      spineRef.current.rotation.y = (w.walk * 0.08 + w.run * 0.14) * s;
    }

    if (headRef.current) {
      headRef.current.rotation.x = w.idle * Math.sin(t * 0.7) * 0.025 - w.run * 0.1;
    }

    const legSwing = w.walk * 0.56 + w.run * 0.96;
    const armSwing = w.walk * 0.45 + w.run * 0.88;

    if (leftLegRef.current && rightLegRef.current) {
      leftLegRef.current.rotation.x = s * legSwing - w.jump * 0.55;
      rightLegRef.current.rotation.x = -s * legSwing - w.jump * 0.25;
    }
    if (leftShinRef.current && rightShinRef.current) {
      leftShinRef.current.rotation.x = Math.max(0, -c) * (w.walk * 0.55 + w.run * 0.95) + w.jump * 0.75;
      rightShinRef.current.rotation.x = Math.max(0, c) * (w.walk * 0.55 + w.run * 0.95) + w.jump * 0.45;
    }
    if (leftArmRef.current && rightArmRef.current) {
      leftArmRef.current.rotation.x = -s * armSwing - w.jump * 0.75;
      rightArmRef.current.rotation.x = s * armSwing - w.jump * 0.75;
      leftArmRef.current.rotation.z = 0.08 + w.jump * 0.22;
      rightArmRef.current.rotation.z = -0.08 - w.jump * 0.22;
    }
    if (leftForearmRef.current && rightForearmRef.current) {
      leftForearmRef.current.rotation.x = -0.18 - w.walk * 0.22 - w.run * 0.78 - w.jump * 0.4;
      rightForearmRef.current.rotation.x = -0.18 - w.walk * 0.22 - w.run * 0.78 - w.jump * 0.4;
    }
  });

  return (
    <group ref={rootRef} visible={visible} name="archiverse_rigged_character">
      <group ref={hipsRef} position={[0, 0.88, 0]}>
        {/* Pelvis */}
        <mesh castShadow>
          <boxGeometry args={[0.28, 0.14, 0.18]} />
          <meshStandardMaterial color="#1f2937" roughness={0.78} />
        </mesh>

        {/* Spine & Torso */}
        <group ref={spineRef} position={[0, 0.08, 0]}>
          <mesh position={[0, 0.22, 0]} castShadow>
            <boxGeometry args={[0.34, 0.44, 0.2]} />
            <meshStandardMaterial color="#2b3a4f" roughness={0.62} />
          </mesh>
          {/* Jacket lapel & amber architectural accent stripe */}
          <mesh position={[0, 0.22, 0.105]} castShadow>
            <boxGeometry args={[0.1, 0.36, 0.02]} />
            <meshStandardMaterial color="#e6dfd3" roughness={0.75} />
          </mesh>
          <mesh position={[0, 0.42, 0.0]}>
            <boxGeometry args={[0.36, 0.035, 0.21]} />
            <meshStandardMaterial color="#d99b38" roughness={0.35} metalness={0.3} />
          </mesh>

          {/* Neck & Head */}
          <group ref={headRef} position={[0, 0.49, 0]}>
            <mesh position={[0, 0.02, 0]} castShadow>
              <cylinderGeometry args={[0.055, 0.06, 0.08, 12]} />
              <meshStandardMaterial color="#d9b292" roughness={0.68} />
            </mesh>
            <mesh position={[0, 0.16, 0]} castShadow>
              <sphereGeometry args={[0.115, 20, 20]} />
              <meshStandardMaterial color="#d9b292" roughness={0.64} />
            </mesh>
            {/* Hair cap */}
            <mesh position={[0, 0.21, -0.015]} castShadow>
              <sphereGeometry args={[0.118, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56]} />
              <meshStandardMaterial color="#26211e" roughness={0.85} />
            </mesh>
            {/* Minimalist architectural eyes */}
            <mesh position={[-0.04, 0.165, 0.1]}>
              <sphereGeometry args={[0.013, 8, 8]} />
              <meshStandardMaterial color="#1b2230" roughness={0.2} />
            </mesh>
            <mesh position={[0.04, 0.165, 0.1]}>
              <sphereGeometry args={[0.013, 8, 8]} />
              <meshStandardMaterial color="#1b2230" roughness={0.2} />
            </mesh>
          </group>

          {/* Left Arm */}
          <group ref={leftArmRef} position={[-0.225, 0.39, 0]}>
            <mesh position={[0, -0.14, 0]} castShadow>
              <capsuleGeometry args={[0.046, 0.2, 6, 12]} />
              <meshStandardMaterial color="#2b3a4f" roughness={0.62} />
            </mesh>
            <group ref={leftForearmRef} position={[0, -0.28, 0]}>
              <mesh position={[0, -0.12, 0]} castShadow>
                <capsuleGeometry args={[0.038, 0.18, 6, 12]} />
                <meshStandardMaterial color="#d9b292" roughness={0.68} />
              </mesh>
            </group>
          </group>

          {/* Right Arm */}
          <group ref={rightArmRef} position={[0.225, 0.39, 0]}>
            <mesh position={[0, -0.14, 0]} castShadow>
              <capsuleGeometry args={[0.046, 0.2, 6, 12]} />
              <meshStandardMaterial color="#2b3a4f" roughness={0.62} />
            </mesh>
            <group ref={rightForearmRef} position={[0, -0.28, 0]}>
              <mesh position={[0, -0.12, 0]} castShadow>
                <capsuleGeometry args={[0.038, 0.18, 6, 12]} />
                <meshStandardMaterial color="#d9b292" roughness={0.68} />
              </mesh>
            </group>
          </group>
        </group>

        {/* Left Leg */}
        <group ref={leftLegRef} position={[-0.088, -0.05, 0]}>
          <mesh position={[0, -0.21, 0]} castShadow>
            <capsuleGeometry args={[0.06, 0.3, 6, 12]} />
            <meshStandardMaterial color="#1e293b" roughness={0.76} />
          </mesh>
          <group ref={leftShinRef} position={[0, -0.41, 0]}>
            <mesh position={[0, -0.2, 0]} castShadow>
              <capsuleGeometry args={[0.05, 0.28, 6, 12]} />
              <meshStandardMaterial color="#1e293b" roughness={0.76} />
            </mesh>
            <mesh position={[0, -0.39, 0.045]} castShadow>
              <boxGeometry args={[0.1, 0.075, 0.21]} />
              <meshStandardMaterial color="#3b2f26" roughness={0.55} />
            </mesh>
          </group>
        </group>

        {/* Right Leg */}
        <group ref={rightLegRef} position={[0.088, -0.05, 0]}>
          <mesh position={[0, -0.21, 0]} castShadow>
            <capsuleGeometry args={[0.06, 0.3, 6, 12]} />
            <meshStandardMaterial color="#1e293b" roughness={0.76} />
          </mesh>
          <group ref={rightShinRef} position={[0, -0.41, 0]}>
            <mesh position={[0, -0.2, 0]} castShadow>
              <capsuleGeometry args={[0.05, 0.28, 6, 12]} />
              <meshStandardMaterial color="#1e293b" roughness={0.76} />
            </mesh>
            <mesh position={[0, -0.39, 0.045]} castShadow>
              <boxGeometry args={[0.1, 0.075, 0.21]} />
              <meshStandardMaterial color="#3b2f26" roughness={0.55} />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  );
};

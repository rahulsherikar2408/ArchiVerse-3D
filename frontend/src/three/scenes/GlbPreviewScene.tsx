import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { ContactShadows, OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import type { StructuralReconstruction } from '../../types/archiverse';
import { getAuthHeaders } from '../../services/api';

interface GlbPreviewSceneProps {
  glbUrl: string;
  structural?: StructuralReconstruction | null;
  cameraMode: 'perspective' | 'orthographic';
  showRoof: boolean;
  showCeiling: boolean;
  resetSignal: number;
  onLoadProgress?: (pct: number) => void;
  onLoadStateChange?: (state: { loading: boolean; error: string | null }) => void;
}

function LoadedGlbModel({
  glbUrl,
  showRoof,
  showCeiling,
  onLoadProgress,
  onLoadStateChange,
}: Pick<GlbPreviewSceneProps, 'glbUrl' | 'showRoof' | 'showCeiling' | 'onLoadProgress' | 'onLoadStateChange'>) {
  const [scene, setScene] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    const loader = new GLTFLoader();
    onLoadStateChange?.({ loading: true, error: null });

    let objectUrl: string | null = null;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(glbUrl, { headers, signal: abort.signal });
        if (!res.ok) {
          throw new Error(`Unable to fetch 3D model (HTTP ${res.status})`);
        }
        const total = Number(res.headers.get('Content-Length') || 0);
        let blob: Blob;
        if (res.body && total > 0) {
          const reader = res.body.getReader();
          const chunks: BlobPart[] = [];
          let received = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.byteLength;
            onLoadProgress?.(Math.min(99, Math.round((received / total) * 100)));
          }
          blob = new Blob(chunks, { type: 'model/gltf-binary' });
        } else {
          blob = await res.blob();
          onLoadProgress?.(90);
        }

        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        loader.load(
          objectUrl,
          (gltf) => {
            if (!active) return;
            gltf.scene.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh) {
                const mesh = obj as THREE.Mesh;
                mesh.castShadow = mesh.name !== 'floor_slab' && !mesh.name.startsWith('room_floor_');
                mesh.receiveShadow = true;
              }
            });
            setScene(gltf.scene);
            onLoadProgress?.(100);
            onLoadStateChange?.({ loading: false, error: null });
          },
          undefined,
          (err) => {
            if (!active) return;
            onLoadStateChange?.({ loading: false, error: (err as Error)?.message || 'Failed to parse GLB geometry.' });
          }
        );
      } catch (err) {
        if (!active || (err as Error)?.name === 'AbortError') return;
        onLoadStateChange?.({ loading: false, error: (err as Error)?.message || 'Model download failed.' });
      }
    })();

    return () => {
      active = false;
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setScene((prev) => {
        if (prev) {
          prev.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.geometry?.dispose();
              if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
              else m.material?.dispose();
            }
          });
        }
        return null;
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glbUrl]);

  useEffect(() => {
    if (!scene) return;
    scene.traverse((obj) => {
      if (obj.name === 'roof') obj.visible = showRoof;
      if (obj.name === 'ceiling') obj.visible = showCeiling;
    });
  }, [scene, showRoof, showCeiling]);

  if (!scene) return null;
  return <primitive object={scene} />;
}

function CameraController({
  cameraMode,
  resetSignal,
  distance,
}: {
  cameraMode: 'perspective' | 'orthographic';
  resetSignal: number;
  distance: number;
}) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();

  useEffect(() => {
    if (cameraMode === 'perspective') {
      camera.position.set(distance * 0.95, distance * 0.72, distance * 1.05);
    } else {
      camera.position.set(0, distance * 1.7, 0.01);
    }
    camera.lookAt(0, 1.0, 0);
    controlsRef.current?.target.set(0, 1.0, 0);
    controlsRef.current?.update();
  }, [resetSignal, cameraMode, distance, camera]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={Math.PI * 0.49}
      minDistance={2}
      maxDistance={60}
    />
  );
}

export const GlbPreviewScene: React.FC<GlbPreviewSceneProps> = ({
  glbUrl,
  structural,
  cameraMode,
  showRoof,
  showCeiling,
  resetSignal,
  onLoadProgress,
  onLoadStateChange,
}) => {
  const distance = useMemo(() => {
    const bw = structural?.bounds?.width || 12;
    const bl = structural?.bounds?.length || 10;
    return Math.max(10, Math.hypot(bw, bl) * 0.9);
  }, [structural]);

  return (
    <Canvas shadows dpr={[1, 2]} className="h-full w-full">
      <color attach="background" args={['#0b111b']} />
      <fog attach="fog" args={['#0b111b', 30, 80]} />

      {cameraMode === 'perspective' ? (
        <PerspectiveCamera makeDefault position={[distance * 0.95, distance * 0.72, distance * 1.05]} fov={42} near={0.1} far={150} />
      ) : (
        <OrthographicCamera makeDefault position={[0, distance * 1.7, 0.01]} zoom={36} near={0.1} far={150} />
      )}

      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#d8e8ff', '#3a3028', 0.7]} />
      <directionalLight
        position={[14, 20, 12]}
        intensity={1.9}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        color="#fff6e8"
      />
      <directionalLight position={[-12, 10, -10]} intensity={0.65} color="#8ab9f7" />

      <gridHelper args={[44, 44, '#29384e', '#17202f']} position={[0, -0.2, 0]} />
      <ContactShadows position={[0, -0.19, 0]} opacity={0.45} scale={34} blur={2.4} far={10} />

      <LoadedGlbModel
        glbUrl={glbUrl}
        showRoof={showRoof}
        showCeiling={showCeiling}
        onLoadProgress={onLoadProgress}
        onLoadStateChange={onLoadStateChange}
      />
      <CameraController cameraMode={cameraMode} resetSignal={resetSignal} distance={distance} />
    </Canvas>
  );
};

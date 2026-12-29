import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CuboidCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import type { StructuralReconstruction } from '../../types/archiverse';
import { polygonBounds, splitWallWithOpenings, wallBasis } from '../geometry/wallMath';
import { generateRoomFurniture, type FurnitureItem } from '../geometry/furnitureCatalog';
import { createArchitecturalMaterials, type MaterialLibrary } from '../materials/pbrMaterials';

export interface DoorOpenState {
  open: boolean;
  openDelta?: number; // Exact ±Math.PI / 2 computed away from player on open
}

interface ProceduralHouseProps {
  structural: StructuralReconstruction;
  showRoof?: boolean;
  showCeiling?: boolean;
  showFurniture?: boolean;
  enablePhysics?: boolean;
  doorStates?: Record<string, DoorOpenState>;
}

interface InteractiveDoorSpec {
  id: string;
  key: string;
  hingeX: number;
  hingeZ: number;
  leafW: number;
  leafH: number;
  localDir: 1 | -1; // +1 when hinged at start jamb, -1 when hinged at end jamb
  baseAngleY: number;
  openDelta: number; // EXACT ±Math.PI / 2 (90 degrees!)
  enablePhysics: boolean;
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function InteractiveDoorLeaf({
  spec,
  doorState,
  mats,
}: {
  spec: InteractiveDoorSpec;
  doorState?: DoorOpenState;
  mats: MaterialLibrary;
}) {
  const rbRef = useRef<RapierRigidBody>(null);
  const visualRef = useRef<THREE.Group>(null);
  const isOpen = Boolean(doorState?.open);
  const activeDelta = doorState?.openDelta ?? spec.openDelta;
  const angleRef = useRef(isOpen ? activeDelta : 0);
  const quatRef = useRef(new THREE.Quaternion());

  const computeTransform = (deltaAngle: number) => {
    const worldYaw = spec.baseAngleY + deltaAngle;
    const cos = Math.cos(worldYaw);
    const sin = Math.sin(worldYaw);
    // In Three.js right-handed rotation around +Y by worldYaw, local (+x, 0, 0) maps to (cos, 0, -sin) * x
    const halfOffset = spec.localDir * spec.leafW * 0.5;
    const cx = spec.hingeX + cos * halfOffset;
    const cz = spec.hingeZ - sin * halfOffset;
    return { cx, cy: spec.leafH * 0.5, cz, worldYaw };
  };

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const target = isOpen ? activeDelta : 0;
    let next = THREE.MathUtils.damp(angleRef.current, target, 8.5, dt);
    if (Math.abs(next - target) < 0.0025) {
      next = target;
    }
    angleRef.current = next;

    const { cx, cy, cz, worldYaw } = computeTransform(next);
    if (visualRef.current) {
      visualRef.current.position.set(cx, cy, cz);
      visualRef.current.rotation.set(0, worldYaw, 0);
    }
    if (spec.enablePhysics && rbRef.current) {
      quatRef.current.setFromAxisAngle(Y_AXIS, worldYaw);
      rbRef.current.setNextKinematicTranslation({ x: cx, y: cy, z: cz });
      rbRef.current.setNextKinematicRotation({
        x: quatRef.current.x,
        y: quatRef.current.y,
        z: quatRef.current.z,
        w: quatRef.current.w,
      });
    }
  });

  const init = computeTransform(angleRef.current);
  const handleX = spec.localDir * (spec.leafW * 0.5 - 0.1);

  return (
    <>
      <group ref={visualRef} position={[init.cx, init.cy, init.cz]} rotation={[0, init.worldYaw, 0]}>
        <mesh castShadow receiveShadow material={mats.doorWood}>
          <boxGeometry args={[spec.leafW, spec.leafH, 0.048]} />
        </mesh>
        <mesh position={[handleX, -0.04, 0.04]} material={mats.metal}>
          <sphereGeometry args={[0.028, 10, 10]} />
        </mesh>
        <mesh position={[handleX, -0.04, -0.04]} material={mats.metal}>
          <sphereGeometry args={[0.028, 10, 10]} />
        </mesh>
      </group>
      {spec.enablePhysics && (
        <RigidBody
          ref={rbRef}
          type="kinematicPosition"
          colliders={false}
          position={[init.cx, init.cy, init.cz]}
          rotation={[0, init.worldYaw, 0]}
          friction={0.4}
          restitution={0.0}
        >
          <CuboidCollider args={[spec.leafW * 0.5, spec.leafH * 0.5, 0.032]} />
        </RigidBody>
      )}
    </>
  );
}

interface ColliderSpec {
  key: string;
  position: [number, number, number];
  args: [number, number, number]; // half-extents for CuboidCollider
  rotation?: [number, number, number];
}

function FurnitureMesh({ item, mats }: { item: FurnitureItem; mats: MaterialLibrary }) {
  const { x, y, z } = item.position;
  const { w, h, d } = item.size;
  const rot: [number, number, number] = [0, item.rotationY, 0];

  switch (item.kind) {
    case 'sofa':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, 0.22, 0]} castShadow receiveShadow material={mats.sofaFabric}>
            <boxGeometry args={[w, 0.34, d]} />
          </mesh>
          <mesh position={[0, 0.56, -d * 0.35]} castShadow receiveShadow material={mats.sofaFabric}>
            <boxGeometry args={[w, 0.44, 0.22]} />
          </mesh>
          <mesh position={[-w * 0.46, 0.38, 0]} castShadow material={mats.sofaFabric}>
            <boxGeometry args={[0.16, 0.42, d]} />
          </mesh>
          <mesh position={[w * 0.46, 0.38, 0]} castShadow material={mats.sofaFabric}>
            <boxGeometry args={[0.16, 0.42, d]} />
          </mesh>
          <mesh position={[0, 0.41, 0.06]} castShadow material={mats.linen}>
            <boxGeometry args={[w * 0.84, 0.08, d * 0.68]} />
          </mesh>
        </group>
      );
    case 'coffee_table':
    case 'dining_table':
    case 'desk':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, h - 0.03, 0]} castShadow receiveShadow material={mats.doorWood}>
            <boxGeometry args={[w, 0.06, d]} />
          </mesh>
          {[
            [-w * 0.42, -d * 0.38],
            [w * 0.42, -d * 0.38],
            [-w * 0.42, d * 0.38],
            [w * 0.42, d * 0.38],
          ].map(([lx, lz], i) => (
            <mesh key={i} position={[lx, (h - 0.06) * 0.5, lz]} castShadow material={mats.windowFrame}>
              <boxGeometry args={[0.055, h - 0.06, 0.055]} />
            </mesh>
          ))}
        </group>
      );
    case 'tv_unit':
      return (
        <mesh position={[x, y + h * 0.5, z]} rotation={rot} castShadow receiveShadow material={mats.doorWood}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
      );
    case 'television':
      return (
        <mesh position={[x, y + h * 0.5, z]} rotation={rot} castShadow material={mats.screen}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
      );
    case 'bed':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, 0.14, 0]} castShadow receiveShadow material={mats.doorWood}>
            <boxGeometry args={[w, 0.28, d]} />
          </mesh>
          <mesh position={[0, 0.38, 0.02]} castShadow receiveShadow material={mats.linen}>
            <boxGeometry args={[w * 0.95, 0.24, d * 0.94]} />
          </mesh>
          <mesh position={[0, 0.58, -d * 0.46]} castShadow material={mats.doorWood}>
            <boxGeometry args={[w, 0.78, 0.09]} />
          </mesh>
          <mesh position={[-w * 0.24, 0.54, -d * 0.33]} castShadow material={mats.ceramic}>
            <boxGeometry args={[w * 0.36, 0.12, 0.36]} />
          </mesh>
          <mesh position={[w * 0.24, 0.54, -d * 0.33]} castShadow material={mats.ceramic}>
            <boxGeometry args={[w * 0.36, 0.12, 0.36]} />
          </mesh>
        </group>
      );
    case 'bedside_table':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, h * 0.5, 0]} castShadow receiveShadow material={mats.doorWood}>
            <boxGeometry args={[w, h, d]} />
          </mesh>
          <mesh position={[0, h + 0.14, 0]} castShadow material={mats.ceramic}>
            <cylinderGeometry args={[0.09, 0.11, 0.24, 14]} />
          </mesh>
        </group>
      );
    case 'wardrobe':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, h * 0.5, 0]} castShadow receiveShadow material={mats.cabinet}>
            <boxGeometry args={[w, h, d]} />
          </mesh>
          <mesh position={[w * 0.51, h * 0.5, -0.06]} material={mats.metal}>
            <boxGeometry args={[0.025, 0.32, 0.025]} />
          </mesh>
          <mesh position={[w * 0.51, h * 0.5, 0.06]} material={mats.metal}>
            <boxGeometry args={[0.025, 0.32, 0.025]} />
          </mesh>
        </group>
      );
    case 'kitchen_counter':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, (h - 0.05) * 0.5, 0]} castShadow receiveShadow material={mats.cabinet}>
            <boxGeometry args={[w, h - 0.05, d]} />
          </mesh>
          <mesh position={[0, h - 0.025, 0]} castShadow receiveShadow material={mats.marbleFloor}>
            <boxGeometry args={[w + 0.04, 0.05, d + 0.04]} />
          </mesh>
        </group>
      );
    case 'kitchen_cabinet':
      return (
        <mesh position={[x, y + h * 0.5, z]} rotation={rot} castShadow material={mats.cabinet}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
      );
    case 'refrigerator':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, h * 0.5, 0]} castShadow receiveShadow material={mats.metal}>
            <boxGeometry args={[w, h, d]} />
          </mesh>
          <mesh position={[-w * 0.35, h * 0.56, d * 0.51]} material={mats.windowFrame}>
            <boxGeometry args={[0.03, 0.52, 0.03]} />
          </mesh>
        </group>
      );
    case 'washbasin':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, h * 0.45, 0]} castShadow receiveShadow material={mats.cabinet}>
            <boxGeometry args={[w, h * 0.9, d]} />
          </mesh>
          <mesh position={[0, h * 0.93, 0]} castShadow material={mats.ceramic}>
            <boxGeometry args={[w + 0.04, 0.08, d + 0.04]} />
          </mesh>
        </group>
      );
    case 'toilet':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, 0.21, 0.1]} castShadow material={mats.ceramic}>
            <boxGeometry args={[w * 0.85, 0.42, d * 0.65]} />
          </mesh>
          <mesh position={[0, 0.44, -d * 0.26]} castShadow material={mats.ceramic}>
            <boxGeometry args={[w * 0.92, h * 0.85, 0.22]} />
          </mesh>
        </group>
      );
    case 'shower':
      return (
        <group position={[x, y, z]} rotation={rot}>
          <mesh position={[0, 0.04, 0]} receiveShadow material={mats.ceramic}>
            <boxGeometry args={[w, 0.08, d]} />
          </mesh>
          <mesh position={[w * 0.48, h * 0.5, 0]} material={mats.glass}>
            <boxGeometry args={[0.03, h, d]} />
          </mesh>
        </group>
      );
    default:
      return null;
  }
}

export const ProceduralHouse: React.FC<ProceduralHouseProps> = ({
  structural,
  showRoof = true,
  showCeiling = true,
  showFurniture = true,
  enablePhysics = true,
  doorStates = {},
}) => {
  const mats = useMemo(() => createArchitecturalMaterials(), []);
  useEffect(() => () => mats.dispose(), [mats]);

  const floor = structural.floors?.[0] || { elevation: 0, slabThickness: 0.18, wallHeight: 3.15, hasCeiling: true };
  const bw = Math.max(2, structural.bounds?.width || 12);
  const bl = Math.max(2, structural.bounds?.length || 10);
  const wallH = floor.wallHeight || 3.15;
  const slabT = floor.slabThickness || 0.18;

  const { wallVisuals, wallColliders, doorSpecs } = useMemo(() => {
    const visuals: React.ReactNode[] = [];
    const colliders: ColliderSpec[] = [];
    const interactiveDoors: InteractiveDoorSpec[] = [];
    const allOps = structural.openings || [];
    const doorById = new Map((structural.doors || []).map((d) => [d.id, d]));

    for (const wall of structural.walls || []) {
      const { len, ux, uz, angleY } = wallBasis(wall);
      if (len < 0.05) continue;
      const { solidBoxes, openingSlots } = splitWallWithOpenings(wall, allOps);
      const wallMat = wall.isExterior ? mats.exteriorWall : mats.interiorWall;

      solidBoxes.forEach((seg, idx) => {
        // Extend wall piers at wall start/end by half wall thickness so corners seal seamlessly
        const extStart = seg.alongStart <= 0.02 ? wall.thickness * 0.5 : 0;
        const extEnd = seg.alongEnd >= len - 0.02 ? wall.thickness * 0.5 : 0;
        const a0 = seg.alongStart - extStart;
        const a1 = seg.alongEnd + extEnd;
        const midAlong = (a0 + a1) * 0.5;
        const segLen = a1 - a0;
        const segH = seg.top - seg.bottom;
        const cx = wall.start.x + ux * midAlong;
        const cz = wall.start.z + uz * midAlong;
        const cy = wall.elevation + seg.bottom + segH * 0.5;

        visuals.push(
          <mesh
            key={`${wall.id}_s_${idx}`}
            position={[cx, cy, cz]}
            rotation={[0, angleY, 0]}
            castShadow
            receiveShadow
            material={wallMat}
          >
            <boxGeometry args={[segLen, segH, wall.thickness]} />
          </mesh>
        );

        // Exact simplified collider box matching solid wall pier / sill / header
        // Door voids have ZERO wall collider -> controlled dynamically by InteractiveDoorLeaf!
        colliders.push({
          key: `col_${wall.id}_${idx}`,
          position: [cx, cy, cz],
          args: [segLen * 0.5, segH * 0.5, wall.thickness * 0.5],
          rotation: [0, angleY, 0],
        });
      });

      openingSlots.forEach((op, idx) => {
        const midAlong = (op.s + op.e) * 0.5;
        const cx = wall.start.x + ux * midAlong;
        const cz = wall.start.z + uz * midAlong;
        const frameT = 0.055;
        const frameD = wall.thickness + 0.035;

        if (op.kind === 'door') {
          const leftX = wall.start.x + ux * (op.s + frameT * 0.5);
          const leftZ = wall.start.z + uz * (op.s + frameT * 0.5);
          const rightX = wall.start.x + ux * (op.e - frameT * 0.5);
          const rightZ = wall.start.z + uz * (op.e - frameT * 0.5);
          const leafW = Math.max(0.5, op.width - frameT * 2);
          const leafH = op.height - frameT;

          const doorMeta = op.referenceId ? doorById.get(op.referenceId) : undefined;
          const doorId = doorMeta?.id || op.referenceId || op.id;
          const isEndHinge = doorMeta?.hingeSide === 'end';
          const localDir: 1 | -1 = isEndHinge ? -1 : 1;
          const hx = isEndHinge ? wall.start.x + ux * (op.e - frameT) : wall.start.x + ux * (op.s + frameT);
          const hz = isEndHinge ? wall.start.z + uz * (op.e - frameT) : wall.start.z + uz * (op.s + frameT);
          const swingOut = doorMeta?.swingDirection === 'left_out' || doorMeta?.swingDirection === 'right_out';
          // Exact 90° (±Math.PI / 2) full architectural swing!
          const openDelta = (swingOut ? -1 : 1) * (isEndHinge ? -1 : 1) * (Math.PI / 2);

          visuals.push(
            <group key={`${wall.id}_dframe_${idx}`}>
              <mesh position={[leftX, op.height * 0.5, leftZ]} rotation={[0, angleY, 0]} castShadow material={mats.doorWood}>
                <boxGeometry args={[frameT, op.height, frameD]} />
              </mesh>
              <mesh position={[rightX, op.height * 0.5, rightZ]} rotation={[0, angleY, 0]} castShadow material={mats.doorWood}>
                <boxGeometry args={[frameT, op.height, frameD]} />
              </mesh>
              <mesh position={[cx, op.height - frameT * 0.5, cz]} rotation={[0, angleY, 0]} castShadow material={mats.doorWood}>
                <boxGeometry args={[op.width, frameT, frameD]} />
              </mesh>
            </group>
          );

          interactiveDoors.push({
            id: doorId,
            key: `${wall.id}_dleaf_${idx}`,
            hingeX: hx,
            hingeZ: hz,
            leafW,
            leafH,
            localDir,
            baseAngleY: angleY,
            openDelta,
            enablePhysics,
          });
        } else if (op.kind === 'window') {
          const winCy = op.bottom + (op.top - op.bottom) * 0.5;
          const winH = op.top - op.bottom;
          const leftX = wall.start.x + ux * (op.s + frameT * 0.5);
          const leftZ = wall.start.z + uz * (op.s + frameT * 0.5);
          const rightX = wall.start.x + ux * (op.e - frameT * 0.5);
          const rightZ = wall.start.z + uz * (op.e - frameT * 0.5);

          visuals.push(
            <group key={`${wall.id}_w_${idx}`}>
              <mesh position={[leftX, winCy, leftZ]} rotation={[0, angleY, 0]} material={mats.windowFrame}>
                <boxGeometry args={[frameT, winH, frameD]} />
              </mesh>
              <mesh position={[rightX, winCy, rightZ]} rotation={[0, angleY, 0]} material={mats.windowFrame}>
                <boxGeometry args={[frameT, winH, frameD]} />
              </mesh>
              <mesh position={[cx, op.bottom + frameT * 0.5, cz]} rotation={[0, angleY, 0]} material={mats.windowFrame}>
                <boxGeometry args={[op.width + 0.05, frameT, frameD + 0.06]} />
              </mesh>
              <mesh position={[cx, op.top - frameT * 0.5, cz]} rotation={[0, angleY, 0]} material={mats.windowFrame}>
                <boxGeometry args={[op.width, frameT, frameD]} />
              </mesh>
              <mesh position={[cx, winCy, cz]} rotation={[0, angleY, 0]} material={mats.windowFrame}>
                <boxGeometry args={[0.035, winH - frameT * 2, 0.05]} />
              </mesh>
              <mesh position={[cx, winCy, cz]} rotation={[0, angleY, 0]} material={mats.glass}>
                <boxGeometry args={[op.width - frameT * 1.5, winH - frameT * 1.5, 0.025]} />
              </mesh>
            </group>
          );
          // Block walking through window opening!
          colliders.push({
            key: `col_win_${wall.id}_${idx}`,
            position: [cx, winCy, cz],
            args: [op.width * 0.5, winH * 0.5, 0.06],
            rotation: [0, angleY, 0],
          });
        }
      });
    }

    return { wallVisuals: visuals, wallColliders: colliders, doorSpecs: interactiveDoors };
  }, [structural, mats, enablePhysics]);

  const gableGeom = useMemo(() => {
    const roof = structural.roof || { type: 'gable', height: 1.45, overhang: 0.45 };
    const rh = Math.max(0.6, roof.height || 1.45);
    const ov = roof.overhang || 0.45;
    const x0 = -bw * 0.5 - ov;
    const x1 = bw * 0.5 + ov;
    const z0 = -bl * 0.5 - ov;
    const z1 = bl * 0.5 + ov;
    const baseY = wallH;
    const peakY = baseY + rh;
    const g = new THREE.BufferGeometry();
    const verts = new Float32Array([
      // South slope
      x0, baseY, z1, x1, baseY, z1, x1, peakY, 0,
      x0, baseY, z1, x1, peakY, 0, x0, peakY, 0,
      // North slope
      x1, baseY, z0, x0, baseY, z0, x0, peakY, 0,
      x1, baseY, z0, x0, peakY, 0, x1, peakY, 0,
      // West gable
      x0, baseY, z0, x0, baseY, z1, x0, peakY, 0,
      // East gable
      x1, baseY, z1, x1, baseY, z0, x1, peakY, 0,
    ]);
    const uvs = new Float32Array([
      0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
      0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1,
      0, 0, 1, 0, 0.5, 1,
      0, 0, 1, 0, 0.5, 1,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.computeVertexNormals();
    return g;
  }, [bw, bl, wallH, structural.roof]);

  useEffect(() => () => gableGeom.dispose(), [gableGeom]);

  const furniture = useMemo(() => (showFurniture ? generateRoomFurniture(structural) : []), [structural, showFurniture]);

  const roofType = structural.roof?.type || 'gable';

  return (
    <group name="archiverse_procedural_house">
      {/* Ground Exterior Yard Plane */}
      <mesh position={[0, -slabT - 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[Math.max(60, bw * 5), Math.max(60, bl * 5)]} />
        <meshStandardMaterial color="#18202c" roughness={0.96} metalness={0.02} />
      </mesh>
      <gridHelper args={[Math.max(40, bw * 3.5), 40, '#2b394f', '#1c2636']} position={[0, -slabT - 0.01, 0]} />

      {/* Foundation Concrete Slab */}
      <mesh position={[0, -slabT * 0.5, 0]} receiveShadow material={mats.concrete}>
        <boxGeometry args={[bw + 0.65, slabT, bl + 0.65]} />
      </mesh>

      {/* Per-room Interior Floor Surfaces */}
      {(structural.rooms || []).map((room) => {
        if (!room.polygon || room.polygon.length < 3) return null;
        const rb = polygonBounds(room.polygon);
        const fMat =
          room.floorMaterial === 'marble'
            ? mats.marbleFloor
            : room.floorMaterial === 'tile'
              ? mats.tileFloor
              : room.floorMaterial === 'concrete'
                ? mats.concrete
                : mats.woodFloor;
        return (
          <mesh key={room.id} position={[rb.cx, 0.008, rb.cz]} receiveShadow material={fMat}>
            <boxGeometry args={[rb.width, 0.016, rb.length]} />
          </mesh>
        );
      })}

      {/* Walls with Genuine Door & Window Cutouts */}
      {wallVisuals}

      {/* Interactive Hinged Doors (0° Closed <-> Full 90° Push-Away Open via [F]) */}
      {doorSpecs.map((spec) => (
        <InteractiveDoorLeaf
          key={spec.key}
          spec={spec}
          doorState={doorStates[spec.id]}
          mats={mats}
        />
      ))}

      {/* Staircases */}
      {(structural.staircases || []).map((st) => {
        const dx = st.end.x - st.start.x;
        const dz = st.end.z - st.start.z;
        const run = Math.max(1, Math.hypot(dx, dz));
        const ux = dx / run;
        const uz = dz / run;
        const angleY = -Math.atan2(uz, ux);
        const steps = Math.max(2, st.stepCount || 12);
        const tread = run / steps;
        const rise = st.totalRise / steps;
        return (
          <group key={st.id}>
            {Array.from({ length: steps }).map((_, i) => {
              const stepH = (i + 1) * rise;
              const sx = st.start.x + ux * (tread * (i + 0.5));
              const sz = st.start.z + uz * (tread * (i + 0.5));
              return (
                <mesh
                  key={i}
                  position={[sx, stepH * 0.5, sz]}
                  rotation={[0, angleY, 0]}
                  castShadow
                  receiveShadow
                  material={mats.concrete}
                >
                  <boxGeometry args={[tread, stepH, st.width]} />
                </mesh>
              );
            })}
          </group>
        );
      })}

      {/* Interior Warm Practical Ceiling Lights */}
      {(structural.rooms || []).slice(0, 6).map((room) => {
        const rb = polygonBounds(room.polygon);
        return (
          <React.Fragment key={`light_${room.id}`}>
            <pointLight
              position={[rb.cx, wallH - 0.32, rb.cz]}
              intensity={1.6}
              distance={8}
              decay={2}
              color="#ffefd6"
            />
            {showCeiling && (
              <mesh position={[rb.cx, wallH - 0.04, rb.cz]}>
                <cylinderGeometry args={[0.14, 0.16, 0.04, 16]} />
                <meshStandardMaterial color="#fff8e8" emissive="#ffebd0" emissiveIntensity={0.9} />
              </mesh>
            )}
          </React.Fragment>
        );
      })}

      {/* Toggleable Ceiling (extends over wall tops so house is completely sealed) */}
      {showCeiling && (
        <mesh position={[0, wallH + 0.05, 0]} receiveShadow material={mats.ceiling}>
          <boxGeometry args={[bw + 0.36, 0.1, bl + 0.36]} />
        </mesh>
      )}

      {/* Toggleable Roof */}
      {showRoof && roofType !== 'none' && (
        roofType === 'flat' ? (
          <mesh position={[0, wallH + 0.2, 0]} castShadow receiveShadow material={mats.concrete}>
            <boxGeometry args={[bw + 0.5, 0.2, bl + 0.5]} />
          </mesh>
        ) : (
          <mesh geometry={gableGeom} castShadow receiveShadow material={mats.roofShingle} />
        )
      )}

      {/* Room-Aware Furniture */}
      {furniture.map((item) => (
        <FurnitureMesh key={item.id} item={item} mats={mats} />
      ))}

      {/* Separate Simplified Static Rapier Physics Colliders */}
      {enablePhysics && (
        <RigidBody type="fixed" colliders={false} friction={0.8} restitution={0.0}>
          {/* Ground & Foundation Floor Collider (large safety slab so player can never fall off) */}
          <CuboidCollider position={[0, -slabT * 0.5, 0]} args={[Math.max(30, bw * 2.5), slabT * 0.5, Math.max(30, bl * 2.5)]} />

          {/* Wall piers, window sills, headers, and glazing barriers (doors are OPEN voids!) */}
          {wallColliders.map((c) => (
            <CuboidCollider key={c.key} position={c.position} args={c.args} rotation={c.rotation} />
          ))}

          {/* Solid furniture colliders */}
          {furniture
            .filter((f) => f.hasCollider)
            .map((f) => (
              <CuboidCollider
                key={`fc_${f.id}`}
                position={[f.position.x, f.position.y + f.size.h * 0.5, f.position.z]}
                args={[f.size.w * 0.5, f.size.h * 0.5, f.size.d * 0.5]}
                rotation={[0, f.rotationY, 0]}
              />
            ))}

          {/* Staircase step colliders */}
          {(structural.staircases || []).flatMap((st) => {
            const dx = st.end.x - st.start.x;
            const dz = st.end.z - st.start.z;
            const run = Math.max(1, Math.hypot(dx, dz));
            const ux = dx / run;
            const uz = dz / run;
            const angleY = -Math.atan2(uz, ux);
            const steps = Math.max(2, st.stepCount || 12);
            const tread = run / steps;
            const rise = st.totalRise / steps;
            return Array.from({ length: steps }).map((_, i) => {
              const stepH = (i + 1) * rise;
              const sx = st.start.x + ux * (tread * (i + 0.5));
              const sz = st.start.z + uz * (tread * (i + 0.5));
              return (
                <CuboidCollider
                  key={`sc_${st.id}_${i}`}
                  position={[sx, stepH * 0.5, sz]}
                  args={[tread * 0.5, stepH * 0.5, st.width * 0.5]}
                  rotation={[0, angleY, 0]}
                />
              );
            });
          })}
        </RigidBody>
      )}
    </group>
  );
};

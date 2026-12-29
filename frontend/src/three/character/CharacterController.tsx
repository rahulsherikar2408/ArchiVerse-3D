import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { CapsuleCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import type { Room, StructuralReconstruction } from '../../types/archiverse';
import { pointInPolygon2D, splitWallWithOpenings, wallBasis } from '../geometry/wallMath';
import { RiggedAvatar, type CharacterAnimState } from './RiggedAvatar';

export type PerspectiveMode = 'first' | 'third';

export interface TouchInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1 (forward positive)
  run: boolean;
  jumpPressed: boolean;
}

export interface PlayerTelemetry {
  x: number;
  y: number;
  z: number;
  yaw: number;
  roomName: string;
  speed: number;
}

export interface NearbyDoorInfo {
  id: string;
  label: string;
  distance: number;
}

/**
 * Compute exact ±90° (±π/2) door swing angle so the door ALWAYS opens AWAY
 * from the side the character is currently standing on (Minecraft-style).
 */
export function computePushAwayOpenDelta(
  playerX: number,
  playerZ: number,
  doorX: number,
  doorZ: number,
  wallAngleY: number,
  hingeSide: 'start' | 'end' = 'start'
): number {
  const localDir = hingeSide === 'end' ? -1 : 1;
  // In Three.js Y-rotation by wallAngleY, door local +Z normal points to (sin(angleY), cos(angleY)).
  const signedSide = (playerX - doorX) * Math.sin(wallAngleY) + (playerZ - doorZ) * Math.cos(wallAngleY);
  return (signedSide >= 0 ? 1 : -1) * localDir * (Math.PI / 2);
}

interface CharacterControllerProps {
  structural: StructuralReconstruction;
  perspective: PerspectiveMode;
  onTogglePerspective: () => void;
  onPointerLockChange: (locked: boolean) => void;
  onRoomChange: (roomName: string) => void;
  onNearbyDoorChange?: (door: NearbyDoorInfo | null) => void;
  onToggleDoor?: (doorId: string, openDelta: number) => void;
  telemetryRef?: React.MutableRefObject<PlayerTelemetry>;
  touchInputRef?: React.MutableRefObject<TouchInputState>;
}

interface WallAABB {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  yMin: number;
  yMax: number;
  cos: number;
  sin: number;
}

function rayIntersectLocalBox(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: WallAABB
): number | null {
  // Transform ray into box local space
  const rx = ox - box.cx;
  const rz = oz - box.cz;
  const lox = rx * box.cos - rz * box.sin;
  const loz = rx * box.sin + rz * box.cos;
  const ldx = dx * box.cos - dz * box.sin;
  const ldz = dx * box.sin + dz * box.cos;

  let tMin = 0;
  let tMax = 1;

  const checkAxis = (o: number, d: number, minB: number, maxB: number) => {
    if (Math.abs(d) < 1e-6) return o >= minB && o <= maxB;
    let t1 = (minB - o) / d;
    let t2 = (maxB - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMin <= tMax;
  };

  if (!checkAxis(lox, ldx, -box.hx, box.hx)) return null;
  if (!checkAxis(oy, dy, box.yMin, box.yMax)) return null;
  if (!checkAxis(loz, ldz, -box.hz, box.hz)) return null;
  return tMin >= 0 && tMin <= 1 ? tMin : null;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function mapKeyAction(e: KeyboardEvent): string | null {
  const code = e.code;
  const key = (e.key || '').toLowerCase();
  if (code === 'KeyW' || key === 'w' || code === 'ArrowUp' || key === 'arrowup') return 'forward';
  if (code === 'KeyS' || key === 's' || code === 'ArrowDown' || key === 'arrowdown') return 'backward';
  if (code === 'KeyA' || key === 'a' || code === 'ArrowLeft' || key === 'arrowleft') return 'left';
  if (code === 'KeyD' || key === 'd' || code === 'ArrowRight' || key === 'arrowright') return 'right';
  if (code === 'Space' || key === ' ') return 'jump';
  if (code === 'ShiftLeft' || code === 'ShiftRight' || key === 'shift') return 'run';
  return null;
}

export const CharacterController: React.FC<CharacterControllerProps> = ({
  structural,
  perspective,
  onTogglePerspective,
  onPointerLockChange,
  onRoomChange,
  onNearbyDoorChange,
  onToggleDoor,
  telemetryRef,
  touchInputRef,
}) => {
  const { camera, gl } = useThree();
  const bodyRef = useRef<RapierRigidBody>(null);
  const avatarGroupRef = useRef<THREE.Group>(null);
  const animStateRef = useRef<CharacterAnimState>('idle');

  const keysRef = useRef({
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    run: false,
  });
  const forwardVecRef = useRef(new THREE.Vector3());
  const rightVecRef = useRef(new THREE.Vector3());
  const yawRef = useRef(0);
  const pitchRef = useRef(-0.06);
  const avatarYawRef = useRef(0);
  const isPointerLockedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const lastRoomRef = useRef<string>('');
  const nearbyDoorIdRef = useRef<string | null>(null);
  const playerPosRef = useRef({ x: 0, z: 0 });
  const jumpCooldownRef = useRef(0);
  const camPosSmoothRef = useRef(new THREE.Vector3());
  const camInitializedRef = useRef(false);

  // Compute safe spawn point: just inside the main entrance facing into the house, or largest room centroid
  const spawnPoint = useMemo<[number, number, number]>(() => {
    const mainDoor = (structural.doors || []).find((d) => d.isMainEntrance) || (structural.doors || [])[0];
    if (mainDoor) {
      // Pull slightly toward building center (0, 0) so we spawn cleanly inside the house!
      const dx = -mainDoor.position.x;
      const dz = -mainDoor.position.z;
      const mag = Math.hypot(dx, dz) || 1;
      const sx = mainDoor.position.x + (dx / mag) * 1.15;
      const sz = mainDoor.position.z + (dz / mag) * 1.15;
      return [sx, 0.2, sz];
    }
    const largest = [...(structural.rooms || [])].sort((a, b) => b.area - a.area)[0];
    if (largest?.centroid) {
      return [largest.centroid.x, 0.2, largest.centroid.z];
    }
    return [0, 0.2, 0];
  }, [structural]);

  // Precompute wall boxes for zero-allocation third-person camera collision avoidance
  const cameraWallBoxes = useMemo<WallAABB[]>(() => {
    const boxes: WallAABB[] = [];
    const allOps = structural.openings || [];
    for (const wall of structural.walls || []) {
      const { len, ux, uz, angleY } = wallBasis(wall);
      if (len < 0.05) continue;
      const cos = Math.cos(angleY);
      const sin = Math.sin(angleY);
      const { solidBoxes } = splitWallWithOpenings(wall, allOps);
      for (const seg of solidBoxes) {
        const midAlong = (seg.alongStart + seg.alongEnd) * 0.5;
        boxes.push({
          cx: wall.start.x + ux * midAlong,
          cz: wall.start.z + uz * midAlong,
          hx: (seg.alongEnd - seg.alongStart) * 0.5 + 0.08,
          hz: wall.thickness * 0.5 + 0.08,
          yMin: wall.elevation + seg.bottom,
          yMax: wall.elevation + seg.top,
          cos,
          sin,
        });
      }
    }
    return boxes;
  }, [structural]);

  // Input listeners (keyboard capture phase supporting both e.code & e.key, pointer lock, drag fallback)
  useEffect(() => {
    const dom = gl.domElement;

    const clearKeys = () => {
      const k = keysRef.current;
      k.forward = false;
      k.backward = false;
      k.left = false;
      k.right = false;
      k.jump = false;
      k.run = false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const action = mapKeyAction(e);
      if (action) {
        if (action === 'jump' || e.code.startsWith('Arrow')) {
          e.preventDefault();
        }
        keysRef.current[action as keyof typeof keysRef.current] = true;
        return;
      }

      if ((e.code === 'KeyV' || e.key.toLowerCase() === 'v') && !e.repeat) {
        onTogglePerspective();
        return;
      }

      if ((e.code === 'KeyF' || e.key.toLowerCase() === 'f') && !e.repeat) {
        const doorId = nearbyDoorIdRef.current;
        if (doorId && onToggleDoor) {
          const door = (structural.doors || []).find((d) => d.id === doorId);
          const wall = door ? (structural.walls || []).find((w) => w.id === door.wallId) : undefined;
          const angleY = wall ? wallBasis(wall).angleY : 0;
          const delta = door
            ? computePushAwayOpenDelta(
                playerPosRef.current.x,
                playerPosRef.current.z,
                door.position.x,
                door.position.z,
                angleY,
                door.hingeSide === 'end' ? 'end' : 'start'
              )
            : Math.PI / 2;
          onToggleDoor(doorId, delta);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const action = mapKeyAction(e);
      if (action) {
        keysRef.current[action as keyof typeof keysRef.current] = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden) clearKeys();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!isPointerLockedRef.current && !isDraggingRef.current) return;
      const sensitivity = 0.0024;
      yawRef.current -= e.movementX * sensitivity;
      pitchRef.current = THREE.MathUtils.clamp(pitchRef.current - e.movementY * sensitivity, -1.18, 1.15);
    };
    const onPointerLockChangeEvt = () => {
      const locked = document.pointerLockElement === dom;
      isPointerLockedRef.current = locked;
      if (!locked) isDraggingRef.current = false;
      onPointerLockChange(locked);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) isDraggingRef.current = true;
    };
    const onMouseUp = () => {
      isDraggingRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    dom.addEventListener('mousedown', onMouseDown);
    document.addEventListener('pointerlockchange', onPointerLockChangeEvt);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      dom.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('pointerlockchange', onPointerLockChangeEvt);
      if (document.pointerLockElement === dom) {
        document.exitPointerLock?.();
      }
    };
  }, [gl.domElement, onTogglePerspective, onPointerLockChange, onToggleDoor, structural]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const body = bodyRef.current;
    if (!body) return;

    const pos = body.translation();
    const vel = body.linvel();
    jumpCooldownRef.current = Math.max(0, jumpCooldownRef.current - dt);

    // Safety net: respawn cleanly if ever knocked below slab
    if (pos.y < -3) {
      body.setTranslation({ x: spawnPoint[0], y: 0.3, z: spawnPoint[2] }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      return;
    }

    // Gather movement input (keyboard + optional touch joystick)
    const keys = keysRef.current;
    const touch = touchInputRef?.current;
    let forward = (keys.forward ? 1 : 0) - (keys.backward ? 1 : 0);
    let strafe = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (touch) {
      if (Math.abs(touch.moveY) > 0.08) forward = touch.moveY;
      if (Math.abs(touch.moveX) > 0.08) strafe = touch.moveX;
    }

    const inputLen = Math.hypot(forward, strafe);
    if (inputLen > 1) {
      forward /= inputLen;
      strafe /= inputLen;
    }

    const isRunning = Boolean(keys.run || touch?.run);
    const speed = inputLen > 0.04 ? (isRunning ? 5.8 : 3.2) : 0;

    // Derive horizontal movement basis directly from the active look yaw (XZ plane)
    const sinY = Math.sin(yawRef.current);
    const cosY = Math.cos(yawRef.current);
    const fwd = forwardVecRef.current.set(-sinY, 0, -cosY);
    const right = rightVecRef.current.crossVectors(fwd, WORLD_UP).normalize();
    const moveX = (fwd.x * forward + right.x * strafe) * speed;
    const moveZ = (fwd.z * forward + right.z * strafe) * speed;

    // Grounded estimate using capsule bottom position & vertical velocity
    const isGrounded = Math.abs(vel.y) < 0.22 && pos.y < 1.25;
    let nextVy = vel.y;
    const wantJump = Boolean(keys.jump || touch?.jumpPressed);
    if (wantJump && isGrounded && jumpCooldownRef.current <= 0) {
      nextVy = 5.2;
      jumpCooldownRef.current = 0.45;
      if (touch) touch.jumpPressed = false;
    }

    body.setLinvel({ x: moveX, y: nextVy, z: moveZ }, true);

    // Update animation state & third-person avatar orientation
    const horizSpeed = Math.hypot(moveX, moveZ);
    if (!isGrounded && Math.abs(vel.y) > 0.55) {
      animStateRef.current = 'jump';
    } else if (horizSpeed > 4.2) {
      animStateRef.current = 'run';
    } else if (horizSpeed > 0.25) {
      animStateRef.current = 'walk';
    } else {
      animStateRef.current = 'idle';
    }

    if (horizSpeed > 0.25) {
      const targetAngle = Math.atan2(moveX, moveZ);
      let diff = targetAngle - avatarYawRef.current;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      avatarYawRef.current += diff * Math.min(1, dt * 12);
    }

    if (avatarGroupRef.current) {
      avatarGroupRef.current.rotation.y = avatarYawRef.current;
    }

    // Room indicator detection (point-in-polygon)
    let detectedRoom = 'Exterior';
    for (const room of (structural.rooms || []) as Room[]) {
      if (room.polygon?.length >= 3 && pointInPolygon2D(pos.x, pos.z, room.polygon)) {
        detectedRoom = room.name;
        break;
      }
    }
    if (detectedRoom !== lastRoomRef.current) {
      lastRoomRef.current = detectedRoom;
      onRoomChange(detectedRoom);
    }

    // Nearest door detection within 2.5m reach for [F] open/close interaction
    let bestDoor: NearbyDoorInfo | null = null;
    const doorsList = structural.doors || [];
    for (const d of doorsList) {
      const dist = Math.hypot(pos.x - d.position.x, pos.z - d.position.z);
      if (dist <= 2.5 && (!bestDoor || dist < bestDoor.distance)) {
        bestDoor = {
          id: d.id,
          label: d.isMainEntrance ? 'Main Entrance' : 'Door',
          distance: dist,
        };
      }
    }
    const nextDoorId = bestDoor?.id || null;
    if (nextDoorId !== nearbyDoorIdRef.current) {
      nearbyDoorIdRef.current = nextDoorId;
      onNearbyDoorChange?.(bestDoor);
    }

    if (telemetryRef) {
      telemetryRef.current = { x: pos.x, y: pos.y, z: pos.z, yaw: yawRef.current, roomName: detectedRoom, speed: horizSpeed };
    }
    playerPosRef.current.x = pos.x;
    playerPosRef.current.z = pos.z;

    // Camera placement — seamless switching preserving exact body position!
    const wallH = structural.floors?.[0]?.wallHeight || 2.8;
    const targetCamPos = new THREE.Vector3();

    if (perspective === 'first') {
      // Eye height ~1.62m above feet
      targetCamPos.set(pos.x, pos.y + 1.56, pos.z);
      camera.position.copy(targetCamPos);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = yawRef.current;
      camera.rotation.x = pitchRef.current;
      camera.rotation.z = 0;
      camPosSmoothRef.current.copy(targetCamPos);
    } else {
      // Third-person over-shoulder orbit camera with REAL wall collision avoidance
      const anchorX = pos.x;
      const anchorY = pos.y + 1.48;
      const anchorZ = pos.z;
      const desiredDist = 3.2;
      const cp = Math.cos(pitchRef.current * 0.75);
      const sp = Math.sin(pitchRef.current * 0.75);

      // Desired camera behind look direction
      const dirX = sinY * cp;
      const dirY = Math.max(0.18, -sp + 0.25);
      const dirZ = cosY * cp;
      const norm = Math.hypot(dirX, dirY, dirZ) || 1;
      const ox = (dirX / norm) * desiredDist;
      const oy = (dirY / norm) * desiredDist;
      const oz = (dirZ / norm) * desiredDist;

      let closestT = 1.0;
      for (const box of cameraWallBoxes) {
        const hit = rayIntersectLocalBox(anchorX, anchorY, anchorZ, ox, oy, oz, box);
        if (hit !== null && hit < closestT) {
          closestT = hit;
        }
      }
      const safeDistFactor = Math.max(0.18, closestT - 0.14);
      targetCamPos.set(
        anchorX + ox * safeDistFactor,
        Math.min(wallH - 0.18, Math.max(0.55, anchorY + oy * safeDistFactor)),
        anchorZ + oz * safeDistFactor
      );

      if (!camInitializedRef.current) {
        camPosSmoothRef.current.copy(targetCamPos);
        camInitializedRef.current = true;
      } else {
        camPosSmoothRef.current.lerp(targetCamPos, Math.min(1, dt * 14));
      }
      camera.position.copy(camPosSmoothRef.current);
      camera.lookAt(anchorX, pos.y + 1.32, anchorZ);
    }
  });

  return (
    <RigidBody
      ref={bodyRef}
      position={spawnPoint}
      type="dynamic"
      colliders={false}
      mass={72}
      friction={0.0}
      restitution={0.0}
      linearDamping={0.1}
      enabledRotations={[false, false, false]}
      canSleep={false}
    >
      {/* Capsule collider: radius 0.22m (0.44m wide) glides smoothly through every doorway */}
      <CapsuleCollider args={[0.52, 0.22]} position={[0, 0.74, 0]} />
      <group ref={avatarGroupRef}>
        <RiggedAvatar animStateRef={animStateRef} visible={perspective === 'third'} />
      </group>
    </RigidBody>
  );
};

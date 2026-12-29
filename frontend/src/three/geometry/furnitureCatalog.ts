import type { Door, StructuralReconstruction, Wall } from '../../types/archiverse';
import { polygonBounds } from './wallMath';

export interface FurnitureItem {
  id: string;
  roomId: string;
  kind:
    | 'sofa'
    | 'coffee_table'
    | 'tv_unit'
    | 'television'
    | 'bed'
    | 'bedside_table'
    | 'wardrobe'
    | 'kitchen_counter'
    | 'kitchen_cabinet'
    | 'refrigerator'
    | 'dining_table'
    | 'washbasin'
    | 'toilet'
    | 'shower'
    | 'desk';
  position: { x: number; y: number; z: number };
  size: { w: number; h: number; d: number };
  rotationY: number;
  hasCollider: boolean;
}

interface Rect2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

type Side = 'north' | 'south' | 'west' | 'east';

function itemFootprint(x: number, z: number, w: number, d: number, rotY: number, pad = 0): Rect2D {
  // Handle cardinal rotations cleanly (0/PI keep w,d; ±PI/2 swap w,d)
  const swap = Math.abs(Math.sin(rotY)) > 0.7;
  const hw = (swap ? d : w) * 0.5 + pad;
  const hd = (swap ? w : d) * 0.5 + pad;
  return { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd };
}

function rectsOverlap(a: Rect2D, b: Rect2D): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function buildDoorClearanceZones(doors: Door[], walls: Wall[]): Rect2D[] {
  const wallMap = new Map(walls.map((w) => [w.id, w]));
  const zones: Rect2D[] = [];
  for (const d of doors) {
    const wl = wallMap.get(d.wallId);
    const isHoriz = wl ? Math.abs(wl.end.z - wl.start.z) < Math.abs(wl.end.x - wl.start.x) : true;
    const halfAlong = Math.max(0.7, d.width * 0.5 + 0.45); // extra side clearance so player walks comfortably past jambs
    const halfAcross = Math.max(1.25, d.width + 0.45); // covers full 90° door swing + standing room on BOTH sides!
    if (isHoriz) {
      zones.push({
        minX: d.position.x - halfAlong,
        maxX: d.position.x + halfAlong,
        minZ: d.position.z - halfAcross,
        maxZ: d.position.z + halfAcross,
      });
    } else {
      zones.push({
        minX: d.position.x - halfAcross,
        maxX: d.position.x + halfAcross,
        minZ: d.position.z - halfAlong,
        maxZ: d.position.z + halfAlong,
      });
    }
  }
  return zones;
}

function countDoorsOnSide(side: Side, b: ReturnType<typeof polygonBounds>, doors: Door[]): number {
  const tol = 0.65;
  let c = 0;
  for (const d of doors) {
    const px = d.position.x;
    const pz = d.position.z;
    if (side === 'north' && Math.abs(pz - b.minZ) <= tol && px >= b.minX - 0.3 && px <= b.maxX + 0.3) c++;
    if (side === 'south' && Math.abs(pz - b.maxZ) <= tol && px >= b.minX - 0.3 && px <= b.maxX + 0.3) c++;
    if (side === 'west' && Math.abs(px - b.minX) <= tol && pz >= b.minZ - 0.3 && pz <= b.maxZ + 0.3) c++;
    if (side === 'east' && Math.abs(px - b.maxX) <= tol && pz >= b.minZ - 0.3 && pz <= b.maxZ + 0.3) c++;
  }
  return c;
}

function rankSidesByDoorFreedom(b: ReturnType<typeof polygonBounds>, doors: Door[]): Side[] {
  const sides: Side[] = ['north', 'west', 'east', 'south'];
  return sides.sort((a, c) => countDoorsOnSide(a, b, doors) - countDoorsOnSide(c, b, doors));
}

function wallPose(
  side: Side,
  b: ReturnType<typeof polygonBounds>,
  depth: number,
  wallOffset: number,
  alongOffset = 0
): { x: number; z: number; rotY: number } {
  // Returns position with item's BACK facing the selected wall and FRONT facing into the room center.
  switch (side) {
    case 'north':
      return { x: b.cx + alongOffset, z: b.minZ + wallOffset + depth * 0.5, rotY: 0 };
    case 'south':
      return { x: b.cx + alongOffset, z: b.maxZ - wallOffset - depth * 0.5, rotY: Math.PI };
    case 'west':
      return { x: b.minX + wallOffset + depth * 0.5, z: b.cz + alongOffset, rotY: Math.PI / 2 };
    case 'east':
      return { x: b.maxX - wallOffset - depth * 0.5, z: b.cz + alongOffset, rotY: -Math.PI / 2 };
  }
}

function oppositeSide(side: Side): Side {
  if (side === 'north') return 'south';
  if (side === 'south') return 'north';
  if (side === 'west') return 'east';
  return 'west';
}

export function generateRoomFurniture(structural: StructuralReconstruction): FurnitureItem[] {
  const items: FurnitureItem[] = [];
  const doors = structural.doors || [];
  const walls = structural.walls || [];
  const doorZones = buildDoorClearanceZones(doors, walls);
  let seq = 1;

  for (const room of structural.rooms || []) {
    if (!room.polygon || room.polygon.length < 3) continue;
    const b = polygonBounds(room.polygon);
    const wallMargin = 0.24; // clears interior half-wall thickness + trim cleanly
    const roomInnerRect: Rect2D = {
      minX: b.minX + wallMargin,
      maxX: b.maxX - wallMargin,
      minZ: b.minZ + wallMargin,
      maxZ: b.maxZ - wallMargin,
    };
    const innerW = roomInnerRect.maxX - roomInnerRect.minX;
    const innerL = roomInnerRect.maxZ - roomInnerRect.minZ;
    if (innerW < 1.3 || innerL < 1.3) continue;

    const placedRects: Rect2D[] = [];

    const tryAdd = (
      kind: FurnitureItem['kind'],
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rotationY = 0,
      hasCollider = true,
      skipDoorCheck = false,
      itemGap = 0.22,
      reserveSpace = hasCollider
    ): boolean => {
      const fp = itemFootprint(x, z, w, d, rotationY, 0);
      // Must fit strictly inside room walls
      if (
        fp.minX < roomInnerRect.minX ||
        fp.maxX > roomInnerRect.maxX ||
        fp.minZ < roomInnerRect.minZ ||
        fp.maxZ > roomInnerRect.maxZ
      ) {
        return false;
      }
      // Never block any door swing / walkway clearance zone
      if (!skipDoorCheck && reserveSpace) {
        const doorCheck = itemFootprint(x, z, w, d, rotationY, 0.08);
        if (doorZones.some((dz) => rectsOverlap(doorCheck, dz))) {
          return false;
        }
      }
      // Never collide with other furniture (keeps walkable aisles)
      if (reserveSpace) {
        const padded = itemFootprint(x, z, w, d, rotationY, itemGap);
        if (placedRects.some((pr) => rectsOverlap(padded, pr))) {
          return false;
        }
        placedRects.push(fp);
      }

      items.push({
        id: `furn_${seq++}`,
        roomId: room.id,
        kind,
        position: { x, y, z },
        size: { w, h, d },
        rotationY,
        hasCollider,
      });
      return true;
    };

    const rankedSides = rankSidesByDoorFreedom(b, doors);

    const tryAlongWall = (
      kind: FurnitureItem['kind'],
      side: Side,
      w: number,
      h: number,
      d: number,
      hasCollider = true
    ): { x: number; z: number; rotY: number } | null => {
      const span = side === 'north' || side === 'south' ? innerW : innerL;
      const maxShift = Math.max(0, (span - w) * 0.5 - 0.12);
      const shifts = [0, -maxShift * 0.5, maxShift * 0.5, -maxShift, maxShift];
      for (const shift of shifts) {
        const pose = wallPose(side, b, d, wallMargin, shift);
        if (tryAdd(kind, pose.x, 0, pose.z, w, h, d, pose.rotY, hasCollider)) {
          return pose;
        }
      }
      return null;
    };

    switch (room.type) {
      case 'living_room': {
        // Place sofa against the most door-free wall (never blocking room entries!)
        let placedSofa: { side: Side; pose: { x: number; z: number; rotY: number }; w: number } | null = null;
        for (const side of rankedSides) {
          const span = side === 'north' || side === 'south' ? innerW : innerL;
          const sofaW = Math.min(2.2, span * 0.52);
          if (sofaW < 1.35) continue;
          const pose = tryAlongWall('sofa', side, sofaW, 0.84, 0.86);
          if (pose) {
            placedSofa = { side, pose, w: sofaW };
            break;
          }
        }
        if (placedSofa) {
          const { side, pose, w: sofaW } = placedSofa;
          // Forward direction pointing from sofa toward room center
          const fx = side === 'west' ? 1 : side === 'east' ? -1 : 0;
          const fz = side === 'north' ? 1 : side === 'south' ? -1 : 0;
          tryAdd(
            'coffee_table',
            pose.x + fx * 1.15,
            0,
            pose.z + fz * 1.15,
            Math.min(1.1, sofaW * 0.52),
            0.42,
            0.58,
            pose.rotY,
            true,
            false,
            0.32
          );
          const opp = oppositeSide(side);
          const tvSpan = opp === 'north' || opp === 'south' ? innerW : innerL;
          const tvW = Math.min(1.75, tvSpan * 0.45);
          const tvPose = tryAlongWall('tv_unit', opp, tvW, 0.48, 0.42);
          if (tvPose) {
            tryAdd('television', tvPose.x, 0.56, tvPose.z, Math.min(1.3, tvW * 0.78), 0.78, 0.06, tvPose.rotY, false, true, 0);
          }
        }
        break;
      }

      case 'master_bedroom':
      case 'bedroom': {
        const bedD = Math.min(2.0, Math.min(innerW, innerL) * 0.62);
        let placedBed: { side: Side; pose: { x: number; z: number; rotY: number }; w: number } | null = null;
        for (const side of rankedSides) {
          const span = side === 'north' || side === 'south' ? innerW : innerL;
          const bedW = room.type === 'master_bedroom' ? Math.min(1.8, span * 0.48) : Math.min(1.4, span * 0.44);
          if (bedW < 1.1 || bedD < 1.6) continue;
          const pose = tryAlongWall('bed', side, bedW, 0.54, bedD);
          if (pose) {
            placedBed = { side, pose, w: bedW };
            break;
          }
        }
        if (placedBed) {
          const { side, pose, w: bedW } = placedBed;
          const alongX = side === 'north' || side === 'south' ? 1 : 0;
          const alongZ = alongX === 1 ? 0 : 1;
          const sideDist = bedW * 0.5 + 0.36;
          const headOffset = (bedD * 0.5 - 0.24);
          const backX = side === 'west' ? -1 : side === 'east' ? 1 : 0;
          const backZ = side === 'north' ? -1 : side === 'south' ? 1 : 0;
          tryAdd('bedside_table', pose.x + alongX * sideDist + backX * headOffset, 0, pose.z + alongZ * sideDist + backZ * headOffset, 0.44, 0.5, 0.42, pose.rotY, true, false, 0.1);
          tryAdd('bedside_table', pose.x - alongX * sideDist + backX * headOffset, 0, pose.z - alongZ * sideDist + backZ * headOffset, 0.44, 0.5, 0.42, pose.rotY, true, false, 0.1);
        }
        for (const side of rankedSides) {
          if (placedBed && side === placedBed.side) continue;
          const span = side === 'north' || side === 'south' ? innerW : innerL;
          const wLen = Math.min(1.45, span * 0.42);
          if (wLen >= 0.9 && tryAlongWall('wardrobe', side, wLen, 2.05, 0.56)) {
            break;
          }
        }
        break;
      }

      case 'kitchen': {
        for (const side of rankedSides) {
          const span = side === 'north' || side === 'south' ? innerW : innerL;
          const bankLen = Math.min(2.6, span * 0.62);
          if (bankLen < 1.3) continue;
          const cPose = tryAlongWall('kitchen_counter', side, bankLen, 0.9, 0.6);
          if (cPose) {
            tryAdd('kitchen_cabinet', cPose.x, 1.56, cPose.z, bankLen, 0.68, 0.34, cPose.rotY, false, true, 0);
            break;
          }
        }
        // Refrigerator tucked in a door-free corner
        const corners: Array<[number, number, number]> = [
          [roomInnerRect.maxX - 0.42, roomInnerRect.minZ + 0.42, 0],
          [roomInnerRect.minX + 0.42, roomInnerRect.minZ + 0.42, 0],
          [roomInnerRect.maxX - 0.42, roomInnerRect.maxZ - 0.42, Math.PI],
          [roomInnerRect.minX + 0.42, roomInnerRect.maxZ - 0.42, Math.PI],
        ];
        for (const [cx, cz, ry] of corners) {
          if (tryAdd('refrigerator', cx, 0, cz, 0.72, 1.88, 0.72, ry, true, false, 0.2)) break;
        }
        // Dining table only if generous room remains after counters & doors
        if (innerW >= 3.2 && innerL >= 3.2) {
          tryAdd('dining_table', b.cx, 0, b.cz, 1.45, 0.76, 0.88, 0, true, false, 0.75);
        }
        break;
      }

      case 'dining_room':
        tryAdd('dining_table', b.cx, 0, b.cz, Math.min(1.85, innerW * 0.56), 0.76, Math.min(0.95, innerL * 0.42), 0, true, false, 0.65);
        break;

      case 'bathroom': {
        const shW = Math.min(0.92, Math.min(innerW, innerL) * 0.42);
        const corners: Array<[number, number]> = [
          [roomInnerRect.minX + shW * 0.5 + 0.04, roomInnerRect.minZ + shW * 0.5 + 0.04],
          [roomInnerRect.maxX - shW * 0.5 - 0.04, roomInnerRect.minZ + shW * 0.5 + 0.04],
          [roomInnerRect.minX + shW * 0.5 + 0.04, roomInnerRect.maxZ - shW * 0.5 - 0.04],
          [roomInnerRect.maxX - shW * 0.5 - 0.04, roomInnerRect.maxZ - shW * 0.5 - 0.04],
        ];
        for (const [cx, cz] of corners) {
          if (tryAdd('shower', cx, 0, cz, shW, 2.0, shW, 0, false, false, 0.15, true)) break;
        }
        for (const side of rankedSides) {
          if (tryAlongWall('washbasin', side, 0.68, 0.84, 0.46)) break;
        }
        for (const side of rankedSides) {
          if (tryAlongWall('toilet', side, 0.42, 0.78, 0.64)) break;
        }
        break;
      }

      case 'study':
        for (const side of rankedSides) {
          const span = side === 'north' || side === 'south' ? innerW : innerL;
          if (tryAlongWall('desk', side, Math.min(1.4, span * 0.52), 0.75, 0.62)) break;
        }
        break;

      default:
        break;
    }
  }

  return items;
}

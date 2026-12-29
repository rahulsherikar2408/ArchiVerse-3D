import { polygonBounds } from './wallMath.js';

/**
 * Deterministic, wall-scoring, door-clearance-safe furniture layout engine.
 * Computes full 2D swing/walkway clearance rectangles for every door so no sofa, bed,
 * wardrobe, or table ever blocks a doorway or traps the walkthrough character.
 */

function itemFootprint(x, z, w, d, rotY, pad = 0) {
  const swap = Math.abs(Math.sin(rotY)) > 0.7;
  const hw = (swap ? d : w) * 0.5 + pad;
  const hd = (swap ? w : d) * 0.5 + pad;
  return { minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd };
}

function rectsOverlap(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function buildDoorClearanceZones(doors, walls) {
  const wallMap = new Map(walls.map((w) => [w.id, w]));
  const zones = [];
  for (const d of doors) {
    const wl = wallMap.get(d.wallId);
    const isHoriz = wl ? Math.abs(wl.end.z - wl.start.z) < Math.abs(wl.end.x - wl.start.x) : true;
    const halfAlong = Math.max(0.7, d.width * 0.5 + 0.45);
    const halfAcross = Math.max(1.25, d.width + 0.45);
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

function countDoorsOnSide(side, b, doors) {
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

function rankSidesByDoorFreedom(b, doors) {
  return ['north', 'west', 'east', 'south'].sort(
    (a, c) => countDoorsOnSide(a, b, doors) - countDoorsOnSide(c, b, doors)
  );
}

function wallPose(side, b, depth, wallOffset, alongOffset = 0) {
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

function oppositeSide(side) {
  if (side === 'north') return 'south';
  if (side === 'south') return 'north';
  if (side === 'west') return 'east';
  return 'west';
}

export function generateRoomFurniture(structural) {
  const items = [];
  const doors = structural.doors || [];
  const walls = structural.walls || [];
  const doorZones = buildDoorClearanceZones(doors, walls);
  let seq = 1;

  for (const room of structural.rooms || []) {
    if (!room.polygon || room.polygon.length < 3) continue;
    const b = polygonBounds(room.polygon);
    const wallMargin = 0.24;
    const roomInnerRect = {
      minX: b.minX + wallMargin,
      maxX: b.maxX - wallMargin,
      minZ: b.minZ + wallMargin,
      maxZ: b.maxZ - wallMargin,
    };
    const innerW = roomInnerRect.maxX - roomInnerRect.minX;
    const innerL = roomInnerRect.maxZ - roomInnerRect.minZ;
    if (innerW < 1.3 || innerL < 1.3) continue;

    const placedRects = [];

    const tryAdd = (
      kind,
      x,
      y,
      z,
      w,
      h,
      d,
      rotationY = 0,
      hasCollider = true,
      skipDoorCheck = false,
      itemGap = 0.22,
      reserveSpace = hasCollider
    ) => {
      const fp = itemFootprint(x, z, w, d, rotationY, 0);
      if (
        fp.minX < roomInnerRect.minX ||
        fp.maxX > roomInnerRect.maxX ||
        fp.minZ < roomInnerRect.minZ ||
        fp.maxZ > roomInnerRect.maxZ
      ) {
        return false;
      }
      if (!skipDoorCheck && reserveSpace) {
        const doorCheck = itemFootprint(x, z, w, d, rotationY, 0.08);
        if (doorZones.some((dz) => rectsOverlap(doorCheck, dz))) {
          return false;
        }
      }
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
        position: { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)), z: Number(z.toFixed(3)) },
        size: { w: Number(w.toFixed(3)), h: Number(h.toFixed(3)), d: Number(d.toFixed(3)) },
        rotationY,
      });
      return true;
    };

    const rankedSides = rankSidesByDoorFreedom(b, doors);

    const tryAlongWall = (kind, side, w, h, d, hasCollider = true) => {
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

    const t = room.type;

    if (t === 'living_room') {
      let placedSofa = null;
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
        const fx = side === 'west' ? 1 : side === 'east' ? -1 : 0;
        const fz = side === 'north' ? 1 : side === 'south' ? -1 : 0;
        tryAdd('coffee_table', pose.x + fx * 1.15, 0, pose.z + fz * 1.15, Math.min(1.1, sofaW * 0.52), 0.42, 0.58, pose.rotY, true, false, 0.32);
        const opp = oppositeSide(side);
        const tvSpan = opp === 'north' || opp === 'south' ? innerW : innerL;
        const tvW = Math.min(1.75, tvSpan * 0.45);
        const tvPose = tryAlongWall('tv_unit', opp, tvW, 0.48, 0.42);
        if (tvPose) {
          tryAdd('television', tvPose.x, 0.56, tvPose.z, Math.min(1.3, tvW * 0.78), 0.78, 0.06, tvPose.rotY, false, true, 0);
        }
      }
    } else if (t === 'master_bedroom' || t === 'bedroom') {
      const bedD = Math.min(2.0, Math.min(innerW, innerL) * 0.62);
      let placedBed = null;
      for (const side of rankedSides) {
        const span = side === 'north' || side === 'south' ? innerW : innerL;
        const bedW = t === 'master_bedroom' ? Math.min(1.8, span * 0.48) : Math.min(1.4, span * 0.44);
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
        const headOffset = bedD * 0.5 - 0.24;
        const backX = side === 'west' ? -1 : side === 'east' ? 1 : 0;
        const backZ = side === 'north' ? -1 : side === 'south' ? 1 : 0;
        tryAdd('bedside_table', pose.x + alongX * sideDist + backX * headOffset, 0, pose.z + alongZ * sideDist + backZ * headOffset, 0.44, 0.5, 0.42, pose.rotY, true, false, 0.1);
        tryAdd('bedside_table', pose.x - alongX * sideDist + backX * headOffset, 0, pose.z - alongZ * sideDist + backZ * headOffset, 0.44, 0.5, 0.42, pose.rotY, true, false, 0.1);
      }
      for (const side of rankedSides) {
        if (placedBed && side === placedBed.side) continue;
        const span = side === 'north' || side === 'south' ? innerW : innerL;
        const wLen = Math.min(1.45, span * 0.42);
        if (wLen >= 0.9 && tryAlongWall('wardrobe', side, wLen, 2.05, 0.56)) break;
      }
    } else if (t === 'kitchen') {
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
      const corners = [
        [roomInnerRect.maxX - 0.42, roomInnerRect.minZ + 0.42, 0],
        [roomInnerRect.minX + 0.42, roomInnerRect.minZ + 0.42, 0],
        [roomInnerRect.maxX - 0.42, roomInnerRect.maxZ - 0.42, Math.PI],
        [roomInnerRect.minX + 0.42, roomInnerRect.maxZ - 0.42, Math.PI],
      ];
      for (const [cx, cz, ry] of corners) {
        if (tryAdd('refrigerator', cx, 0, cz, 0.72, 1.88, 0.72, ry, true, false, 0.2)) break;
      }
      if (innerW >= 3.2 && innerL >= 3.2) {
        tryAdd('dining_table', b.cx, 0, b.cz, 1.45, 0.76, 0.88, 0, true, false, 0.75);
      }
    } else if (t === 'dining_room') {
      tryAdd('dining_table', b.cx, 0, b.cz, Math.min(1.85, innerW * 0.56), 0.76, Math.min(0.95, innerL * 0.42), 0, true, false, 0.65);
    } else if (t === 'bathroom') {
      const shW = Math.min(0.92, Math.min(innerW, innerL) * 0.42);
      const corners = [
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
    } else if (t === 'study') {
      for (const side of rankedSides) {
        const span = side === 'north' || side === 'south' ? innerW : innerL;
        if (tryAlongWall('desk', side, Math.min(1.4, span * 0.52), 0.75, 0.62)) break;
      }
    }
  }

  return items;
}

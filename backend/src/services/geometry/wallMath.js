/**
 * Shared wall geometry math & opening splitting helpers.
 * Coordinate system: right-handed Y-up in meters (X horizontal, Y elevation, Z depth).
 */

export function wallLength(wall) {
  const dx = wall.end.x - wall.start.x;
  const dz = wall.end.z - wall.start.z;
  return Math.hypot(dx, dz);
}

export function wallBasis(wall) {
  const len = wallLength(wall);
  if (len < 1e-6) {
    return { len: 0, ux: 1, uz: 0, nx: 0, nz: 1, angleY: 0 };
  }
  const ux = (wall.end.x - wall.start.x) / len;
  const uz = (wall.end.z - wall.start.z) / len;
  // Normal pointing 90° left in XZ
  const nx = -uz;
  const nz = ux;
  // Three.js Y-rotation aligning local +X axis along (ux, 0, uz)
  const angleY = -Math.atan2(uz, ux);
  return { len, ux, uz, nx, nz, angleY };
}

/**
 * Split a wall segment into disjoint solid wall box sub-segments around its openings,
 * leaving genuine empty voids for doors and windows!
 *
 * Returns:
 * - solidBoxes: array of { alongStart, alongEnd, bottom, top, role }
 * - openingSlots: array of validated opening descriptors aligned to wall
 */
export function splitWallWithOpenings(wall, allOpenings = []) {
  const len = wallLength(wall);
  if (len < 0.05) return { solidBoxes: [], openingSlots: [] };

  const wallOps = allOpenings
    .filter((op) => op.wallId === wall.id)
    .map((op) => {
      const s = Math.max(0.02, Math.min(len - 0.05, Number(op.offsetAlongWall || 0)));
      const e = Math.max(s + 0.1, Math.min(len - 0.02, s + Number(op.width || 0)));
      const bottom = Math.max(0, Math.min(wall.height - 0.1, Number(op.bottomOffset || 0)));
      const top = Math.max(bottom + 0.1, Math.min(wall.height, bottom + Number(op.height || 0)));
      return {
        ...op,
        s,
        e,
        width: e - s,
        bottom,
        top,
      };
    })
    .sort((a, b) => a.s - b.s);

  // Deduplicate/clamp any minor overlaps strictly
  const cleanOps = [];
  for (const op of wallOps) {
    if (cleanOps.length === 0) {
      cleanOps.push(op);
      continue;
    }
    const prev = cleanOps[cleanOps.length - 1];
    if (op.s < prev.e + 0.04) {
      const shiftedS = prev.e + 0.04;
      if (op.e - shiftedS >= 0.3) {
        cleanOps.push({ ...op, s: shiftedS, width: op.e - shiftedS });
      }
      continue;
    }
    cleanOps.push(op);
  }

  const solidBoxes = [];
  let cursor = 0;

  for (const op of cleanOps) {
    if (op.s - cursor > 0.015) {
      solidBoxes.push({
        alongStart: cursor,
        alongEnd: op.s,
        bottom: 0,
        top: wall.height,
        role: 'pier',
      });
    }
    // Sill beneath window
    if (op.bottom > 0.015) {
      solidBoxes.push({
        alongStart: op.s,
        alongEnd: op.e,
        bottom: 0,
        top: op.bottom,
        role: 'sill',
      });
    }
    // Lintel / header above door or window
    if (wall.height - op.top > 0.015) {
      solidBoxes.push({
        alongStart: op.s,
        alongEnd: op.e,
        bottom: op.top,
        top: wall.height,
        role: 'header',
      });
    }
    cursor = op.e;
  }

  if (len - cursor > 0.015) {
    solidBoxes.push({
      alongStart: cursor,
      alongEnd: len,
      bottom: 0,
      top: wall.height,
      role: 'pier',
    });
  }

  return { solidBoxes, openingSlots: cleanOps };
}

export function polygonBounds(poly) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return { minX, maxX, minZ, maxZ, width: maxX - minX, length: maxZ - minZ, cx: (minX + maxX) * 0.5, cz: (minZ + maxZ) * 0.5 };
}

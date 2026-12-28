import { polygonBounds } from './wallMath.js';

/**
 * Deterministic room-aware furniture layout generator.
 * Keeps clear walkways around door positions and scales/omits items cleanly when a room is compact.
 * Returns normalized furniture item specs:
 * { id, roomId, kind, position: {x, y, z}, rotationY, size: {w, h, d}, color, material }
 */
function dist2D(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

function isNearAnyDoor(x, z, doors, clearance = 1.05) {
  return doors.some((d) => dist2D(x, z, d.position.x, d.position.z) < clearance);
}

export function generateRoomFurniture(structural) {
  const items = [];
  const doors = structural.doors || [];
  let seq = 1;

  for (const room of structural.rooms || []) {
    if (!room.polygon || room.polygon.length < 3) continue;
    const b = polygonBounds(room.polygon);
    const pad = 0.42;
    const innerW = b.width - pad * 2;
    const innerL = b.length - pad * 2;
    if (innerW < 1.2 || innerL < 1.2) continue;

    const add = (kind, x, y, z, w, h, d, rotationY = 0) => {
      if (x - w * 0.5 < b.minX + 0.14 || x + w * 0.5 > b.maxX - 0.14) return;
      if (z - d * 0.5 < b.minZ + 0.14 || z + d * 0.5 > b.maxZ - 0.14) return;
      items.push({
        id: `furn_${seq++}`,
        roomId: room.id,
        kind,
        position: { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)), z: Number(z.toFixed(3)) },
        size: { w: Number(w.toFixed(3)), h: Number(h.toFixed(3)), d: Number(d.toFixed(3)) },
        rotationY,
      });
    };

    const t = room.type;

    if (t === 'living_room') {
      // Sofa centered against the back wall furthest from doors, facing room center
      const sofaW = Math.min(2.3, innerW * 0.56);
      const sofaZ = b.minZ + pad + 0.52;
      const sofaX = b.cx;
      if (!isNearAnyDoor(sofaX, sofaZ, doors, 0.9)) {
        add('sofa', sofaX, 0, sofaZ, sofaW, 0.82, 0.88, 0);
        add('coffee_table', sofaX, 0, sofaZ + 1.05, Math.min(1.15, sofaW * 0.55), 0.42, 0.6, 0);
      }
      // TV unit opposite sofa
      const tvZ = b.maxZ - pad - 0.25;
      if (b.length > 3.2 && !isNearAnyDoor(sofaX, tvZ, doors, 1.0)) {
        add('tv_unit', sofaX, 0, tvZ, Math.min(1.9, innerW * 0.5), 0.48, 0.42, Math.PI);
        add('television', sofaX, 0.56, tvZ + 0.04, Math.min(1.35, innerW * 0.36), 0.78, 0.06, Math.PI);
      }
    } else if (t === 'master_bedroom' || t === 'bedroom') {
      const bedW = t === 'master_bedroom' ? Math.min(1.85, innerW * 0.52) : Math.min(1.45, innerW * 0.48);
      const bedD = Math.min(2.0, innerL * 0.58);
      const bedX = b.cx;
      const bedZ = b.minZ + pad + bedD * 0.5;
      if (!isNearAnyDoor(bedX, bedZ, doors, 0.95)) {
        add('bed', bedX, 0, bedZ, bedW, 0.52, bedD, 0);
        // Bedside tables flanking headboard
        if (bedX - bedW * 0.5 - 0.55 > b.minX + 0.2) {
          add('bedside_table', bedX - bedW * 0.5 - 0.34, 0, b.minZ + pad + 0.26, 0.45, 0.5, 0.42, 0);
        }
        if (bedX + bedW * 0.5 + 0.55 < b.maxX - 0.2) {
          add('bedside_table', bedX + bedW * 0.5 + 0.34, 0, b.minZ + pad + 0.26, 0.45, 0.5, 0.42, 0);
        }
      }
      // Wardrobe along side wall away from doors
      const wardX = b.minX + pad + 0.3;
      const wardZ = b.maxZ - pad - 0.85;
      if (innerW > 2.6 && !isNearAnyDoor(wardX, wardZ, doors, 1.0)) {
        add('wardrobe', wardX, 0, wardZ, 0.58, 2.05, Math.min(1.5, innerL * 0.42), 0);
      }
    } else if (t === 'kitchen') {
      // Counter + cabinet bank along north or east wall
      const bankLen = Math.min(2.8, innerW * 0.65);
      const bankZ = b.maxZ - pad - 0.32;
      if (!isNearAnyDoor(b.cx + 0.3, bankZ, doors, 0.85)) {
        add('kitchen_counter', b.cx + 0.25, 0, bankZ, bankLen, 0.9, 0.62, Math.PI);
        add('kitchen_cabinet', b.cx + 0.25, 1.55, bankZ + 0.12, bankLen, 0.68, 0.36, Math.PI);
      }
      // Refrigerator in far corner
      const fx = b.maxX - pad - 0.38;
      const fz = b.minZ + pad + 0.38;
      if (!isNearAnyDoor(fx, fz, doors, 0.9)) {
        add('refrigerator', fx, 0, fz, 0.72, 1.85, 0.72, 0);
      }
      // Dining table if space permits
      if (innerW >= 3.0 && innerL >= 3.2) {
        const dx = b.cx - 0.35;
        const dz = b.cz - 0.15;
        if (!isNearAnyDoor(dx, dz, doors, 0.9)) {
          add('dining_table', dx, 0, dz, 1.5, 0.76, 0.9, 0);
        }
      }
    } else if (t === 'dining_room') {
      add('dining_table', b.cx, 0, b.cz, Math.min(1.9, innerW * 0.6), 0.76, Math.min(1.0, innerL * 0.42), 0);
    } else if (t === 'bathroom') {
      // Shower in far corner
      const shW = Math.min(0.95, innerW * 0.45);
      add('shower', b.minX + 0.18 + shW * 0.5, 0, b.minZ + 0.18 + shW * 0.5, shW, 2.0, shW, 0);
      // Washbasin along opposite edge
      const wx = b.maxX - 0.52;
      const wz = b.minZ + 0.42;
      if (!isNearAnyDoor(wx, wz, doors, 0.65)) {
        add('washbasin', wx, 0, wz, 0.72, 0.84, 0.48, 0);
      }
      // Toilet
      const tx = b.maxX - 0.46;
      const tz = b.maxZ - 0.55;
      if (innerL > 1.8 && !isNearAnyDoor(tx, tz, doors, 0.7)) {
        add('toilet', tx, 0, tz, 0.42, 0.78, 0.68, Math.PI);
      }
    } else if (t === 'study') {
      add('desk', b.cx, 0, b.minZ + pad + 0.35, Math.min(1.4, innerW * 0.55), 0.75, 0.65, 0);
    }
  }

  return items;
}

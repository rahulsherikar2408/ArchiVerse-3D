import type { Door, StructuralReconstruction } from '../../types/archiverse';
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

function nearDoor(x: number, z: number, doors: Door[], clearance = 1.0): boolean {
  return doors.some((d) => Math.hypot(x - d.position.x, z - d.position.z) < clearance);
}

export function generateRoomFurniture(structural: StructuralReconstruction): FurnitureItem[] {
  const items: FurnitureItem[] = [];
  const doors = structural.doors || [];
  let seq = 1;

  for (const room of structural.rooms || []) {
    if (!room.polygon || room.polygon.length < 3) continue;
    const b = polygonBounds(room.polygon);
    const pad = 0.42;
    const innerW = b.width - pad * 2;
    const innerL = b.length - pad * 2;
    if (innerW < 1.2 || innerL < 1.2) continue;

    const add = (
      kind: FurnitureItem['kind'],
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rotationY = 0,
      hasCollider = true
    ) => {
      if (x - w * 0.5 < b.minX + 0.14 || x + w * 0.5 > b.maxX - 0.14) return;
      if (z - d * 0.5 < b.minZ + 0.14 || z + d * 0.5 > b.maxZ - 0.14) return;
      items.push({
        id: `furn_${seq++}`,
        roomId: room.id,
        kind,
        position: { x, y, z },
        size: { w, h, d },
        rotationY,
        hasCollider,
      });
    };

    switch (room.type) {
      case 'living_room': {
        const sofaW = Math.min(2.3, innerW * 0.56);
        const sofaZ = b.minZ + pad + 0.52;
        if (!nearDoor(b.cx, sofaZ, doors, 0.9)) {
          add('sofa', b.cx, 0, sofaZ, sofaW, 0.84, 0.9, 0);
          add('coffee_table', b.cx, 0, sofaZ + 1.05, Math.min(1.18, sofaW * 0.55), 0.42, 0.62, 0);
        }
        const tvZ = b.maxZ - pad - 0.25;
        if (b.length > 3.2 && !nearDoor(b.cx, tvZ, doors, 1.0)) {
          add('tv_unit', b.cx, 0, tvZ, Math.min(1.9, innerW * 0.5), 0.48, 0.42, Math.PI);
          add('television', b.cx, 0.56, tvZ + 0.04, Math.min(1.38, innerW * 0.36), 0.8, 0.06, Math.PI, false);
        }
        break;
      }
      case 'master_bedroom':
      case 'bedroom': {
        const bedW = room.type === 'master_bedroom' ? Math.min(1.85, innerW * 0.52) : Math.min(1.45, innerW * 0.48);
        const bedD = Math.min(2.05, innerL * 0.58);
        const bedZ = b.minZ + pad + bedD * 0.5;
        if (!nearDoor(b.cx, bedZ, doors, 0.95)) {
          add('bed', b.cx, 0, bedZ, bedW, 0.54, bedD, 0);
          if (b.cx - bedW * 0.5 - 0.55 > b.minX + 0.2) {
            add('bedside_table', b.cx - bedW * 0.5 - 0.34, 0, b.minZ + pad + 0.26, 0.45, 0.5, 0.42, 0);
          }
          if (b.cx + bedW * 0.5 + 0.55 < b.maxX - 0.2) {
            add('bedside_table', b.cx + bedW * 0.5 + 0.34, 0, b.minZ + pad + 0.26, 0.45, 0.5, 0.42, 0);
          }
        }
        const wardX = b.minX + pad + 0.3;
        const wardZ = b.maxZ - pad - 0.85;
        if (innerW > 2.6 && !nearDoor(wardX, wardZ, doors, 1.0)) {
          add('wardrobe', wardX, 0, wardZ, 0.58, 2.08, Math.min(1.5, innerL * 0.42), 0);
        }
        break;
      }
      case 'kitchen': {
        const bankLen = Math.min(2.8, innerW * 0.65);
        const bankZ = b.maxZ - pad - 0.32;
        if (!nearDoor(b.cx + 0.3, bankZ, doors, 0.85)) {
          add('kitchen_counter', b.cx + 0.25, 0, bankZ, bankLen, 0.9, 0.62, Math.PI);
          add('kitchen_cabinet', b.cx + 0.25, 1.56, bankZ + 0.12, bankLen, 0.68, 0.36, Math.PI, false);
        }
        const fx = b.maxX - pad - 0.38;
        const fz = b.minZ + pad + 0.38;
        if (!nearDoor(fx, fz, doors, 0.9)) {
          add('refrigerator', fx, 0, fz, 0.74, 1.88, 0.74, 0);
        }
        if (innerW >= 3.0 && innerL >= 3.2 && !nearDoor(b.cx - 0.35, b.cz - 0.15, doors, 0.9)) {
          add('dining_table', b.cx - 0.35, 0, b.cz - 0.15, 1.5, 0.76, 0.9, 0);
        }
        break;
      }
      case 'dining_room':
        add('dining_table', b.cx, 0, b.cz, Math.min(1.9, innerW * 0.6), 0.76, Math.min(1.0, innerL * 0.42), 0);
        break;
      case 'bathroom': {
        const shW = Math.min(0.95, innerW * 0.45);
        add('shower', b.minX + 0.18 + shW * 0.5, 0, b.minZ + 0.18 + shW * 0.5, shW, 2.0, shW, 0, false);
        const wx = b.maxX - 0.52;
        const wz = b.minZ + 0.42;
        if (!nearDoor(wx, wz, doors, 0.65)) {
          add('washbasin', wx, 0, wz, 0.72, 0.84, 0.48, 0);
        }
        const tx = b.maxX - 0.46;
        const tz = b.maxZ - 0.55;
        if (innerL > 1.8 && !nearDoor(tx, tz, doors, 0.7)) {
          add('toilet', tx, 0, tz, 0.42, 0.78, 0.68, Math.PI);
        }
        break;
      }
      case 'study':
        add('desk', b.cx, 0, b.minZ + pad + 0.35, Math.min(1.4, innerW * 0.55), 0.75, 0.65, 0);
        break;
      default:
        break;
    }
  }

  return items;
}

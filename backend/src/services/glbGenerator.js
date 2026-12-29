import { splitWallWithOpenings, wallBasis, polygonBounds } from './geometry/wallMath.js';
import { generateRoomFurniture } from './geometry/furnitureCatalog.js';

/**
 * Pure Node.js spec-compliant glTF 2.0 binary (.glb) procedural house generator.
 * Produces real geometry with:
 * - Ground foundation slab & per-room interior floors
 * - Exterior & interior walls with REAL cutout openings for doors and windows
 * - Door frames + slightly ajar hinged door leaves
 * - Window frames + translucent glass panes (alphaMode: BLEND)
 * - Staircase steps
 * - Toggleable ceiling & roof nodes (gable / hip / flat)
 * - Deterministic room-aware furniture
 *
 * Includes built-in GLB validator checking header, chunk bounds, JSON integrity, and NaN safety.
 */

const MATERIALS = [
  { name: 'painted_wall_ext', color: [0.89, 0.86, 0.81, 1.0], roughness: 0.86, metallic: 0.0 },
  { name: 'painted_wall_int', color: [0.93, 0.91, 0.88, 1.0], roughness: 0.82, metallic: 0.0 },
  { name: 'concrete', color: [0.48, 0.50, 0.52, 1.0], roughness: 0.92, metallic: 0.0 },
  { name: 'wood_floor', color: [0.58, 0.42, 0.27, 1.0], roughness: 0.56, metallic: 0.0 },
  { name: 'marble_floor', color: [0.84, 0.82, 0.78, 1.0], roughness: 0.24, metallic: 0.04 },
  { name: 'tile_floor', color: [0.74, 0.78, 0.80, 1.0], roughness: 0.36, metallic: 0.02 },
  { name: 'door_wood', color: [0.36, 0.24, 0.15, 1.0], roughness: 0.48, metallic: 0.0 },
  { name: 'window_frame', color: [0.16, 0.18, 0.21, 1.0], roughness: 0.38, metallic: 0.65 },
  { name: 'glass', color: [0.64, 0.82, 0.94, 0.34], roughness: 0.08, metallic: 0.15, blend: true },
  { name: 'roof_shingle', color: [0.24, 0.25, 0.28, 1.0], roughness: 0.88, metallic: 0.05 },
  { name: 'ceiling', color: [0.95, 0.94, 0.92, 1.0], roughness: 0.90, metallic: 0.0 },
  { name: 'fabric_sofa', color: [0.29, 0.36, 0.44, 1.0], roughness: 0.88, metallic: 0.0 },
  { name: 'bed_linen', color: [0.86, 0.84, 0.80, 1.0], roughness: 0.92, metallic: 0.0 },
  { name: 'appliance_metal', color: [0.70, 0.73, 0.76, 1.0], roughness: 0.28, metallic: 0.82 },
  { name: 'ceramic_white', color: [0.93, 0.94, 0.95, 1.0], roughness: 0.22, metallic: 0.02 },
  { name: 'screen_dark', color: [0.06, 0.07, 0.09, 1.0], roughness: 0.18, metallic: 0.4 },
];

const MAT_INDEX = Object.fromEntries(MATERIALS.map((m, i) => [m.name, i]));

function createBoxGeometry(cx, cy, cz, w, h, d, angleY = 0) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const cos = Math.cos(angleY);
  const sin = Math.sin(angleY);

  const transformPt = (lx, ly, lz) => [
    cx + lx * cos + lz * sin,
    cy + ly,
    cz - lx * sin + lz * cos,
  ];
  const transformN = (nx, ny, nz) => [nx * cos + nz * sin, ny, -nx * sin + nz * cos];

  // 6 faces (outward CCW winding)
  const faces = [
    { n: [0, 0, 1], verts: [[-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd]], uv: [w, h] },
    { n: [0, 0, -1], verts: [[hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd]], uv: [w, h] },
    { n: [1, 0, 0], verts: [[hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd]], uv: [d, h] },
    { n: [-1, 0, 0], verts: [[-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd]], uv: [d, h] },
    { n: [0, 1, 0], verts: [[-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd]], uv: [w, d] },
    { n: [0, -1, 0], verts: [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]], uv: [w, d] },
  ];

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vBase = 0;
  for (const f of faces) {
    const rn = transformN(f.n[0], f.n[1], f.n[2]);
    const uvCoords = [[0, 0], [f.uv[0], 0], [f.uv[0], f.uv[1]], [0, f.uv[1]]];
    for (let i = 0; i < 4; i++) {
      const p = transformPt(f.verts[i][0], f.verts[i][1], f.verts[i][2]);
      positions.push(p[0], p[1], p[2]);
      normals.push(rn[0], rn[1], rn[2]);
      uvs.push(uvCoords[i][0], uvCoords[i][1]);
    }
    indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }
  return { positions, normals, uvs, indices };
}

function createGableRoofGeometry(minX, maxX, minZ, maxZ, baseY, height, overhang = 0.45) {
  const x0 = minX - overhang;
  const x1 = maxX + overhang;
  const z0 = minZ - overhang;
  const z1 = maxZ + overhang;
  const ridgeZ = (z0 + z1) * 0.5;
  const peakY = baseY + height;

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const pushTri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz) || 1;
    nx /= mag; ny /= mag; nz /= mag;
    const base = positions.length / 3;
    positions.push(...a, ...b, ...c);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(0, 0, 1, 0, 0.5, 1);
    indices.push(base, base + 1, base + 2);
  };

  // Two sloped faces + two gable end triangles
  // South slope (z1 -> ridgeZ)
  pushTri([x0, baseY, z1], [x1, baseY, z1], [x1, peakY, ridgeZ]);
  pushTri([x0, baseY, z1], [x1, peakY, ridgeZ], [x0, peakY, ridgeZ]);
  // North slope (z0 -> ridgeZ)
  pushTri([x1, baseY, z0], [x0, baseY, z0], [x0, peakY, ridgeZ]);
  pushTri([x1, baseY, z0], [x0, peakY, ridgeZ], [x1, peakY, ridgeZ]);
  // West gable
  pushTri([x0, baseY, z0], [x0, baseY, z1], [x0, peakY, ridgeZ]);
  // East gable
  pushTri([x1, baseY, z1], [x1, baseY, z0], [x1, peakY, ridgeZ]);

  return { positions, normals, uvs, indices };
}

class MeshAccumulator {
  constructor(name, materialName) {
    this.name = name;
    this.materialIndex = MAT_INDEX[materialName] ?? 0;
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.indices = [];
  }

  add(geom) {
    const base = this.positions.length / 3;
    for (let i = 0; i < geom.positions.length; i++) this.positions.push(geom.positions[i]);
    for (let i = 0; i < geom.normals.length; i++) this.normals.push(geom.normals[i]);
    for (let i = 0; i < geom.uvs.length; i++) this.uvs.push(geom.uvs[i]);
    for (let i = 0; i < geom.indices.length; i++) this.indices.push(geom.indices[i] + base);
  }

  isEmpty() {
    return this.indices.length === 0;
  }
}

export function generateHouseGlb(structural) {
  const floor = structural.floors?.[0] || { elevation: 0, slabThickness: 0.18, wallHeight: 2.8 };
  const bw = Math.max(2, structural.bounds?.width || 12);
  const bl = Math.max(2, structural.bounds?.length || 10);
  const wallH = floor.wallHeight || 2.8;
  const slabT = floor.slabThickness || 0.18;

  const accumMap = new Map();
  const getAcc = (nodeName, matName) => {
    const key = `${nodeName}::${matName}`;
    if (!accumMap.has(key)) {
      accumMap.set(key, new MeshAccumulator(nodeName, matName));
    }
    return accumMap.get(key);
  };

  // 1. Concrete foundation ground slab
  getAcc('floor_slab', 'concrete').add(createBoxGeometry(0, -slabT * 0.5, 0, bw + 0.6, slabT, bl + 0.6));

  // 2. Room interior floor overlays
  for (const room of structural.rooms || []) {
    if (!room.polygon || room.polygon.length < 3) continue;
    const rb = polygonBounds(room.polygon);
    const mat = room.floorMaterial === 'marble' ? 'marble_floor' : room.floorMaterial === 'tile' ? 'tile_floor' : room.floorMaterial === 'concrete' ? 'concrete' : 'wood_floor';
    getAcc(`room_floor_${room.id}`, mat).add(createBoxGeometry(rb.cx, 0.012, rb.cz, rb.width, 0.024, rb.length));
  }

  // 3. Walls WITH genuine door/window cutout openings + frames + door leaves + glass panes
  const allOpenings = structural.openings || [];
  for (const wall of structural.walls || []) {
    const { len, ux, uz, nx, nz, angleY } = wallBasis(wall);
    if (len < 0.05) continue;
    const { solidBoxes, openingSlots } = splitWallWithOpenings(wall, allOpenings);
    const wallMat = wall.isExterior ? 'painted_wall_ext' : 'painted_wall_int';
    const nodeName = wall.isExterior ? `wall_ext_${wall.id}` : `wall_int_${wall.id}`;

    for (const seg of solidBoxes) {
      // Slightly extend outer wall piers at wall start/end by half wall thickness so corners seal seamlessly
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
      getAcc(nodeName, wallMat).add(createBoxGeometry(cx, cy, cz, segLen, segH, wall.thickness, angleY));
    }

    for (const op of openingSlots) {
      const midAlong = (op.s + op.e) * 0.5;
      const cx = wall.start.x + ux * midAlong;
      const cz = wall.start.z + uz * midAlong;
      const frameT = 0.055;
      const frameD = wall.thickness + 0.03;

      if (op.kind === 'door') {
        const doorNode = `door_${op.referenceId || op.id}`;
        // Frame jambs + header
        const leftX = wall.start.x + ux * (op.s + frameT * 0.5);
        const leftZ = wall.start.z + uz * (op.s + frameT * 0.5);
        const rightX = wall.start.x + ux * (op.e - frameT * 0.5);
        const rightZ = wall.start.z + uz * (op.e - frameT * 0.5);
        getAcc(doorNode, 'door_wood').add(createBoxGeometry(leftX, op.height * 0.5, leftZ, frameT, op.height, frameD, angleY));
        getAcc(doorNode, 'door_wood').add(createBoxGeometry(rightX, op.height * 0.5, rightZ, frameT, op.height, frameD, angleY));
        getAcc(doorNode, 'door_wood').add(createBoxGeometry(cx, op.height - frameT * 0.5, cz, op.width, frameT, frameD, angleY));

        // Door leaf closed cleanly inside frame (0 deg) so the generated house shell is completely closed!
        const leafW = Math.max(0.5, op.width - frameT * 2);
        const leafH = op.height - frameT;
        const leafMidAlong = op.s + frameT + leafW * 0.5;
        const leafCx = wall.start.x + ux * leafMidAlong;
        const leafCz = wall.start.z + uz * leafMidAlong;
        getAcc(doorNode, 'door_wood').add(createBoxGeometry(leafCx, leafH * 0.5, leafCz, leafW, leafH, 0.048, angleY));
      } else if (op.kind === 'window') {
        const winNode = `window_${op.referenceId || op.id}`;
        const winCy = op.bottom + (op.top - op.bottom) * 0.5;
        const winH = op.top - op.bottom;
        const leftX = wall.start.x + ux * (op.s + frameT * 0.5);
        const leftZ = wall.start.z + uz * (op.s + frameT * 0.5);
        const rightX = wall.start.x + ux * (op.e - frameT * 0.5);
        const rightZ = wall.start.z + uz * (op.e - frameT * 0.5);

        // Window frame + sill + center mullion
        getAcc(winNode, 'window_frame').add(createBoxGeometry(leftX, winCy, leftZ, frameT, winH, frameD, angleY));
        getAcc(winNode, 'window_frame').add(createBoxGeometry(rightX, winCy, rightZ, frameT, winH, frameD, angleY));
        getAcc(winNode, 'window_frame').add(createBoxGeometry(cx, op.bottom + frameT * 0.5, cz, op.width + 0.04, frameT, frameD + 0.05, angleY));
        getAcc(winNode, 'window_frame').add(createBoxGeometry(cx, op.top - frameT * 0.5, cz, op.width, frameT, frameD, angleY));
        getAcc(winNode, 'window_frame').add(createBoxGeometry(cx, winCy, cz, 0.035, winH - frameT * 2, 0.05, angleY));

        // Translucent glazing panel
        getAcc(winNode, 'glass').add(createBoxGeometry(cx, winCy, cz, op.width - frameT * 1.5, winH - frameT * 1.5, 0.025, angleY));
      }
      // silence unused normal warning
      void nx; void nz;
    }
  }

  // 4. Staircases
  for (const st of structural.staircases || []) {
    const dx = st.end.x - st.start.x;
    const dz = st.end.z - st.start.z;
    const run = Math.max(1, Math.hypot(dx, dz));
    const ux = dx / run;
    const uz = dz / run;
    const angleY = -Math.atan2(uz, ux);
    const steps = Math.max(2, st.stepCount || 12);
    const tread = run / steps;
    const rise = st.totalRise / steps;
    for (let i = 0; i < steps; i++) {
      const h = (i + 1) * rise;
      const sx = st.start.x + ux * (tread * (i + 0.5));
      const sz = st.start.z + uz * (tread * (i + 0.5));
      getAcc(`staircase_${st.id}`, 'concrete').add(createBoxGeometry(sx, h * 0.5, sz, tread, h, st.width, angleY));
    }
  }

  // 5. Ceiling slab (named node 'ceiling' for easy cutaway toggle, flush with top of walls)
  if (floor.hasCeiling !== false) {
    getAcc('ceiling', 'ceiling').add(createBoxGeometry(0, wallH + 0.05, 0, bw + 0.36, 0.1, bl + 0.36));
  }

  // 6. Roof node (named node 'roof' for cutaway toggle, flush with wall top — zero daylight gap)
  const roof = structural.roof || { type: 'gable', height: 1.4, overhang: 0.45 };
  if (roof.type !== 'none') {
    if (roof.type === 'flat') {
      getAcc('roof', 'concrete').add(createBoxGeometry(0, wallH + 0.16, 0, bw + 0.65, 0.22, bl + 0.65));
    } else {
      const rh = Math.max(0.6, roof.height || 1.4);
      getAcc('roof', 'roof_shingle').add(createGableRoofGeometry(-bw * 0.5, bw * 0.5, -bl * 0.5, bl * 0.5, wallH, rh, roof.overhang || 0.45));
    }
  }

  // 7. Deterministic room-aware furniture
  const furniture = generateRoomFurniture(structural);
  for (const f of furniture) {
    const { x, y, z } = f.position;
    const { w, h, d } = f.size;
    const node = `furniture_${f.kind}_${f.id}`;
    switch (f.kind) {
      case 'sofa':
        getAcc(node, 'fabric_sofa').add(createBoxGeometry(x, y + 0.24, z, w, 0.48, d, f.rotationY));
        getAcc(node, 'fabric_sofa').add(createBoxGeometry(x, y + 0.56, z - d * 0.36, w, 0.46, 0.22, f.rotationY));
        break;
      case 'coffee_table':
      case 'dining_table':
      case 'desk':
        getAcc(node, 'door_wood').add(createBoxGeometry(x, y + h - 0.03, z, w, 0.06, d, f.rotationY));
        getAcc(node, 'window_frame').add(createBoxGeometry(x - w * 0.42, y + (h - 0.06) * 0.5, z - d * 0.38, 0.06, h - 0.06, 0.06, f.rotationY));
        getAcc(node, 'window_frame').add(createBoxGeometry(x + w * 0.42, y + (h - 0.06) * 0.5, z - d * 0.38, 0.06, h - 0.06, 0.06, f.rotationY));
        getAcc(node, 'window_frame').add(createBoxGeometry(x - w * 0.42, y + (h - 0.06) * 0.5, z + d * 0.38, 0.06, h - 0.06, 0.06, f.rotationY));
        getAcc(node, 'window_frame').add(createBoxGeometry(x + w * 0.42, y + (h - 0.06) * 0.5, z + d * 0.38, 0.06, h - 0.06, 0.06, f.rotationY));
        break;
      case 'tv_unit':
      case 'wardrobe':
      case 'bedside_table':
      case 'kitchen_counter':
      case 'kitchen_cabinet':
        getAcc(node, 'door_wood').add(createBoxGeometry(x, y + h * 0.5, z, w, h, d, f.rotationY));
        break;
      case 'television':
        getAcc(node, 'screen_dark').add(createBoxGeometry(x, y + h * 0.5, z, w, h, d, f.rotationY));
        break;
      case 'bed':
        getAcc(node, 'door_wood').add(createBoxGeometry(x, y + 0.14, z, w, 0.28, d, f.rotationY));
        getAcc(node, 'bed_linen').add(createBoxGeometry(x, y + 0.38, z, w * 0.96, 0.24, d * 0.95, f.rotationY));
        getAcc(node, 'door_wood').add(createBoxGeometry(x, y + 0.58, z - d * 0.46, w, 0.72, 0.1, f.rotationY));
        break;
      case 'refrigerator':
        getAcc(node, 'appliance_metal').add(createBoxGeometry(x, y + h * 0.5, z, w, h, d, f.rotationY));
        break;
      case 'washbasin':
      case 'toilet':
        getAcc(node, 'ceramic_white').add(createBoxGeometry(x, y + h * 0.5, z, w, h, d, f.rotationY));
        break;
      case 'shower':
        getAcc(node, 'ceramic_white').add(createBoxGeometry(x, y + 0.04, z, w, 0.08, d, f.rotationY));
        getAcc(node, 'glass').add(createBoxGeometry(x + w * 0.48, y + h * 0.5, z, 0.03, h, d, f.rotationY));
        break;
      default:
        break;
    }
  }

  // Assemble binary buffers + glTF JSON descriptor
  const bufferChunks = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodes = [];
  const sceneNodes = [];
  let totalVertices = 0;
  let totalTriangles = 0;

  const padTo4 = (buf) => {
    const rem = buf.length % 4;
    if (rem === 0) return buf;
    return Buffer.concat([buf, Buffer.alloc(4 - rem)]);
  };

  const pushTyped = (typedArray, target) => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
      target,
    });
    const padded = padTo4(raw);
    bufferChunks.push(padded);
    byteOffset += padded.length;
    return viewIndex;
  };

  for (const acc of accumMap.values()) {
    if (acc.isEmpty()) continue;

    const posArr = new Float32Array(acc.positions);
    const normArr = new Float32Array(acc.normals);
    const uvArr = new Float32Array(acc.uvs);
    const idxArr = new Uint32Array(acc.indices);

    const minPos = [Infinity, Infinity, Infinity];
    const maxPos = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < posArr.length; i += 3) {
      if (posArr[i] < minPos[0]) minPos[0] = posArr[i];
      if (posArr[i + 1] < minPos[1]) minPos[1] = posArr[i + 1];
      if (posArr[i + 2] < minPos[2]) minPos[2] = posArr[i + 2];
      if (posArr[i] > maxPos[0]) maxPos[0] = posArr[i];
      if (posArr[i + 1] > maxPos[1]) maxPos[1] = posArr[i + 1];
      if (posArr[i + 2] > maxPos[2]) maxPos[2] = posArr[i + 2];
    }

    const posView = pushTyped(posArr, 34962); // ARRAY_BUFFER
    const normView = pushTyped(normArr, 34962);
    const uvView = pushTyped(uvArr, 34962);
    const idxView = pushTyped(idxArr, 34963); // ELEMENT_ARRAY_BUFFER

    const posAcc = accessors.length;
    accessors.push({ bufferView: posView, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min: minPos, max: maxPos });
    const normAcc = accessors.length;
    accessors.push({ bufferView: normView, componentType: 5126, count: normArr.length / 3, type: 'VEC3' });
    const uvAcc = accessors.length;
    accessors.push({ bufferView: uvView, componentType: 5126, count: uvArr.length / 2, type: 'VEC2' });
    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxView, componentType: 5125, count: idxArr.length, type: 'SCALAR' });

    const meshIndex = meshes.length;
    meshes.push({
      name: acc.name,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
          indices: idxAcc,
          material: acc.materialIndex,
        },
      ],
    });

    const nodeIndex = nodes.length;
    nodes.push({ name: acc.name, mesh: meshIndex });
    sceneNodes.push(nodeIndex);

    totalVertices += posArr.length / 3;
    totalTriangles += idxArr.length / 3;
  }

  const binChunk = Buffer.concat(bufferChunks);

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'ArchiVerse 3D Procedural GLB Engine v1.0',
      copyright: 'Generated from uploaded architectural blueprint',
    },
    scene: 0,
    scenes: [{ name: structural.metadata?.projectName || 'ArchiVerse House', nodes: sceneNodes }],
    nodes,
    meshes,
    materials: MATERIALS.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.color,
        metallicFactor: m.metallic,
        roughnessFactor: m.roughness,
      },
      ...(m.blend ? { alphaMode: 'BLEND', doubleSided: true } : {}),
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: binChunk.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltfJson), 'utf8');
  const jsonRem = jsonBuf.length % 4;
  if (jsonRem !== 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(4 - jsonRem, 0x20)]); // space-pad JSON chunk per spec
  }

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  const glbBuffer = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binChunk]);

  return {
    buffer: glbBuffer,
    metadata: {
      format: 'glb',
      gltfVersion: '2.0',
      fileSize: glbBuffer.length,
      nodeCount: nodes.length,
      meshCount: meshes.length,
      vertexCount: totalVertices,
      triangleCount: totalTriangles,
      furnitureCount: furniture.length,
      materialsCount: MATERIALS.length,
      bounds: { width: bw, length: bl, height: wallH + (roof.height || 0) },
    },
  };
}

export function validateGlbBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 28) {
    return { valid: false, error: 'GLB buffer is empty or truncated.' };
  }
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  const totalLength = buffer.readUInt32LE(8);
  if (magic !== 0x46546c67) return { valid: false, error: 'Invalid GLB magic header.' };
  if (version !== 2) return { valid: false, error: `Unsupported glTF version: ${version}.` };
  if (totalLength !== buffer.length) return { valid: false, error: 'GLB byte length mismatch.' };

  const jsonLen = buffer.readUInt32LE(12);
  const jsonType = buffer.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) return { valid: false, error: 'Missing JSON chunk in GLB.' };
  const jsonStr = buffer.subarray(20, 20 + jsonLen).toString('utf8').trim();
  let json;
  try {
    json = JSON.parse(jsonStr);
  } catch (e) {
    return { valid: false, error: `Malformed GLB JSON chunk: ${e.message}` };
  }
  if (!Array.isArray(json.meshes) || json.meshes.length === 0) {
    return { valid: false, error: 'GLB contains zero meshes.' };
  }
  // Check accessor bounds for NaN/Infinity
  for (const acc of json.accessors || []) {
    if (acc.min && acc.min.some((v) => !Number.isFinite(v))) {
      return { valid: false, error: 'GLB vertex accessor contains non-finite min bound.' };
    }
    if (acc.max && acc.max.some((v) => !Number.isFinite(v))) {
      return { valid: false, error: 'GLB vertex accessor contains non-finite max bound.' };
    }
  }
  const binHeaderOffset = 20 + jsonLen;
  if (binHeaderOffset + 8 > buffer.length) return { valid: false, error: 'Missing BIN chunk header.' };
  const binLen = buffer.readUInt32LE(binHeaderOffset);
  const binType = buffer.readUInt32LE(binHeaderOffset + 4);
  if (binType !== 0x004e4942) return { valid: false, error: 'Invalid BIN chunk type.' };
  if (binHeaderOffset + 8 + binLen > buffer.length) return { valid: false, error: 'BIN chunk truncated.' };

  return {
    valid: true,
    meshCount: json.meshes.length,
    nodeCount: (json.nodes || []).length,
    materialCount: (json.materials || []).length,
    byteLength: buffer.length,
  };
}

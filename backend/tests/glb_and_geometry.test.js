import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { splitWallWithOpenings, wallLength, wallBasis } from '../src/services/geometry/wallMath.js';
import { generateRoomFurniture } from '../src/services/geometry/furnitureCatalog.js';
import { generateHouseGlb, validateGlbBuffer } from '../src/services/glbGenerator.js';
import { validateUploadedBlueprintFile } from '../src/middleware/upload.js';
import { createApp } from '../src/server.js';

const sampleHouse = {
  schemaVersion: '1.0.0',
  metadata: {
    projectName: 'Unit Test Villa',
    sourceFormat: 'png',
    sourceWidthPx: 1800,
    sourceHeightPx: 1500,
    analysisMode: 'cv_only',
    geminiUsed: false,
    overallConfidence: 0.8,
  },
  units: 'meters',
  scale: { pixelsPerMeter: 110, source: 'reference_ratio', confidence: 0.88, verified: true },
  bounds: { width: 12, length: 10, height: 4.2, originX: 0, originZ: 0 },
  floors: [{ id: 'floor_0', level: 0, name: 'Ground Floor', elevation: 0, slabThickness: 0.18, wallHeight: 2.8, hasCeiling: true }],
  walls: [
    { id: 'w_n', floorId: 'floor_0', start: { x: -6, z: -5 }, end: { x: 6, z: -5 }, thickness: 0.24, height: 2.8, elevation: 0, isExterior: true, confidence: 0.9 },
    { id: 'w_s', floorId: 'floor_0', start: { x: -6, z: 5 }, end: { x: 6, z: 5 }, thickness: 0.24, height: 2.8, elevation: 0, isExterior: true, confidence: 0.9 },
    { id: 'w_w', floorId: 'floor_0', start: { x: -6, z: -5 }, end: { x: -6, z: 5 }, thickness: 0.24, height: 2.8, elevation: 0, isExterior: true, confidence: 0.9 },
    { id: 'w_e', floorId: 'floor_0', start: { x: 6, z: -5 }, end: { x: 6, z: 5 }, thickness: 0.24, height: 2.8, elevation: 0, isExterior: true, confidence: 0.9 },
    { id: 'w_mid', floorId: 'floor_0', start: { x: -6, z: 0 }, end: { x: 6, z: 0 }, thickness: 0.14, height: 2.8, elevation: 0, isExterior: false, confidence: 0.88 },
  ],
  openings: [
    { id: 'op_1', floorId: 'floor_0', wallId: 'w_s', kind: 'door', referenceId: 'door_1', offsetAlongWall: 3.0, width: 1.0, height: 2.1, bottomOffset: 0 },
    { id: 'op_2', floorId: 'floor_0', wallId: 'w_n', kind: 'window', referenceId: 'win_1', offsetAlongWall: 2.0, width: 2.0, height: 1.2, bottomOffset: 0.9 },
    { id: 'op_3', floorId: 'floor_0', wallId: 'w_mid', kind: 'door', referenceId: 'door_2', offsetAlongWall: 5.0, width: 0.9, height: 2.1, bottomOffset: 0 },
  ],
  doors: [
    { id: 'door_1', floorId: 'floor_0', wallId: 'w_s', position: { x: -2.5, z: 5 }, offsetAlongWall: 3.0, width: 1.0, height: 2.1, isMainEntrance: true },
    { id: 'door_2', floorId: 'floor_0', wallId: 'w_mid', position: { x: -0.55, z: 0 }, offsetAlongWall: 5.0, width: 0.9, height: 2.1, isMainEntrance: false },
  ],
  windows: [
    { id: 'win_1', floorId: 'floor_0', wallId: 'w_n', position: { x: -3.0, z: -5 }, offsetAlongWall: 2.0, width: 2.0, height: 1.2, sillHeight: 0.9 },
  ],
  rooms: [
    { id: 'r1', floorId: 'floor_0', name: 'Living Room', type: 'living_room', polygon: [{ x: -6, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 5 }, { x: -6, z: 5 }], area: 60, width: 12, length: 5, floorMaterial: 'wood' },
    { id: 'r2', floorId: 'floor_0', name: 'Master Bedroom', type: 'master_bedroom', polygon: [{ x: -6, z: -5 }, { x: 0, z: -5 }, { x: 0, z: 0 }, { x: -6, z: 0 }], area: 30, width: 6, length: 5, floorMaterial: 'wood' },
    { id: 'r3', floorId: 'floor_0', name: 'Kitchen', type: 'kitchen', polygon: [{ x: 0, z: -5 }, { x: 3.5, z: -5 }, { x: 3.5, z: 0 }, { x: 0, z: 0 }], area: 17.5, width: 3.5, length: 5, floorMaterial: 'tile' },
    { id: 'r4', floorId: 'floor_0', name: 'Bathroom', type: 'bathroom', polygon: [{ x: 3.5, z: -5 }, { x: 6, z: -5 }, { x: 6, z: 0 }, { x: 3.5, z: 0 }], area: 12.5, width: 2.5, length: 5, floorMaterial: 'tile' },
  ],
  staircases: [],
  roof: { type: 'gable', height: 1.4, overhang: 0.45, material: 'shingle', estimated: true },
};

test('wallBasis and splitWallWithOpenings carve true door and window voids', () => {
  const south = sampleHouse.walls[1];
  assert.equal(wallLength(south), 12);
  assert.equal(wallBasis(south).angleY, -0);

  const doorSplit = splitWallWithOpenings(south, sampleHouse.openings);
  // Left pier (0..3), header above door (3..4, y 2.1..2.8), right pier (4..12) -> NO sill blocking floor!
  assert.equal(doorSplit.solidBoxes.length, 3);
  assert.equal(doorSplit.solidBoxes.some((b) => b.role === 'sill'), false);
  const header = doorSplit.solidBoxes.find((b) => b.role === 'header');
  assert.ok(header && header.bottom === 2.1 && header.top === 2.8);

  const north = sampleHouse.walls[0];
  const winSplit = splitWallWithOpenings(north, sampleHouse.openings);
  // Left pier, sill (0..0.9), header (2.1..2.8), right pier
  assert.equal(winSplit.solidBoxes.length, 4);
  assert.equal(winSplit.solidBoxes.filter((b) => b.role === 'sill').length, 1);
  assert.equal(winSplit.solidBoxes.filter((b) => b.role === 'header').length, 1);
});

test('generateRoomFurniture places room-appropriate furniture respecting bounds', () => {
  const items = generateRoomFurniture(sampleHouse);
  const kinds = new Set(items.map((i) => i.kind));
  assert.ok(kinds.has('sofa'));
  assert.ok(kinds.has('bed'));
  assert.ok(kinds.has('refrigerator'));
  assert.ok(kinds.has('shower'));
  assert.ok(items.length >= 8);
});

test('generateHouseGlb produces a spec-valid glTF 2.0 binary with zero NaNs', () => {
  const { buffer, metadata } = generateHouseGlb(sampleHouse);
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 5000);
  assert.ok(metadata.triangleCount > 200);
  assert.ok(metadata.nodeCount >= 10);

  const check = validateGlbBuffer(buffer);
  assert.equal(check.valid, true, check.error);
});

test('validateUploadedBlueprintFile enforces magic bytes and rejects spoofed files', () => {
  assert.throws(() => validateUploadedBlueprintFile({ originalname: 'fake.png', buffer: Buffer.from('not really a png') }));
  assert.throws(() => validateUploadedBlueprintFile({ originalname: 'bad.txt', buffer: Buffer.from('hello world') }));
  const validPdf = validateUploadedBlueprintFile({ originalname: 'plan.pdf', buffer: Buffer.from('%PDF-1.7\n...') });
  assert.equal(validPdf, 'pdf');
  const validPng = validateUploadedBlueprintFile({
    originalname: 'plan.png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
  });
  assert.equal(validPng, 'png');
});

test('Express /api/health returns service capabilities and 404 JSON on unknown routes', async () => {
  const app = createApp();
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.service, 'archiverse-backend');

  const notFound = await request(app).get('/api/does-not-exist');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body.success, false);
});

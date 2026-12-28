import * as THREE from 'three';

function createCanvasTexture(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1,
  colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = colorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface MaterialLibrary {
  exteriorWall: THREE.MeshStandardMaterial;
  interiorWall: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  woodFloor: THREE.MeshStandardMaterial;
  marbleFloor: THREE.MeshStandardMaterial;
  tileFloor: THREE.MeshStandardMaterial;
  doorWood: THREE.MeshStandardMaterial;
  windowFrame: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  roofShingle: THREE.MeshStandardMaterial;
  ceiling: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  sofaFabric: THREE.MeshStandardMaterial;
  linen: THREE.MeshStandardMaterial;
  ceramic: THREE.MeshStandardMaterial;
  screen: THREE.MeshStandardMaterial;
  cabinet: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createArchitecturalMaterials(): MaterialLibrary {
  const textures: THREE.Texture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    textures.push(t);
    return t;
  };

  // Warm oak wood plank texture
  const woodMap = track(
    createCanvasTexture((ctx, w, h) => {
      ctx.fillStyle = '#9a734f';
      ctx.fillRect(0, 0, w, h);
      const planks = 6;
      const ph = h / planks;
      for (let i = 0; i < planks; i++) {
        const shade = (i % 3 - 1) * 9;
        ctx.fillStyle = `rgb(${154 + shade}, ${114 + shade}, ${78 + shade})`;
        ctx.fillRect(0, i * ph + 1, w, ph - 2);
        // Subtle grain streaks
        for (let g = 0; g < 18; g++) {
          ctx.fillStyle = g % 2 === 0 ? 'rgba(62,40,22,0.08)' : 'rgba(220,185,140,0.06)';
          ctx.fillRect(0, i * ph + ((g * 7) % ph), w, 1.5);
        }
        // Plank joint
        ctx.fillStyle = 'rgba(55, 36, 20, 0.45)';
        ctx.fillRect(0, i * ph, w, 1.5);
        const stagger = ((i * 89) % w);
        ctx.fillRect(stagger, i * ph, 1.5, ph);
      }
    }, 3, 3)
  );

  // Subtle ceramic bathroom/kitchen tile texture
  const tileMap = track(
    createCanvasTexture((ctx, w, h) => {
      ctx.fillStyle = '#cfd7da';
      ctx.fillRect(0, 0, w, h);
      const cells = 4;
      const cs = w / cells;
      for (let r = 0; r < cells; r++) {
        for (let c = 0; c < cells; c++) {
          const d = ((r + c) % 2) * 6;
          ctx.fillStyle = `rgb(${208 + d}, ${215 + d}, ${219 + d})`;
          ctx.fillRect(c * cs + 2, r * cs + 2, cs - 4, cs - 4);
        }
      }
    }, 4, 4)
  );

  // Veined marble texture
  const marbleMap = track(
    createCanvasTexture((ctx, w, h) => {
      ctx.fillStyle = '#dad5cc';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(130, 124, 114, 0.28)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(0, (i * 47) % h);
        ctx.bezierCurveTo(w * 0.35, (i * 73) % h, w * 0.65, (i * 31 + 90) % h, w, (i * 59 + 40) % h);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(110,104,96,0.22)';
      ctx.strokeRect(0, 0, w / 2, h / 2);
      ctx.strokeRect(w / 2, h / 2, w / 2, h / 2);
    }, 3, 3)
  );

  // Architectural concrete texture
  const concreteMap = track(
    createCanvasTexture((ctx, w, h) => {
      ctx.fillStyle = '#7e8388';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 600; i++) {
        const x = (i * 73) % w;
        const y = (i * 139) % h;
        const a = (i % 2 === 0 ? 1 : -1) * 0.05;
        ctx.fillStyle = a > 0 ? 'rgba(255,255,255,0.06)' : 'rgba(20,24,28,0.07)';
        ctx.fillRect(x, y, 4, 4);
      }
    }, 4, 4)
  );

  // Slate roof shingle texture
  const roofMap = track(
    createCanvasTexture((ctx, w, h) => {
      ctx.fillStyle = '#363b42';
      ctx.fillRect(0, 0, w, h);
      const rows = 8;
      const rh = h / rows;
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * 16;
        for (let c = -1; c < 6; c++) {
          const shade = ((r * 7 + c * 3) % 5) * 4;
          ctx.fillStyle = `rgb(${52 + shade}, ${56 + shade}, ${63 + shade})`;
          ctx.fillRect(c * 48 + offset + 1, r * rh + 1, 46, rh - 2);
        }
      }
    }, 5, 3)
  );

  // Plaster subtle grain
  const plasterMap = track(
    createCanvasTexture((ctx, w, h) => {
      ctx.fillStyle = '#eae4da';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 450; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(120,110,95,0.04)';
        ctx.fillRect((i * 97) % w, (i * 53) % h, 5, 5);
      }
    }, 2, 2)
  );

  const materials: MaterialLibrary = {
    exteriorWall: new THREE.MeshStandardMaterial({ map: plasterMap, color: '#efe9df', roughness: 0.88, metalness: 0.02 }),
    interiorWall: new THREE.MeshStandardMaterial({ color: '#f3efe8', roughness: 0.84, metalness: 0.0 }),
    concrete: new THREE.MeshStandardMaterial({ map: concreteMap, roughness: 0.92, metalness: 0.04 }),
    woodFloor: new THREE.MeshStandardMaterial({ map: woodMap, roughness: 0.56, metalness: 0.02 }),
    marbleFloor: new THREE.MeshStandardMaterial({ map: marbleMap, roughness: 0.24, metalness: 0.05 }),
    tileFloor: new THREE.MeshStandardMaterial({ map: tileMap, roughness: 0.36, metalness: 0.02 }),
    doorWood: new THREE.MeshStandardMaterial({ color: '#614129', roughness: 0.48, metalness: 0.03 }),
    windowFrame: new THREE.MeshStandardMaterial({ color: '#242930', roughness: 0.34, metalness: 0.68 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#a9d7f0',
      transparent: true,
      opacity: 0.32,
      roughness: 0.08,
      metalness: 0.08,
      transmission: 0.45,
      ior: 1.45,
      side: THREE.DoubleSide,
    }),
    roofShingle: new THREE.MeshStandardMaterial({ map: roofMap, roughness: 0.86, metalness: 0.06 }),
    ceiling: new THREE.MeshStandardMaterial({ color: '#f7f5f0', roughness: 0.94, metalness: 0.0, side: THREE.DoubleSide }),
    metal: new THREE.MeshStandardMaterial({ color: '#bcc2c8', roughness: 0.26, metalness: 0.84 }),
    sofaFabric: new THREE.MeshStandardMaterial({ color: '#405368', roughness: 0.9, metalness: 0.0 }),
    linen: new THREE.MeshStandardMaterial({ color: '#e4dfd5', roughness: 0.92, metalness: 0.0 }),
    ceramic: new THREE.MeshStandardMaterial({ color: '#f2f4f5', roughness: 0.2, metalness: 0.02 }),
    screen: new THREE.MeshStandardMaterial({ color: '#0d1117', roughness: 0.16, metalness: 0.4, emissive: '#1e3a5f', emissiveIntensity: 0.25 }),
    cabinet: new THREE.MeshStandardMaterial({ color: '#d7d1c6', roughness: 0.48, metalness: 0.04 }),
    dispose() {
      textures.forEach((t) => t.dispose());
      Object.values(this).forEach((v) => {
        if (v instanceof THREE.Material) v.dispose();
      });
    },
  };

  return materials;
}

export type DimensionSource = 'explicit_annotation' | 'scale_bar' | 'reference_ratio' | 'estimated';

export type RoomType =
  | 'living_room'
  | 'bedroom'
  | 'master_bedroom'
  | 'kitchen'
  | 'dining_room'
  | 'bathroom'
  | 'corridor'
  | 'entrance'
  | 'study'
  | 'balcony'
  | 'utility'
  | 'storage'
  | 'garage'
  | 'stairwell'
  | 'other';

export interface Point2D {
  x: number;
  z: number;
}

export interface Floor {
  id: string;
  level: number;
  name: string;
  elevation: number;
  slabThickness: number;
  wallHeight: number;
  hasCeiling?: boolean;
  polygon?: Point2D[];
}

export interface Room {
  id: string;
  floorId: string;
  name: string;
  type: RoomType;
  polygon: Point2D[];
  centroid?: Point2D;
  area: number;
  width: number;
  length: number;
  labelPrinted?: string | null;
  dimensionSource: DimensionSource;
  floorMaterial?: 'wood' | 'tile' | 'marble' | 'concrete';
  wallColor?: string;
  confidence: number;
}

export interface Wall {
  id: string;
  floorId: string;
  start: Point2D;
  end: Point2D;
  thickness: number;
  height: number;
  elevation: number;
  isExterior: boolean;
  material?: 'painted_plaster' | 'concrete' | 'brick' | 'stone';
  confidence: number;
  openingIds?: string[];
}

export interface Door {
  id: string;
  floorId: string;
  wallId: string;
  position: Point2D;
  offsetAlongWall: number;
  width: number;
  height: number;
  elevation?: number;
  swingDirection: 'left_in' | 'right_in' | 'left_out' | 'right_out' | 'double' | 'sliding' | 'unknown';
  hingeSide?: 'start' | 'end';
  isMainEntrance: boolean;
  dimensionSource: DimensionSource;
  confidence: number;
}

export interface WindowItem {
  id: string;
  floorId: string;
  wallId: string;
  position: Point2D;
  offsetAlongWall: number;
  width: number;
  height: number;
  sillHeight: number;
  elevation?: number;
  windowType?: 'casement' | 'sliding' | 'fixed' | 'bay' | 'unknown';
  dimensionSource: DimensionSource;
  confidence: number;
}

export interface Staircase {
  id: string;
  floorId: string;
  start: Point2D;
  end: Point2D;
  width: number;
  elevation: number;
  totalRise: number;
  stepCount: number;
  direction: 'straight' | 'l_shape' | 'u_shape';
  confidence?: number;
}

export interface Opening {
  id: string;
  floorId: string;
  wallId: string;
  kind: 'door' | 'window' | 'archway';
  referenceId?: string | null;
  offsetAlongWall: number;
  width: number;
  height: number;
  bottomOffset: number;
}

export interface Roof {
  type: 'flat' | 'gable' | 'hip' | 'none';
  height: number;
  overhang: number;
  material?: 'shingle' | 'terracotta' | 'metal' | 'concrete';
  estimated?: boolean;
}

export interface WarningItem {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  elementId?: string | null;
  suggestion?: string | null;
}

export interface StructuralReconstruction {
  schemaVersion: '1.0.0';
  metadata: {
    projectName: string;
    sourceFileName?: string;
    sourceFormat: 'pdf' | 'jpg' | 'jpeg' | 'png';
    sourceWidthPx: number;
    sourceHeightPx: number;
    analysisMode: 'cv_and_gemini' | 'cv_only';
    geminiUsed: boolean;
    geminiModel?: string | null;
    overallConfidence: number;
    generatedAt: string;
    processingTimeMs?: number;
  };
  units: 'meters' | 'feet';
  scale: {
    pixelsPerMeter: number;
    source: DimensionSource;
    label?: string | null;
    confidence: number;
    verified: boolean;
    notes?: string | null;
  };
  bounds: {
    width: number;
    length: number;
    height: number;
    originX: number;
    originZ: number;
  };
  floors: Floor[];
  rooms: Room[];
  walls: Wall[];
  doors: Door[];
  windows: WindowItem[];
  staircases: Staircase[];
  openings: Opening[];
  roof?: Roof;
  measuredDimensions: Record<string, unknown>;
  estimatedDimensions: Record<string, unknown>;
  warnings: WarningItem[];
}

export type ProjectStatus = 'draft' | 'uploaded' | 'queued' | 'processing' | 'completed' | 'failed';

export interface JobLogEntry {
  stage: string;
  message: string;
  level: 'info' | 'warning' | 'error';
  timestamp: string;
}

export interface ProcessingJob {
  _id: string;
  projectId: string;
  jobStatus: 'queued' | 'active' | 'completed' | 'failed';
  currentStage: string;
  progress: number;
  processingLogs: JobLogEntry[];
  errorMessage?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
}

export interface BlueprintRecord {
  _id: string;
  originalFileName: string;
  secureUrl: string;
  resourceType: 'image' | 'raw';
  storageProvider: 'cloudinary' | 'local-dev';
  fileFormat: 'pdf' | 'jpg' | 'jpeg' | 'png';
  fileSize: number;
  uploadedAt: string;
}

export interface GeneratedModelRecord {
  _id?: string;
  secureUrl: string;
  proxyUrl?: string;
  fileSize: number;
  format: string;
  storageProvider: 'cloudinary' | 'local-dev';
  modelMetadata?: {
    nodeCount?: number;
    meshCount?: number;
    vertexCount?: number;
    triangleCount?: number;
    furnitureCount?: number;
    materialsCount?: number;
    bounds?: { width: number; length: number; height: number };
  };
  createdAt?: string;
}

export interface Project {
  _id: string;
  projectName: string;
  description: string;
  status: ProjectStatus;
  blueprint?: BlueprintRecord | null;
  generatedModel?: GeneratedModelRecord | null;
  latestJob?: ProcessingJob | null;
  blueprintThumbnailUrl?: string;
  previewThumbnailUrl?: string;
  referenceWidthMeters?: number | null;
  storageProvider?: 'cloudinary' | 'local-dev' | null;
  stats?: {
    roomsCount: number;
    wallsCount: number;
    doorsCount: number;
    windowsCount: number;
    areaSqM: number;
    widthM: number;
    lengthM: number;
    scaleVerified: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface WalkthroughPayload {
  project: {
    _id: string;
    projectName: string;
    description: string;
    status: ProjectStatus;
    stats?: Project['stats'];
    storageProvider?: 'cloudinary' | 'local-dev' | null;
  };
  reconstruction: {
    version: number;
    structuralJSON: StructuralReconstruction;
    measuredDimensions: Record<string, unknown>;
    estimatedDimensions: Record<string, unknown>;
    validationWarnings: WarningItem[];
    reconstructionMetadata?: Record<string, unknown>;
  };
  model: GeneratedModelRecord | null;
}

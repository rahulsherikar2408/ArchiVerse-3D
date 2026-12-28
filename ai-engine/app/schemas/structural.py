from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator


DimensionSource = Literal["explicit_annotation", "scale_bar", "reference_ratio", "estimated"]
RoomType = Literal[
    "living_room",
    "bedroom",
    "master_bedroom",
    "kitchen",
    "dining_room",
    "bathroom",
    "corridor",
    "entrance",
    "study",
    "balcony",
    "utility",
    "storage",
    "garage",
    "stairwell",
    "other",
]
FloorMaterial = Literal["wood", "tile", "marble", "concrete"]
WallMaterial = Literal["painted_plaster", "concrete", "brick", "stone"]
SwingDirection = Literal["left_in", "right_in", "left_out", "right_out", "double", "sliding", "unknown"]
WarningSeverity = Literal["info", "warning", "error"]


class Point2D(BaseModel):
    x: float
    z: float

    @field_validator("x", "z")
    @classmethod
    def check_finite(cls, v: float) -> float:
        import math

        if not math.isfinite(v):
            raise ValueError("Coordinate must be finite")
        return round(float(v), 4)


class CoordinateSystem(BaseModel):
    handedness: Literal["right"] = "right"
    x: Literal["horizontal"] = "horizontal"
    y: Literal["vertical_elevation"] = "vertical_elevation"
    z: Literal["depth"] = "depth"
    unit: Literal["meters"] = "meters"


class ReconstructionMetadata(BaseModel):
    projectName: str
    sourceFileName: str = "blueprint"
    sourceFormat: Literal["pdf", "jpg", "jpeg", "png"]
    sourceWidthPx: int = Field(ge=1)
    sourceHeightPx: int = Field(ge=1)
    pageIndex: int = Field(default=0, ge=0)
    analysisMode: Literal["cv_and_gemini", "cv_only"]
    geminiUsed: bool
    geminiModel: Optional[str] = None
    overallConfidence: float = Field(ge=0.0, le=1.0)
    generatedAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    processingTimeMs: float = Field(default=0.0, ge=0.0)


class ScaleInfo(BaseModel):
    pixelsPerMeter: float = Field(gt=0)
    source: DimensionSource
    label: Optional[str] = None
    confidence: float = Field(ge=0.0, le=1.0)
    verified: bool
    notes: Optional[str] = None


class Bounds(BaseModel):
    width: float = Field(gt=0)
    length: float = Field(gt=0)
    height: float = Field(gt=0)
    originX: float = 0.0
    originZ: float = 0.0


class Floor(BaseModel):
    id: str
    level: int = Field(ge=0)
    name: str
    elevation: float
    slabThickness: float = Field(gt=0)
    wallHeight: float = Field(gt=0)
    hasCeiling: bool = True
    polygon: list[Point2D] = Field(default_factory=list)


class Room(BaseModel):
    id: str
    floorId: str
    name: str
    type: RoomType = "other"
    polygon: list[Point2D] = Field(min_length=3)
    centroid: Optional[Point2D] = None
    area: float = Field(gt=0)
    width: float = Field(gt=0)
    length: float = Field(gt=0)
    labelPrinted: Optional[str] = None
    dimensionSource: DimensionSource = "estimated"
    floorMaterial: FloorMaterial = "wood"
    wallColor: str = "#ebe7df"
    confidence: float = Field(ge=0.0, le=1.0)


class Wall(BaseModel):
    id: str
    floorId: str
    start: Point2D
    end: Point2D
    thickness: float = Field(gt=0)
    height: float = Field(gt=0)
    elevation: float = 0.0
    isExterior: bool
    material: WallMaterial = "painted_plaster"
    confidence: float = Field(ge=0.0, le=1.0)
    openingIds: list[str] = Field(default_factory=list)


class Door(BaseModel):
    id: str
    floorId: str
    wallId: str
    position: Point2D
    offsetAlongWall: float = Field(ge=0)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    elevation: float = Field(default=0.0, ge=0)
    swingDirection: SwingDirection = "unknown"
    hingeSide: Literal["start", "end"] = "start"
    isMainEntrance: bool = False
    dimensionSource: DimensionSource = "estimated"
    confidence: float = Field(ge=0.0, le=1.0)


class Window(BaseModel):
    id: str
    floorId: str
    wallId: str
    position: Point2D
    offsetAlongWall: float = Field(ge=0)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    sillHeight: float = Field(ge=0)
    elevation: float = Field(default=0.0, ge=0)
    windowType: Literal["casement", "sliding", "fixed", "bay", "unknown"] = "casement"
    dimensionSource: DimensionSource = "estimated"
    confidence: float = Field(ge=0.0, le=1.0)


class Staircase(BaseModel):
    id: str
    floorId: str
    start: Point2D
    end: Point2D
    width: float = Field(gt=0)
    elevation: float = 0.0
    totalRise: float = Field(gt=0)
    stepCount: int = Field(ge=2)
    direction: Literal["straight", "l_shape", "u_shape"] = "straight"
    confidence: float = Field(default=0.6, ge=0.0, le=1.0)


class Opening(BaseModel):
    id: str
    floorId: str
    wallId: str
    kind: Literal["door", "window", "archway"]
    referenceId: Optional[str] = None
    offsetAlongWall: float = Field(ge=0)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    bottomOffset: float = Field(ge=0)


class Roof(BaseModel):
    type: Literal["flat", "gable", "hip", "none"] = "gable"
    height: float = Field(default=1.4, ge=0)
    overhang: float = Field(default=0.4, ge=0)
    material: Literal["shingle", "terracotta", "metal", "concrete"] = "shingle"
    estimated: bool = True


class WarningItem(BaseModel):
    code: str
    severity: WarningSeverity
    message: str
    elementId: Optional[str] = None
    suggestion: Optional[str] = None


class StructuralReconstruction(BaseModel):
    schemaVersion: Literal["1.0.0"] = "1.0.0"
    metadata: ReconstructionMetadata
    units: Literal["meters", "feet"] = "meters"
    coordinateSystem: CoordinateSystem = Field(default_factory=CoordinateSystem)
    scale: ScaleInfo
    bounds: Bounds
    floors: list[Floor] = Field(min_length=1)
    rooms: list[Room] = Field(default_factory=list)
    walls: list[Wall] = Field(default_factory=list)
    doors: list[Door] = Field(default_factory=list)
    windows: list[Window] = Field(default_factory=list)
    staircases: list[Staircase] = Field(default_factory=list)
    openings: list[Opening] = Field(default_factory=list)
    roof: Roof = Field(default_factory=Roof)
    measuredDimensions: dict[str, Any] = Field(default_factory=dict)
    estimatedDimensions: dict[str, Any] = Field(default_factory=dict)
    warnings: list[WarningItem] = Field(default_factory=list)


class StageLog(BaseModel):
    stage: str
    message: str
    durationMs: float = 0.0
    level: Literal["info", "warning", "error"] = "info"


class PreprocessMetrics(BaseModel):
    originalWidth: int
    originalHeight: int
    processedWidth: int
    processedHeight: int
    deskewAngleDeg: float
    pageCount: int = 1
    pageIndex: int = 0
    lowResolutionWarning: bool = False
    boundaryCropBox: list[int] = Field(default_factory=list)
    scaleFactorApplied: float = 1.0


class AnalyzeResponse(BaseModel):
    success: bool = True
    structuralJSON: StructuralReconstruction
    measuredDimensions: dict[str, Any]
    estimatedDimensions: dict[str, Any]
    validationWarnings: list[WarningItem]
    preprocessMetrics: PreprocessMetrics
    stageLogs: list[StageLog]
    previewPngBase64: str
    annotatedOverlayBase64: Optional[str] = None

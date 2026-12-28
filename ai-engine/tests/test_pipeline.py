from __future__ import annotations

import json
from pathlib import Path

import jsonschema
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas.structural import Door, Opening, Point2D, ScaleInfo, StructuralReconstruction, Wall
from app.validation.validator import validate_reconstruction

ROOT = Path(__file__).resolve().parents[2]
SAMPLE_DIR = ROOT / "sample-data"
SCHEMA_PATH = ROOT / "shared" / "schemas" / "structural-schema.json"

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "archiverse-ai-engine"


@pytest.mark.parametrize("ext", ["png", "jpg", "pdf"])
def test_reconstruct_sample_blueprint_matches_schema(ext: str):
    fp = SAMPLE_DIR / f"sample_house_floorplan.{ext}"
    assert fp.exists(), f"Missing sample blueprint: {fp}"

    with fp.open("rb") as f:
        res = client.post(
            "/api/v1/reconstruct",
            files={"file": (fp.name, f, f"application/pdf" if ext == "pdf" else f"image/{'jpeg' if ext == 'jpg' else 'png'}")},
            data={"project_name": "Sample Villa", "reference_width_meters": "12.0", "skip_gemini": "true"},
        )
    assert res.status_code == 200, res.text
    payload = res.json()
    assert payload["success"] is True
    assert payload["previewPngBase64"]

    structural = payload["structuralJSON"]
    # Validate strictly against shared JSON Schema
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    jsonschema.validate(instance=structural, schema=schema)

    # Verify architectural element detection accuracy on sample house
    assert len(structural["walls"]) >= 6, f"Expected >=6 walls, got {len(structural['walls'])}"
    assert len(structural["rooms"]) == 5, f"Expected 5 rooms, got {len(structural['rooms'])}"
    assert len(structural["doors"]) >= 4, f"Expected >=4 doors, got {len(structural['doors'])}"
    assert len(structural["windows"]) >= 6, f"Expected >=6 windows, got {len(structural['windows'])}"
    assert abs(structural["bounds"]["width"] - 12.0) < 0.8
    assert abs(structural["bounds"]["length"] - 10.0) < 0.8


def test_reconstruct_without_reference_marks_estimated():
    fp = SAMPLE_DIR / "sample_house_floorplan.png"
    with fp.open("rb") as f:
        res = client.post(
            "/api/v1/reconstruct",
            files={"file": (fp.name, f, "image/png")},
            data={"project_name": "Unverified Test", "skip_gemini": "true"},
        )
    assert res.status_code == 200
    s = res.json()["structuralJSON"]
    # Without Gemini or user reference width, scale MUST be marked unverified/estimated!
    assert s["scale"]["verified"] is False
    assert s["scale"]["source"] in ("reference_ratio", "estimated")
    assert s["metadata"]["geminiUsed"] is False
    assert s["metadata"]["analysisMode"] == "cv_only"


def test_rejects_unsupported_file():
    res = client.post(
        "/api/v1/reconstruct",
        files={"file": ("notes.txt", b"not an image", "text/plain")},
        data={"project_name": "Bad Upload"},
    )
    assert res.status_code == 400


def test_validator_catches_door_without_opening_and_bad_bounds():
    sample = StructuralReconstruction(
        metadata={
            "projectName": "BadGeom",
            "sourceFormat": "png",
            "sourceWidthPx": 800,
            "sourceHeightPx": 600,
            "analysisMode": "cv_only",
            "geminiUsed": False,
            "overallConfidence": 0.5,
        },
        scale=ScaleInfo(pixelsPerMeter=100.0, source="estimated", confidence=0.3, verified=False),
        bounds={"width": 10.0, "length": 8.0, "height": 3.0},
        floors=[{"id": "floor_0", "level": 0, "name": "Ground", "elevation": 0.0, "slabThickness": 0.18, "wallHeight": 2.8}],
        walls=[
            Wall(id="w1", floorId="floor_0", start=Point2D(x=-5, z=-4), end=Point2D(x=5, z=-4), thickness=0.2, height=2.8, isExterior=True, confidence=0.8),
        ],
        doors=[
            Door(
                id="d1",
                floorId="floor_0",
                wallId="w1",
                position=Point2D(x=12, z=-4),
                offsetAlongWall=14.0,
                width=0.9,
                height=2.1,
                confidence=0.8,
            )
        ],
        openings=[],
    )
    warns = validate_reconstruction(sample)
    codes = {w.code for w in warns}
    assert "DOOR_WITHOUT_OPENING" in codes
    assert "DOOR_OUTSIDE_WALL" in codes

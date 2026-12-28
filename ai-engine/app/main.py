from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router as reconstruction_router
from app.config import settings

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

app = FastAPI(
    title="ArchiVerse 3D AI Blueprint Engine",
    description="OpenCV + PyMuPDF + Google Gemini Vision architectural blueprint interpretation and validation service.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.node_backend_url, "http://localhost:5000", "http://127.0.0.1:5000", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(reconstruction_router)


@app.get("/health")
async def health():
    gemini_ready = bool(settings.gemini_api_key and not settings.gemini_api_key.startswith("your_gemini"))
    return {
        "status": "ok",
        "service": "archiverse-ai-engine",
        "version": "1.0.0",
        "geminiConfigured": gemini_ready,
        "geminiModel": settings.gemini_model if gemini_ready else None,
        "capabilities": ["pdf_render", "opencv_detection", "geometric_validation", "gemini_vision" if gemini_ready else "cv_only"],
    }

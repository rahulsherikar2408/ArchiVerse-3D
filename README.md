# ArchiVerse 3D

**AI-Powered Blueprint-to-3D House Reconstruction and Virtual Walkthrough Platform**

ArchiVerse 3D converts uploaded 2D architectural floor plans (`PDF`, `JPG`, `JPEG`, `PNG`) into dimensionally structured, PBR-textured GLB 2.0 houses with interactive **first-person** and **third-person** walkthroughs powered by Three.js, React Three Fiber, and Rapier physics.

> **Architectural Accuracy Notice**: ArchiVerse strictly separates explicitly measured blueprint information from estimated dimensions. When a blueprint does not contain readable printed measurements (or when `GEMINI_API_KEY` is not configured), the platform transparently flags scale as **unverified/estimated** and surfaces reconstruction warnings instead of inventing real-world accuracy.

---

## Architecture

```text
archiverse-3d/
├── frontend/          # React 19 + TypeScript + Vite + Tailwind v4 + R3F + Drei + Rapier + Clerk
├── backend/           # Node.js ES Modules + Express + MongoDB/Mongoose + Clerk + Cloudinary + BullMQ + SSE + GLB Generator
├── ai-engine/         # Python 3.12 + FastAPI + OpenCV + PyMuPDF + Pillow + Google Gemini Vision + Pydantic v2
├── shared/schemas/    # Shared JSON Schema v1.0.0 for structural reconstruction output
├── sample-data/       # Generator script & dimensioned sample residential blueprint (PNG/JPG/PDF)
├── docker-compose.yml # Full local stack: MongoDB, Redis, AI Engine, Backend, Frontend
├── render.yaml        # Render deployment blueprint for Backend & AI Engine
└── .env.example       # Documented environment variable placeholders
```

### End-to-End Reconstruction Flow

1. **Upload**: User drags and drops a `PDF`, `JPG`, `JPEG`, or `PNG` blueprint. Backend verifies extension, MIME type, size limit, and **file magic bytes**, then uploads PDFs to Cloudinary as `raw` assets and images as `image` assets (`archiverse/blueprints`).
2. **Async Job Queue**: Backend creates a `ProcessingJob` in MongoDB and enqueues it onto **BullMQ + Redis** (with duplicate prevention, retries, and exponential backoff).
3. **AI Blueprint Interpretation (`ai-engine`)**:
   - **Preprocessing**: PyMuPDF high-DPI PDF rendering, EXIF orientation, dark-blueprint inversion, bilateral denoising, CLAHE contrast, adaptive/Otsu thresholding, Hough deskew correction, blank border crop.
   - **Deterministic OpenCV Detection**: Captures solid-filled and double-line hollow walls, measures wall thicknesses, merges collinear wall spans, detects door gaps with swing arc analysis, detects double-glazed windows, isolates closed room polygons via flood-fill, and scans repeating stair treads.
   - **Gemini Vision Semantic Layer** (when `GEMINI_API_KEY` is set): Extracts printed room labels, room types, scale bars, and verbatim printed dimension callouts — cross-checked against OpenCV pixel spans so an LLM never invents geometry blindly.
   - **Validation**: Pydantic v2 + geometric integrity checks (degenerate walls, disconnected endpoints, overlapping rooms, tiny slivers, doors without wall openings, out-of-bounds windows, invalid/unverified scale).
   - **Preview Rendering**: Generates a dark-slate architectural reconstruction thumbnail uploaded to `archiverse/previews`.
4. **Procedural GLB 2.0 Synthesis (`backend`)**: Splits every wall into solid piers, lintels, and sills around true door and window openings, generates floor slabs, frames, ajar door leaves, translucent glazing, staircase steps, toggleable ceiling/roof, and deterministic room-aware furniture. Packs into a spec-compliant `.glb`, verifies binary magic/chunks/bounds/NaN safety, and uploads to `archiverse/generated-models` as `raw`.
5. **Real-Time Telemetry**: Every stage publishes live updates to MongoDB and streams to the UI via authenticated **Server-Sent Events (`GET /api/reconstruction/:projectId/events`)**.
6. **Interactive Walkthrough (`frontend`)**: Renders the structural JSON with procedural PBR canvas materials and **separate static Rapier physics colliders**. A shared capsule character controller supports walking (`WASD`), running (`Shift`), jumping (`Space`), pointer-lock mouse look (plus drag fallback), articulated avatar animation blending (`Idle`, `Walk`, `Run`, `Jump`), third-person camera wall collision avoidance, live room detection, minimap, mobile touch controls, and instant camera switching (`V`) preserving position & velocity.

---

## Local Setup & Quick Start

### Prerequisites
- Node.js `>= 20` (tested on `v24.14.1`)
- Python `3.12` (tested on `3.12.10`)
- Docker Desktop (recommended for MongoDB & Redis) or MongoDB Atlas + Redis Cloud URLs

### 1. Environment Configuration
Copy `.env.example` to `.env` (and optionally service-specific `.env` files inside `frontend/`, `backend/`, `ai-engine/`). Fill in:
- `MONGODB_URI` (MongoDB Atlas or `mongodb://127.0.0.1:27017/archiverse3d`)
- `REDIS_URL` (`redis://127.0.0.1:6379`)
- `CLERK_SECRET_KEY` & `VITE_CLERK_PUBLISHABLE_KEY`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `GEMINI_API_KEY` (for OCR dimensions & semantic room labels)

> **Explicit Development Mode**: In non-production (`NODE_ENV=development`), if Clerk/Cloudinary/Redis credentials are left blank, the app explicitly identifies **Dev Mode**, uses local disk storage (`backend/uploads/` labeled `local-dev`), in-memory async queuing, and OpenCV-only reconstruction (clearly labeling unverified scale and `cv_only`). Production **requires** real Clerk, Cloudinary, MongoDB, and Redis configuration.

### 2. Run with Docker Compose (Full Stack)
```bash
docker compose up --build
```
- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:5000/api/health`
- AI Engine: `http://localhost:8000/health`

### 3. Run Locally Without Docker
Start MongoDB & Redis (e.g., Atlas/local), then run three terminals:

```bash
# Terminal 1 — Python AI Engine
cd ai-engine
py -3.12 -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000

# Terminal 2 — Node.js Backend
cd backend
npm install
npm run dev

# Terminal 3 — React Frontend
cd frontend
npm install
npm run dev
```

---

## Sample Blueprint & Automated Tests

Generate the dimensioned residential test blueprint (`12.0 m × 10.0 m`, 5 rooms, 5 doors, 8 windows):
```bash
ai-engine\.venv\Scripts\python sample-data\generate_sample_blueprint.py
```

Run automated verification suites:
```bash
# AI Engine (FastAPI, OpenCV, PyMuPDF, Pydantic, JSON Schema validation)
cd ai-engine && .\.venv\Scripts\python -m pytest -v

# Backend (Wall splitting, furniture bounds, GLB 2.0 binary validator, magic-byte security, Express API)
npm --prefix backend test

# Frontend (TypeScript strict check + Vite production build)
npm --prefix frontend run build
```

---

## REST API Summary

All protected endpoints require a valid Clerk Bearer JWT (or explicit local dev headers when `ALLOW_DEV_AUTH=true` in development) and enforce strict project ownership:

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Public health & capability status |
| `GET` | `/api/users/me` | Current user profile & auth/storage config mode |
| `POST` / `GET` | `/api/projects` | Create / list projects (search, filter, sort, KPIs) |
| `GET` / `PATCH` / `DELETE` | `/api/projects/:id` | Read / rename / delete project & cloud assets |
| `POST` | `/api/blueprints/upload` | Validated multipart upload (`PDF`, `JPG`, `JPEG`, `PNG`) |
| `GET` / `DELETE` | `/api/blueprints/:projectId` / `/:id` | Fetch signed blueprint metadata / delete asset |
| `POST` | `/api/reconstruction/:projectId/start` | Enqueue async 10-stage reconstruction |
| `POST` | `/api/reconstruction/:projectId/retry` | Retry failed reconstruction |
| `GET` | `/api/reconstruction/:projectId/status` | Authoritative job status & logs |
| `GET` | `/api/reconstruction/:projectId/result` | Full structural JSON, measured vs estimated, warnings |
| `GET` | `/api/reconstruction/:projectId/events` | Real-time SSE progress stream |
| `GET` | `/api/models/:projectId` | Generated GLB metadata & signed delivery URL |
| `GET` | `/api/models/:projectId/file` | Stream GLB 2.0 binary directly |
| `GET` | `/api/walkthrough/:projectId` | Combined payload for interactive R3F + Rapier walkthrough |

---

## Deployment

- **Frontend (Vercel)**: Import `frontend/` as the root directory (`vercel.json` SPA rewrites included). Set `VITE_API_BASE_URL`, `VITE_CLERK_PUBLISHABLE_KEY`, and `VITE_DEV_AUTH_MODE=false`.
- **Backend & AI Engine (Render)**: Connect this repo using `render.yaml` Blueprint. Supply MongoDB Atlas URI, Redis URL, Clerk keys, Cloudinary credentials, and `GEMINI_API_KEY`.
- **Cloudinary Folders**: Assets are organized automatically under `archiverse/blueprints`, `archiverse/generated-models`, `archiverse/previews`, `archiverse/textures`, and `archiverse/furniture`.

---

## Walkthrough Controls

| Key | Action |
| :--- | :--- |
| `W A S D` / Arrows | Move forward, backward, strafe |
| `Mouse` | Look around (click to lock pointer or drag) |
| `SHIFT` | Run |
| `SPACE` | Jump |
| `V` | Switch 1st-person ↔ 3rd-person camera (preserves position) |
| `ESC` | Release pointer lock |

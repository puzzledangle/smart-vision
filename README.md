# Smart Vision // Adaptive Multi-Model Perception Engine

A production-ready computer vision application combining **condition-aware adaptive pre-inference** with a **multi-model perception pipeline** (object detection, multi-object tracking, 2D scene graphs, and visual question answering).

Healthy frames pass through with zero computational overhead; degraded frames (low light or camera motion blur) are automatically enhanced before inference with dynamic confidence threshold relaxation.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Smart Vision                         │
│  FastAPI Backend  <── WebSocket / HTTP ──>  Web Dashboard   │
└────────────────────────────┬────────────────────────────────┘
                             │
            ┌────────────────▼─────────────────┐
            │        Adaptive Pipeline         │
            │  Measure μ_g (brightness) +      │
            │  σ_L² (Laplacian sharpness)      │
            │  → CLAHE (dark) / unsharp (blur) │
            │  → Relax conf threshold          │
            └────────────────┬─────────────────┘
                             │
            ┌────────────────▼─────────────────┐
            │      YOLO Object Detection       │
            │  .detect()  /  .track()          │
            └────────────────┬─────────────────┘
                             │
       ┌─────────────────────┼──────────────────────┐
       │                     │                      │
┌──────▼──────┐   ┌──────────▼──────┐   ┌──────────▼──────┐
│  ByteTrack  │   │ Scene Metadata  │   │   Confidence    │
│ MOT Adapter │   │ + Relationships │   │    Verifier     │
└─────────────┘   └──────────┬──────┘   └─────────────────┘
                             │
                  ┌──────────▼──────┐
                  │   VQA Engine    │
                  │ Router → meta / │
                  │ scene graph /   │
                  │ VLM (optional)  │
                  └─────────────────┘
```

---

## Key Features

- **Condition-Aware Adaptive Gating**: Automatically computes brightness ($\mu_g$) and sharpness ($\sigma_L^2$). Triggers localized CLAHE on the LAB $L$-channel and $3\times3$ unsharp masking only on degraded frames.
- **Continuous Video Lab Player**: Real-time video playback over WebSockets with live bounding boxes, class counts, and tracking IDs at native playback speed.
- **30 FPS Live Hardware Webcam**: Low-latency camera capture with automatic backpressure control.
- **1-Click Benchmark Library**: Built-in test videos covering low light, clean daylight, motion blur, and traffic.
- **Persistent Multi-Object Tracking**: ByteTrack adapter for temporal identity tracking across frames.
- **Explainable 2D Scene Graphs**: Spatial relationship reasoning (left/right, above/below, near/far, inside).
- **Interactive VQA**: Natural-language question routing (counts, existence, spatial queries, scene description).

---

## Quickstart Guide

### Option 1: Automatic Setup (1-Click)

- **Windows**: Double-click `run.bat` or run:
  ```powershell
  .\run.bat
  ```
- **macOS / Linux**:
  ```bash
  chmod +x run.sh
  ./run.sh
  ```

---

### Option 2: Manual Setup

#### 1. Clone the repository
```bash
git clone https://github.com/YOUR-USERNAME/smart-vision.git
cd smart-vision
```

#### 2. Create and activate a virtual environment

- **Windows (PowerShell)**:
  ```powershell
  python -m venv .venv
  .venv\Scripts\Activate.ps1
  ```
- **macOS / Linux**:
  ```bash
  python3 -m venv .venv
  source .venv/bin/activate
  ```

#### 3. Install dependencies
```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

> **Note on PyTorch**: The requirements file includes standard `torch` and `torchvision`. For dedicated CUDA GPU acceleration, install the CUDA build from [pytorch.org](https://pytorch.org/get-started/locally/).

#### 4. Configure environment
```bash
# Windows
copy .env.example .env

# macOS / Linux
cp .env.example .env
```

#### 5. Start the application
```bash
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Open your browser to: **`http://127.0.0.1:8000`**

---

## Running Tests

To run the full test suite (15 unit and integration tests covering the adaptive engine, IoU matching, scene graphs, REST endpoints, and WebSockets):

```bash
pytest tests/ -v
```

---

## Running Ablation Benchmarks

To reproduce the synthetic degradation ablation study on COCO validation images:

```bash
python -m app.evaluation.ablation
```

Benchmark ablation metrics:

| Condition | Fixed Threshold | Adaptive Mode | Qualitative Effect |
| :--- | :---: | :---: | :--- |
| **Clean Frame** | $F_1 = 0.67$ | $F_1 = 0.67$ | **Zero regression** (healthy frames pass through untouched) |
| **Low Light ($4\times$ dark)** | Precision = $0.75$ | **Precision = $0.85$** | $+0.10$ precision gain via LAB-space luminance recovery |
| **Real Night Video** | $408$ cars | **$438$ cars ($+7.4\%$)** | $+30$ vehicles detected; resolved suppressed low-light proposals |
| **Motion Blur** | $0$ detections | **$4$ recovered** | Rescued suppressed proposals via unsharp edge amplification |

---

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Serves the interactive web dashboard |
| `GET` | `/health` | Application status, active model, and device information |
| `GET` | `/api/sample-videos` | Catalog of built-in benchmark video sequences |
| `GET` | `/api/sample-videos/{name}` | Streams sample video MP4 files |
| `POST` | `/api/detect` | Single image object detection |
| `POST` | `/api/track` | Single frame tracking (HTTP fallback) |
| `POST` | `/api/reset-tracking` | Resets ByteTrack IDs and frame counter |
| `POST` | `/api/question` | Natural-language query answering for the active scene |
| `POST` | `/api/describe` | Structured scene description |
| `WS` | `/ws/stream` | Bidirectional WebSocket stream for real-time video/webcam |

---

## Project Structure

```
smart_vision/
├── app/
│   ├── adaptive/         # Quality metrics (μ_g, σ_L²) & enhancement (CLAHE, unsharp)
│   ├── detection/        # YOLO adapter with pre-inference adaptive gating
│   ├── tracking/         # ByteTrack lifecycle adapter
│   ├── scene/            # Metadata, spatial relationships, scene graph
│   ├── vqa/              # Query router + deterministic answer engine
│   ├── verification/     # Confidence-aware verification module
│   ├── evaluation/       # COCO ablation runner
│   ├── datasets/         # Optional COCO dataset utilities
│   ├── utils/            # Video decoding and annotated frame visualization
│   ├── config.py         # Pydantic Settings
│   └── main.py           # FastAPI application & WebSocket handlers
├── frontend/
│   ├── index.html        # Interactive HUD dashboard
│   ├── app.js            # Video playback loop & WebSocket streaming
│   └── style.css         # Cyberpunk dark theme UI styling
├── data/                 # Sample video library (H.264 web-compatible)
├── evaluations/          # Benchmark results and documentation
├── tests/                # Complete unit and integration test suite
├── .env.example          # Sample environment configuration
├── requirements.txt      # Dependency specification
├── run.bat               # 1-Click Windows launch script
├── run.sh                # 1-Click Linux/macOS launch script
├── VIVA.md               # Technical defense and interview Q&A guide
└── README.md             # Project documentation
```

---

## License

This project is licensed under the MIT License.

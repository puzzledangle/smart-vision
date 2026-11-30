import asyncio
import base64
import json
import logging
import tempfile
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.config import get_settings
from app.detection import YOLODetector
from app.scene import SceneMetadataEngine, SpatialRelationshipEngine
from app.tracking import ByteTrackAdapter
from app.utils.visualization import annotate
from app.vqa import QuestionRouter, VQAEngine, TransformersVLM
from app.verification import ConfidenceAwareVerifier
from app.analytics import AnalyticsManager

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger(__name__)
settings = get_settings()

state: dict = {
    "frame_index": 0,
    "last": None,
    "image": None,
    "detector": None,
    "tracker": None,
    "metadata": None,
    "relations": None,
    "vqa": None,
    "verifier": None,
}


@asynccontextmanager
async def lifespan(app: FastAPI):
    state["detector"] = YOLODetector(settings)
    state["tracker"] = ByteTrackAdapter()
    state["metadata"] = SceneMetadataEngine()
    state["relations"] = SpatialRelationshipEngine()
    vlm = (
        TransformersVLM(settings.vlm_model, state["detector"].device)
        if settings.vlm_backend.lower() == "transformers"
        else None
    )
    state["vqa"] = VQAEngine(QuestionRouter(), vlm)
    state["verifier"] = ConfidenceAwareVerifier(
        settings.secondary_verification, settings.low_confidence_threshold
    )
    yield


app = FastAPI(title="Smart Vision — Adaptive Object Intelligence", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=str(settings.project_root / "frontend")), name="static")


@app.exception_handler(Exception)
async def unexpected_error(_: Request, exc: Exception):
    logger.exception("Unhandled request error", exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Check the terminal for traceback."},
    )


class QuestionRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)


@app.get("/")
def home():
    return FileResponse(settings.project_root / "frontend" / "index.html")


@app.get("/health")
def health():
    d = state.get("detector")
    return {
        "status": "ok",
        "model": settings.model_name,
        "device": d.device if d else "loading",
        "vlm_backend": settings.vlm_backend,
        "adaptive_mode": settings.adaptive_mode,
        "confidence_threshold": settings.confidence_threshold,
    }


@app.post("/api/reset-tracking")
def reset_tracking():
    """Resets ByteTrack state and frame counter (e.g. when seeking video or switching streams)."""
    state["tracker"] = ByteTrackAdapter()
    state["frame_index"] = 0
    return {"status": "ok", "message": "Tracking state reset"}


@app.get("/api/sample-videos")
def list_sample_videos():
    """Returns catalog of sample videos available in the project data folder."""
    data_dir = settings.project_root / "data"
    if not data_dir.exists():
        return []

    descriptions = {
        "dim_night.mp4": {
            "title": "Dim Night (Low-Light Street)",
            "desc": "Nighttime road scene, μ_g=27.6. Triggers LAB CLAHE enhancement + conf relaxation (+7.4% recall gain).",
            "tag": "Low-Light",
        },
        "normal_light.mp4": {
            "title": "Normal Daylight (Clean Pedestrians)",
            "desc": "Sharp daylight footage, μ_g=117.6, σ_L²=748.2. Proves zero-overhead passthrough.",
            "tag": "Daylight",
        },
        "shaky_blurry.mp4": {
            "title": "Shaky Motion Blur (Surveillance)",
            "desc": "High camera jitter, σ_L²=11.3. Triggers unsharp mask to recover suppressed object proposals.",
            "tag": "Motion Blur",
        },
        "car-detection.mp4": {
            "title": "Highway Traffic (Vehicle Flow)",
            "desc": "Multi-lane vehicle tracking demonstrating ByteTrack ID persistence and velocity continuity.",
            "tag": "Highway",
        },
        "person-bicycle-car-detection.mp4": {
            "title": "Urban Multi-Class (Intersections)",
            "desc": "Complex urban mix of pedestrians, cyclists, and cars for 2D spatial scene graph mapping.",
            "tag": "Multi-Class",
        },
        "traffic_blurry.mp4": {
            "title": "Adverse Weather (Blurry Traffic)",
            "desc": "Wet road and soft optical focus testing dual degradation recovery.",
            "tag": "Adverse",
        },
        "classroom.mp4": {
            "title": "Indoor Classroom (Dense)",
            "desc": "Indoor lecture hall scene testing indoor ambient lighting and multiple human instances.",
            "tag": "Indoor",
        },
        "demo_comparison.mp4": {
            "title": "Split Comparison Demo",
            "desc": "Side-by-side benchmark comparison sequence.",
            "tag": "Benchmark",
        },
        "solutions_ci_demo.mp4": {
            "title": "Aerial City Surveillance",
            "desc": "Wide-angle city surveillance tracking vehicles and road features.",
            "tag": "Surveillance",
        },
        "test_clip.mp4": {
            "title": "Quick Benchmark Sequence",
            "desc": "Compact validation sequence for rapid end-to-end testing.",
            "tag": "Quick Test",
        },
    }

    result = []
    for f in data_dir.glob("*.mp4"):
        meta = descriptions.get(
            f.name,
            {
                "title": f.stem.replace("-", " ").replace("_", " ").title(),
                "desc": f"Sample video sequence ({round(f.stat().st_size / (1024*1024), 1)} MB)",
                "tag": "Video",
            },
        )
        result.append({
            "filename": f.name,
            "title": meta["title"],
            "description": meta["desc"],
            "tag": meta["tag"],
            "size_mb": round(f.stat().st_size / (1024 * 1024), 2),
            "url": f"/api/sample-videos/{f.name}",
        })

    # Put dim_night, normal_light, shaky_blurry first
    priority = ["dim_night.mp4", "normal_light.mp4", "shaky_blurry.mp4"]
    result.sort(key=lambda x: priority.index(x["filename"]) if x["filename"] in priority else 99)
    return result


@app.get("/api/sample-videos/{filename}")
def stream_sample_video(filename: str):
    target = settings.project_root / "data" / filename
    if not target.is_file():
        raise HTTPException(404, "Sample video not found.")
    return FileResponse(target, media_type="video/mp4")


async def decode_upload(upload: UploadFile) -> np.ndarray:
    if not upload.content_type or not upload.content_type.startswith("image/"):
        raise HTTPException(415, "Upload an image file.")
    raw = await upload.read()
    if len(raw) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, "Image exceeds upload size limit.")
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(400, "Invalid or unreadable image.")
    return image


def process(
    image: np.ndarray,
    tracking: bool = False,
    adaptive_mode: Optional[bool] = None,
    conf: Optional[float] = None,
    iou: Optional[float] = None,
    split_view: bool = False,
    session_id: Optional[str] = None,
) -> dict:
    started = time.perf_counter()
    state["frame_index"] += 1

    raw_image_copy = image.copy()

    if tracking:
        detections, ar = state["detector"].track(
            image, adaptive_mode=adaptive_mode, conf=conf, iou=iou
        )
    else:
        detections, ar = state["detector"].detect(
            image, adaptive_mode=adaptive_mode, conf=conf, iou=iou
        )

    state["tracker"].update(detections, state["frame_index"])
    metadata = state["metadata"].build(
        detections, image.shape, state["frame_index"], state["tracker"]
    )
    relationships = state["relations"].analyze(metadata)
    elapsed = (time.perf_counter() - started) * 1000

    annotated = annotate(image, detections, ar)

    # Optional side-by-side split view (Raw Input vs Enhanced Detected Stream)
    if split_view:
        h, w = raw_image_copy.shape[:2]
        # Label left half as RAW and right half as ADAPTIVE
        cv2.putText(raw_image_copy, "RAW INPUT", (12, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)
        cv2.putText(raw_image_copy, "RAW INPUT", (12, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 1, cv2.LINE_AA)
        
        cv2.putText(annotated, "ADAPTIVE + DETECTIONS", (12, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2, cv2.LINE_AA)
        cv2.putText(annotated, "ADAPTIVE + DETECTIONS", (12, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 1, cv2.LINE_AA)
        
        # Divider line
        combined = np.hstack([raw_image_copy, annotated])
        cv2.line(combined, (w, 0), (w, h), (0, 255, 255), 3)
        final_render = combined
    else:
        final_render = annotated

    ok, encoded = cv2.imencode(".jpg", final_render, [cv2.IMWRITE_JPEG_QUALITY, 85])
    state["last"], state["image"] = {"metadata": metadata, "relationships": relationships}, image
    verification = state["verifier"].candidates(detections)

    effective_adaptive = settings.adaptive_mode if adaptive_mode is None else adaptive_mode

    adaptive_info = {
        "mode": effective_adaptive,
        "triggered": ar.triggered if ar else [],
        "brightness": round(ar.brightness, 1) if ar else None,
        "sharpness": round(ar.sharpness, 1) if ar else None,
        "conf_used": round(ar.conf, 3) if ar else (conf or settings.confidence_threshold),
        "summary": ar.summary() if ar else "disabled",
        "was_enhanced": ar.was_enhanced if ar else False,
    }

    result_payload = {
        "image": base64.b64encode(encoded).decode() if ok else None,
        "detections": [d.to_dict() for d in detections],
        "metadata": metadata,
        "relationships": relationships,
        "adaptive": adaptive_info,
        "metrics": {
            "latency_ms": round(elapsed, 1),
            "fps": round(1000 / elapsed, 1) if elapsed > 0 else 0,
            "object_count": len(detections),
            "tracked_count": sum(d.track_id is not None for d in detections),
            "frame_index": state["frame_index"],
        },
        "secondary_verification": {
            "enabled": settings.secondary_verification,
            "candidates": [d.to_dict() for d in verification],
            "performed": False,
        },
    }

    if session_id:
        try:
            AnalyticsManager.log_frame(session_id, result_payload)
        except Exception as e:
            logger.debug("Failed to log frame telemetry: %s", e)

    return result_payload


@app.post("/api/detect")
async def detect(
    file: UploadFile = File(...),
    adaptive: Optional[bool] = Query(None),
    conf: Optional[float] = Query(None),
    iou: Optional[float] = Query(None),
):
    img = await decode_upload(file)
    return process(img, tracking=False, adaptive_mode=adaptive, conf=conf, iou=iou)


@app.post("/api/track")
async def track(
    file: UploadFile = File(...),
    adaptive: Optional[bool] = Query(None),
    conf: Optional[float] = Query(None),
    iou: Optional[float] = Query(None),
):
    """Accepts sequential webcam frames and preserves ByteTrack state."""
    img = await decode_upload(file)
    return process(img, tracking=True, adaptive_mode=adaptive, conf=conf, iou=iou)


@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    """
    High-performance real-time WebSocket stream for both live webcam and video playback.
    Eliminates HTTP connection handshake and multipart serialization overhead.
    """
    await websocket.accept()
    logger.info("WebSocket client connected to /ws/stream")
    try:
        while True:
            raw_text = await websocket.receive_text()
            payload = json.loads(raw_text)

            img_b64 = payload.get("image", "")
            if not img_b64:
                continue

            if "," in img_b64:
                img_b64 = img_b64.split(",", 1)[1]

            raw_bytes = base64.b64decode(img_b64)
            image = cv2.imdecode(np.frombuffer(raw_bytes, np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                await websocket.send_text(json.dumps({"error": "Unreadable frame"}))
                continue

            # Run detection + tracking asynchronously off the main event loop
            result = await asyncio.to_thread(
                process,
                image,
                tracking=payload.get("tracking", True),
                adaptive_mode=payload.get("adaptive", None),
                conf=payload.get("conf", None),
                iou=payload.get("iou", None),
                split_view=payload.get("split_view", False),
                session_id=payload.get("session_id", None),
            )
            await websocket.send_text(json.dumps(result))
    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected")
    except Exception as exc:
        logger.exception("WebSocket streaming exception: %s", exc)


@app.post("/api/question")
def question(payload: QuestionRequest):
    if not state["last"]:
        raise HTTPException(409, "Process an image or video frame first.")
    result = state["vqa"].answer(
        payload.question,
        state["last"]["metadata"],
        state["last"]["relationships"],
        state["image"],
    )
    logger.info("VQA route=%s question=%r", result["route"], payload.question)
    return result


@app.post("/api/describe")
def describe():
    if not state["last"]:
        raise HTTPException(409, "Process an image or video frame first.")
    return state["vqa"].describe(
        state["last"]["metadata"], state["last"]["relationships"], state["image"]
    )


# -------------------------------------------------------------
# Analytics & Session Management API Endpoints
# -------------------------------------------------------------

class SessionStartRequest(BaseModel):
    session_id: str
    source_type: str = "video"
    source_name: str = ""

@app.post("/api/analytics/session/start")
def start_analytics_session(req: SessionStartRequest):
    sess = AnalyticsManager.create_session(req.session_id, req.source_type, req.source_name)
    return {"status": "ok", "session": sess}

@app.post("/api/analytics/session/{session_id}/stop")
def stop_analytics_session(session_id: str):
    sess = AnalyticsManager.finalize_session(session_id)
    return {"status": "ok", "session": sess}

@app.get("/api/analytics/sessions")
def list_analytics_sessions(limit: int = 50):
    return AnalyticsManager.list_sessions(limit)

@app.get("/api/analytics/session/{session_id}")
def get_analytics_session(session_id: str):
    sess = AnalyticsManager.get_session(session_id)
    if not sess:
        raise HTTPException(404, "Session not found")
    frames = AnalyticsManager.get_session_frames(session_id)
    return {"session": sess, "frames": frames}

@app.get("/api/analytics/session/{session_id}/export-csv")
def export_session_csv(session_id: str):
    import io, csv
    from fastapi.responses import Response
    sess = AnalyticsManager.get_session(session_id)
    if not sess:
        raise HTTPException(404, "Session not found")
    frames = AnalyticsManager.get_session_frames(session_id, limit=5000)
    
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "frame_index", "timestamp", "brightness", "sharpness", 
        "was_enhanced", "fps", "latency_ms", "object_count", 
        "tracked_count", "detected_classes"
    ])
    for f in frames:
        writer.writerow([
            f["frame_index"], f["timestamp"], f["brightness"], f["sharpness"],
            f["was_enhanced"], f["fps"], f["latency_ms"], f["object_count"],
            f["tracked_count"], ";".join(f.get("detected_classes", []))
        ])
    csv_data = output.getvalue()
    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=smart_vision_session_{session_id}.csv"}
    )


@app.post("/api/process-video")
async def process_video(file: UploadFile = File(...)):
    """Upload and process a video, sampling keyframes with tracking."""
    if not file.content_type or not file.content_type.startswith("video/"):
        raise HTTPException(415, "Upload a video file.")
    raw = await file.read()
    if len(raw) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, "Video exceeds upload size limit.")
    suffix = Path(file.filename or "upload.mp4").suffix.lower() or ".mp4"
    with tempfile.NamedTemporaryFile(prefix="smart_vision_", suffix=suffix, delete=False) as tmp:
        tmp.write(raw)
        temp = Path(tmp.name)
    cap = cv2.VideoCapture(str(temp))
    frames = []
    index = 0
    try:
        while cap.isOpened() and index < 300:
            ok, frame = cap.read()
            if not ok:
                break
            if index % 5 == 0:
                frames.append(process(frame, tracking=True))
            index += 1
    finally:
        cap.release()
        temp.unlink(missing_ok=True)
    if not frames:
        raise HTTPException(400, "Could not read video frames.")
    return {"frames_processed": index, "samples": frames, "latest": frames[-1]}

"""Integration tests for FastAPI endpoints and WebSocket streaming."""
import base64
import json
import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from app.main import app


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


def _sample_image_bytes():
    img = np.full((120, 160, 3), 128, dtype=np.uint8)
    # Add a bright rectangle to ensure valid image
    cv2.rectangle(img, (20, 20), (80, 80), (255, 255, 255), -1)
    _, encoded = cv2.imencode(".jpg", img)
    return encoded.tobytes()


def test_home_page_served(client):
    res = client.get("/")
    assert res.status_code == 200
    assert "Smart Vision" in res.text
    assert "SMART VISION" in res.text


def test_health_endpoint(client):
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert "yolo" in data["model"].lower()
    assert data["adaptive_mode"] is True


def test_sample_videos_catalog(client):
    res = client.get("/api/sample-videos")
    assert res.status_code == 200
    data = res.json()
    assert isinstance(data, list)
    if data:
        assert "filename" in data[0]
        assert "url" in data[0]


def test_reset_tracking(client):
    res = client.post("/api/reset-tracking")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_detect_image_upload(client):
    img_bytes = _sample_image_bytes()
    res = client.post(
        "/api/detect",
        files={"file": ("test.jpg", img_bytes, "image/jpeg")},
    )
    assert res.status_code == 200
    data = res.json()
    assert "image" in data
    assert "detections" in data
    assert "adaptive" in data
    assert "metrics" in data
    assert data["adaptive"]["mode"] is True


def test_websocket_streaming(client):
    img_bytes = _sample_image_bytes()
    b64 = base64.b64encode(img_bytes).decode()

    with client.websocket_connect("/ws/stream") as ws:
        payload = {
            "type": "frame",
            "image": b64,
            "tracking": True,
            "adaptive": True,
            "conf": 0.25,
            "iou": 0.45,
        }
        ws.send_text(json.dumps(payload))
        response_text = ws.receive_text()
        data = json.loads(response_text)
        assert "image" in data
        assert "metrics" in data
        assert "adaptive" in data
        assert data["metrics"]["fps"] >= 0

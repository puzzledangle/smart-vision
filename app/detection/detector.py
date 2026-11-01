from abc import ABC, abstractmethod
import logging
from typing import Iterable
import numpy as np
from ultralytics import YOLO
from .models import Detection
from app.config import Settings
from app.adaptive import adapt, AdaptiveResult

logger = logging.getLogger(__name__)


class Detector(ABC):
    @abstractmethod
    def detect(self, image: np.ndarray) -> tuple[list[Detection], AdaptiveResult | None]: ...


class YOLODetector(Detector):
    """Thin, replaceable YOLO adapter with integrated condition-aware pre-inference pipeline."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.model = YOLO(settings.model_name)
        self.names = self.model.names
        self.device = self._device()
        logger.info("Loaded %s on %s (adaptive=%s)", settings.model_name, self.device, settings.adaptive_mode)

    def _device(self) -> str:
        if self.settings.device != "auto":
            return self.settings.device
        try:
            import torch
            return "cuda:0" if torch.cuda.is_available() else "cpu"
        except ImportError:
            return "cpu"

    def _convert(self, boxes: Iterable) -> list[Detection]:
        detections: list[Detection] = []
        for box in boxes:
            x1, y1, x2, y2 = map(float, box.xyxy[0].tolist())
            cls = int(box.cls[0].item())
            confidence = float(box.conf[0].item())
            track_id = int(box.id[0].item()) if box.id is not None else None
            detections.append(Detection(
                cls, str(self.names[cls]), confidence,
                [x1, y1, x2, y2], [(x1 + x2) / 2, (y1 + y2) / 2],
                x2 - x1, y2 - y1, track_id
            ))
        return detections

    def _preprocess(self, image: np.ndarray, adaptive_mode: bool | None = None, conf: float | None = None) -> tuple[np.ndarray, float, AdaptiveResult | None]:
        """Run adaptive pipeline if enabled. Returns (processed_image, conf, adaptive_result)."""
        use_adaptive = self.settings.adaptive_mode if adaptive_mode is None else adaptive_mode
        base_conf = self.settings.confidence_threshold if conf is None else conf
        if use_adaptive:
            ar = adapt(image, conf=base_conf)
            return ar.image, ar.conf, ar
        return image, base_conf, None

    def detect(self, image: np.ndarray, adaptive_mode: bool | None = None, conf: float | None = None, iou: float | None = None) -> tuple[list[Detection], AdaptiveResult | None]:
        proc, conf_used, ar = self._preprocess(image, adaptive_mode, conf)
        iou_used = self.settings.iou_threshold if iou is None else iou
        result = self.model.predict(proc, conf=conf_used, iou=iou_used,
                                    device=self.device, verbose=False)[0]
        return self._convert(result.boxes), ar

    def track(self, image: np.ndarray, adaptive_mode: bool | None = None, conf: float | None = None, iou: float | None = None) -> tuple[list[Detection], AdaptiveResult | None]:
        proc, conf_used, ar = self._preprocess(image, adaptive_mode, conf)
        iou_used = self.settings.iou_threshold if iou is None else iou
        result = self.model.track(proc, persist=True, tracker=self.settings.tracker,
                                  conf=conf_used, iou=iou_used,
                                  device=self.device, verbose=False)[0]
        return self._convert(result.boxes), ar

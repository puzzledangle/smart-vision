"""
Condition-Aware Adaptive Pre-Inference Pipeline
================================================
Measures per-frame image quality and applies targeted enhancement ONLY when
degradation is detected, so healthy frames have zero processing overhead.

Quality metrics
---------------
- Brightness  μ_g : mean of grayscale channel (0–255). Low → underexposed.
- Sharpness   σ_L²: variance of Laplacian response. Low → blurry / motion-blurred.

Enhancement rules (can both fire on a single frame)
----------------------------------------------------
- Dark   (μ_g < DARK)   → CLAHE on LAB L-channel + conf − 0.05
- Blurry (σ_L² < BLURRY)→ Unsharp mask + conf − 0.05
- Clean                 → pass-through, no pixel modification, no conf change
"""
from __future__ import annotations
from dataclasses import dataclass, field
import cv2
import numpy as np

DARK_THRESHOLD: int = 70     # mean gray level
BLURRY_THRESHOLD: int = 100  # Laplacian variance


@dataclass
class AdaptiveResult:
    image: np.ndarray
    conf: float
    brightness: float
    sharpness: float
    triggered: list[str] = field(default_factory=list)  # ["dark"], ["blur"], or ["dark", "blur"]

    @property
    def was_enhanced(self) -> bool:
        return bool(self.triggered)

    def summary(self) -> str:
        if not self.triggered:
            return f"clean (μ={self.brightness:.0f}, σ²={self.sharpness:.0f})"
        return f"{'+'.join(self.triggered)} (μ={self.brightness:.0f}, σ²={self.sharpness:.0f}, conf→{self.conf:.2f})"


def _measure_quality(img: np.ndarray) -> tuple[float, float]:
    """Return (mean_gray, laplacian_variance)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    brightness = float(gray.mean())
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    return brightness, sharpness


def _enhance_dark(img: np.ndarray) -> np.ndarray:
    """Apply CLAHE on LAB L-channel to recover underexposed detail without colour shift."""
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
    l = clahe.apply(l)
    return cv2.cvtColor(cv2.merge((l, a, b)), cv2.COLOR_LAB2BGR)


def _enhance_blur(img: np.ndarray) -> np.ndarray:
    """Unsharp mask: amplify high-frequency edges suppressed by motion/optical blur."""
    blurred = cv2.GaussianBlur(img, (0, 0), 3)
    return cv2.addWeighted(img, 1.5, blurred, -0.5, 0)


def adapt(img: np.ndarray, conf: float = 0.25) -> AdaptiveResult:
    """
    Measure frame quality and selectively enhance it.

    Parameters
    ----------
    img  : BGR image as numpy array.
    conf : Base confidence threshold (default 0.25 matching YOLO default).

    Returns
    -------
    AdaptiveResult with (possibly modified) image, adjusted conf, and metrics.
    """
    brightness, sharpness = _measure_quality(img)
    triggered: list[str] = []

    if brightness < DARK_THRESHOLD:
        img = _enhance_dark(img)
        conf = round(max(conf - 0.05, 0.10), 4)
        triggered.append("dark")

    if sharpness < BLURRY_THRESHOLD:
        img = _enhance_blur(img)
        conf = round(max(conf - 0.05, 0.10), 4)
        triggered.append("blur")

    return AdaptiveResult(image=img, conf=conf, brightness=brightness, sharpness=sharpness, triggered=triggered)

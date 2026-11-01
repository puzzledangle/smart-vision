import cv2
import numpy as np
from app.detection.models import Detection
from app.adaptive import AdaptiveResult

# High-visibility neon palette: BGR format
PALETTE = [
    (156, 214, 89),   # Emerald / Mint
    (240, 180, 50),   # Cyan
    (80, 140, 255),   # Coral / Orange
    (255, 120, 180),  # Pink / Magenta
    (120, 220, 255),  # Yellow / Amber
    (230, 80, 140),   # Violet / Purple
    (100, 255, 220),  # Light Green
    (220, 200, 100),  # Sky Blue
    (140, 100, 255),  # Crimson / Red
    (255, 230, 120),  # Soft Blue
]


def annotate(image: np.ndarray, detections: list[Detection], ar: AdaptiveResult | None = None) -> np.ndarray:
    result = image.copy()

    # Draw bounding boxes and pill tags
    for d in detections:
        x1, y1, x2, y2 = map(int, d.bbox)
        color = PALETTE[d.class_id % len(PALETTE)]

        # Bounding box
        cv2.rectangle(result, (x1, y1), (x2, y2), color, 2)

        # Label formatting: class#track_id conf
        track_str = f"#{d.track_id}" if d.track_id is not None else ""
        label = f"{d.class_name}{track_str} {int(d.confidence * 100)}%"

        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.45, 1)
        tag_y = max(th + 6, y1)

        # Filled background pill for high contrast
        cv2.rectangle(result, (x1, tag_y - th - 5), (x1 + tw + 8, tag_y + 3), color, -1)
        cv2.putText(result, label, (x1 + 4, tag_y - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (15, 20, 25), 1, cv2.LINE_AA)

    # Overlay adaptive status HUD badge (top-left)
    if ar is not None:
        if ar.was_enhanced:
            badge_bgr = (45, 180, 245)  # Amber
            status_text = f"ADAPTIVE: {ar.summary()}"
        else:
            badge_bgr = (110, 225, 120)  # Green
            status_text = f"ADAPTIVE: {ar.summary()}"

        (bw, bh), _ = cv2.getTextSize(status_text, cv2.FONT_HERSHEY_SIMPLEX, 0.45, 1)
        cv2.rectangle(result, (8, 8), (bw + 20, bh + 18), (18, 24, 32), -1)
        cv2.rectangle(result, (8, 8), (bw + 20, bh + 18), badge_bgr, 1)
        cv2.putText(result, status_text, (14, bh + 12), cv2.FONT_HERSHEY_SIMPLEX, 0.45, badge_bgr, 1, cv2.LINE_AA)

    return result

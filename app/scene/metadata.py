from collections import Counter
from app.detection.models import Detection
from app.tracking.tracker import ByteTrackAdapter


class SceneMetadataEngine:
    def build(self, detections: list[Detection], frame_shape: tuple[int, ...], frame_index: int,
              tracker: ByteTrackAdapter) -> dict:
        height, width = frame_shape[:2]
        objects = []
        for d in detections:
            x, y = d.center
            pos = ("left" if x < width / 3 else "right" if x > 2 * width / 3 else "center") + ", " + ("top" if y < height / 3 else "bottom" if y > 2 * height / 3 else "middle")
            item = d.to_dict() | {"id": f"{d.class_name}_{d.track_id}" if d.track_id is not None else d.class_name,
                                  "relative_position": pos, "current_frame": frame_index} | tracker.state_for(d.track_id)
            objects.append(item)
        counts = dict(Counter(o["class_name"] for o in objects))
        return {"frame_index": frame_index, "image_size": {"width": width, "height": height}, "objects": objects, "counts": counts}

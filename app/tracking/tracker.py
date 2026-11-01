from abc import ABC, abstractmethod
from collections import defaultdict
from app.detection.models import Detection


class Tracker(ABC):
    @abstractmethod
    def update(self, detections: list[Detection], frame_index: int) -> list[Detection]: ...


class ByteTrackAdapter(Tracker):
    """Stores tracking lifecycle; IDs are assigned by Ultralytics' ByteTrack backend."""
    def __init__(self):
        self.history: dict[int, dict] = {}

    def update(self, detections: list[Detection], frame_index: int) -> list[Detection]:
        for detection in detections:
            if detection.track_id is None:
                continue
            state = self.history.setdefault(detection.track_id, {"first_seen_frame": frame_index, "frames_tracked": 0})
            state["frames_tracked"] += 1
            state["last_seen_frame"] = frame_index
            state["class_name"] = detection.class_name
        return detections

    def state_for(self, track_id: int | None) -> dict:
        return self.history.get(track_id or -1, {})

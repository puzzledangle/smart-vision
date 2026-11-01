from dataclasses import dataclass, asdict
from typing import Any


@dataclass
class Detection:
    class_id: int
    class_name: str
    confidence: float
    bbox: list[float]  # x1, y1, x2, y2
    center: list[float]
    width: float
    height: float
    track_id: int | None = None

    @property
    def area(self) -> float:
        return self.width * self.height

    def to_dict(self) -> dict[str, Any]:
        return asdict(self) | {"area": round(self.area, 2)}

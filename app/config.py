from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Detection model
    model_name: str = "yolo11n.pt"
    confidence_threshold: float = 0.25
    iou_threshold: float = 0.45
    device: str = "auto"

    # Adaptive pre-inference pipeline (condition-aware gating)
    adaptive_mode: bool = True
    dark_threshold: int = 70
    blurry_threshold: int = 100

    # Tracking & scene
    tracker: str = "bytetrack.yaml"

    # VQA / VLM
    vlm_backend: str = "disabled"
    vlm_model: str = "Salesforce/blip-vqa-base"

    # Confidence-aware secondary verification
    secondary_verification: bool = False
    low_confidence_threshold: float = 0.35

    # COCO dataset (optional, for evaluation)
    coco_annotation_path: str = ""
    coco_image_path: str = ""

    # Server limits
    max_upload_mb: int = 100
    project_root: Path = Path(__file__).resolve().parent.parent


@lru_cache
def get_settings() -> Settings:
    return Settings()

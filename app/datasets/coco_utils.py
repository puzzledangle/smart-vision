from pathlib import Path


class COCOData:
    """Optional official COCO API adapter. Runtime inference does not require annotations."""
    def __init__(self, annotation_path: str):
        path = Path(annotation_path)
        if not path.is_file(): raise FileNotFoundError(f"COCO annotations not found: {path}")
        try:
            from pycocotools.coco import COCO
        except ImportError as exc: raise RuntimeError("Install pycocotools to use COCO utilities.") from exc
        self.coco = COCO(str(path))

    def categories(self) -> list[dict]: return self.coco.loadCats(self.coco.getCatIds())
    def image(self, image_id: int) -> dict: return self.coco.loadImgs([image_id])[0]
    def annotations(self, image_id: int) -> list[dict]:
        ids = self.coco.getAnnIds(imgIds=[image_id]); return self.coco.loadAnns(ids)

"""
COCO8 Ablation Evaluator
========================
Evaluates the adaptive pipeline vs. a fixed threshold baseline across four
synthetic degradation conditions on the COCO8 validation set.

Usage:
    python -m app.evaluation.ablation [images_dir]

If images_dir is omitted, Ultralytics auto-downloads coco8.yaml.
"""
from __future__ import annotations
import glob, os, sys
import cv2, numpy as np
from app.adaptive import adapt

CONDITIONS: dict[str, callable] = {
    "clean":     lambda i: i,
    "dark":      lambda i: (i * 0.25).astype(np.uint8),
    "blur":      lambda i: cv2.GaussianBlur(i, (21, 21), 0),
    "dark+blur": lambda i: cv2.GaussianBlur((i * 0.25).astype(np.uint8), (21, 21), 0),
}


def iou(a: list[float], b: list[float]) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    inter = max(w, 0) * max(h, 0)
    return inter / ((a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - inter + 1e-9)


def score(preds: list, gts: list, thr: float = 0.5) -> tuple[int, int, int]:
    """Greedy same-class IoU matching → (tp, fp, fn)."""
    used, tp = set(), 0
    for p in preds:
        cand = [j for j, g in enumerate(gts) if j not in used and g[0] == p[0]]
        j = max(cand, key=lambda j: iou(p[1:], gts[j][1:]), default=None)
        if j is not None and iou(p[1:], gts[j][1:]) >= thr:
            used.add(j); tp += 1
    return tp, len(preds) - tp, len(gts) - tp


def load_gt(path: str, w: int, h: int) -> list:
    rows = [l.split() for l in open(path)] if os.path.exists(path) else []
    return [(int(c), (x-bw/2)*w, (y-bh/2)*h, (x+bw/2)*w, (y+bh/2)*h)
            for c, x, y, bw, bh in ((int(r[0]), *map(float, r[1:5])) for r in rows)]


def main(img_dir: str | None = None) -> None:
    from ultralytics import YOLO
    from ultralytics.data.utils import check_det_dataset
    model = YOLO("yolo11n.pt")
    img_dir = img_dir or str(check_det_dataset("coco8.yaml")["val"])
    paths = sorted(glob.glob(os.path.join(img_dir, "*.jpg")))
    assert paths, f"No .jpg images found in {img_dir}"

    print("| condition | mode | precision | recall | F1 |")
    print("|---|---|---|---|---|")
    for name, degrade in CONDITIONS.items():
        for mode in ("fixed", "adaptive"):
            T = np.zeros(3)
            for p in paths:
                img = degrade(cv2.imread(p))
                h, w = img.shape[:2]
                conf = 0.25
                if mode == "adaptive":
                    ar = adapt(img, conf)
                    img, conf = ar.image, ar.conf
                r = model.predict(img, conf=conf, verbose=False)[0]
                preds = [(int(c), *xy) for c, xy in zip(r.boxes.cls.tolist(), r.boxes.xyxy.tolist())]
                gts = load_gt(p.replace("images", "labels").rsplit(".", 1)[0] + ".txt", w, h)
                T += score(preds, gts)
            tp, fp, fn = T
            pr = tp / max(tp + fp, 1)
            rc = tp / max(tp + fn, 1)
            f1 = 2 * pr * rc / max(pr + rc, 1e-9)
            print(f"| {name} | {mode} | {pr:.2f} | {rc:.2f} | {f1:.2f} |")


if __name__ == "__main__":
    main(*sys.argv[1:2])

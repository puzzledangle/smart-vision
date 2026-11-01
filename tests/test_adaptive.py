"""Tests for the adaptive pre-inference pipeline."""
import cv2
import numpy as np
import pytest
from app.adaptive import adapt, DARK_THRESHOLD, BLURRY_THRESHOLD
from app.evaluation.ablation import iou, score

rng = np.random.default_rng(42)


def _noise(mean: int) -> np.ndarray:
    return np.clip(rng.normal(mean, 60, (120, 120, 3)), 0, 255).astype(np.uint8)


def test_healthy_frame_passes_through_unchanged():
    """A well-lit, sharp frame must leave the pipeline pixel-identical with conf untouched."""
    img = _noise(128)
    ar = adapt(img)
    assert np.array_equal(ar.image, img), "Healthy frame pixels must be unchanged"
    assert ar.conf == 0.25, "Healthy frame conf must remain at default"
    assert ar.triggered == [], "Healthy frame must not trigger any enhancement"
    assert not ar.was_enhanced


def test_dark_frame_is_brightened_and_conf_relaxed():
    """A very dark frame must be visibly brightened and threshold lowered."""
    dark = (_noise(128) * 0.15).astype(np.uint8)
    ar = adapt(dark)
    # Brightness of enhanced image must exceed that of the input
    gray_before = dark.mean()
    gray_after = ar.image.mean()
    assert gray_after > gray_before, "CLAHE must increase mean brightness"
    assert ar.conf < 0.25, "Dark frame must relax confidence threshold"
    assert "dark" in ar.triggered


def test_blurry_frame_conf_is_relaxed():
    """A motion-blurred frame must lower the detection threshold."""
    blurry = cv2.GaussianBlur(_noise(128), (21, 21), 0)
    ar = adapt(blurry)
    assert ar.conf < 0.25, "Blurry frame must relax confidence threshold"
    assert "blur" in ar.triggered


def test_dark_and_blurry_both_trigger():
    """A frame that is both dark and blurry should trigger both enhancements."""
    dark_blurry = cv2.GaussianBlur((_noise(128) * 0.1).astype(np.uint8), (21, 21), 0)
    ar = adapt(dark_blurry)
    assert "dark" in ar.triggered and "blur" in ar.triggered
    # Conf should be relaxed by two steps (but floored at 0.10)
    assert ar.conf <= 0.15


def test_iou_perfect_overlap():
    assert iou([0, 0, 10, 10], [0, 0, 10, 10]) > 0.99


def test_iou_no_overlap():
    assert iou([0, 0, 5, 5], [10, 10, 20, 20]) == pytest.approx(0.0, abs=1e-6)


def test_score_matching():
    gt = [(1, 0, 0, 10, 10), (2, 20, 20, 30, 30)]
    tp, fp, fn = score([(1, 0, 0, 10, 10), (2, 0, 0, 5, 5)], gt)
    assert tp == 1 and fp == 1 and fn == 1

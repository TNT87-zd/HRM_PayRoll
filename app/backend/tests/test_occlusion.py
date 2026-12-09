"""Mouth/nose occlusion heuristic: unit tests on synthetic images (no camera required)."""
from pathlib import Path
import sys

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from cv.occlusion import OcclusionConfig, check_mouth_region_occlusion

KPS = np.array([[60, 60], [140, 60], [100, 95], [70, 140], [130, 140]], dtype=np.float32)


def test_uncovered_mouth_with_lip_color_passes():
    image = np.full((200, 200, 3), (160, 160, 160), dtype=np.uint8)
    rng = np.random.default_rng(1)
    image = (image.astype(np.int16) + rng.integers(-10, 10, image.shape)).clip(0, 255).astype(np.uint8)
    # BGR pinkish-red lip color inside the mouth region, well inside the hue band checked.
    cv2.ellipse(image, (100, 140), (28, 10), 0, 0, 360, (100, 60, 190), -1)
    not_occluded, lip_ratio, edge_ratio = check_mouth_region_occlusion(image, KPS)
    assert not_occluded is True
    assert lip_ratio > OcclusionConfig().min_lip_pixel_ratio


def test_hand_edge_over_mouth_is_flagged_occluded():
    image = np.full((200, 200, 3), (150, 150, 150), dtype=np.uint8)
    # A hard straight boundary crossing the whole ROI width, no lip color anywhere:
    # the edge of a hand/mask laid across the lower face, not a natural contour.
    image[150:, :] = (90, 90, 90)
    not_occluded, lip_ratio, edge_ratio = check_mouth_region_occlusion(image, KPS)
    assert not_occluded is False
    assert lip_ratio < OcclusionConfig().min_lip_pixel_ratio
    assert edge_ratio >= OcclusionConfig().max_straight_edge_ratio


def test_low_lip_color_alone_does_not_trigger_without_a_straight_edge():
    # Flat, featureless region (no lip color, but also no dominant straight edge from
    # noise alone) must not trigger: the decision uses the edge signal only (lip color
    # did not separate real photos from a simulated occluding hand in testing — see
    # the module docstring), so a region that is merely flat/colorless must still pass.
    image = np.full((200, 200, 3), (150, 150, 150), dtype=np.uint8)
    rng = np.random.default_rng(2)
    image = (image.astype(np.int16) + rng.integers(-5, 5, image.shape)).clip(0, 255).astype(np.uint8)
    not_occluded, lip_ratio, edge_ratio = check_mouth_region_occlusion(image, KPS)
    assert lip_ratio < OcclusionConfig().min_lip_pixel_ratio
    assert not_occluded is True

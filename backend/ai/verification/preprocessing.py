"""Before/after image preparation for resolution verification: common size + geometric alignment.

An officer never re-photographs a site from exactly the same spot, so pixels cannot be compared directly.
The after-photo is first resized to the before-photo's size and then *registered* onto it:

1. **ORB** (Oriented FAST and Rotated BRIEF) finds up to 1500 corner-like keypoints in each photo and
   describes each with a 256-bit binary descriptor. Both photos are contrast-equalised first (CLAHE) so
   a change of daylight does not change the keypoints.
2. **Brute-force matching** with Hamming distance, keeping a match only if it is clearly better than the
   second-best candidate (Lowe's *ratio test*, 0.75).
3. **RANSAC homography**: repeatedly fit a 3x3 perspective transform to 4 random matches and keep the
   transform most matches agree with (*inliers*, reprojection error < 5 px). Matches in the repaired area
   or on moving objects simply become outliers.
4. The after-photo is warped onto the before-photo; a validity mask marks pixels both photos cover.

5. **Fallback + refinement**: when ORB finds too few consistent matches, **SIFT** (scale-space DoG keypoints,
   128-d gradient descriptors - more robust to strong scale / viewpoint changes) is tried with the same ratio
   test and RANSAC, and the better of the two is kept. The homography is then refined with **ECC**
   (enhanced correlation coefficient maximisation, ``cv2.findTransformECC``, homography motion model) on the
   overlapping area; the refinement is kept only when it raises the correlation.

The recovered transform is summarised (``Alignment.transform``): rotation in degrees, scale, translation as a
share of the image, perspective strength, the median reprojection error of the inliers (px) and the overlap.

``scene_consistency`` = inlier ratio x a confidence factor on the absolute inlier count. Two photos of
the same place give many consistent matches; two different places give a handful of random ones. When
alignment is impossible (degenerate transform, too little overlap) the photos are compared unaligned and
``aligned = False`` is reported. Plenty of keypoints *without* consistent matches is evidence of two
different places; only photos too plain for ORB (``enough_features = False``) make the verifier fall back
to a weaker global similarity.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import cv2
import numpy as np

from ai.vision.preprocessing import load_image, resize_for_model, to_gray

#: Longest side used for verification (alignment + metrics).
VERIFY_MAX_SIDE = 512
ORB_FEATURES = 1500
SIFT_FEATURES = 2000
RATIO_TEST = 0.75
RANSAC_REPROJ_PX = 5.0
MIN_GOOD_MATCHES = 10
#: Inliers needed for full confidence in the alignment (fewer inliers scale scene_consistency down).
FULL_CONFIDENCE_INLIERS = 30
#: Below this many keypoints in either photo the scene is too plain to judge geometrically.
MIN_KEYPOINTS = 60


@dataclass
class Alignment:
    """Result of registering the after-photo onto the before-photo."""
    after: np.ndarray            # after-photo warped into the before-photo's frame (BGR uint8)
    valid: np.ndarray            # bool mask: pixels covered by both photos
    aligned: bool                # True when a plausible homography was found
    matches: int                 # good matches after the ratio test
    inliers: int                 # RANSAC inliers
    inlier_ratio: float
    scene_consistency: float     # 0..1 geometric evidence that both photos show the same place
    method: str                  # "orb_ransac_homography" | "sift_ransac_homography" (+ "+ecc") | "unaligned"
    keypoints: int = 0           # min(keypoints in before, keypoints in after)
    transform: dict = None       # rotation_deg, scale, translation, perspective, reprojection_error_px, overlap
    homography: np.ndarray = None

    @property
    def enough_features(self) -> bool:
        """False when the photos are too plain for ORB - geometry then says nothing about the scene."""
        return self.keypoints >= MIN_KEYPOINTS


def prepare_pair(before, after):
    """Load both images (any supported input) and bring the after-photo to the before-photo's size.

    Returns ``(before_bgr, after_bgr, info)`` where ``info`` holds the original sizes and whether their
    aspect ratios differ by more than 25% (a hint that the photos were taken differently).
    """
    b = load_image(before)
    a = load_image(after)
    info = {
        "before_size": [int(b.shape[1]), int(b.shape[0])],
        "after_size": [int(a.shape[1]), int(a.shape[0])],
    }
    ratio_b, ratio_a = b.shape[1] / b.shape[0], a.shape[1] / a.shape[0]
    info["aspect_mismatch"] = bool(abs(math.log(ratio_b / ratio_a)) > math.log(1.25))
    b_small = resize_for_model(b, VERIFY_MAX_SIDE)
    h, w = b_small.shape[:2]
    a_small = cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA if a.shape[0] > h else cv2.INTER_LINEAR)
    return b_small, a_small, info


def _equalised(gray: np.ndarray) -> np.ndarray:
    return cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)


def _plausible(h: np.ndarray, width: int, height: int) -> bool:
    """Reject degenerate / extreme homographies (mirroring, huge zoom, strong perspective)."""
    if h is None or not np.all(np.isfinite(h)):
        return False
    det = float(np.linalg.det(h[:2, :2]))
    if not 0.4 <= det <= 2.5:
        return False
    return abs(h[2, 0]) * width < 0.6 and abs(h[2, 1]) * height < 0.6


def _match(detector, norm, gray_b, gray_a):
    """Keypoints, ratio-test matches and RANSAC homography for one detector -> dict or None."""
    kp_b, des_b = detector.detectAndCompute(gray_b, None)
    kp_a, des_a = detector.detectAndCompute(gray_a, None)
    out = {"keypoints": min(len(kp_b), len(kp_a)), "good": 0, "inliers": 0, "ratio": 0.0, "h": None, "errors": None}
    if des_b is None or des_a is None or out["keypoints"] < MIN_GOOD_MATCHES:
        return out
    pairs = cv2.BFMatcher(norm).knnMatch(des_a, des_b, k=2)
    good = [p[0] for p in pairs if len(p) == 2 and p[0].distance < RATIO_TEST * p[1].distance]
    out["good"] = len(good)
    if len(good) < MIN_GOOD_MATCHES:
        return out
    src = np.float32([kp_a[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    dst = np.float32([kp_b[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    homography, mask = cv2.findHomography(src, dst, cv2.RANSAC, RANSAC_REPROJ_PX)
    if homography is None or mask is None:
        return out
    inlier = mask.ravel().astype(bool)
    projected = cv2.perspectiveTransform(src[inlier], homography)
    out.update(inliers=int(inlier.sum()), ratio=float(inlier.sum()) / len(good), h=homography,
               errors=np.linalg.norm(projected - dst[inlier], axis=2).ravel())
    return out


def _sift():
    try:
        return cv2.SIFT_create(nfeatures=SIFT_FEATURES)
    except AttributeError:  # pragma: no cover - OpenCV builds without SIFT
        return None


def _ecc_refine(before_gray, warped_gray, valid):
    """ECC homography refinement of the already-warped after-photo -> (3x3 matrix or None, correlation gain)."""
    try:
        small = 256.0 / max(before_gray.shape)
        size = (max(16, int(before_gray.shape[1] * small)), max(16, int(before_gray.shape[0] * small)))
        b = cv2.resize(before_gray, size, interpolation=cv2.INTER_AREA).astype(np.float32)
        a = cv2.resize(warped_gray, size, interpolation=cv2.INTER_AREA).astype(np.float32)
        m = cv2.resize(valid.astype(np.uint8), size, interpolation=cv2.INTER_NEAREST)
        start = _ncc(b, a, m > 0)
        warp = np.eye(3, dtype=np.float32)
        criteria = (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-5)
        corr, warp = cv2.findTransformECC(b, a, warp, cv2.MOTION_HOMOGRAPHY, criteria, m, 5)
        scale = np.diag([small, small, 1.0])
        full = np.linalg.inv(scale) @ warp.astype(np.float64) @ scale   # small-image warp -> full resolution
        return full, float(corr) - start
    except cv2.error:
        return None, 0.0


def _ncc(a, b, mask):
    x, y = a[mask].astype(np.float64), b[mask].astype(np.float64)
    if x.size < 10 or x.std() < 1e-6 or y.std() < 1e-6:
        return 0.0
    return float(np.corrcoef(x, y)[0, 1])


def describe_transform(h, width, height, errors=None, overlap=None):
    """Rotation (deg), scale, translation (share of the image), perspective strength of a homography."""
    a = h[:2, :2] / h[2, 2]
    return {"rotation_deg": round(float(np.degrees(np.arctan2(a[1, 0], a[0, 0]))), 2),
            "scale": round(float(np.sqrt(abs(np.linalg.det(a)))), 3),
            "translation": [round(float(h[0, 2] / h[2, 2] / width), 3), round(float(h[1, 2] / h[2, 2] / height), 3)],
            "perspective": round(float(np.hypot(h[2, 0] * width, h[2, 1] * height)), 4),
            "reprojection_error_px": None if errors is None or not len(errors) else round(float(np.median(errors)), 2),
            "overlap": None if overlap is None else round(float(overlap), 3)}


def align_images(before: np.ndarray, after: np.ndarray) -> Alignment:
    """Register ``after`` onto ``before`` (both BGR, same size): ORB, SIFT fallback, RANSAC homography, ECC."""
    height, width = before.shape[:2]
    full = np.ones((height, width), bool)
    gray_b, gray_a = _equalised(to_gray(before)), _equalised(to_gray(after))
    best = _match(cv2.ORB_create(nfeatures=ORB_FEATURES), cv2.NORM_HAMMING, gray_b, gray_a)
    method = "orb_ransac_homography"
    if best["inliers"] < FULL_CONFIDENCE_INLIERS:
        sift = _sift()
        if sift is not None:
            candidate = _match(sift, cv2.NORM_L2, gray_b, gray_a)
            if candidate["inliers"] > best["inliers"]:
                best, method = dict(candidate, keypoints=max(candidate["keypoints"], best["keypoints"])), \
                    "sift_ransac_homography"
    keypoints, good, inliers, ratio = best["keypoints"], best["good"], best["inliers"], best["ratio"]
    unaligned = Alignment(after, full, False, good, inliers, ratio, 0.0, "unaligned", keypoints)
    if best["h"] is None:
        return unaligned
    consistency = ratio * min(1.0, inliers / FULL_CONFIDENCE_INLIERS)
    homography = best["h"]
    if not _plausible(homography, width, height) or inliers < 8:
        return Alignment(after, full, False, good, inliers, ratio, consistency * 0.5, "unaligned", keypoints,
                         describe_transform(homography, width, height, best["errors"]), homography)

    def warp(h):
        warped = cv2.warpPerspective(after, h, (width, height), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        cover = cv2.warpPerspective(np.full((height, width), 255, np.uint8), h, (width, height),
                                    flags=cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        return warped, cv2.erode(cover, np.ones((5, 5), np.uint8)) > 0     # drop the interpolated border

    warped, valid = warp(homography)
    refine, gain = _ecc_refine(to_gray(before), to_gray(warped), valid)
    if refine is not None and gain > 0.005:
        # ECC maps before-frame points into the warped image: compose with the inverse to stay after -> before.
        refined = np.linalg.inv(refine) @ homography
        if _plausible(refined, width, height):
            homography = refined
            warped, valid = warp(homography)
            method += "+ecc"
    if valid.mean() < 0.3:     # the photos barely overlap - comparing them would be meaningless
        return Alignment(after, full, False, good, inliers, ratio, consistency * 0.5, "unaligned", keypoints,
                         describe_transform(homography, width, height, best["errors"], valid.mean()), homography)
    return Alignment(warped, valid, True, good, inliers, ratio, consistency, method, keypoints,
                     describe_transform(homography, width, height, best["errors"], valid.mean()), homography)

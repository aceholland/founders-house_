"""Build offline reference sign templates from the bundled, licensed INCLUDE videos.

Run with Python 3.12 and the following build-time packages:
  mediapipe==0.10.21 numpy==1.26.4 opencv-contrib-python==4.11.0.86

The existing Android hand/pose task models and video manifest are checked
before inference. No source images or unnormalized landmarks are written.
The output uses the same shoulder/wrist normalization, presence checks and
32-frame timestamp resampling as SignTemplates.kt in the Android app.

The app's normalized feature design adapts ISLKit (Copyright 2026 Jayraj),
MIT license, commit 6acf88922ff3708aeb6c1fbeadfdc44cb52d788f. See the
license notice accompanying Guide Agent.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np


POSE_POINTS = (0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24)
FRAME_COUNT = 32
MODEL_HASHES = {
    "hand_landmarker.task": "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
    "pose_landmarker_lite.task": "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def valid(point: np.ndarray) -> bool:
    return bool(np.isfinite(point).all() and (np.abs(point) <= 6).all())


def magnitude(point: np.ndarray) -> float:
    return float(np.sqrt(np.sum(point * point)))


def normalize(body: list, hands: list, aspect: float):
    if len(body) < 25:
        return None

    def point(landmark):
        return np.array((landmark.x, landmark.y * aspect, landmark.z), dtype=np.float32)

    pose = [point(landmark) for landmark in body]
    confidence = [
        min(landmark.visibility if landmark.visibility is not None else 1.0,
            landmark.presence if landmark.presence is not None else 1.0)
        for landmark in body
    ]

    def visible(index, minimum=0.4):
        return pose[index] if confidence[index] >= minimum and valid(pose[index]) else None

    left_shoulder, right_shoulder = visible(11, 0.55), visible(12, 0.55)
    if left_shoulder is None or right_shoulder is None:
        return None
    origin = (left_shoulder + right_shoulder) * np.float32(0.5)
    body_scale = magnitude(left_shoulder - right_shoulder)
    if not 0.08 <= body_scale <= 1.5:
        return None
    present = [np.array([point(landmark) for landmark in hand], dtype=np.float32)
               for hand in hands if len(hand) == 21]
    present = [hand for hand in present if valid(hand)][:2]
    if not present:
        return None
    left_wrist, right_wrist = pose[15], pose[16]
    if not valid(left_wrist) or not valid(right_wrist) or max(confidence[15], confidence[16]) < 0.25:
        return None

    def image_distance(a, b):
        return magnitude((a - b)[:2])

    first, second = present[0], present[1] if len(present) > 1 else None
    first_is_left = (
        image_distance(first[0], left_wrist) <= image_distance(first[0], right_wrist)
        if second is None else
        image_distance(first[0], left_wrist) + image_distance(second[0], right_wrist)
        <= image_distance(first[0], right_wrist) + image_distance(second[0], left_wrist)
    )

    def hand_feature(raw, wrist):
        if raw is None or image_distance(raw[0], wrist) > body_scale * 0.65:
            return None
        scale = magnitude(raw[9] - raw[0])
        if scale < 0.012:
            return None
        hand_wrist = np.array((raw[0, 0], raw[0, 1], wrist[2]), dtype=np.float32)
        position = (hand_wrist - origin) / np.float32(body_scale)
        palm_scale = scale / body_scale
        shape = (raw - raw[0]) / np.float32(scale)
        if not valid(position) or not valid(shape) or not 0.02 <= palm_scale <= 1.5:
            return None
        return position, palm_scale, shape

    left = hand_feature(first if first_is_left else second, left_wrist)
    right = hand_feature(second if first_is_left else first, right_wrist)
    if left is None and right is None:
        return None
    upper = []
    for index in POSE_POINTS:
        landmark = visible(index)
        normalized = (landmark - origin) / np.float32(body_scale) if landmark is not None else None
        upper.append(normalized if normalized is not None and valid(normalized) else None)
    return left, right, upper


def interpolate(a, b, fraction):
    def linear(first, second):
        if first is None or second is None:
            return first if fraction < 0.5 else second
        return first + (second - first) * np.float32(fraction)

    def hand(first, second):
        if first is None or second is None:
            return first if fraction < 0.5 else second
        return (linear(first[0], second[0]),
                first[1] + (second[1] - first[1]) * fraction,
                linear(first[2], second[2]))

    return hand(a[0], b[0]), hand(a[1], b[1]), [linear(x, y) for x, y in zip(a[2], b[2])]


def resample(capture, trim_edges=False):
    if trim_edges:
        tracked_indices = [index for index, (_, frame) in enumerate(capture) if frame is not None]
        if not tracked_indices:
            return None
        capture = capture[tracked_indices[0]:tracked_indices[-1] + 1]
    usable = [(time, frame) for time, frame in capture if frame is not None]
    if len(usable) < 7 or len(usable) * 100 < len(capture) * 55:
        return None
    duration = usable[-1][0] - usable[0][0]
    if not 600 <= duration <= 5000 or any(
        not 0 < b[0] - a[0] <= 750 for a, b in zip(usable, usable[1:])
    ):
        return None
    result, right = [], 1
    for index in range(FRAME_COUNT):
        target = usable[0][0] + duration * index / (FRAME_COUNT - 1)
        while right < len(usable) - 1 and usable[right][0] < target:
            right += 1
        first, second = usable[right - 1], usable[right]
        fraction = min(1, max(0, (target - first[0]) / (second[0] - first[0])))
        result.append(interpolate(first[1], second[1], fraction))
    return duration, result


def infer_clip(path: Path, models: Path, crop_fraction: float, crop_height: float = 1.0,
               brightness: float = 1.0, trim_edges: bool = False, phase: int = 0,
               sample_fps: int = 12):
    vision = mp.tasks.vision
    hand_options = vision.HandLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(models / "hand_landmarker.task")),
        running_mode=vision.RunningMode.VIDEO, num_hands=2,
        min_hand_detection_confidence=0.55, min_hand_presence_confidence=0.55,
        min_tracking_confidence=0.55,
    )
    pose_options = vision.PoseLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(models / "pose_landmarker_lite.task")),
        running_mode=vision.RunningMode.VIDEO, num_poses=1,
        min_pose_detection_confidence=0.55, min_pose_presence_confidence=0.55,
        min_tracking_confidence=0.55, output_segmentation_masks=False,
    )
    capture = cv2.VideoCapture(str(path))
    if not capture.isOpened():
        return None, 0, 0
    fps = capture.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(fps) or fps <= 0:
        capture.release()
        return None, 0, 0
    stride = max(1, round(fps / sample_fps))
    frames = []
    try:
        with vision.HandLandmarker.create_from_options(hand_options) as hand, \
                vision.PoseLandmarker.create_from_options(pose_options) as pose:
            index = -1
            while True:
                ok, bgr = capture.read()
                if not ok:
                    break
                index += 1
                if index % stride != phase % stride:
                    continue
                if crop_fraction < 1:
                    width = int(bgr.shape[1] * crop_fraction)
                    left = (bgr.shape[1] - width) // 2
                    bgr = bgr[:, left:left + width]
                if crop_height < 1:
                    bgr = bgr[:int(bgr.shape[0] * crop_height), :]
                if brightness != 1:
                    bgr = cv2.convertScaleAbs(bgr, alpha=brightness)
                timestamp = round(index * 1000 / fps)
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
                body = pose.detect_for_video(image, timestamp).pose_landmarks
                found = hand.detect_for_video(image, timestamp).hand_landmarks if body else []
                feature = normalize(body[0], found, rgb.shape[0] / rgb.shape[1]) if body else None
                frames.append((timestamp, feature))
    finally:
        capture.release()
    count = sum(frame is not None for _, frame in frames)
    return resample(frames, trim_edges=trim_edges), count, len(frames)


def pack_clip(clip):
    duration, frames = clip
    data = bytearray(struct.pack(">i", duration))

    def point(value):
        data.extend(struct.pack(">fff", *value))

    def hand(value):
        data.extend(struct.pack(">?", value is not None))
        if value is not None:
            point(value[0])
            data.extend(struct.pack(">f", value[1]))
            for landmark in value[2]:
                point(landmark)

    for left, right, upper in frames:
        hand(left)
        hand(right)
        for value in upper:
            data.extend(struct.pack(">?", value is not None))
            if value is not None:
                point(value)
    return data


def pack_templates(entries):
    # GSR1 outer format. Each payload uses the Android private template codec,
    # with a single authentic reference sample permitted.
    data = bytearray(struct.pack(">ii", 0x47535231, len(entries)))
    for label, clips in entries:
        name = label.encode("utf-8")
        payload = bytearray(struct.pack(">ii", 1, len(clips)))
        for clip in clips:
            payload.extend(pack_clip(clip))
        data.extend(struct.pack(">i", len(name)))
        data.extend(name)
        data.extend(struct.pack(">i", len(payload)))
        data.extend(payload)
    return bytes(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", type=Path, default=Path(__file__).resolve().parents[1] / "app/src/main/assets")
    parser.add_argument("--output", type=Path, help="Output directory; defaults to assets/sign_reference")
    parser.add_argument("--only", nargs="+", help="Extract only the listed labels for a diagnostic run")
    parser.add_argument("--phase", type=int, choices=(0, 1, 2), default=0,
                        help="Alternate frame sampling phase for a same-recording diagnostic")
    parser.add_argument("--sample-fps", type=int, choices=(8, 12), default=12,
                        help="Alternate temporal sampling rate for a same-recording diagnostic")
    args = parser.parse_args()
    if mp.__version__ != "0.10.21" or np.__version__ != "1.26.4" or cv2.__version__ != "4.11.0":
        raise SystemExit("Use the pinned MediaPipe, NumPy and OpenCV build-time versions.")
    for filename, expected in MODEL_HASHES.items():
        if sha256(args.assets / filename) != expected:
            raise SystemExit(f"Unexpected landmark model checksum: {filename}")
    reference_root = args.assets / "sign_reference"
    output = args.output or reference_root
    output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((reference_root / "manifest.json").read_text(encoding="utf-8"))
    entries, reports = {}, []
    for item in manifest:
        if args.only and item["label"] not in args.only:
            continue
        path = reference_root / item["file"]
        if sha256(path) != item["sha256"]:
            raise SystemExit(f"Unexpected reference video checksum: {path.name}")
        report = {"label": item["label"], "source_video": item["file"], "source_video_sha256": item["sha256"]}
        # Full frame first. Some recordings show distant or dim signers.
        # Retry a centred upper-body crop and trim only untracked ends.
        variants = (
            (1.0, 1.0, 1.0, False),
            (0.68, 1.0, 1.0, False),
            (0.58, 0.88, 1.0, True),
            (0.58, 0.88, 1.25, True),
            (0.50, 0.84, 1.15, True),
        )
        for crop, height, exposure, trimmed in variants:
            clip, good, total = infer_clip(path, args.assets, crop, height, exposure, trimmed,
                                           phase=args.phase, sample_fps=args.sample_fps)
            if clip is not None:
                break
        report.update({"valid_frames": good, "sampled_frames": total, "center_crop_width": crop,
                       "crop_height": height, "brightness_gain": exposure, "trim_untracked_ends": trimmed})
        if clip is not None:
            examples = entries.setdefault(item["label"], [])
            if len(examples) >= 3:
                raise SystemExit(f"Too many authentic reference examples for {item['label']}.")
            examples.append(clip)
            report["duration_ms"] = clip[0]
            report["template_count"] = 1
        else:
            report["template_count"] = 0
        reports.append(report)
        print(f"{item['label']}: {good}/{total} tracked frames, {report['template_count']} template(s)", flush=True)
    if not entries:
        raise SystemExit("No reference template passed tracking quality checks.")
    binary = pack_templates(list(entries.items()))
    (output / "reference_templates.bin").write_bytes(binary)
    metadata = {
        "format": "GSR1",
        "feature_schema": "guide_sign_normalized_v1",
        "mediapipe_version": mp.__version__,
        "opencv_version": cv2.__version__,
        "numpy_version": np.__version__,
        "sample_phase": args.phase,
        "model_sha256": MODEL_HASHES,
        "reference_templates_sha256": hashlib.sha256(binary).hexdigest(),
        "entries": reports,
    }
    if args.sample_fps != 12:
        metadata["diagnostic_sample_fps"] = args.sample_fps
    (output / "reference_templates_manifest.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {len(entries)} reference labels / {sum(map(len, entries.values()))} templates, "
          f"{len(binary)} bytes, SHA-256 {metadata['reference_templates_sha256']}")


if __name__ == "__main__":
    main()

import {
  FaceLandmarker, FilesetResolver, HandLandmarker, ImageEmbedder, ObjectDetector, PoseLandmarker
} from '@mediapipe/tasks-vision';
import { AudioClassifier, FilesetResolver as AudioFilesetResolver } from '@mediapipe/tasks-audio';

/*
 * All models are bundled with the app (copied from the Android project's assets) and cached
 * by the service worker, so they run on the device without a network connection.
 */

export function asset(path: string): string {
  return new URL(import.meta.env.BASE_URL + path, location.href).href;
}

let visionFiles: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
function vision() {
  return (visionFiles ??= FilesetResolver.forVisionTasks(asset('wasm/vision')));
}

async function withDelegate<T>(make: (delegate: 'GPU' | 'CPU') => Promise<T>): Promise<T> {
  try { return await make('GPU'); } catch (e) { console.warn('GPU delegate unavailable, using CPU', e); return make('CPU'); }
}

const cache = new Map<string, Promise<any>>();
function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) cache.set(key, make().catch((e) => { cache.delete(key); throw e; }));
  return cache.get(key)!;
}

/** EfficientDet-Lite0 (COCO), the licence-safe MediaPipe detector named in section 9.1. */
export function objectDetector(): Promise<ObjectDetector> {
  return once('det', async () => {
    const files = await vision();
    // The int8-quantised detector runs on the CPU (XNNPACK); the WebGL delegate can return no boxes for it.
    return ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: asset('models/efficientdet_lite0_int8.tflite'), delegate: 'CPU' },
      runningMode: 'VIDEO', scoreThreshold: 0.35, maxResults: 12
    });
  });
}

/** Local visual similarity for user-taught objects. No label or identity classifier. */
export function imageEmbedder(): Promise<ImageEmbedder> {
  return once('image-feature', async () => ImageEmbedder.createFromOptions(await vision(), {
    baseOptions:{modelAssetPath:asset('models/mobilenet_v3_small.tflite'),delegate:'CPU'},
    runningMode:'IMAGE',l2Normalize:true,quantize:false
  }));
}

/** Face Landmarker with the 52 blendshapes used by Project Gameface. */
export function faceLandmarker(): Promise<FaceLandmarker> {
  return once('face', async () => {
    const files = await vision();
    return withDelegate((delegate) => FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: asset('models/face_landmarker.task'), delegate },
      runningMode: 'VIDEO', numFaces: 3, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
    }));
  });
}

export function handLandmarker(): Promise<HandLandmarker> {
  return once('hand', async () => {
    const files = await vision();
    return withDelegate((delegate) => HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: asset('models/hand_landmarker.task'), delegate },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.55, minHandPresenceConfidence: 0.55, minTrackingConfidence: 0.55
    }));
  });
}

export function poseLandmarker(): Promise<PoseLandmarker> {
  return once('pose', async () => {
    const files = await vision();
    return withDelegate((delegate) => PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: asset('models/pose_landmarker_lite.task'), delegate },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.55, minPosePresenceConfidence: 0.55, minTrackingConfidence: 0.55
    }));
  });
}

/** YAMNet (521 AudioSet classes, about 4 MB). */
export function audioClassifier(): Promise<AudioClassifier> {
  return once('yamnet', async () => {
    const files = await AudioFilesetResolver.forAudioTasks(asset('wasm/audio'));
    return AudioClassifier.createFromOptions(files, {
      baseOptions: { modelAssetPath: asset('models/yamnet.tflite') },
      maxResults: -1, scoreThreshold: 0
    });
  });
}

/** Monotonic timestamps shared by every VIDEO-mode task. */
let lastTs = 0;
export function videoTs(): number {
  const now = performance.now();
  lastTs = now > lastTs ? now : lastTs + 1;
  return lastTs;
}

export interface Item { url:string; bytes:number }
export interface Inventory { total:number; files: Item[] }

const features = [
  ['Text reading', ['tessdata/eng.traineddata', 'tessdata/hin.traineddata','tesseract/worker.min.js','tesseract/core/']],
  ['Sound alerts', ['models/yamnet.tflite', 'wasm/audio/']],
  ['Walk & describe', ['models/efficientdet_lite0_int8.tflite', 'wasm/vision/']],
  ['Head control', ['models/face_landmarker.task','wasm/vision/']],
  ['Signs & lessons', ['models/hand_landmarker.task','models/pose_landmarker_lite.task','signs/','lesson/','wasm/vision/']],
  ['Map', ['maps/cubbon_park.osm']]
] as const;

export function readiness(list: Inventory, installed:Set<string>) {
  const featuresStatus = features.map(([title, required]) => ({
    title, ready:required.every(key => {
      const files = list.files.filter(file => key.endsWith('/') ? file.url.startsWith(key) : file.url === key);
      return files.length > 0 && files.every(f => installed.has(f.url));
    })
  }));
  return {
    features:featuresStatus,
    ready:featuresStatus.every(f => f.ready) && list.files.every(f => installed.has(f.url))
  };
}

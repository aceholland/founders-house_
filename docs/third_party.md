# Third-party code, models and provenance

The user's build document supplied repository names as plain text. The demo-tier references were resolved and cloned in `upstream/` during development. Reused files and model artefacts are listed below with the exact checkout, version or model digest. See the included Apache licence in `app/src/main/assets/licenses/Apache-2.0.txt`.

## Integrated components

| Upstream | Licence verified | Usage |
| --- | --- | --- |
| [google-ai-edge/mediapipe-samples](https://github.com/google-ai-edge/mediapipe-samples), commit `7046a547830ca51d9a94cee1cf712e65639737b3` | [Apache-2.0](https://github.com/google-ai-edge/mediapipe-samples/blob/main/LICENSE), checked local LICENSE | Gradle wrapper scripts and wrapper JAR copied from Audio Classifier Android sample. AudioClassifier, ObjectDetector and TextEmbedder task initialization adapted in Kotlin, with copyright and modification notices in source. Model selection and SHA-256 digests obtained from the cloned samples. |
| [google/project-gameface](https://github.com/google/project-gameface), commit `daceab7bc30b617cd56dd2e528967bbb2d1fa209` | [Apache-2.0](https://github.com/google/project-gameface/blob/main/LICENSE), checked local root and Android LICENSE | Android FaceLandmarker setup and forehead landmark index 8 adapted in FaceTracker and HeadCamera. The bundled `face_landmarker.task` is copied byte-for-byte. Independent Kotlin cursor smoothing, neutral calibration, gesture gates, profile and accessibility actions. |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe), Maven `com.google.mediapipe:tasks-audio:0.10.21`, `tasks-vision:0.10.21` and `tasks-text:0.10.21` | [Apache-2.0](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE), Maven metadata and upstream licence | On-device MediaPipe Tasks APIs and native inference libraries, including semantic language embeddings. |
| Google ARCore SDK Maven `com.google.ar:core:1.48.0` | [ARCore Additional Terms of Service](https://developers.google.com/ar/develop/terms), declared in Maven POM | Uses public local Depth, tracking, camera image and plane APIs. Google Play Services for AR is a separate device prerequisite. No ARCore cloud services are enabled. |
| Kotlin Android plugin 2.1.21, Android Gradle Plugin 8.9.2, Gradle 8.11.1, JUnit 4.13.2 | Kotlin, AGP and Gradle Apache-2.0; JUnit EPL-1.0 | Build tools and local JVM tests. No JUnit test code is packaged in the APK. |
| [OkHttp](https://github.com/square/okhttp) 4.12.0 | Apache-2.0 | HTTPS streaming and WebSocket transport for the ElevenLabs API. |

[ElevenLabs](https://elevenlabs.io/docs/overview/models) is an external speech service authenticated by the developer's server-side key. Voice requests and captions send microphone audio to Scribe using one-use tokens; spoken feedback sends text to the voice backend for synthesis. Voice models are hosted by ElevenLabs and are not bundled.

## Packaged models

All four model cards identify their licence as Apache-2.0. The checksums are verified by the build.

| Asset | Source and version | SHA-256 |
| --- | --- | --- |
| `yamnet.tflite` | [YAMNet model card](https://huggingface.co/litert-community/MediaPipe-AudioClassifier-YAMNet), linked by the cloned sample | `4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf` |
| `efficientdet_lite0_int8.tflite` | [EfficientDet Lite0 model card](https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0), revision `2c3b3e2fc45b9fddf8ef8ad03a63ca874458add6` | `0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb` |
| `face_landmarker.task` | Project Gameface Android assets, matching [Face Landmarker model card](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker) SHA for revision `cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1` | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` |
| `universal_sentence_encoder.tflite` | [Universal Sentence Encoder model card](https://huggingface.co/litert-community/MediaPipe-TextEmbedder-Universal-Sentence-Encoder), documented Apache-2.0 licence and selected by the cloned Text Embedder Android sample | `89ad3c74175dd8caa398cc22b657296d94302d20c525c12b58b29420f7249749` |

## Reviewed references

- [google-research/project-guideline](https://github.com/google-research/project-guideline), commit `7201bf86786691fe7381f6b0eb3637c722894828`, Apache-2.0 licence checked at root. Reviewed depth-point obstacle ranking and correction ideas. Guide Agent uses its own ARCore metric depth implementation for this demo. No source copied.
- [GingLuo/FollowMe-Final](https://github.com/GingLuo/FollowMe-Final), commit `f42e64fefbe1943979980bf4ad0b4055a68c379d`. Top-level licence absent and no permission to reuse its code established. Reference checkout only.
- `sos-edge` was ambiguous in the source document. [shiftstack/sos-edge](https://github.com/shiftstack/sos-edge), commit `53492d0e859284ebec4ecbfcfe3b8a27a32f9675` resolves to an unrelated OpenStack environment project. It was inspected and excluded from integration.
- The exact Aeris URL was not present in the pasted document and could not be reliably resolved from the description. Sound uses the verified Google YAMNet task model and official Android sample.
- Proprietary products Glide, NOA and Google SL2T supplied research context. No code, model, graphics or proprietary behavior was copied from these systems.

The demo excludes the roadmap features and their associated repositories.


## External demo test audio

The files in `docs/demo_audio/` are CC0 external speaker test recordings. They are not Android app assets. See [the attribution file](demo_audio/README.md) for sources and creators.

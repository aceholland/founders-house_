# Third-party code, models and provenance

The research document supplied repository names as plain text. References were resolved, cloned, and checked in `upstream/` and local toolchain reference directories. Reused files and model artefacts are listed below with the examined checkout, version or model digest. See the [Apache license](../app/src/main/assets/licenses/Apache-2.0.txt) and [additional packaged component notices](../app/src/main/assets/licenses/ADDITIONAL_COMPONENT_NOTICES.md), including native-library notices and publisher provenance gaps.

## Integrated components

| Upstream | Licence verified | Usage |
| --- | --- | --- |
| [google-ai-edge/mediapipe-samples](https://github.com/google-ai-edge/mediapipe-samples), commit `7046a547830ca51d9a94cee1cf712e65639737b3` | [Apache-2.0](https://github.com/google-ai-edge/mediapipe-samples/blob/main/LICENSE), checked local LICENSE | Gradle wrapper scripts and wrapper JAR copied from Audio Classifier Android sample. AudioClassifier, ObjectDetector and TextEmbedder task initialization adapted in Kotlin, with copyright and modification notices in source. Model selection and SHA-256 digests obtained from the cloned samples. |
| [google/project-gameface](https://github.com/google/project-gameface), commit `daceab7bc30b617cd56dd2e528967bbb2d1fa209` | [Apache-2.0](https://github.com/google/project-gameface/blob/main/LICENSE), checked local root and Android LICENSE | Android FaceLandmarker setup and forehead landmark index 8 adapted in FaceTracker and HeadCamera. The bundled `face_landmarker.task` is copied byte-for-byte. Independent Kotlin cursor smoothing, neutral calibration, gesture gates, profile and accessibility actions. |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe), Maven `com.google.mediapipe:tasks-audio:0.10.21`, `tasks-vision:0.10.21` and `tasks-text:0.10.21` | [Apache-2.0](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE), Maven metadata and upstream licence | On-device MediaPipe Tasks APIs and native inference libraries, including semantic language embeddings. |
| [adaptech-cz/Tesseract4Android](https://github.com/adaptech-cz/Tesseract4Android), release 4.9.0 at `15c534717b1cb58261b58d4e4c1200c7f81f668c` | [Apache-2.0](https://github.com/adaptech-cz/Tesseract4Android/blob/15c534717b1cb58261b58d4e4c1200c7f81f668c/LICENSE) | Android OCR dependency using the released TessBaseAPI. Bundled Leptonica, libjpeg, libpng and LLVM notices are included in the packaged notice index. |
| [tesseract-ocr/tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast), `87416418657359cb625c412a48b6e1d6d41c29bd` | [Apache-2.0](https://github.com/tesseract-ocr/tessdata_fast/blob/87416418657359cb625c412a48b6e1d6d41c29bd/LICENSE) | Bundled English and Hindi traineddata for offline OCR. |
| [jbrathwa/islkit](https://github.com/jbrathwa/islkit), `6acf88922ff3708aeb6c1fbeadfdc44cb52d788f` | [MIT](https://github.com/jbrathwa/islkit/blob/6acf88922ff3708aeb6c1fbeadfdc44cb52d788f/LICENSE) | Hand/body landmark normalization approach adapted in `SignTemplates.kt`. Upstream copyright notice reproduced in the source and APK. Independent temporal matching and local templates. |
| [alphacep/vosk-api](https://github.com/alphacep/vosk-api), examined `62eff59f481bed86f32c16f0b5748902fee6a8f6` and published Vosk Android 0.3.75 | [Apache-2.0](https://github.com/alphacep/vosk-api/blob/625e44c62607a3b48fec6d72a30118448909e83f/COPYING) | Offline Vosk Recognizer and SpeakerModel APIs with bundled English/speaker archives. The Maven source JAR matches the Java files at `625e44c62607a3b48fec6d72a30118448909e83f`. Native notices, JNA and provenance details are in the packaged notice index. |
| [alphacep/vosk-android-demo](https://github.com/alphacep/vosk-android-demo), `a5e58ec399135f78325bd3e289849fc3fb57ce96` | [Apache-2.0](https://github.com/alphacep/vosk-android-demo/blob/a5e58ec399135f78325bd3e289849fc3fb57ce96/COPYING) | Reference for Android recognizer lifecycle. Independent bounded in-memory challenge recording and speaker-template workflow. |
| Google ARCore SDK Maven `com.google.ar:core:1.48.0` | [ARCore Additional Terms of Service](https://developers.google.com/ar/develop/terms), declared in Maven POM | Uses public local Depth, tracking, camera image and plane APIs. Google Play Services for AR is a separate device prerequisite. No ARCore cloud services are enabled. |
| Kotlin Android plugin 2.1.21, Android Gradle Plugin 8.9.2, Gradle 8.11.1, JUnit 4.13.2 | Kotlin, AGP and Gradle Apache-2.0; JUnit EPL-1.0 | Build tools and local JVM tests. No JUnit test code is packaged in the APK. |
| [OkHttp](https://github.com/square/okhttp) 4.12.0 | Apache-2.0 | HTTPS streaming and WebSocket transport for the ElevenLabs API. |

[ElevenLabs](https://elevenlabs.io/docs/overview/models) is an external speech service authenticated by the developer's server-side key. Voice requests and captions send microphone audio to Scribe using one-use tokens; spoken feedback sends text to the voice backend for synthesis. Voice models are hosted by ElevenLabs and are not bundled.

## Packaged models

The six MediaPipe model cards, Tesseract language-data repository and two Vosk model catalogue entries identify their license as Apache-2.0. The build verifies all ten checksums.

| Asset | Source and version | SHA-256 |
| --- | --- | --- |
| `yamnet.tflite` | [YAMNet model card](https://huggingface.co/litert-community/MediaPipe-AudioClassifier-YAMNet), linked by the cloned sample | `4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf` |
| `efficientdet_lite0_int8.tflite` | [EfficientDet Lite0 model card](https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0), revision `2c3b3e2fc45b9fddf8ef8ad03a63ca874458add6` | `0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb` |
| `face_landmarker.task` | Project Gameface Android assets, matching [Face Landmarker model card](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker) SHA for revision `cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1` | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` |
| `universal_sentence_encoder.tflite` | [Universal Sentence Encoder model card](https://huggingface.co/litert-community/MediaPipe-TextEmbedder-Universal-Sentence-Encoder), documented Apache-2.0 licence and selected by the cloned Text Embedder Android sample | `89ad3c74175dd8caa398cc22b657296d94302d20c525c12b58b29420f7249749` |
| `hand_landmarker.task` | [MediaPipe Hand Landmarker Full](https://huggingface.co/litert-community/MediaPipe-HandLandmarker-Full), official FP16 hand task bundle | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |
| `pose_landmarker_lite.task` | [MediaPipe Pose Landmarker Lite](https://huggingface.co/litert-community/MediaPipe-PoseLandmarker-Lite), official FP16 pose task bundle | `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` |
| `tessdata/eng.traineddata` | [tessdata_fast English](https://github.com/tesseract-ocr/tessdata_fast/blob/87416418657359cb625c412a48b6e1d6d41c29bd/eng.traineddata) | `7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2` |
| `tessdata/hin.traineddata` | [tessdata_fast Hindi](https://github.com/tesseract-ocr/tessdata_fast/blob/87416418657359cb625c412a48b6e1d6d41c29bd/hin.traineddata) | `4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825` |
| `voice/vosk-model-small-en-us-0.15.zip` | [Vosk model catalogue](https://alphacephei.com/vosk/models), small US English recognizer 0.15 | `30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498` |
| `voice/vosk-model-spk-0.4.zip` | [Vosk model catalogue](https://alphacephei.com/vosk/models), speaker identification 0.4 | `a74d8f51144484813e16af689bb0f916b7a111e2347f467c4933c1166097b5a7` |

## Reviewed references

- [google-research/project-guideline](https://github.com/google-research/project-guideline), commit `7201bf86786691fe7381f6b0eb3637c722894828`, Apache-2.0 licence checked at root. Reviewed depth-point obstacle ranking and correction ideas. Guide Agent uses its own ARCore metric depth implementation for this demo. No source copied.
- [GingLuo/FollowMe-Final](https://github.com/GingLuo/FollowMe-Final), commit `f42e64fefbe1943979980bf4ad0b4055a68c379d`. Top-level licence absent and no permission to reuse its code established. Reference checkout only.
- `sos-edge` was ambiguous in the source document. [shiftstack/sos-edge](https://github.com/shiftstack/sos-edge), commit `53492d0e859284ebec4ecbfcfe3b8a27a32f9675` resolves to an unrelated OpenStack environment project. It was inspected and excluded from integration.
- [Isha-y1234/Aeris](https://github.com/Isha-y1234/Aeris), examined `8e30a8e`, matches the sound-alert description. No reuse license was verified. The sound implementation uses YAMNet and independent threshold, training and haptic logic.
- [iitb-research-code/indic-trocr](https://github.com/iitb-research-code/indic-trocr), `3db236671e7e6948c8a245974064ff3f2de9fe51`, Apache-2.0. Reviewed for specialized Indic handwriting. The bundled OCR engine uses Tesseract.
- [mohamednoorulnaseem/ISL-Recognition-System](https://github.com/mohamednoorulnaseem/ISL-Recognition-System), `1f7707e8a19efd3ff8ba6ad2392168cee7407974`, MIT. Reviewed project and model metadata. No code or pretrained weights included.
- [PranavAngrish/DynamicIndianSignLanguageDetection](https://github.com/PranavAngrish/DynamicIndianSignLanguageDetection), `c736116984208cd1e19451e9349cc12b10af1088`, and [saisharatkaruturi/Indian-Sign-Language-Detection](https://github.com/saisharatkaruturi/Indian-Sign-Language-Detection), `28dd19fb6be3e55f5a5652cf798b05dbb0f52522`. Top-level reuse licenses were unavailable. Reviewed only.
- [sign-language-processing/spoken-to-signed-translation](https://github.com/sign-language-processing/spoken-to-signed-translation), `293490b751046de3628ae4fad801a1c7e8c84246`, MIT for core code. Lexica and models have independent terms. Reviewed architecture and used no external translation code or weights.
- [OpenSidewalks-Schema](https://github.com/OpenSidewalks/OpenSidewalks-Schema), `3e493590b060ebd22aa5f363d6f62ad17400569c`, CC BY-ND 4.0. Reviewed documented field semantics. The local reader implements the needed GeoJSON subset independently.
- [nbolten/unweaver](https://github.com/nbolten/unweaver), `66352c181582d08a032a2af12dc14fd2415a7294`, Apache-2.0, and [AccessMap](https://tcat.cs.washington.edu/accessmap/). Reviewed routing ideas. Guide Agent uses its own bounded local graph search.
- [ProjectSidewalk/SidewalkWebpage](https://github.com/ProjectSidewalk/SidewalkWebpage), `8fb7a880ae01ab691eb6cbd742481d5edcf466a4`, MIT. Reviewed accessibility reporting. No web code or data is bundled.
- [liblouis/liblouis](https://github.com/liblouis/liblouis), `f1aacd88bcf434e3b218d7dcc955f843c652ad6d`, LGPL-2.1-or-later. Reviewed as a full-featured Braille translator. The basic English touchscreen reader is implemented independently using [UEB reference material](https://iceb.org/publications/ueb/).
- Proprietary products Glide, NOA and Google SL2T supplied research context. No code, model, graphics or proprietary behavior was copied from these systems.


## External demo test audio

The files in `docs/demo_audio/` are CC0 external speaker test recordings. They are not Android app assets. See [the attribution file](demo_audio/README.md) for sources and creators.

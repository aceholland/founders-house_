# Guide Agent decisions

## Research-guided visual and mobility navigation (0.6)

The guide is a phone-based advisory system for someone walking, using a support cane or walker, or using a manual or powered wheelchair. The user chooses the destination and mobility preferences. The same live perception, priority engine and route-report data support vision and mobility profiles.

| Published work | Technique examined | Applied in Guide Agent |
| --- | --- | --- |
| [AI Guide Dog: Egocentric Path Prediction on Smartphone, Jadhav et al. (2025)](https://arxiv.org/abs/2501.07957) | Multiple camera-relative direction choices, temporal context, and a high-level outdoor navigation intent. The published mobile model combines a CNN and LSTM on an iPhone. | Left, ahead and right candidate corridors, explicit directional intent, persistence across observations and route segment context. The original trained smartphone checkpoint was not located with a verifiable redistribution license. |
| [Transforming a Quadruped into a Guide Robot, Kim et al. (2023)](https://arxiv.org/abs/2306.14055) | Predicting the human/robot swept occupancy and suppressing unsafe actions before a learned policy executes them. | A user-centred metric clearance envelope, a speed-dependent observation horizon, step/drop/overhead warnings and a priority override. The phone can warn and withhold a direction suggestion. |
| [Towards Robotic Companions, Hwang et al. (2024)](https://arxiv.org/abs/2402.06790) | Handler orientation, guide mobility responsibilities, personalization and communication. | The user sets the objective, device width and mount height, and receives brief directional/haptic cues with an explicit stop override. |
| [From Woofs to Words, Hayamizu et al. (2026)](https://arxiv.org/abs/2603.12574) | Explain available plans and current observations to support shared decisions. | The route chapter reports distances, segment conditions and constraints. The scene and guide tools answer questions using current model observations and confirmed recall. |
| [Project Guideline](https://github.com/google-research/project-guideline), checkout `7201bf86786691fe7381f6b0eb3637c722894828` | User-relative point-cloud clearance, directional audio, and inverse-depth alignment using tracking landmarks. | Adapted clearance projection and robust scalar calibration in Kotlin, optional stereo tones and the original licensed depth model asset. |
| [AccessMap research](https://arxiv.org/abs/1602.04281) and [Project Sidewalk](https://makeabilitylab.cs.washington.edu/media/publications/Saha_ProjectSidewalkAWebBasedCrowdsourcingToolForCollectingSidewalkAccessibilityDataAtScale_CHI2019.pdf) | Mobility-profile-dependent route calculations and confirmed accessibility observations. | Imported pedestrian graph geometry, foreground GPS-assisted route progress, local confirmed reports and shared guide context. |

The depth pipeline prefers fresh ARCore metric depth for ground geometry. Project Guideline's actual 10.8 MB MobileNetV2/U-Net FP16 model is the secondary source. Its published [model card](https://github.com/google-research/project-guideline/blob/main/project_guideline/vision/models/docs/guideline_depth_model_card.pdf) identifies Apache-2.0 licensing, a raw 192×192 RGB input, an inverse-depth output and calibration requirements. Its authors warn about safety-critical use and performance variation across viewing conditions. The app uses its calibrated distances as estimates only when enough current visual-inertial tracking landmarks agree. Otherwise the camera-only fallback ranks recognized objects without assigning metric distances. Directional clearance and terrain advice require direct metric observations.

Depth Anything V2 Small was examined as an alternative. Its Apache-2.0 relative-depth checkpoint is larger and the deployment/calibration requirements are different. The Guideline release was selected because the official compact Android-oriented model and calibration methodology were available in the verified checkout. [Depth Anything V2](https://github.com/DepthAnything/Depth-Anything-V2).

The ground and swept-corridor evaluator samples camera-relative points against a gravity-aligned ground reference. It accounts for the selected mobility aid, configured body/device width, a side margin and measured movement. Different initial experimental thresholds apply to possible steps, drops and steep surfaces. Missing depth and insufficient floor coverage yield an unresolved corridor. A repeated direction observation and live hazard priority govern movement-related advisories. Route segment reports have independent expiry. An explicit imported-route handoff can start foreground GPS together with camera Guide, retaining selected mobility constraints even when GPS is waiting. Map cues yield to live sensor warnings.

This design does not inherit published robot or research-model accuracy. Actual mounting, varying surfaces, lighting, dynamic pedestrians, street crossings, wheelchair turning space, false alarms and processing cadence need measured, supervised device tests.

## Personalized assistant

- Explicit multi-select assistance preferences are used for personalization. A profile may include vision, hearing, and hands-free assistance together. Vision suggests voice-first interaction, hearing suggests text-first interaction, and combined vision/hearing suggests vibration-first feedback with a touch menu. Suggested defaults are optional, and the user can edit their preferred outputs, input mode, sensitivity and gestures. Every tool is accessible from the assistant or the direct mode controls.
- A compact MediaPipe Universal Sentence Encoder text model runs only when an unfamiliar English request needs a suggestion. Direct commands cover mode selection, stop, status, assistance choices, settings, feedback and sensitivity. Suggestions require an explicit confirmation when the model finds a sufficiently separated similarity match. This keeps sensor activation under user control, including when a request is ambiguous or negated.
- The assistant shares the speech and vibration adapters of the feedback engine. Sensor alerts take priority over assistant speech and touch-menu cues. Status replies read the current alert and module status. Touch cues have their own short two-pulse introduction, followed by a mode or attention cue. These cues convey specific commands and status information and require device and user testing.
- Voice input uses Android 12+ [on-device SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer). It opens the microphone only for a user-initiated utterance. Language packs must already be installed. Sound monitoring pauses during that explicit voice request and resumes when processing finishes; text interaction is available during Sound mode. The minimum supported Android version remains API 26 for text, settings, and the existing tools.

## Local backend and data

- `AssistantBackend` is the common request entry point for voice transcripts, text, recommended actions and tactile commands. It normalizes requests, uses the existing interpreter, and records request/reply text. The Activity passes interpreted commands to the shared mode router and preserves Android permission and lifecycle handling.
- Android's built-in SQLite database stores the single local profile and the latest 32 conversation messages. The initial open migrates existing Android preference values. Conversation writes are serialized on a background executor, and the user can disable new history entries and delete saved history. The sensor pipelines and danger feedback continue in memory. Database history is limited to conversation text and request metadata.

## Android packaging and offline inference

The released MediaPipe Tasks 0.10.21 audio, text and vision AARs contain native libraries for ARM64, ARMv7 and 32-bit x86. The build limits the multi-ABI package to that common set and supports a smaller ARM64-specific APK. An Android 14 x86-64 emulator can test the APK with its provided ARM64 translation support. Native translation timing is different from physical phone timing.

The app removes INTERNET and ACCESS_NETWORK_STATE from the merged Android manifest. The MediaPipe Tasks core release depends on an optional Google DataTransport diagnostic backend that is normally registered through manifest services. Guide Agent removes its backend registration and background transport components, keeping the released MediaPipe inference APIs. The APK contains pinned local models and avoids runtime model downloads. Offline system TTS/recognizer voices and installed ARCore services are separate device components.

## Guide depth

| Option | Advantages | Constraints |
| --- | --- | --- |
| Project Guideline compact monocular model (LiteRT) | Released mobile model, 192×192 RGB input, usable on most camera-equipped phones | Relative inverse depth requires scale calibration; inference competes with object detection; terrain clearance requires direct metric depth. |
| Depth Anything V2 Small / MiDaS small | Alternative compact single-frame depth models | Separate runtime integration and calibration required. No device measurements were obtained for these models. |
| ARCore Depth | Metric depth from camera motion, can incorporate a hardware depth sensor, same frame alignment with CPU camera image | Requires a Depth-supported device and installed Google Play Services for AR. Tracking can fail on textureless, reflective, dark or stationary scenes. |

The selected combination is ARCore Depth as the primary metric source and Project Guideline's actual model for the fallback. It uses EfficientDet-Lite0 INT8 at a bounded direct-depth processing cadence of at most 12.5 Hz and samples current metric depth from the camera. The fallback depth worker accepts at most one transient frame at a time, with at most a brief wait for a prediction from that same frame. Detector advisories continue even during slow neural depth inference. Target processing cadence is 10+ FPS with obstacle feedback within 500 ms. The status reports observed processed frames per second and processing milliseconds where available. Fallback cadence may be lower. Device-specific performance and end-to-end latency must be measured on the live phone.

On camera-only devices the same detector and a local monocular model can prioritize nearby-looking objects, with the UI explicitly reporting distance unavailable. A model-based metric estimate is available only with a sufficient current ARCore landmark calibration. The user can still use the other assistance tools without ARCore.

Depth sources: [ARCore Depth developer guide](https://developers.google.com/ar/develop/java/depth/developer-guide), [ARCore device list](https://developers.google.com/ar/devices), [MiDaS small](https://github.com/isl-org/MiDaS).

## Guide safety

Object bounding boxes use median depth samples. The small sampled depth grid adds unnamed obstacle candidates outside the detector's vocabulary. Near/path hazards rank higher. The shield emits STOP for a sufficiently close hazard or coherent direct depth evidence of a possible drop. The user selects the mobility-aid dimensions and phone mount height. The terrain heuristic remains experimental and may miss kerbs, stairs or narrow obstacles. Guide complements a user's mobility aids.

## Sound

YAMNet classifies 0.975-second mono windows with 50% overlap. Siren, horn and shouting alerts require high confidence, separation from wind or competing noise, and two consecutive windows unless confidence is exceptionally high. Shouting is a distinct warning-level alert. Sensitivity changes thresholds inside bounded ranges. Initial engineering values require validation with local traffic and wind recordings. Alerts expire after 2.2 seconds without a confirming window.

## Expansion beyond the live sensor modes

The assistant opens on-demand tools with explicit command routing and the existing profile and feedback adapters. Sensor activity stops when a tool loses the foreground. A recent valid Guide observation is available briefly in memory for scene description. On-demand sensor capture is bounded and won’t run in parallel with Guide, Sound or Control. Walking users should stop before opening tools that pause Guide monitoring.

| Area | Options considered | Selected implementation |
| --- | --- | --- |
| Reading | Indic TrOCR/PaddleOCR with specialized script recognition and compact Tesseract LSTM data | Tesseract4Android printed English/Hindi plus official PP-OCRv5 mobile text detector and English, Devanagari, Tamil and Telugu recognizers on ONNX Runtime. Editable text, confidence and user-confirmed text substitutions. Handwriting remains experimental. |
| Sign communication and stories | Public INCLUDE video examples, pretrained ISL classifiers with inconsistent dataset/weight terms, personal template enrollment, Kahanii | MediaPipe landmarks, adapted ISLKit normalization, 30 licensed INCLUDE videos with isolated-sign temporal matching for 25 labels, up to 50 user-taught phrases, reference/skeleton playback, stories and local captioned-video cues. Original Kahanii code has no verified redistribution license, so the UI and stories are independently authored. |
| Scene and social | Large vision-language or emotion models, StateScribe object/episodic memory, existing efficient detection/landmark models | Reuse EfficientDet with current geometry, structured local memory and revisit observations. Optional visible facial cues and consented known-person recognition using the verified Intel embedding conversion. |
| Custom audio | Retrain a network, or compare compact embeddings and spectral summaries | Reuse YAMNet scores and compact spectral features for three recorded examples. Name listening uses Android's on-device recognizer during a user-started foreground session. |
| Routing | Remote map services or a full preloaded regional graph, bounded local graph import | Directed OpenStreetMap XML and OpenSidewalks/GeoJSON geometry, mobility-specific route search, foreground GPS progress, live Guide route handoff and user-confirmed reports tied to the graph digest with expiry. |
| Braille | Liblouis full translation engine or direct six-dot mapping | Independent basic uncontracted English and Hindi/Bharati mapping, optional alert translation through a separate FeedbackEngine adapter, and six deliberate touch zones using the existing haptic output. This is a limited tactile reading prototype. |

## Owner voice and assisted workflows

- Voice workflows are a separate, foreground challenge-based interaction. Vosk Android 0.3.75 combines an offline English speech model and speaker x-vector model. Both archives are bundled with verified digests. Android's ordinary on-device SpeechRecognizer remains available for accessibility requests and captions.
- Device credential or strong biometric authorization precedes enrollment and template changes. Three consistent utterances produce a normalized speaker embedding. The app encrypts the template with AES-GCM and a private Android Keystore key. Recording buffers are transient and enrollment samples are erased from managed memory after use.
- Each request includes a randomized five-word challenge after a fixed prefix. The parser checks the entire text and an exact supported command. The matcher requires minimum speech quality and an embedding similarity threshold. Three failed attempts impose a 30-second retry pause. The threshold is an initial engineering choice. Device and speaker testing, replay resistance and false-match measurement are outstanding.
- Verified commands open the existing assistant tools and selected Android screens, prepare timers, perform Home/Back/Scroll through the enabled accessibility service, or inspect available non-sensitive visible labels on a selected system app. An explicit inline Guide challenge supplies limited direction and target commands while camera monitoring remains active. A saved trusted contact can be passed to a system dialer or message draft for user review and completion.
- Speaker matching is vulnerable to imitation, playback and voice generation. Device and payment-app authentication are necessary for payment approval. NIST's authentication guidance excludes voice-based biometric comparison. [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html).

## Kiosk and payment boundary

OCR estimates text locations on the screen viewed by the rear camera. The user or kiosk controls the physical interaction. A UPI preparation workflow requires a fresh voice match, followed by an explicit review of validated recipient ID, name and amount and a separate Android authorization. The in-memory voice grant expires after 120 seconds and is consumed once. The external payment app completes its prescribed authorization and verification. For an offline demonstration, use practice review with fictional details. [NPCI UPI FAQ](https://www.npci.org.in/what-we-do/upi/faqs), [UPI handoff documentation](https://developers.google.com/pay/india/api/android/in-app-payments), [Android device authentication](https://developer.android.com/identity/sign-in/biometric-auth).

The optional trusted contact retains its singleton table introduced in schema version 2. Version 3 adds Guide and feedback preferences and preserves prior conversation and contact data. External human-contact handoffs depend on the user's system app and available connectivity.


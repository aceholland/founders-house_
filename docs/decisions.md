# Guide Agent decisions

## Personalized assistant

- Explicit multi-select assistance preferences are used for personalization. A profile may include vision, hearing, and hands-free assistance together. Vision suggests voice-first interaction, hearing suggests text-first interaction, and combined vision/hearing suggests vibration-first feedback with a touch menu. Suggested defaults are optional, and the user can edit their preferred outputs, input mode, sensitivity and gestures. Every tool is accessible from the assistant or the direct mode controls.
- A compact MediaPipe Universal Sentence Encoder text model runs only when an unfamiliar English request needs a suggestion. Direct commands cover mode selection, stop, status, assistance choices, settings, feedback and sensitivity. Suggestions require an explicit confirmation when the model finds a sufficiently separated similarity match. This keeps sensor activation under user control, including when a request is ambiguous or negated.
- The assistant shares the speech and vibration adapters of the feedback engine. Sensor alerts take priority over assistant speech and touch-menu cues. Status replies read the current alert and module status. Touch cues have their own short two-pulse introduction, followed by a mode or attention cue. These cues convey specific commands and status information and require device and user testing.
- All speech output uses [ElevenLabs streaming TTS](https://elevenlabs.io/docs/api-reference/text-to-speech/stream), and voice requests and live captions use [Scribe Realtime](https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime). The shared feedback engine cancels ongoing speech as alert priority changes and continues local vibration and text outputs independently. Microphone access is explicit. Sound monitoring pauses for a voice request and resumes afterwards; live captions pause the active sensor mode. The developer configures the permanent key in the Node.js backend environment. The Android app receives streamed speech and short-lived Scribe tokens from the backend, so there is no credential onboarding for users.

## Local backend and data

- `AssistantBackend` is the common request entry point for voice transcripts, text, recommended actions and tactile commands. It normalizes requests, uses the existing interpreter, and records request/reply text. The Activity passes interpreted commands to the shared mode router and preserves Android permission and lifecycle handling.
- Android's built-in SQLite database stores the single local profile and the latest 32 conversation messages. The initial open migrates existing Android preference values. Conversation writes are serialized on a background executor, and the user can disable new history entries and delete saved history. The sensor pipelines and danger feedback continue in memory. Database history is limited to conversation text and request metadata.

## Guide depth

| Option | Advantages | Constraints |
| --- | --- | --- |
| Small monocular MiDaS (LiteRT) | Single RGB camera, can run on most phones | Relative inverse depth requires scale calibration; an additional inference competes with object detection; relative depth limits distance/drop-off reliability. |
| ARCore Depth | Metric depth from camera motion, can incorporate a hardware depth sensor, same frame alignment with CPU camera image | Requires a Depth-supported device and installed Google Play Services for AR. Tracking can fail on textureless, reflective, dark or stationary scenes. |

**Selected: ARCore Depth (automatic)**. The demo targets a compatible mid-range Android phone prepared before airplane mode. It uses EfficientDet-Lite0 INT8 at a bounded processing cadence of at most 12.5 Hz and samples metric depth from the same frame. Target processing cadence is 10+ FPS with obstacle feedback within 500 ms. The status reports observed processed frames per second and processing milliseconds. Device-specific performance and end-to-end latency must be measured on the live phone.

On unsupported devices, sound and control can run, and the guide displays a depth-unavailable warning. No guessed metric distances are presented.

Depth sources: [ARCore Depth developer guide](https://developers.google.com/ar/develop/java/depth/developer-guide), [ARCore device list](https://developers.google.com/ar/devices), [MiDaS small](https://github.com/isl-org/MiDaS).

## Guide safety

Object bounding boxes use median depth samples. A small central depth grid adds unnamed obstacle candidates for objects outside the detector's vocabulary. Near/path hazards rank higher. The shield emits STOP for a sufficiently close hazard or multiple observed depth points below a tracked floor. This floor heuristic needs a calibrated waist-height pose and is experimental. It can miss kerbs, stairs and narrow obstacles. Guide Agent complements a cane and does not steer the user.

## Sound

YAMNet classifies 0.975-second mono windows with 50% overlap. Sirens and horns require high confidence, separation from wind classes, and two consecutive windows unless confidence is exceptionally high. Sensitivity changes thresholds inside bounded ranges. All thresholds are initial engineering choices and require validation with local traffic and wind recordings. Alerts expire after 2.2 seconds without a confirming window.

## Expansion beyond the live sensor modes

The assistant opens on-demand tools with explicit command routing and the existing profile and feedback adapters. Sensor activity stops when a tool loses the foreground. A recent valid Guide observation is available briefly in memory for scene description. On-demand sensor capture is bounded and won’t run in parallel with Guide, Sound or Control. Walking users should stop before opening tools that pause Guide monitoring.

| Area | Options considered | Selected implementation |
| --- | --- | --- |
| Reading | Indic TrOCR/PaddleOCR with specialized handwriting recognition, compact offline Tesseract LSTM data | Tesseract4Android with bundled English and Hindi data, layout bounds, confidence, editable results and user-confirmed text substitutions. The handwriting setting is experimental. |
| Sign communication | Pretrained ISL classifiers with inconsistent or unclear dataset/weight terms, landmark templates with user enrollment | MediaPipe Hand and Lite Pose Landmarker, adapted ISLKit normalization, bounded temporal matching and up to 50 user-taught phrases. Playback displays the enrolled hand/body landmarks with interactive depth projection. |
| Scene and social | Large vision-language or emotion models, existing efficient detection/landmark models | Reuse EfficientDet labels with direction and Guide depth where fresh. Facial description is optional and limited to visible movements. Store user-confirmed scene summaries only. |
| Custom audio | Retrain a network, or compare compact embeddings and spectral summaries | Reuse YAMNet scores and compact spectral features for three recorded examples. Name listening uses finalized Scribe transcripts during a user-started, time-limited foreground session. |
| Routing | Remote map services or a full preloaded regional graph, bounded local graph import | Local GeoJSON point/line parser and route search using distance, slope, crossing/curb and profile constraints. Reports are confirmed by the user, tied to the graph digest and expire locally. |
| Braille | Liblouis full translation engine or direct six-dot mapping | Basic independent uncontracted English mapping and six touch zones using the existing haptic output. This is a limited tactile reading prototype. |

## Owner voice and assisted workflows

- Voice workflows are a separate, foreground challenge-based interaction. Vosk Android 0.3.75 combines an offline English speech model and speaker x-vector model; both archives retain verified digests. The capture is also submitted to Scribe Realtime for transcript verification after the local quality checks. The two transcripts must agree before the existing speaker and challenge checks can authorize a workflow. Ordinary accessibility requests and captions use Scribe directly.
- Device credential or strong biometric authorization precedes enrollment and template changes. Three consistent utterances produce a normalized speaker embedding. The app encrypts the template with AES-GCM and a private Android Keystore key. Recording buffers are transient and enrollment samples are erased from managed memory after use.
- Each request includes a randomized five-word challenge after a fixed prefix. The parser checks the entire text and an exact supported command. The matcher requires minimum speech quality and an embedding similarity threshold. Three failed attempts impose a 30-second retry pause. The threshold is an initial engineering choice. Device and speaker testing, replay resistance and false-match measurement are outstanding.
- Verified commands open the existing assistant tools, start modes, perform Home/Back/Scroll through the enabled accessibility service or open specific Android apps. A saved trusted contact can be passed to a system dialer or message draft. The user completes the external call or sends the message. No contact permission, arbitrary window-content automation or direct calling/messaging permission is requested.
- Speaker matching is vulnerable to imitation, playback and voice generation. Device and payment-app authentication are necessary for payment approval. NIST's authentication guidance excludes voice-based biometric comparison. [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html).

## Kiosk and payment boundary

OCR estimates text locations on the screen viewed by the rear camera. The user or kiosk controls the physical interaction. A UPI preparation workflow requires a fresh voice match, followed by an explicit review of validated recipient ID, name and amount and a separate Android authorization. The in-memory voice grant expires after 120 seconds and is consumed once. The external payment app completes its prescribed authorization and verification. For an offline demonstration, use practice review with fictional details. [NPCI UPI FAQ](https://www.npci.org.in/what-we-do/upi/faqs), [UPI handoff documentation](https://developers.google.com/pay/india/api/android/in-app-payments), [Android device authentication](https://developer.android.com/identity/sign-in/biometric-auth).

The optional trusted contact uses a singleton table in database schema version 2. Migration from version 1 preserves the profile and conversation data. Since the app never sends messages or places calls directly, a human contact must be reached through the user's external system app and available connectivity.


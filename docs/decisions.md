# Demo decisions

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


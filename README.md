# Guide Agent

Guide Agent is an experimental, personalized AI assistant for blind, deaf, deafblind and motor-impaired users. Its three sensor models and command routing run on-device. ElevenLabs powers spoken feedback, voice requests and live captions when connected to the internet. It is designed to complement a cane or guide dog.

## Build and install

Requirements: JDK 17, Android SDK Platform 35, Android Build Tools 35 and an Android phone running Android 8.0 (API 26) or later.

On this Windows development machine, the JDK, SDK, Gradle distribution and build cache are installed in `D:\GuideAgent-toolchain`. The ignored `.toolchain-path` file tells `scripts/build.ps1` where to find them. The script builds intermediates on D and copies the signed debug APK to the standard project output location.

```powershell
.\scripts\build.ps1
```

On another machine with JDK 17 and the Android SDK configured, open the project in Android Studio or run the checked-in Gradle wrapper.

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:assembleDebug
```

The debug APK is at `app/build/outputs/apk/debug/app-debug.apk`.

```powershell
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Build-time dependencies require connectivity on the first build. All four model binaries are already in `app/src/main/assets`. The build checks their SHA-256 digests. There is no model download at runtime. The app requests INTERNET permission for ElevenLabs; local sensor inference, text requests, vibration and visual alerts work in airplane mode.

For Guide mode, prepare a phone on the [ARCore-supported device list](https://developers.google.com/ar/devices) with Depth API support and a current Google Play Services for AR installation. Text requests and suggested actions work across the supported Android versions. Sound and Control modes can work on devices without ARCore depth. For Control, enable Guide Agent in Android Accessibility settings, grant camera permission, return to the app and select Control. The on-screen stop button and foreground notification allow you to stop camera use.

The exact demo sequence is in [docs/demo_script.md](docs/demo_script.md).

## Developer setup for the voice backend

The app is ready to use speech and captions after the developer configures the server; there are no API-key fields in the Android UI.

1. Create a key in the [ElevenLabs dashboard](https://elevenlabs.io/app/settings/api-keys) with Text to Speech and Speech to Text permissions.
2. Copy `backend/.env.example` to `backend/.env` and paste the key after `ELEVENLABS_API_KEY=`. This file is ignored by Git.
3. With Node.js 22.19+ or 24.6+, run the backend from its directory. The start script uses the system's trusted certificate store in addition to Node's bundled certificates.

```powershell
cd backend
npm.cmd start
```

4. Connect an Android phone or emulator to ADB and run this once per connection, then install and open the debug APK.

```powershell
adb reverse tcp:8787 tcp:8787
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Run the ADB commands from the repository root. The debug app connects to `http://127.0.0.1:8787/` through the USB/ADB tunnel. Voice output and captions require no setup by the app user. From the Assistant, use **Speak a request** or **Start live captions**.

The backend streams TTS audio and creates one-use Scribe session tokens. The permanent ElevenLabs key exists only on the server. For a deployed app, place the backend behind an authenticated, rate-limited HTTPS service and set its URL at build time using `-PvoiceBackendUrl=https://your-service.example/`. The local development server listens only on loopback; the debug app permits HTTP only to the loopback address.

Run the backend tests in `backend/`:

```powershell
npm.cmd test
npm.cmd run test:live
```

The first command mocks provider responses. The live test consumes a small amount of ElevenLabs usage to check real English and Hindi speech, Scribe session tokens, and silence-based real-time transcription of both generated utterances. Tests do not print the API key or session token.

All spoken app feedback uses streaming ElevenLabs Flash v2.5 synthesis. Voice input and captions use Scribe v2 Realtime. The app sends alert or reply text for synthesis and streams microphone audio during explicit voice or caption sessions. ElevenLabs processes that data under its [privacy policy](https://elevenlabs.io/privacy-policy). The app does not save raw microphone audio or live captions to disk. API usage may incur charges. Voice and captions require connectivity; use text and/or vibration for the airplane-mode sensor demo and retain local feedback channels for urgent alerts.

## Personalized assistant

On first run, select any combination of the assistance needs that fit you. You can apply the suggested interaction and output preferences, keep your existing settings, or customize them at any time under **Modes & settings**.

| Assistance need | Suggested interaction and tools |
| --- | --- |
| Vision (blind or low vision) | Guide requests first, with voice-first interaction, speech, vibration and large text. |
| Hearing (deaf or hard of hearing) | Sound-monitoring requests first, with text-first interaction, vibration and large text. Speech is optional. |
| Vision + hearing (deafblind) | Touch-and-vibration-first interaction. A dedicated touch menu offers tool selection, start, repeat alert and stop. Recommended feedback is vibration, with Guide and Sound suggested. Speech and large text can be enabled if useful. |
| Mobility | Hands-free Control requests first, with voice-first interaction and editable gesture actions. |
| Multiple needs | Combined recommendations. Vision and Hearing together suggest the touch menu. Adding Mobility includes Control in the recommendations. All three tools and independent feedback controls are available. |

Examples of requests include “Check obstacles ahead”, “Listen for vehicle horns”, “Start hands-free control”, “What's the current alert?”, “Set sensitivity to 75 percent”, “Personalize my assistant” and “Stop everything”. A compact Universal Sentence Encoder model runs locally to suggest tools for less familiar English requests. Explicit commands take the direct route; a model-suggested mode requires confirmation. Responses describe current module status and current alerts. Core Hindi phrases are also supported.

The assistant speaks through the ElevenLabs feedback adapter when no sensor alert is active, and urgent alerts interrupt assistant speech and menu vibrations immediately. Voice recording is started by an explicit request. In Sound mode a voice request temporarily pauses sound monitoring while the microphone is occupied, then resumes it. Text and touch controls allow uninterrupted monitoring. Live captions are a separate explicit session, pause other modes, and never execute transcribed conversations as assistant commands.

In touch-and-vibration-first interaction, the assistant presents the touch menu before its conversational interface. The menu distinguishes choices using two very short pulses, a pause, and one, two or three pulses for Guide, Sound and Control. A long pulse after the same introduction indicates paused assistance; two longer pulses indicate attention is needed. A separate Repeat alert action replays the current sensor vibration or indicates the active mode. Menu cues yield to any current sensor alert. A mode-selection cue identifies the selected tool. Sensor readiness and reliable hazard detection require the device checks below.

## Connected local backend and database

```text
Android interface (voice, text, touch)
    -> AssistantBackend (validate, interpret, record the request)
    -> ModeRouter -> Guide / Sound / Control
    -> FeedbackEngine -> ElevenLabs speech, vibration, large on-screen alerts

ProfileStore and assistant history -> private SQLite database
```

The app runs the backend and AI inference on the phone. The SQLite database `guide_agent.db` contains one editable local profile and a bounded conversation history. It is opened in the app's private storage. The `profile` table stores assistance needs, preferred interaction, language, feedback choices, sensitivity, gesture settings and first-run state. Existing Android preference data is migrated on the first database open.

The `assistant_messages` table stores up to 32 recent request/reply messages, their role, request association, input source and timestamp. The assistant restores these messages when the app is reopened. Existing history is displayed as conversation text and requires a fresh request to activate any tool. History writes run on a dedicated background executor. Under **Modes & settings**, turn off saving new requests or clear stored and on-screen conversation history. Camera frames and environmental sound inference stay on-device in temporary memory. Explicit voice-input audio and speech output text are sent to ElevenLabs. Personalization and history work in airplane mode.

## Interface

Version 0.5.0 uses a warm ivory canvas, dark ink typography, rose interaction accents and rounded cards. Guide, Sound and Control have yellow, blue and sage-green cards respectively. The two labeled navigation buttons provide direct access to the assistant and Modes & settings. Warning and danger alerts use explicit priority labels with deep amber and red text while the stop action stays visible. Personalization and the touch menu use the same color and layout system.

The theme uses native Android controls, scalable text, descriptive icons and labels, and touch targets at least 48 dp high. At enlarged system text sizes or on shorter screens, the assistant's request composer scrolls with its content to preserve space for the live alert. The palette lives in `app/src/main/res/values/colors.xml`.

## Demo modules

| Mode | Implementation |
| --- | --- |
| Guide | EfficientDet Lite0 INT8 detector plus ARCore metric depth, generic depth obstacles, directional and distance bands, and an urgent STOP shield for near collisions or possible drop-offs. |
| Sound | YAMNet, overlapping 0.975-second microphone windows, temporal confirmation, bounded adjustable thresholds and distinct vibration patterns. |
| Control | MediaPipe Face Landmarker with 52 blendshapes, forehead-point head pointer, neutral calibration, gesture hold/release gates and accessibility actions for click, back, home and scroll. |
| Assistant | Personalized voice, text and touch requests, local backend, SQLite history, explicit intent routing, Universal Sentence Encoder suggestions, current-alert responses and danger-aware feedback. |
| Live captions | ElevenLabs Scribe v2 Realtime with partial and committed transcripts, explicit microphone control and a bounded in-memory caption display. |
| Modes & settings | Direct mode buttons, editable assistance profile, interaction mode, independent speech/vibration/text channels, request-history controls, English and basic Hindi alert phrases, sensitivity, gesture size and hold time, configurable smile and head-turn actions. |

Camera and microphone buffers are temporary in-memory data in the app. Guide, Sound and live captions stop when the app leaves the foreground. Control uses a foreground accessibility service and an explicit stop action so it can operate outside Guide Agent. The rear camera runs in Guide mode and the front camera runs in Control mode. The three sensor modes and live captions are mutually exclusive.

The guide uses Google Play Services for AR, which is provided by Google and governed by the [Google Privacy Policy](https://policies.google.com/privacy). Guide Agent uses local Depth API only and does not enable Cloud Anchors or Geospatial APIs.

## Structure

```
app/src/main/java/org/guideagent/
  core/                 ModeRouter, ProfileStore, AgentDatabase, personalization, FeedbackEngine, output adapters
  assistant/            AssistantBackend, SQLite history, commands, semantic suggestions
  voice/                Voice backend client, ElevenLabs WebSocket transcription and speech playback
  modules/guide/        ARCore camera/depth, detector, risk and shield
  modules/sound/        YAMNet microphone inference and alert gating
  modules/control/      Head camera, face tracker, gesture gates and accessibility
  ui/                   Accessible assistant home, touch menu, personalization and Modes & settings
app/src/main/assets/    Pinned model files and attribution
app/src/test/           Unit tests
docs/                   Decisions, third-party provenance and demo script
backend/                Node.js voice proxy, developer configuration and tests
upstream/               Local reference checkouts (ignored by Git)
```

The event and output interfaces are extension points for future modules and feedback channels. [Technical decisions](docs/decisions.md) and [third-party provenance](docs/third_party.md) document integration choices.

## Verification and limitations

- Build and unit tests can be run with the Gradle command above. The ElevenLabs integration requires a configured backend and live-device acceptance testing.
- This revision's live UI smoke test is pending. The official Android emulator system image download failed due to a connection error, and no ADB-connected phone was available.
- Calculated text contrast for the new palette is 14.79:1 for ink on ivory, at least 5.20:1 for secondary text on the main pastel action cards, 7.51:1 for amber warning text and 7.10:1 for red danger text. Phone rendering, TalkBack navigation and enlarged-text layouts still need live testing.
- The APK's minSdk is 26 and four model binaries are included. The build verifies all model hashes. The unit test suite covers priority preemption, touch-cue interruption, highest-risk selection, sound confirmation/expiry, guide risk and shield decisions, gesture hold/release, exclusive mode routing, personalized defaults, local request routing and history behavior, command interpretation and confirmation thresholds.
- The actual SQL schema, profile fields, 32-message retention and history deletion were exercised with host SQLite. Android database creation, legacy preference migration, persistence across process restarts and the touch interaction still require the live-device sequence in the demo script.
- Physical-device installation, actual sensor inference, TalkBack navigation, vibration confirmation, collision/drop-off performance, 10+ processed FPS and the 500 ms end-to-end guide target require the live device checks in the demo script. No measured accuracy or latency result is claimed.
- ARCore requires a supported depth device and installed services. Metric depth and floor tracking can fail on dark, reflective, low-texture, moving or stationary scenes. EfficientDet has a limited object vocabulary. Narrow hazards, poles, steps and drop-offs can be missed. The floor heuristic assumes an upright phone around waist height. Guide Agent is assistance and cannot validate a safe path.
- Sound thresholds are initial engineering values. Real traffic, wind, speaker playback, microphone differences and competing sounds can cause misses or false alerts. This demo is not an emergency alarm replacement.
- Control needs an enabled AccessibilityService and camera permission. Device policies, lighting, glasses, face position and portrait orientation can affect tracking. Facial gestures are personalized by threshold and hold time; no real-user validation has been performed.
- The interface is in English. Core hazard alerts and assistant replies support English and short Hindi phrases. The semantic language model supports English; the assistant is scoped to the three existing tools, live captions and their current status. ElevenLabs voice features depend on network access and provider availability. Urgent feedback prioritization is local, but cloud speech latency is variable and has not been measured.
- The touch menu supports the defined tool actions, proximity and STOP vibrations, and sound signatures. Detailed direction, distance and arbitrary conversation content are communicated using the configured text or speech channels. Initial setup and system permission dialogs may require familiarization or assistance. User research and safety validation with blind, deaf, deafblind and mobility-impaired participants are outstanding. Scene memory, social cues, payments, sign translation, routing and Braille are outside this demo.


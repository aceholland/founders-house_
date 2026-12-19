# Guide Agent

Guide Agent 0.5.0 is an experimental, personalized offline AI assistant for blind, deaf, deafblind and motor-impaired users. The assistant connects voice, text and touch requests to three live sensor modes and additional on-demand tools through a shared profile and quiet-by-default feedback engine. It is designed to complement a cane or guide dog.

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

Build-time dependencies require connectivity on the first build. Ten model and language-data files are already in `app/src/main/assets`. The build checks their SHA-256 digests. There is no model download at runtime. The merged APK does not request Android's INTERNET permission. The universal debug APK contains native libraries for several Android processor architectures and is approximately 249 MB. Vosk unpacks its bundled model archives into private storage during first use.

For Guide mode, prepare a phone on the [ARCore-supported device list](https://developers.google.com/ar/devices) with Depth API support and a current Google Play Services for AR installation. Install your preferred offline English or Hindi Android text-to-speech voice before enabling airplane mode. Voice requests use Android's explicitly on-device speech recognizer on Android 12+ and require an available offline language pack. Text requests and suggested actions work across the app's supported Android versions. Sound and Control modes can work on devices without ARCore depth. For Control, enable Guide Agent in Android Accessibility settings, grant camera permission, return to the app and select Control. The on-screen stop button and foreground notification allow you to stop camera use.

The exact demo sequence is in [docs/demo_script.md](docs/demo_script.md).

## Personalized assistant

On first run, select any combination of the assistance needs that fit you. You can apply the suggested interaction and output preferences, keep your existing settings, or customize them at any time under **Modes & settings**.

| Assistance need | Suggested interaction and tools |
| --- | --- |
| Vision (blind or low vision) | Guide and Voice workflows shortcuts, voice-first interaction, speech, vibration and large text. Reading, scene, kiosk and trusted-contact tools are prioritized in More assistance tools. |
| Hearing (deaf or hard of hearing) | Sound-monitoring requests first, text-first interaction, vibration and large text. Sign communication, custom sounds and learned sign playback are prioritized. Speech is optional. |
| Vision + hearing (deafblind) | Touch-and-vibration-first interaction. A dedicated touch menu offers tool selection, start, repeat alert and stop. Recommended feedback is vibration, with Guide and Sound suggested. The Braille touch reader is available in More assistance tools. |
| Mobility | Hands-free Control requests first, voice-first interaction, editable gesture actions and accessible route planning. |
| Multiple needs | Combined recommendations. Vision and Hearing together suggest the touch menu. Adding Mobility includes Control in the recommendations. Every tool and independent feedback control remains accessible. |

Examples of requests include “Check obstacles ahead”, “Listen for vehicle horns”, “Start hands-free control”, “What's the current alert?”, “Set sensitivity to 75 percent”, “Personalize my assistant” and “Stop everything”. A compact Universal Sentence Encoder model runs locally to suggest tools for less familiar English requests. Explicit commands take the direct route. A model-suggested mode requires confirmation. Responses describe current module status and current alerts. Core Hindi phrases are also supported.

Additional requests include “Read printed text”, “Describe surroundings”, “Where did I leave my keys?”, “Open sign communication”, “Open sound training”, “Open accessible routes”, “Open Braille reader”, “Open kiosk help”, “Open trusted contact” and “Open voice workflows”.

The assistant speaks through the original feedback adapter when no sensor alert is active, and urgent alerts interrupt assistant speech and menu vibrations. Voice recording is started by an explicit request. In Sound mode a voice request temporarily pauses sound monitoring while the microphone is occupied, then resumes it. Text and touch controls allow uninterrupted monitoring.

In touch-and-vibration-first interaction, the assistant presents the touch menu before its conversational interface. The menu distinguishes choices using two very short pulses, a pause, and one, two or three pulses for Guide, Sound and Control. A long pulse after the same introduction indicates paused assistance. Two longer pulses indicate attention is needed. A separate Repeat alert action replays the current sensor vibration or indicates the active mode. Menu cues yield to any current sensor alert. A mode-selection cue identifies the selected tool. Sensor readiness and reliable hazard detection require the device checks below.

## Connected local backend and database

```text
Android interface (voice, text, touch)
    -> AssistantBackend (validate, interpret, record the request)
    -> ModeRouter -> Guide / Sound / Control
    -> on-demand tools -> local inference and user-confirmed actions
    -> FeedbackEngine -> speech, vibration, large on-screen alerts

ProfileStore and assistant history -> private SQLite database
```

The app runs the backend and AI inference on the phone. The private SQLite database `guide_agent.db` contains one editable local profile, a bounded conversation history and an optional trusted contact. The `profile` table stores assistance needs, preferred interaction, language, feedback choices, sensitivity, gesture settings and first-run state. Existing Android preference data is migrated on the first database open. Schema version 2 adds the `trusted_contact` table while preserving the existing profile and conversation.

The `assistant_messages` table stores up to 32 recent request/reply messages, their role, request association, input source and timestamp. The assistant restores these messages when the app is reopened. Existing history is displayed as conversation text and requires a fresh request to activate any tool. History writes run on a dedicated background executor. Under **Modes & settings**, turn off saving new requests or clear stored and on-screen conversation history. Camera frames and microphone recordings stay in temporary memory.

Additional local stores contain user-confirmed scene summaries (`scene_memory.db`), normalized sign landmark examples (`guide_signs.db`), learned sound summaries, OCR substitutions, imported route graphs and expiring route reports. They can be managed from their tools. Voice enrollment saves an encrypted speaker embedding in the app's no-backup directory with an Android Keystore key. Voice challenges, enrollment samples and payment details are not saved in assistant history. Personalization and local tools work in airplane mode.

## Interface

The interface uses a warm ivory canvas, dark ink typography, rose interaction accents and rounded cards. Guide, Sound and Control have yellow, blue and sage-green cards respectively. The two labeled navigation buttons provide direct access to the assistant and Modes & settings. Warning and danger alerts use explicit priority labels with deep amber and red text while the stop action stays visible. Personalization, the touch menu and the additional tools use the same color and layout system.

The theme uses native Android controls, scalable text, descriptive icons and labels, and touch targets at least 48 dp high. At enlarged system text sizes or on shorter screens, the assistant's request composer scrolls with its content to preserve space for the live alert. The palette lives in `app/src/main/res/values/colors.xml`.

## Demo modules

| Mode | On-device implementation |
| --- | --- |
| Guide | EfficientDet Lite0 INT8 detector plus ARCore metric depth, generic depth obstacles, directional and distance bands, and an urgent STOP shield for near collisions or possible drop-offs. |
| Sound | YAMNet, overlapping 0.975-second microphone windows, temporal confirmation, bounded adjustable thresholds and distinct vibration patterns. |
| Control | MediaPipe Face Landmarker with 52 blendshapes, forehead-point head pointer, neutral calibration, gesture hold/release gates and accessibility actions for click, back, home and scroll. |
| Assistant | Personalized voice, text and touch requests, local backend, SQLite history, explicit intent routing, Universal Sentence Encoder suggestions, current-alert responses and danger-aware feedback. |
| Modes & settings | Direct mode buttons, editable assistance profile, interaction mode, independent speech/vibration/text channels, request-history controls, English and basic Hindi alert phrases, sensitivity, gesture size and hold time, configurable smile and head-turn actions. |

All camera and microphone buffers are temporary in-memory sensor data. Guide and Sound pause when the app leaves the foreground or an on-demand tool opens. Control uses a foreground accessibility service and an explicit stop action so it can operate outside Guide Agent. Modes are mutually exclusive. Additional camera and microphone tasks run only during an explicit foreground session. Pause walking before switching to an on-demand tool.

The guide uses Google Play Services for AR, which is provided by Google and governed by the [Google Privacy Policy](https://policies.google.com/privacy). Guide Agent uses local Depth API only and does not enable Cloud Anchors or Geospatial APIs.

## Additional assistance tools

Open **More assistance tools** from the assistant or Modes & settings. All of the following run locally.

| Tool | What this revision implements |
| --- | --- |
| Read text | Tesseract LSTM-based English and Hindi printed OCR from a camera capture or local image. Confidence, editable results, optional voice corrections and remembered text substitutions. Handwriting is experimental. |
| Describe and remember | EfficientDet object descriptions with camera-relative direction. A recent Guide frame can include metric depth. Opt-in, user-confirmed object/place/note summaries with timestamps, search and deletion. |
| Facial cues | Explicit one-shot face-landmark capture with descriptions of visible smile, mouth or eyebrow movement and optional vibration. |
| Kiosk and payment assistance | OCR with approximate text-region positions on an external screen. Spoken or typed payment detail review. Practice review works offline, and a real UPI handoff needs the protected steps below. |
| Sign and speak | Teach 2–3 examples for up to 50 short phrases using MediaPipe hand and pose landmarks. Match a learned phrase from a camera capture, confirm it, and play speech or show text. Short incoming spoken captions use the Android on-device recognizer. |
| Sign playback | Play an exact learned phrase using a rotatable depth-projected hand/body skeleton. |
| Custom sounds and names | Train personal sound signatures from three samples with YAMNet and spectral features. Optional five-minute foreground listening for a chosen spoken name with the on-device Android recognizer (API 31+). |
| Accessible routes | Plan on a synthetic example or imported local pedestrian GeoJSON graph. Manual wheelchair, electric wheelchair and walking assistance profiles, editable slope/barrier preferences, and expiring user-confirmed local reports. |
| Braille touch reader | Uncontracted basic English six-dot cells from typed text or the latest assistant reply. Raised dots produce vibration from deliberate touches. |
| Trusted contact | Optional name and number in the local database, with phone-dialer and message-draft handoffs. No contact-book access permission is needed. |
| Voice workflows | Enrolled-speaker matching, spoken challenges, exact approved commands, direct tool launch, limited phone navigation and guarded payment preparation. |

## Enrolled-voice workflows

Vision profiles include a direct Voice workflows shortcut. The general assistant can open the panel from a voice or typed request. Enrollment and replacement require Android's secure device credential or strong biometric confirmation. Enroll three consistent prompted English samples. Vosk processes the recordings on-device and the app derives a 128-dimensional speaker template, encrypted at rest using AES-GCM. PCM is held only in memory.

For each automated workflow, request a fresh randomly generated spoken challenge, listen to it, start capture and say the challenge followed by one supported command. The matcher checks the transcript, speech quality and similarity to the enrolled speaker. After three failed requests, the app pauses retries for 30 seconds. Commands include opening assistance tools, starting Guide/Sound/Control, opening Android Settings/the phone/the messaging app, preparing a trusted-contact call or message, and Home/Back/Scroll when the accessibility service is enabled. Phone calls and messages open the relevant system app for the user to review and complete.

The assistant preserves direct text, touch and gesture interactions for people who cannot use their voice. The protected workflow requires a fresh match to run a voice-triggered action. There is no always-listening background microphone or autonomous unrestricted control of other apps.

For payment, say the fresh challenge followed by “prepare payment”. The match enables one payment review for up to two minutes. Enter or dictate the recipient's UPI ID, name and amount, review those exact details, then explicitly choose the UPI handoff. Android authentication is required and the chosen payment app performs its own authorization. Guide Agent never stores a UPI PIN or treats a launched payment app as a completed transaction. The offline demo uses **Practise reviewing payment** and fictional details only. Real payments and calls depend on the external apps and connectivity.

Voice scores and challenge handling are experimental, are vulnerable to replay or synthesized speech, and have no deployment-grade security validation. NIST's authentication guidance excludes voice biometric comparison, and UPI providers use their own approved authentication methods. [NIST guidance](https://pages.nist.gov/800-63-4/sp800-63b.html), [NPCI UPI FAQ](https://www.npci.org.in/what-we-do/upi/faqs), [Android UPI intent documentation](https://developers.google.com/pay/india/api/android/in-app-payments).

## Structure

```
app/src/main/java/org/guideagent/
  core/                 ModeRouter, ProfileStore, AgentDatabase, personalization, FeedbackEngine, output adapters
  assistant/            AssistantBackend, SQLite history, commands, semantic suggestions, on-device voice input
  modules/guide/        ARCore camera/depth, detector, risk and shield
  modules/sound/        YAMNet microphone inference, alert gating and learned sounds
  modules/control/      Head camera, face tracker, gesture gates and accessibility
  modules/sign/         Hand/pose clips, taught phrase matching and SQLite templates
  modules/extended/     OCR, scene memory, facial cues, routing, Braille, contact, payment and voice workflows
  ui/                   Accessible assistant, settings and foreground tool activity/camera
app/src/main/assets/    Pinned model files and attribution
app/src/test/           Unit tests
docs/                   Decisions, third-party provenance and demo script
upstream/               Local reference checkouts (ignored by Git)
```

The event and output interfaces are extension points for future modules and feedback channels. [Technical decisions](docs/decisions.md) and [third-party provenance](docs/third_party.md) document integration choices.

## Verification and limitations

- The debug APK builds and verifies, and all 88 unit tests pass. The suite covers the previous core modes plus additional command routing, scene and facial cues, sign templates, learned sound signatures, route constraints, Braille cells, payment input validation, trusted contact input and voice challenge/match/grant logic. Android Lint reports zero errors and 39 warnings, mainly English UI string resources, pinned dependencies, portrait orientation and API/constructor recommendations.
- An Android 14 emulator installed 0.5.0 over 0.4.0 in airplane mode with Wi-Fi off. The vision profile and prior sensitivity request survived the upgrade. Device credential confirmation, native Vosk model loading and rejection of a silent enrollment sample were observed. The synthetic manual-wheelchair route calculated 160 m over three segments. OCR correctly read a generated English sample, and the Braille reader displayed the expected raised dot for the letter a.
- The emulator opened all additional tool panels, persisted a fictional trusted contact and handed a test number to the system dialer. Payment practice displayed the entered test details, and attempting the protected handoff without a voice grant opened Voice workflows. No actual call, message, money transfer or successful real-voice enrollment was performed.
- Calculated text contrast for the new palette is 14.79:1 for ink on ivory, at least 5.20:1 for secondary text on the main pastel action cards, 7.51:1 for amber warning text and 7.10:1 for red danger text. Phone rendering, TalkBack navigation and enlarged-text layouts still need live testing.
- The APK's minSdk is 26 and ten pinned model/language files are included. The build verifies every SHA-256 digest.
- Profile and conversation history were exercised with host SQLite and on the emulator through installation upgrades. User-study validation of personalized touch interaction and complete TalkBack coverage is still pending.
- Physical-device installation, actual sensor inference, TalkBack navigation, vibration confirmation, collision/drop-off performance, 10+ processed FPS and the 500 ms end-to-end guide target require the live device checks in the demo script. No measured accuracy or latency result is claimed.
- ARCore requires a supported depth device and installed services. Metric depth and floor tracking can fail on dark, reflective, low-texture, moving or stationary scenes. EfficientDet has a limited object vocabulary. Narrow hazards, poles, steps and drop-offs can be missed. The floor heuristic assumes an upright phone around waist height. Guide Agent is assistance and cannot validate a safe path.
- Sound thresholds are initial engineering values. Real traffic, wind, speaker playback, microphone differences and competing sounds can cause misses or false alerts. This demo is not an emergency alarm replacement.
- Control needs an enabled AccessibilityService and camera permission. Device policies, lighting, glasses, face position and portrait orientation can affect tracking. Facial gestures are personalized by threshold and hold time. Real-user validation is outstanding.
- The interface and enrolled-voice workflow vocabulary are in English. Core hazard alerts and assistant replies support English and short Hindi phrases. OCR is bundled for English and Hindi. Handwriting-specific Indic models, broad multilingual assistant dialogue, and measured dialect or Indian-accent recognition are outstanding. Ordinary voice recognition and short captions depend on the device's installed on-device recognition service and language packs. Speech needs a locally installed offline TTS voice.
- Additional modules are functional prototypes. Scene recognition covers the detector's object vocabulary and user-confirmed memories. Social cues report visible facial movements without inferring feelings or identity. The sign tools recognize only enrolled phrases and play their recorded landmark skeletons. They lack a validated predefined ISL corpus, sentence translation, facial grammar, a lifelike avatar and an overlay for third-party media. No claim of complete sign-language coverage is made.
- Route planning uses local graph attributes and fictional or user-imported data. Live GPS navigation, verified street coverage, shared reports, camera-generated accessibility reports and guide-map integration remain open. Braille implements basic uncontracted English and deliberate touch. Bharati Braille, automatic full feedback translation and refreshable display integration need further work.
- Reliable speaker matching, genuine-user enrollment, field accuracy, replay/synthetic-speech resistance and payment-app interoperability have not been measured. Kiosk OCR and payment preparation are limited to explicit foreground workflows. Start them while stationary. The protected workflow has a finite command list and does not bypass Android app locks, PIN entry, permission dialogs or payment approval.
- The touch menu supports the defined tool actions, proximity and STOP vibrations, and sound signatures. Initial setup and system permission dialogs may require familiarization or assistance. User research and safety validation with blind, deaf, deafblind and mobility-impaired participants are outstanding.


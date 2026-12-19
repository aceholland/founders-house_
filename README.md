# Guide Agent

Guide Agent 0.6.0 is an experimental, personalized offline Android AI assistant for people who are blind, deaf, deafblind or mobility-impaired. It brings environmental awareness, communication and accessible phone control into one interface and one feedback engine. The navigation assistant is designed to complement a cane, guide dog, wheelchair or other mobility aid.

## Build and install

Requirements are JDK 17, Android SDK Platform 35, Android Build Tools 35 and Android 8.0 (API 26) or later.

On the Windows development machine, the JDK, SDK, Gradle distribution, build cache and intermediates are in `D:\GuideAgent-toolchain`. The ignored `.toolchain-path` file identifies that toolchain. Run:

```powershell
.\scripts\build.ps1
```

On another machine with JDK 17 and Android SDK configured, open the project in Android Studio or use the included Gradle wrapper.

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:assembleDebug :app:lintDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

To build a smaller APK for a modern ARM64 Android phone, append `-PguideAgentAbi=arm64-v8a` to the build command. The default multi-ABI debug APK targets ARM64, ARMv7 and 32-bit x86, the three architectures supplied by the pinned MediaPipe Tasks native libraries. An emulator needs one of these supported architectures. The development-machine script prints the output location and will keep the APK on the build drive if the project drive has insufficient space.

Build-time dependencies require connectivity initially. The app includes 21 model, language-data and vocabulary assets, five original OCR configurations, thirty ISL videos and three sign-reference data and provenance files. Gradle verifies their SHA-256 digests before building. The merged APK omits Android network permissions and MediaPipe's optional remote diagnostic transport components. Vosk unpacks its bundled model archives into private storage during first use.

For metric Guide observations, prepare a phone with Depth API support and a current installation of Google Play Services for AR before going offline. Other Android phones can run the camera-only detection and relative-depth fallback. Prepare offline speech recognition and text-to-speech language packs before airplane mode. Voice requests and captions using Android's on-device recognizer require Android 12+ and an available language pack. Text and touch requests work across the supported Android versions. To use hands-free Control or verified system-screen reading, enable Guide Agent in Android Accessibility settings and follow the permission prompts.

See the [airplane-mode demo script](docs/demo_script.md) and [ARCore supported devices](https://developers.google.com/ar/devices).

## Personalized assistant

On first run or in **Modes & settings**, select any combination of assistance needs. Suggested defaults are optional. The same tools remain available from every profile.

| Assistance need | Recommended interaction and tools |
| --- | --- |
| Vision | Voice-first, Guide, verified voice workflows, spoken warnings, reading, scene recall and a trusted-contact handoff. |
| Hearing | Text-first, environmental sound alerts, vibration and large text, ISL recognition, sign playback, accessible stories and short captions. |
| Vision and hearing | Touch-and-vibration-first, a tactile mode-selection menu, distinct hazard/sound vibrations, English or Hindi tactile Braille alerts. |
| Mobility | Head pointer and personalized face actions, accessible routes, and a live Guide clearance profile suited to the selected aid. |
| Multiple needs | Combined recommendations and independently editable input and output preferences. |

Example requests include “Check obstacles ahead”, “Check the left path”, “Find a chair”, “Describe guide path”, “Listen for vehicle horns”, “Start hands-free control”, “Where did I leave my keys?”, “Read printed text”, “Open accessible stories”, “Open accessible routes”, “Repeat alert” and “Stop everything”. The compact Universal Sentence Encoder can suggest tools for unfamiliar English requests, which the user confirms. Core hazard alerts and common assistant commands also support Hindi.

The touch menu uses two short introductory pulses, then one, two or three pulses for Guide, Sound and Control. A longer pulse indicates paused assistance and two longer pulses indicate attention is needed. Urgent sensor alerts supersede menu cues and ordinary assistant speech. The feedback engine selects the highest-priority event and suppresses unchanged messages.

## Connected local backend and database

```text
Android UI (voice, text, touch, gestures)
    -> AssistantBackend -> explicit commands / semantic suggestions
    -> ModeRouter -> Guide | Sound | Control
    -> additional offline tools
    -> FeedbackEngine -> speech | vibration | large text | stereo tones | Braille preparation

Local SQLite and encrypted stores -> editable profile, conversation, confirmed memories and templates
```

The native Kotlin backend and all inference run on the phone. Private SQLite `guide_agent.db` uses schema version 3, which adds mobility-aid, width, mount-height, directional-tone and Braille-alert preferences while preserving the profile, up to 32 recent assistant request/reply messages and optional trusted contact. History can be disabled and cleared.

Additional local stores retain user-confirmed object/scene summaries and revisit observations, taught sign-landmark templates, learned sound signatures, OCR substitutions, imported map graphs and confirmed expiring route reports. Known-person and enrolled-voice templates use authenticated encryption with Android Keystore keys. They can be deleted from their tools. A GPS navigation session keeps only current route progress in memory. Camera images and microphone recordings are held temporarily for explicit tasks and are never recorded by Guide Agent.

## Visual and mobility guide brain

The live Guide combines geometry, perception, temporal checks and shared route context in the same feature for walking, support-cane/crutches, walker, manual-wheelchair and powered-wheelchair profiles.

- **Perception:** EfficientDet Lite0 recognizes obstacles. Fresh ARCore metric depth supplies measured distance, and Google Project Guideline's original Apache-2.0 depth model supplies relative inverse depth on ordinary cameras. The model can estimate metric distances when adequate ARCore tracking landmarks calibrate a timely frame. A bounded independent depth worker keeps slow neural predictions from holding up detector advisories. Uncalibrated output ranks objects without metres.
- **Guide logic:** The phone evaluates the ground and swept user/device width in left, ahead and right corridors. It adjusts the observation horizon and STOP threshold using observed movement, selected mobility aid, width and mount height. Coherent observations and hazard override account for possible steps, drop-offs, steep surfaces and overhead obstacles.
- **Interaction:** Ask about the current path and look for supported objects or possible terrain/openings. The highest-risk alert wins, with distance bands, directional speech, vibration and optional stereo tones. Possible alternative-direction cues are withheld where clearance evidence is insufficient.
- **Mapped route:** Import local OpenStreetMap XML or OpenSidewalks/GeoJSON data, choose a mobility profile and route, then select **Start Guide with this route**. The foreground GPS session estimates progress and mapped segment/turn context while the camera detects hazards. GPS validity and junction checks suspend unreliable guidance. User-confirmed local accessibility reports can contribute information to both planning and live Guide.

The implementation draws on Jadhav et al.'s smartphone egocentric path prediction, Kim et al.'s quadruped action shielding, Hwang et al.'s guide-robot interaction study, Hayamizu et al.'s navigation dialogue research, Project Guideline, AccessMap and Project Sidewalk. Source and implementation choices are in [technical decisions](docs/decisions.md).

## Feature coverage

| Feature | Current implementation |
| --- | --- |
| Guide | Depth/direction, highest-risk alert, mobility-adapted clearance, temporal geometry, STOP shield, route integration and relative camera fallback. |
| Sound | YAMNet alerts for siren, horn, shouting, alarm, doorbell and knock, adjustable sensitivity, temporal confirmation and distinct vibration patterns. Custom sounds can be taught from three examples. An optional foreground name listener uses Android's on-device speech recognition. |
| Control | Project Gameface / MediaPipe 52-blendshape face tracking, neutral-calibrated head cursor, adjustable gesture size and hold time, programmable smile and head turn for click, home, back, scroll, voice workflows, Guide, Sound and trusted-contact access. |
| Text and handwriting | Tesseract printed English/Hindi, official PaddleOCR PP-OCRv5 mobile detector and CTC recognizers for advanced English, Devanagari, Tamil and Telugu. Image or camera input, editable text, confidence indication, single-line reading and user-confirmed text corrections. |
| Scene and memory | EfficientDet directions and fresh Guide distance observations, questions about current objects, counts and nearest items, opt-in saved summaries, semantic search, revisit baseline and reported observation changes. Trusted-contact fallback. |
| Social cues | Optional face-blendshape descriptions of visible facial movements, quiet vibration, and consent-based known-person template enrollment and one-shot matching using the trained Intel Open Model Zoo face embedding model. |
| Communication | Offline ISL isolated-sign recognition from 30 authentic INCLUDE recordings spanning 25 labels, plus up to 50 user-taught phrases. Match review and speech/text replies. Short speech captions use Android's offline recognizer. Clinic lesson prompts help users teach more phrases. |
| Sign playback and media | Authentic INCLUDE reference videos for labelled signs, interactive depth-projected hand/body landmarks for taught phrases, and local video with timed SRT/VTT captions plus matched sign cues. |
| Accessible stories | Four original offline English/Hindi read-along stories, imported or edited text, timed captions, optional language-matched narration and matching reference/taught signs with Hindi caption aliases. Inspired by the cloned Kahanii storytelling project. |
| Routing and accessibility reports | Local pedestrian map import, directed geometry, width/slope/curb/access constraints, foreground GPS route progress, confirmed camera-label evidence and expiring local reports. |
| Braille | Basic English uncontracted and Hindi/Bharati six-dot tactile reading from deliberate touch. Optional FeedbackEngine adapter prepares the current/recent alert for reading. |
| Kiosk and payment | OCR label positioning with exact/phrase matching, confidence and ambiguity checks. Spoken/typed payment review, practice with fictional details, explicit protected payment-app handoff. |
| Phone workflows and contact | Enrolled-speaker matching and fresh challenges, approved phone/tool actions, one-shot reading of selected system-app screen labels, configurable gesture actions and a trusted-contact call/message draft. |

## Verified voice workflows

Vision profiles include a direct **Voice workflows** shortcut. Enrollment requires Android's secure device credential or strong biometric confirmation and three consistent spoken English samples. Vosk derives a protected 128-dimensional speaker template. Each subsequent workflow uses a fresh randomized spoken challenge followed by an approved command. Three failed requests impose a 30-second retry pause.

Approved actions include mode/tool selection, display/sound/accessibility settings, calculator, calendar, alarms, timer preparation, opening the phone or messaging app and preparing a trusted-contact handoff. With the enabled accessibility service, verified voice requests can read available non-sensitive labels in selected system screens and perform Home, Back or Scroll. **Verified guide voice command** offers a limited set of camera-relative instructions without leaving live Guide mode. Incoming warning/danger feedback interrupts this interaction.

For payment, a matched fresh challenge followed by “prepare payment” grants one payment review for up to two minutes. The user reviews the exact recipient ID, name and amount, confirms the handoff using Android authentication, and completes the authorization required by the chosen UPI app. The offline demo uses **Practise reviewing payment** and fictional details.

Speaker comparison remains experimental and vulnerable to forged or replayed audio. The payment app and Android control actual financial authentication. See [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html), [NPCI UPI FAQ](https://www.npci.org.in/what-we-do/upi/faqs) and [Android UPI intent documentation](https://developers.google.com/pay/india/api/android/in-app-payments).

## Interface and privacy

The UI uses warm ivory, high-contrast dark ink, rose interaction accents, and yellow, blue and sage-green Guide, Sound and Control cards. Native controls have descriptive labels, scalable text and touch targets of at least 48 dp. The stop action remains visible and text identifies urgent priority.

Camera and microphone sessions are explicit and offline. Guide and Sound pause on leaving the activity. The accessible Control foreground service can continue outside the app until the user stops it. Route GPS uses precise foreground location only by explicit selection. Other sensor tools open while stationary. The optional inline voice challenge during Guide does not need to pause its camera. System permissions and accessibility settings are controlled by Android.

## Verification and known limitations

- The final debug build passed 172 unit tests across 43 test classes with zero failures or errors. Android Lint finished with zero errors and 88 warnings, mostly programmatic English UI strings. The 59 pinned model/data/configuration/reference files passed SHA-256 verification. Both signed packages verified successfully; the ARM64 APK is approximately 219 MB and the multi-ABI APK approximately 352 MB.
- An Android 14 emulator in airplane mode with Wi-Fi off installed version 0.6.0 over 0.5.0. It retained the vision profile and previous 75% sensitivity setting. The ARM64 package ran through the emulator's ARM64 translation layer. The camera-only Guide loaded EfficientDet and the LiteRT depth runtime, continued detector processing during a slow depth warm-up, and the depth model eventually returned a usable finite prediction. The translated detector displayed processing above 500 ms and the slow depth result missed the frame deadline. MediaPipe's remote backend was unregistered, the merged packages contained no Android network permission, and the final test started no diagnostic upload job. This emulator uses ARM64 translation; physical phone performance remains unmeasured.
- An OSM-format fictional map containing two nodes and a 1.8 m wide path imported successfully. The wheelchair profile planned its 55.6 m segment, started foreground GPS with camera Guide, and displayed the mapped segment from injected emulator coordinates. The alert-to-Braille shortcut opened 94 cells and released the live route and camera session. Real GNSS and physical terrain tests remain pending.
- The Android PaddleOCR reader decoded a synthetic three-line English image as `GUIDE AGENT TEST`, `Room 12`, `Open door`. The desktop ONNX Runtime smoke check ran all five model graphs on English, Hindi, Tamil and Telugu samples. Some longer Telugu text contained errors despite high model confidence. The emulator story player advanced the highlighted caption and played the bundled reference clips in airplane mode.
- The reference-sign diagnostics verified the derived template bundle and all 30 source examples. The matcher returned the 30 own-template labels. In a 16-recording 8 fps resampling check it matched 14 and declined two; with each reference label withheld it declined all 30 examples. A held-out alternate-clinic-recording check matched one of five and declined four. These controlled checks used the included recordings. Independent signers and unseen real camera gestures require evaluation.

- Each core mode and the new features require physical-device testing for sensor performance, sustained power/thermal behavior, vibration feel, TalkBack coverage, real-user accessibility, and the 10+ FPS / 500 ms Guide targets. No measured field accuracy or latency is claimed.
- ARCore depth depends on supported hardware, tracking and usable lighting/surface texture. Monocular depth without scale calibration supplies relative predictions only. Floors, narrow obstacles, steps, overhead objects and drop-offs can be missed. The phone has a limited field of view and requires a suitable mount. Stopping Guide releases the camera and GPS and requests depth-inference cancellation; the translated native invocation took additional time to finish. Dedicated door, lift and crosswalk identification, reliable crossing guidance, crowded Indian-street training and safety validation remain open.
- YAMNet road-sound thresholds are initial engineering settings. Actual sirens, horns, shouts, wind and competing roadway audio require testing with local recordings and devices.
- The assistant uses a limited local command vocabulary with English semantic suggestions and basic Hindi support. Additional interaction languages, verified accented voice recognition and installation of compatible offline TTS voices need work. Neural OCR covers the listed writing systems and may misread handwriting, curved or rotated lines and complex layouts. Model confidence is indicative only.
- Scene memory stores model observations and user-confirmed notes. It cannot guarantee the presence or absence of an item that the camera missed. Known-person matching and visible facial cues need consent, demographic testing, and real-world false-match assessment.
- The INCLUDE sign reference set supports isolated labels, its vocabulary is finite, and camera matching is experimental. Clinic phrases can be taught locally. Sentence-level sign translation, facial grammar, a lifelike 3D signing avatar, arbitrary live social-media overlays and broad sign-language coverage require more data and development. An independent set of fluent ISL signers should validate new signs and recognition.
- Imported route maps need correct geometry and current accessibility attributes. GPS can be inaccurate or unavailable indoors or at junctions. Reports are local and expire; no shared server or comprehensive India street coverage is bundled. Route cues need physical GPS walking and wheelchair tests.
- Basic tactile Braille requires an actual vibrator and deliberate use. Contracted Braille, wider Bharati language coverage and refreshable display integration are future work. Deafblind user studies are outstanding.
- Voice enrollment, speaker/liveness performance, successful real-user challenges, third-party app interoperability and payment security require physical and security testing. Protected actions use a finite command list. Android, external app and payment authentication remain in place. Calls, messages and payments require an external app and available connectivity.
- The app is supplemental assistance. A safe live demo requires a stationary indoor test, an appropriate mobility aid and a spotter, followed by supervised device and user evaluation.

## Repository layout and provenance

```
app/src/main/java/org/guideagent/
  core/                 profile, SQLite, mode router, feedback and tactile output adapters
  assistant/            commands, local backend, history, semantic suggestions, voice input
  modules/guide/        camera, depth models, geometry, risk, shield and navigation objectives
  modules/sound/        YAMNet, temporal alerts and learned sounds
  modules/control/      head/face tracker, gestures and accessibility workflows
  modules/sign/         hand/body landmarks, ISL references and taught templates
  modules/extended/     OCR, scene memory, sign media/stories, routing, Braille and voice tools
  ui/                   accessible assistant, settings and foreground tools
app/src/main/assets/    pinned models, language data, sign references and notices
app/src/test/           unit tests
docs/                   decisions, third-party provenance and demo script
scripts/                build and reference-template extraction
```

The original research repositories and additional model/data sources were examined through local checkouts or pinned publisher releases. Reused components, exact references, licensing, model checksums and redistribution decisions are listed in [docs/third_party.md](docs/third_party.md), with required notices packaged in the APK.


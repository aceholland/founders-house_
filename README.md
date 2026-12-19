# Guide Agent

Guide Agent 0.8.4 is a personalized offline Android AI assistant for people who are blind, deaf, deafblind or mobility-impaired. Its workflows can talk a user through hospital check-in or client registration, locate a control on a kiosk screen, and prepare a payment for review. A wheelchair user can report a rough path for another user's Guide. Other tools include sound alerts, hands-free phone control, reading, tactile output and signed learning materials. Guide complements a cane, guide dog, wheelchair or other mobility aid.

The [checkpoint tracker](docs/checkpoints.md) maps each item in the supplied build document to its implementation, measurements and remaining field work. Follow the [airplane-mode demo](docs/demo_script.md) to reproduce the shared route and classroom examples.

## Start here

[Open the browser app](https://aceholland.github.io/founders-house_/app/) · [Install Android](https://aceholland.github.io/founders-house_/?v=0.8.4) · [Code and upstream sources by feature](docs/source_matrix.md)

The [React and TypeScript web app](web/README.md) was integrated from [your web-app branch](https://github.com/aceholland/founders-house_/tree/2fb62a701907d6e29ad44cd81758aeed7677f0d5/web). The website and the native Kotlin APK have separate profiles. Both process sensor input locally. Neither needs an account or a cloud AI key. The web app uses browser storage and a service worker. Android uses a private SQLite database and packaged models.

- **Browser** — Choose Seeing, Hearing, Moving or a combination. The home screen shows a small set of related actions. Use **More tools** for the rest. Choose **Settings → Download for offline use** while connected. Wait for **Ready for airplane mode**. The 64 runtime assets total about 153 MiB, plus the app shell. Keep site storage enabled. Android Chrome can add the site to the home screen.
- **Vision** — On a supported device, select **Set up by voice**. Wait for the microphone and say “Seeing” in the browser or “Vision” on Android. In the browser say “Continue” at both prompts. For Android, first accept the safety information. English voice control in the Android assistant ends after 90 seconds of inactivity, when leaving the screen, or when Sound needs the mic. Use **Start voice control** to resume. Specialized tools have a smaller command set.
- **Hearing** — Use typed requests, large visual alerts and vibration. In the browser, choose **Talk** for live captions. Choose both Seeing and Hearing for tactile Braille controls.
- **Mobility** — Use the web pointer inside the browser app. For phone-wide head gestures, Android Autofill or assisted registration, use the native app. Select your actual mobility aid in settings.

## Install on an Android phone

Open the [Guide Agent install page](https://aceholland.github.io/founders-house_/?v=0.8.4) on your phone and tap **Download for Android**. Open the downloaded file, tap **Install** or **Update**, then **Open**. If Android asks, allow installation from the app opening the download. [Release downloads](https://github.com/aceholland/founders-house_/releases/tag/v0.8.4)

## Use Guide Agent

On first launch, read the safety information and choose your assistance preferences. On the **Assistant** screen, tap one action. **Other modes** reveals the other sensor tools.

<img src="docs/screenshots/0.8.4-vision.png" alt="Vision profile with spoken commands, obstacle alerts and reading." width="219"> <img src="docs/screenshots/0.8.4-hearing.png" alt="Hearing profile with sound alerts, typing and sign communication." width="219"> <img src="docs/screenshots/0.8.4-touch.png" alt="Touch and vibration profile with mode selection and Braille reader." width="219">

| What you want to do | How to start |
| --- | --- |
| Hear or feel obstacle alerts | Tap **Check obstacles ahead**, allow the camera and point the rear camera forward. Keep using your usual mobility aid. |
| Notice a sound | Tap **Listen for sounds**, allow the microphone and keep the app open. To try it, play a doorbell or horn from a second device. |
| Use your head or face to control the phone | Tap **Start hands-free control**. Follow the accessibility setup, return to the app and allow the camera. Face the front camera and hold your head steady to calibrate. |

After you start a tool, watch or listen for its status. Guide confirms once it processes a camera frame. Sound confirms once it analyzes microphone input. Hands-free control needs to see your face before the pointer is ready. If input stops, the app gives a recovery hint. Tap **Test feedback** to try your selected outputs without waiting for a real event. In the touch and vibration menu, use **Next tool** and the selected tool’s Start button.

Tap **Change tool** to switch during monitoring or **Stop** to finish. Choose **How to use** → **Test feedback** to check your outputs before starting. **Modes & settings** lets you change how the assistant responds.

Open **More assistance tools** for reading, sign communication, Braille, stories, routes and forms. You can also tap **Ask Guide Agent**, type a tool's name such as “Open Braille reader” and tap **Send**. If an answer is above the visible area, tap **View result** or the update alongside **Back**. For a quick reading test, choose **Read a selected image** and pick an image of clear printed text.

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

Both 0.8.4 demo APKs passed signature verification, use the same signing certificate as 0.8.3 and omit Android’s internet permission. These checksums identify the archived debug-signed packages.

| APK | Bytes | SHA-256 |
| --- | ---: | --- |
| `guide-agent-0.8.4-arm64.apk` | 211,915,232 | `9f850f1ef0b0591a27f6c991389eba8fb2225ecc53e4c2cea6c654c127b9af5f` |
| `guide-agent-0.8.4-universal.apk` | 332,399,462 | `d8453accca1e9f9ccef70d9b6f9adb133a253be70289645e07a32248219e407c` |

Build-time dependencies require connectivity initially. Gradle verifies 64 model, language, configuration, reference, lesson and map assets by SHA-256. These include 30 authentic ISL videos and Curbcut's released surface model. The merged APK omits Android network permissions and MediaPipe's optional remote diagnostic transport components. Vosk unpacks its bundled model archives into private storage during first use.

For metric Guide observations, prepare a phone with Depth API support and a current installation of Google Play Services for AR before going offline. Other Android phones can run the camera-only detection and relative-depth fallback. Install a local text-to-speech voice for spoken replies. Android's own offline speech input requires Android 12+ and an installed language pack. English requests can also use the bundled Vosk model on supported devices, including Android 8–11. Wait for the listening prompt on first use while the model unpacks. Text and touch requests work across the supported Android versions. To use hands-free Control or verified system-screen reading, enable Guide Agent in Android Accessibility settings and follow the permission prompts.

With a supported, unlocked Android test device connected and dependencies already cached, use the following to rerun the app's automated Android checks in airplane mode.

```powershell
.\gradlew.bat :app:connectedDebugAndroidTest --offline
```

Two tests require a dedicated emulator. For the camera test, enable Guide Agent's camera permission and append `-Pandroid.testInstrumentationRunnerArguments.runGuideCamera=true` to the test command. For cross-app autofill, select Guide Agent as the preferred autofill service in Android Settings and append `-Pandroid.testInstrumentationRunnerArguments.runProviderAutofill=true`. Restore the previous autofill service afterward. The external practice form ships in the test APK.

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

The native Kotlin backend and all inference run on the phone. Private SQLite `guide_agent.db` uses schema version 4. It adds dwell preferences and preserves the profile, mobility-aid and feedback settings, up to 32 recent assistant messages and optional trusted contact. History can be disabled and cleared. Confirmed scene descriptions and their local semantic search vectors live together in a separate private SQLite store.

Additional local stores retain user-confirmed object/scene summaries and revisit observations, taught sign-landmark templates, learned sound signatures, OCR substitutions, imported map graphs and confirmed expiring route reports. Known-person and enrolled-voice templates use authenticated encryption with Android Keystore keys. They can be deleted from their tools. A GPS navigation session keeps only current route progress in memory. Camera images and microphone recordings are held temporarily for explicit tasks and are never recorded by Guide Agent.

## Visual and mobility guide brain

Tap **Check obstacles ahead** on the **Assistant** screen, or open the assistant conversation and say or type **Start guide dog**. The live Guide combines camera observations, depth, movement and any active route for walking, support-cane/crutches, walker, manual-wheelchair and powered-wheelchair profiles.

- **Perception:** EfficientDet Lite0 recognizes obstacles. Fresh ARCore metric depth supplies measured distance, and Google Project Guideline's original Apache-2.0 depth model supplies relative inverse depth on ordinary cameras. The model can estimate metric distances when adequate ARCore tracking landmarks calibrate a timely frame. A bounded independent depth worker keeps slow neural predictions from holding up detector advisories. Uncalibrated output ranks objects without metres.
- **Guide logic:** The phone evaluates the ground and swept user/device width in left, ahead and right corridors. It adjusts the observation horizon and STOP threshold using observed movement, selected mobility aid, width and mount height. Coherent observations and hazard override account for possible steps, drop-offs, steep surfaces and overhead obstacles.
- **When evidence conflicts:** If Guide sees a chair but cannot measure its distance, it can say “Chair, left, distance unavailable” and withhold opening cues wherever the chair overlaps the image. A confirmed drop in the forward or requested corridor triggers STOP. Guide requires a currently tracked floor surface under the phone before describing a corridor as having observed clearance.
- **Interaction:** Ask about the current path and look for supported objects or possible terrain/openings. The highest-risk alert wins, with distance bands, directional speech, vibration and optional stereo tones. Possible alternative-direction cues are withheld where clearance evidence is insufficient.
- **Mapped route:** Import local OpenStreetMap XML or OpenSidewalks/GeoJSON data, choose a mobility profile and route, then select **Start Guide with this route**. The foreground GPS session estimates progress and mapped segment/turn context while the camera detects hazards. GPS validity and junction checks suspend unreliable guidance. User-confirmed local accessibility reports can contribute information to both planning and live Guide.

The implementation draws on Jadhav et al.'s smartphone egocentric path prediction, Kim et al.'s quadruped action shielding, Hwang et al.'s guide-robot interaction study, Hayamizu et al.'s navigation dialogue research, Project Guideline, AccessMap and Project Sidewalk. Source and implementation choices are in [technical decisions](docs/decisions.md).

The wheelchair surface tool runs the MIT-licensed Curbcut model on two-second accelerometer and gyroscope windows. It can suggest a bump or rough patch for review. A GPS-linked camera observation can also become a draft. First-hand reports work locally and can be exported one at a time. With matching observations from two installations, the app can use a shared condition in the route planner, Guide or a coarse heatmap. Guide identifies the approximate start of the mapped segment. Closures exclude an edge, and rough surfaces increase its route cost. The app includes a real Bengaluru practice map and supports user-supplied areas. [Curbcut](https://github.com/ayaan-gupta/curbcut), [OpenStreetMap attribution](https://www.openstreetmap.org/copyright).

## Feature coverage

| Feature | Current implementation |
| --- | --- |
| Guide | Depth, direction, highest-risk feedback, aid-specific clearance, metric closing-speed tracking, STOP shield, GPS segment advisories, stereo timing and camera-only relative depth. |
| Sound | YAMNet alerts for siren, horn, shouting, alarm, doorbell and knock, adjustable sensitivity, temporal confirmation and distinct vibration patterns. Custom sounds can be taught from three examples. English Vosk wake notifications can share the sound microphone. A separate Android on-device recognizer supports installed languages. |
| Control | Project Gameface / MediaPipe 52-blendshape tracking, neutral-calibrated head cursor, adjustable size and hold time, programmable smile and head turn. Optional dwell click uses a movement threshold and adjustable hold. |
| Text and handwriting | Tesseract printed English/Hindi and PP-OCRv5 for English, Devanagari, Tamil and Telugu. Camera, image or TXT input, voice correction, extractive outlines and questions with answers linked to numbered passages. |
| Scene and memory | EfficientDet directions and fresh Guide distance observations, questions about current objects, counts and nearest items, opt-in saved summaries, semantic search, revisit baseline and reported observation changes. Trusted-contact fallback. |
| Social cues | Optional face-blendshape descriptions of visible facial movements, quiet vibration, and consent-based known-person template enrollment and one-shot matching using the trained Intel Open Model Zoo face embedding model. |
| Communication | Offline ISL isolated-sign recognition from 30 authentic INCLUDE recordings spanning 25 labels, plus up to 50 user-taught phrases. Match review and speech/text replies. Short speech captions use on-device speech input. Clinic lesson prompts help users teach more phrases. |
| Sign playback and media | Authentic INCLUDE references, taught hand/body landmarks, up to 100 user-linked exact-phrase videos, local video with timed SRT/VTT captions and a bundled 20-second classroom practice video. |
| Accessible stories | Six original English/Hindi stories across two reading levels with word and caption stepping, optional narration, matching sign media and local text import. The reading-level flow adapts the starred Ajay Gujja Kahani project. |
| Routing and accessibility reports | Local pedestrian map import, bundled Bengaluru map, mobility constraints and foreground GPS. Motion and camera suggestions, reviewed report exchange, expiry, advance Guide advisories and exportable corroborated hazard counts. |
| Braille | Basic English uncontracted and Hindi/Bharati six-dot tactile reading from deliberate touch. Optional FeedbackEngine adapter prepares the current/recent alert for reading. |
| Kiosk | Choose hospital check-in, client registration or payment. Scan the screen, hear or read where a unique label appears, and scan the next screen after operating the kiosk. |
| Hospital and client forms | One-question-at-a-time voice interview or typed input, editable review, optional local text export and time-limited Android Autofill into a selected provider app. |
| Payment | Enter or dictate details, or import an explicitly labelled payee, UPI ID and INR amount from a fresh live kiosk scan after confirmation. Review, practise locally or authorize a payment-app handoff. |
| Phone workflows and contact | Enrolled-speaker matching and fresh challenges, approved phone/tool actions, one-shot reading of selected system-app screen labels, configurable gesture actions and a trusted-contact call/message draft. |

## Registration, kiosks and payments

Ask for **hospital registration** or **client registration**, then select **Start voice interview** or type answers. Guide asks for the organization and name, then an optional department or service, callback number and email. Voice users can say “skip” for an optional answer or “pause” to switch to typing. Guide stops at an editable review. The draft stays in memory until closed or the process ends. **Save reviewed copy** writes plain text to the location you choose. A saved copy remains there until you delete it.

For an installed provider app, choose **Fill a provider app**, enable Guide Agent as Android’s autofill service, and complete the prompted English voice challenge and form-specific command. Select the provider by name and package, open its registration screen, focus a compatible contact field, and select the Guide Agent suggestion. Guide releases the reviewed name and any provided phone and email once, within two minutes of the voice match. The user reviews the provider's form and submits there. Android allows one preferred autofill service at a time. You can restore your previous selection in Settings. On Android 8–11, Android may offer already filled values again in the same form session. [Android Autofill services](https://developer.android.com/identity/autofill/autofill-services)

At a physical kiosk, scan the screen from the kiosk reader. Guide can locate a visible label such as “Patient registration” and report its position. The person at the kiosk operates the indicated control. For a payment, a fresh live scan can offer the displayed details for review. Guide requires unambiguous labelled values and lets the user correct them before a handoff. Payment practice works in airplane mode. The chosen UPI app handles the actual transfer and bank authorization. [Android UPI handoff](https://developers.google.com/pay/india/api/android/in-app-payments)

## Verified voice workflows

Vision profiles include a direct **Voice workflows** shortcut. Enrollment requires Android's secure device credential or strong biometric confirmation and three consistent spoken English samples. Vosk derives a protected 128-dimensional speaker template. Each subsequent workflow uses a fresh randomized spoken challenge followed by an approved command. Three failed requests impose a 30-second retry pause.

Approved actions include mode/tool selection, display/sound/accessibility settings, calculator, calendar, alarms, timer preparation, opening the phone or messaging app and preparing a trusted-contact handoff. With the enabled accessibility service, verified voice requests can read available non-sensitive labels in selected system screens and perform Home, Back or Scroll. **Verified guide voice command** offers a limited set of camera-relative instructions without leaving live Guide mode. Incoming warning/danger feedback interrupts this interaction.

For payment, a matched fresh challenge followed by “prepare payment” grants one payment review for up to two minutes. The user reviews the exact recipient ID, name and amount, confirms the handoff using Android authentication, and completes the authorization required by the chosen UPI app. The offline demo uses **Practise reviewing payment** and fictional details.

Speaker comparison remains experimental and vulnerable to forged or replayed audio. The payment app and Android control actual financial authentication. See [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html), [NPCI UPI FAQ](https://www.npci.org.in/what-we-do/upi/faqs) and [Android UPI intent documentation](https://developers.google.com/pay/india/api/android/in-app-payments).

## Interface and privacy

Home groups the three main tasks in one list. During monitoring, the list folds away until you select **Change tool**. Conversation, extra tools, help and settings open separately. Native controls have descriptive labels, scalable text and touch targets of at least 48 dp. The stop action stays visible during monitoring and text identifies urgent priority.

Camera and microphone sessions are explicit and offline. Guide and Sound pause on leaving the activity. The accessible Control foreground service can continue outside the app until the user stops it. Route GPS uses precise foreground location only by explicit selection. Other sensor tools open while stationary. The optional inline voice challenge during Guide does not need to pause its camera. System permissions and accessibility settings are controlled by Android.

## Verification and known limitations

- Android 0.8.4 passed **227 JVM tests** across 57 classes and **22 Android integration tests** with no skips on the final ARM64 APK. APK signing and network permission checks passed. Lint found zero errors and 104 warnings. The Android 14 emulator was in airplane mode. A virtual camera frame took 898 ms to process. Neither 500 ms warning latency nor 10 FPS on a mid-range physical phone has been demonstrated.
- Android checks exercised all 14 additional tool destinations, local file imports, selected story playback, camera processing, a test autofill provider and simulated sound alerts. The translated emulator cannot run the ARM Vosk decoder. The new Android spoken setup and command loop still need a native phone check.
- **73 web tests** passed. Isolated Chrome sessions exercised all 13 tools with simulated inputs. A disconnected browser reloaded the cached app, opened Signed media, analyzed the test microphone, recognized a synthetic “open settings” command and processed a camera stream. After Stop and reload, the camera stayed off. A sign trial found both hands but placed “hello” second. The assistant withheld an automatic match.
- No accuracy guarantee. Real room acoustics, phone vibration, representative signers and accents, physical hazards, accessibility service actions, battery drain, TalkBack usability and a real handset install need field testing. Permissions, file pickers, external app approvals and some specialized controls require touch, a switch or accessibility support. No live payments, calls, client or hospital submissions were tested.


- Version 0.8.3 passed **218 JVM tests across 53 classes** and **17 Android integration tests** on the final ARM64 APK in airplane mode, with no skips. Android checks included the camera, recorded siren and horn alerts, form review, the provider autofill test, signed lesson playback and the speech compatibility guard. One virtual camera frame took **835 ms** to process on the translating emulator. The 500 ms warning target and 10 FPS target remain unverified on a physical phone. Android lint reported zero errors and 103 warnings, including 92 text localization warnings.
- In the 0.8.3 Android 14 emulator checks, the app opened all 14 entries in **More assistance tools**. Separate interactive checks read two lines of a synthetic classroom note, opened Braille by typed command, and reported scene observations and a missing face from a virtual camera. At 200% font size on a 320 × 640 display, the main tools remained reachable and **Stop** remained visible during monitoring.
- The emulator's ARM64 translation layer crashed while initializing Vosk. Version 0.8.3 detects that combination and disables the incompatible decoder there. System recognition, if installed, and typed requests remain available. A separate native x86-64 test build decoded synthetic English speech for “start guide”, “listen for sounds” and “start hands free control”, routed all three correctly and rejected silence. This did not exercise a real phone microphone or speaker verification.

- Version 0.8.2 passed **212 JVM tests across 53 classes** and **12 Android integration tests** on the final ARM64 APK in airplane mode. The Android 14 emulator processed a virtual camera frame, classified recorded siren and horn samples, opened Android accessibility and permission settings, and played a signed story. In a separate manual check, starting Sound and tapping **Test feedback** displayed the expected messages. Lint reported zero errors and 97 warnings. Physical haptics, real head gestures and actual obstacle distances on the Vivo remain unverified.

- Version 0.8.1 passed **211 JVM tests across 52 classes and 12 Android integration tests**. The Android 14 emulator had airplane mode enabled and Wi-Fi off. Lint reported zero errors and 96 warnings. Both APKs contained all 64 pinned assets with matching checksums.
- The Guide camera test started monitoring from the main screen, observed a detector-processed camera frame and stopped through the Stop button. That camera-only frame reported 880 ms on the ARM64-translating emulator. This is one in-app processing measurement. End-to-end warning latency, sustained frame rate, actual drop detection and the tracked floor checks still require a physical depth-capable phone. Seven new JVM tests exercised simulated mixed-depth observations, drop confirmation, stale frames and competing hazards.
- New Android tests read a generated hospital kiosk sign with Tesseract and located “Patient registration” at middle right, opened the form, exercised draft editing and local export, and checked a revised payment practice amount. A separate test armed a synthetic contact handoff, selected Guide Agent’s suggestion through Android’s autofill UI and checked all three values in a separate practice app. Real speaker verification and provider acceptance still need field tests.
- The Android checks exercised Curbcut inference on eight reference windows, corroboration across isolated stores, advance hazard warnings, closure handling, classroom sign playback, the map screen, scene database migration/indexing/deletion, and switching between language and vision inference. On the Bengaluru map, 300 directed reachability comparisons agreed with an independent flood fill. Another 300 ran on synthetic geometry. These tests use model inputs and map data. Wheelchair trips and phone sensor timing require separate field trials.
- An Android 14 emulator in airplane mode with Wi-Fi off installed version 0.6.0 over 0.5.0. It retained the vision profile and previous 75% sensitivity setting. The ARM64 package ran through the emulator's ARM64 translation layer. The camera-only Guide loaded EfficientDet and the LiteRT depth runtime, continued detector processing during a slow depth warm-up, and the depth model eventually returned a usable finite prediction. The translated detector displayed processing above 500 ms and the slow depth result missed the frame deadline. MediaPipe's remote backend was unregistered, the merged packages contained no Android network permission, and the final test started no diagnostic upload job. This emulator uses ARM64 translation; physical phone performance remains unmeasured.
- An OSM-format fictional map containing two nodes and a 1.8 m wide path imported successfully. The wheelchair profile planned its 55.6 m segment, started foreground GPS with camera Guide, and displayed the mapped segment from injected emulator coordinates. The alert-to-Braille shortcut opened 94 cells and released the live route and camera session. Real GNSS and physical terrain tests remain pending.
- The Android PaddleOCR reader decoded a synthetic three-line English image as `GUIDE AGENT TEST`, `Room 12`, `Open door`. The desktop ONNX Runtime smoke check ran all five model graphs on English, Hindi, Tamil and Telugu samples. Some longer Telugu text contained errors despite high model confidence. The emulator story player advanced the highlighted caption and played the bundled reference clips in airplane mode.
- The reference-sign diagnostics verified the derived template bundle and all 30 source examples. The matcher returned the 30 own-template labels. In a 16-recording 8 fps resampling check it matched 14 and declined two; with each reference label withheld it declined all 30 examples. A held-out alternate-clinic-recording check matched one of five and declined four. These controlled checks used the included recordings. Independent signers and unseen real camera gestures require evaluation.

- Each core mode and the new features require physical-device testing for sensor performance, sustained power/thermal behavior, vibration feel, TalkBack coverage, real-user accessibility, and the 10+ FPS / 500 ms Guide targets. No measured field accuracy or latency is claimed.
- ARCore depth depends on supported hardware, tracking and usable lighting/surface texture. Monocular depth without scale calibration supplies relative predictions only. Floors, narrow obstacles, steps, overhead objects and drop-offs can be missed. The phone has a limited field of view and requires a suitable mount. Stopping Guide releases the camera and GPS and requests depth-inference cancellation; the translated native invocation took additional time to finish. Dedicated door, lift and crosswalk identification, reliable crossing guidance, crowded Indian-street training and safety validation remain open.
- The Android YAMNet pipeline detected both supplied CC0 WAV files at the default sensitivity. The test displayed “Siren nearby” and “Vehicle horn nearby” through the app's large alert view and verified distinct vibration patterns. These tests use recorded PCM. Phone microphone playback, physical haptic feel, one hour of Indian street audio, competing traffic, and false alerts per hour still need measurement.
- The assistant uses a limited local command vocabulary with English semantic suggestions and basic Hindi support. Additional interaction languages, verified accented voice recognition and installation of compatible offline TTS voices need work. Neural OCR covers the listed writing systems and may misread handwriting, curved or rotated lines and complex layouts. Model confidence is indicative only.
- Scene memory stores model observations and user-confirmed notes. It cannot guarantee the presence or absence of an item that the camera missed. Known-person matching and visible facial cues need consent, demographic testing, and real-world false-match assessment.
- The INCLUDE sign reference set supports isolated labels, its vocabulary is finite, and camera matching is experimental. Clinic phrases can be taught locally. Sentence-level sign translation, facial grammar, a lifelike 3D signing avatar, arbitrary live social-media overlays and broad sign-language coverage require more data and development. An independent set of fluent ISL signers should validate new signs and recognition.
- The Bengaluru map covers a small area and lacks many width and slope measurements. GPS can be inaccurate indoors or at junctions. Shared observations use trusted local files, expire, and require the same map revision. A contributor identifier does not prove a unique human or an accurate observation. Reports can be wrong. Two physical phones, mounted wheelchair surface recordings and real GPS walking and rolling tests are still needed.
- Curbcut predicts smooth, rough or bump on upstream training data. Mounted wheelchair accuracy, kerb/closure inference from motion, a 100-phrase signer-approved clip bank, and handwriting error on a representative 100-line dataset remain unmeasured or unbuilt. The app does not steer or brake a wheelchair. The research alternatives Gemma 3n and IndicConformer have no verified deployment in this version.
- Basic tactile Braille requires an actual vibrator and deliberate use. Contracted Braille, wider Bharati language coverage and refreshable display integration are future work. Deafblind user studies are outstanding.
- Voice enrollment, speaker/liveness performance, successful real-user challenges, third-party app interoperability and payment security require physical and security testing. Protected actions use a finite command list. Android, external app and payment authentication remain in place. Calls, messages and payments require an external app and available connectivity.
- Registration handoff requires a compatible native Android form with a unique full-name field and recognized autofill hints. Browser forms, embedded web pages, credentials, payment fields and submission are outside its scope. Live hospital and client systems, physical kiosk screens, bank transactions and an end-to-end spoken interview with a real user remain untested. The interview currently asks questions in English. The spoken interview needs a local TTS voice and compatible offline speech input.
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
app/src/androidTest/    offline model, storage, map and UI integration tests
docs/                   checkpoints, decisions, third-party provenance and demo script
scripts/                build and reference-template extraction
```

The original research repositories and additional model/data sources were examined through local checkouts or pinned publisher releases. Reused components, exact references, licensing, model checksums and redistribution decisions are listed in [docs/third_party.md](docs/third_party.md), with required notices packaged in the APK.


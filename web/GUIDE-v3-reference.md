# Guide — web app

One assistant for blind, deaf, deafblind and mobility-impaired users, rebuilt as an offline-first web app (PWA) from the Android project in this repository and the build document *One AI Agent for Visual, Hearing and Mobility Impairment*.

It runs in a phone browser, installs to the home screen, and keeps working in airplane mode once its models are downloaded. All recognition runs on the device; nothing is uploaded.

## Run it

Requirements: Node 20+.

```bash
cd web
npm install
npm run dev        # http://localhost:5173 (camera works on localhost)
npm test           # 45 unit tests
npm run build      # production build in dist/
npm run preview    # serve dist/ at http://localhost:4173
npm run phone      # build + serve over HTTPS on your Wi-Fi (https://<your-PC-IP>:4443)
```

Phones only allow the camera and microphone on secure (HTTPS) pages. `npm run phone` uses a self-signed certificate: open the address on the phone and accept the warning once. For a permanent link, deploy `dist/` to any static HTTPS host (GitHub Pages, Netlify, Cloudflare Pages). Every path is relative, so it works from a sub-folder.

`npm run assets` (run automatically by `dev` and `build`) copies the models, sign videos, map and lesson from `../app/src/main/assets` and the WebAssembly runtimes from `node_modules` into `public/`.

### Android APK

The same app is packaged as an Android app with Capacitor (`android/`). The web app and every model are bundled inside, so it works offline from the first launch. Speech and voice input use Android's own text-to-speech and speech recogniser.

```bash
# needs JDK 17 (JAVA_HOME) and the Android SDK (ANDROID_HOME or android/local.properties)
npm run apk
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

Latest build: `release/Guide-v3.apk` (version 3.0, debug-signed, about 64 MB, Android 5.1+; a recent Android System WebView is needed for the on-device models).

### Offline

The app shell (about 1.2 MB) is cached on the first visit. Each model is cached the first time a tool uses it. **Settings → Offline use → Download for offline use** fetches everything at once (about 67 MB), after which every tool works in airplane mode.

### Added in v3

| Feature | How |
| --- | --- |
| **Intelligent vision layer** | A short-term world memory. Each detection is placed at a world direction using the phone's yaw (orientation sensors), tracked with distance and closing speed, and remembered for a few seconds after it leaves the view while its position is predicted forward. Priority goes to the highest risk in the world, in view or not, so a car closing at speed stays the top warning ("STOP, car approaching on your right") after the head turns to a plant. During fast turns, new ordinary objects are not announced. "What's around me" includes remembered objects; a small radar shows them. |
| **Scan & pay by voice** | Reads a UPI QR code (BarcodeDetector or jsQR), says the payee and amount, asks "Are you ready to pay ₹280?", and on a spoken "yes" opens the UPI app with the details filled in (native Capacitor plugin returns the app's result, which is spoken). Large amounts are confirmed twice; practice mode by default. The UPI PIN is always typed by the user in the UPI app; Guide never sees, stores or enters it. |
| **How to use** | In-app guide of voice + vision workflows (say "how to use"); every section can be read aloud. |

### Added in 1.1

| Feature | How |
| --- | --- |
| **Voice control** (on by default for blind users) | Continuous listening; every screen has its own spoken commands and announces itself; "help" lists them; Guide ignores its own speech. Setup itself can be done by voice. |
| **Guide steering by direction of travel** | Pure-pursuit target point 8 m ahead on the route (k = 2 sin α / Ld) from compass or GPS heading; "bear left / turn right / on course" plus a Soundscape-style beacon; distinct left/right vibrations. "Clearer on your left" hint when the hazard is ahead. Routes → "Walk it with Guide". |
| **Face memory** | Consent-based enrolment of known people; Intel face-reidentification-0095 (256-d) via LiteRT.js on MediaPipe-aligned faces; "Who is this?" and optional quiet announcements; only numbers stored. |
| **3D sign avatar** | Replays real ISL signers' hand/body landmarks (INCLUDE templates) as a rotatable 3D figure. Used in Talk → Text→Sign (type or speak), live captions, Signed media overlay and the dictionary. |
| **Automated kiosk workflows** | Hospital check-in, kiosk payment, ticket machine: rescans every 3 s, says which button and where, reads the amount, advances when the screen changes. |
| **Classroom** | Teacher captions with avatar signs, priority alert when your name is called, board read aloud, class notes saved and shared. |
| **Shake for help** | Three firm shakes open Help (SOS). |

## Design

- One column, one main action per screen, large touch targets (at least 48 px), secondary options folded under "More" sections.
- The **Stop** button is always at the bottom centre. It stops every camera, microphone, sound and vibration.
- **Help** is always one tap away and calls or messages the trusted contact, with the user's location.
- Danger alerts take over the screen with a red **STOP**. Warnings show as a caption banner. Light and dark themes, large text, English and Hindi.
- Screen-reader friendly: real buttons and labels, live regions for alerts, and focus moves to each new screen's title.

## What maps to the build document

| PDF section | In the web app | How |
| --- | --- | --- |
| 1. Router | Ask sheet (voice or typed), home "For you" suggestions | Keyword router, English + Hindi (`core/router.ts`) |
| 1. Profile | First-run setup, Settings | Needs, outputs, language, sensitivity, mobility aid, width, camera height, gestures, trusted contact |
| 1. Feedback engine | Every alert | Single highest-priority event wins; danger interrupts, information waits, unchanged events are not repeated. Outputs: speech, vibration patterns, captions, directional tones, Braille vibration (`core/feedback.ts`) |
| 1. Safety layer / 2.1 shield | Full-screen STOP | Collision range or time-to-collision under 2 s overrides all other output |
| 2.1 / V1 Guide dog brain | **Guide** | EfficientDet-Lite0 (MediaPipe). Distance from ground contact (camera height + tilt sensor) and typical object size. Bearing = atan2(x − cx, f). Swept-width in-path test. Kalman range-rate tracker gives TTC. Risk = class weight × in-path / distance (+1/TTC). Woodworth ITD directional beacon that speeds up as distance falls. Distance calibration. Pre-warns about shared hazard pins via GPS. Reports a kerb, step or obstacle to the shared map |
| 2.2 / V2 Scene description | **Describe** | Objects with clock direction and distance ("chair, 2 o'clock, 1.5 metres"), counts, trusted-contact fallback |
| 2.3 / V3 Reading | **Read** | Tesseract (English, Hindi). Printed first, handwriting marked beta, per-word confidence colours, tap-to-correct (typed or voice) remembered for later reads, line stepping, CER calculator, send to Braille |
| 2.4 / V4 Scene memory | **Remember** | Text summaries and embeddings only (no images), cosine × time-decay ranking, "where did I leave my keys?", delete all |
| 2.5 / V5 Social cues | **Faces** | Consent screen; face blendshapes → smile, surprise, frown, talking; quiet tone or vibration; nothing stored |
| 2.6 / V6 Kiosk and payments | **Kiosk & pay** | OCR of the kiosk screen, fuzzy match of the spoken label, "is at the middle right of the screen". UPI review with spoken read-back, practice mode by default, real mode hands off to the UPI app via `upi://pay` |
| 3.1 / H1 Two-way communication | **Talk** | Live captions (English or Hindi) with ISL clips for known words. Typed reply spoken aloud. 35-phrase clinic board. Isolated ISL sign recognition: hand + pose landmarks, ISLKit normalisation, DTW against the 30 bundled INCLUDE recordings plus user-taught phrases (2–3 examples), reject rule "Not sure, please repeat" |
| 3.2 / H2 Sound alerts and wake word | **Sound alerts** | YAMNet on the microphone. Siren, horn, shout, alarm, doorbell, knock, baby, water. Road mode with strict thresholds and a wind check, two-window confirmation. Distinct vibration per sound, large flashing alert. Custom-sound trainer (3 examples). Name alert (exact-word match, so near-rhymes do not trigger). False-alarms-per-hour counter |
| 3.3 / H3 Sign overlay on media | **Signed media** | Captioned lesson video; when a caption word is in the ISL vocabulary, the signer's clip plays picture-in-picture. Sign dictionary. Load your own video + .vtt/.srt |
| 4.1 / M1 Hands-free control | **Hands-free** | Face Landmarker blendshapes, gesture size + hold time with hysteresis, head pointer with One Euro filter, dwell select. Gestures run agent actions (select, back, home, scroll, SOS, open Guide or Sound). Continuous voice commands. Keeps running across screens |
| 4.2 / M2 Routing and shared hazard map | **Routes & hazards** | Offline OSM map (Cubbon Park, Bengaluru) or imported OSM/GeoJSON. A* with c(e) = L(1 + w_s·max(0, grade − g_max)² + w_r·roughness), ∞ for steps or raised kerbs per aid. Turn-by-turn, read aloud, GPS follow with callouts. Hazard pins merge within 12 m; confidence = (1 − e^(−n/k))·e^(−age/τ); 2 confirmations to trust; share/import as JSON (coarse location only); heatmap. Wheelchair surface sensing runs the Curbcut ONNX model on 50 Hz accelerometer + gyroscope windows. 300-trip routing self-test |
| 5 / 9.5 Braille | **Braille** | English uncontracted and Hindi Bharati Braille. Six-zone touch reader (V-Braille idea). Dot-by-dot vibration. Braille vibration of alerts for deafblind users |

## Verified

- `npm test`: 64 tests pass, including:
  - feedback priority and no-repeat;
  - STOP inside the stop range and for a closing obstacle;
  - ground-plane and known-size distance;
  - TTC tracker;
  - Braille (English and Hindi);
  - router (English and Hindi);
  - memory search;
  - kiosk label matching and UPI parsing;
  - sound thresholds and the wind check;
  - hazard-pin merge and fade.
- Routing on the bundled Bengaluru map: 300 of 300 random trips agree with an independent flood fill, for both the walking and the manual-wheelchair profile. Wheelchair routes never use steps or raised kerbs. A confirmed "blocked" pin removes an edge; a single report only raises its cost.
- ISL templates: all 30 bundled recordings decode and each is recognised as its own label. With its label withheld, a recording is declined rather than mislabelled.
- Curbcut ONNX model runs on features from the TypeScript port (calm window 95% smooth; single jolt 71% bump).
- In a headless browser with a real signer video as the camera:
  - Guide detected the person and said "Person, ahead, about 2.5 metres".
  - Live sign recognition said "hello" in 2 of 4 attempts and declined the other 2. There were no wrong answers; the misses came from the looping test video cutting the sign.
- All 15 screens load without console errors.

## Not done, or limited (be honest in a pitch)

- **Not tested with users.** Test with a blind user, a deaf signer and a wheelchair user before making any claim.
- **Camera-only depth.** No ARCore depth or Depth Anything in the browser, so Guide cannot detect kerbs, drop-offs, glass or unknown objects. Distances are estimates that depend on calibration and tilt. Kerbs and steps come only from the shared hazard map. Always use a cane or guide dog.
- **Speech recognition** (Ask, captions, name alert, voice commands) uses the browser's recogniser, which may need a connection. Typing and touch always work offline. Text-to-speech uses the phone's installed voices.
- Not included: IndicConformer ASR, Indic TTS, Gemma 3n scene description and TrOCR handwriting. They are too large for a web page. Description is detector-based and handwriting uses Tesseract (beta).
- **Hands-free control** can only press buttons inside Guide. Controlling the whole phone needs Android Switch Access or Camera Switches.
- **Sign recognition** covers isolated signs only: 25 INCLUDE labels plus taught phrases. Accuracy with independent signers is not measured.
- **Payments** have not had a security review. Practice mode is the default; never demo with real money.
- **Hazard sharing** is phone-to-phone by file. There is no server.

## Structure

```
web/
  src/core/       profile, feedback engine, router, speech, camera, models, OCR, sensors, i18n, spatial audio
  src/modules/    guide, scene (describe + memory), read, social, kiosk, sound, sign (talk), media, control, routes, braille
  src/ui/         shell (alerts, STOP shield, bottom bar, Ask/Help sheets, head pointer), home, onboarding, settings, kit
  tests/          vitest suites (logic, real map, real sign templates, Curbcut model)
  scripts/        copy-assets.mjs, offline-list.mjs
```

Ported from the Kotlin app: GuideRisk, ClosingObstacleTracker, SoundAlerts, SignTemplates / ReferenceSignTemplates (ISLKit, MIT), SurfaceFeatures (Curbcut, MIT), HindiBraille and the feedback engine. Licences for the models and data are in `public/licenses/` after `npm run assets`. Map data © OpenStreetMap contributors (ODbL).

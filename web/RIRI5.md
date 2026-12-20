# Riri 5.3 for Android

The Live flavor builds Riri 5.3. Version code 53 uses application ID `org.guideagent.web.riri53`. It installs alongside Riri 5, 5.1 and 5.2 with separate app data, permissions, optional model import and local memories. The Contest build stays separate.

## Describe my screen

1. Choose **Home → Describe my screen**, or say “describe reels” with voice control active. Choose English or Hindi in Settings and install a matching offline Android speech voice. No Gemma import is needed.
2. Select **Describe Instagram**, **Describe YouTube** or **Describe VLC** on Android 10 or later. Grant notification and audio permissions, then select that same player in Android’s screen-sharing prompt. Open a public clip. Only eligible installed players appear. Stop other sharing sessions before starting.
3. Riri waits for a break in speech. For example, a steady sequence showing a runner can produce “Someone is running” or “दौड़ रहा है।” Frequent dialogue causes shorter cues. Overlapping speech or loud music can delay, interrupt or suppress an automatic description.
4. The expanded Riri notification shows the current scene and captions when available. **Describe now** asks for a fresh observation and can speak over dialogue. It cannot speak if speech is disabled or there is no stable observation. **Stop sharing**, Android’s stop control or **Stop all** ends the session. Sharing also ends on lock or after five minutes.

**Visual only** can describe a silent clip or another shared display. It never taps playback audio. It can speak over dialogue. Avoid private apps, sign-in and payment screens. Android may return a blank picture or silence for protected content. See the [screen-sharing](https://developer.android.com/media/grow/media-projection) and [playback capture](https://developer.android.com/media/platform/av-capture) documentation.

### What the phone uses

- The [Android MediaPipe sample](https://github.com/google-ai-edge/mediapipe-samples/tree/main/examples/pose_landmarker/android) is a reference for pose landmarks. Riri uses the packaged EfficientDet Lite0 object detector and Pose Landmarker Lite on a worker. A short sequence of landmark and box measurements estimates running, walking, a raised hand or sideways movement. A cropped figure, multiple people, camera motion and fast edits can defeat these heuristics. The model does not interpret a full plot or identify people.
- The playback input is restricted to the chosen app UID and Android media usage. It can include all eligible playback from that player. Voice control switches off when starting. Screen description never switches to the room microphone. Two people talking in the video can both appear in captions.
- The pause detector uses local audio energy and a short speech hold. Riri waits for eligible playback before automatic speech. It drops stale descriptions and attempts to stop when a new line starts. No live system can predict exactly when the next speaker will begin.
- Offline captions use the bundled [Vosk Android recognizer](https://github.com/alphacep/vosk-api) in the selected language. Turn them off to save resources. Enabling [Deepgram live captions](../backend/TRANSCRIPTION.md) instead sends the chosen player's permitted audio to the configured relay and Deepgram. It requires a private relay code and a server-side provider key. Frames stay local. Captions never execute commands. Riri does not save the screen, audio or transcript.

### Device checks before relying on this feature

Try a permitted local video in VLC first. Compare a clear walking shot with a running shot and a stationary subject. Listen for late descriptions after edits. Verify interruption when someone speaks, a denied permission, a blocked source, the lock screen and Stop sharing. Repeat with an installed Hindi voice. Test Deepgram separately with a configured relay. The automated tests use synthetic motion, recorded speech samples and a simulated Android bridge.

## Follow the supplied walkthrough

Choose **Feature walkthrough** on Home or in Help. The 86 steps are organised into 12 chapters. Search by a phrase or video timestamp such as 01:18. Play narration uses the supplied recording. The microphone must be off for playback. The caption and instructions remain available without audio.

For an exercise with a practice image, press **Try sample** and then start the tool. These inputs are drawn locally and evaluated by the same recognition functions used for a camera. The microphone still requires permission if you choose voice input. The sample camera, personal item templates, memories and calibration are isolated from ordinary camera work. Leave practice before using the real camera. **Use my own input** opens the tool for your own material.

Other steps open ordinary tools, including settings and saved notes. Changes you choose to save there can persist. The school map is labelled practice and cannot be used for live navigation. The sample QR review accepts a local practice code and has no bank handoff. Stop all ends the session.

## Trying the update

1. From Home, open Ask and enter “read text”. A single camera session opens, waits for a steady page and reads it. Use “quiet walking” for alerts only. Say “stop camera” to end camera guidance or press Stop all to end the whole task.
2. In Device check, select Test alert logic. The nine replays cover distant people, turns, a closing person, immediate danger, tilt, range jitter, disappearance and return, and missed detections without heading data. The replay uses synthetic frames. Real camera recognition and mobility safety need independent testing.
3. Scan & pay offers Practice checkout for a zero-money demonstration. For UPI, stop moving before selecting Scan UPI QR. This dedicated scanner runs without walking guidance. It releases the camera before showing a review. Check the unverified QR label, address and amount. Use “amount two hundred” if the price is empty. “Review payment” asks Android to open a trusted UPI app. Complete approval and check the result in that app. Riri does not request or store a PIN. For an order-specific or signed code use the payment app directly.
4. To enable optional local reasoning, select Gemma setup on Home and Import Gemma file. This separate installation needs its own verified model copy. The planner can also suggest built-in routines without Gemma.

## Walking alerts

See and Walk share the same decision logic. The range calculation checks apparent size against the floor estimate. Turning, clipping, frozen frames and ambiguous matches affect whether the tracker may infer closing motion. A weak detection near the threshold needs another distinct frame. Very close detections and confirmed approaches bypass that check. The release margin and brief direction filter reduce repeated announcements while an obstacle remains present. Disappearance and re-entry can trigger a fresh alert. A stalled video session stops and reports the interruption. No silence or estimate should be interpreted as clearance.

## Build on Windows

Keep `web` and `app/src/main/assets` as siblings under the project root. Use JDK 21, a recent Node.js with npm, the Android SDK with platform 34 and build tools 35.0.0, and the included Gradle wrapper. Set JAVA_HOME and ANDROID_HOME to those local installations. Dependency installation and the first Gradle build require network access or warm caches.

From `web`, run

```powershell
npm.cmd ci
npm.cmd run assets
npm.cmd test
npm.cmd run apk:riri5
```

The debug-signed APK is under `android/app/build/outputs/apk/live/debug/app-live-debug.apk`. The project uses the same local web bundle in both flavors. The Android source sets determine whether Live plugins such as RiriReason and bank handoff are available. The npm task called `apk` still builds the contest flavor.

After building, run the following with Python Playwright, Chrome and OpenCV installed. They simulate native calls, camera inputs and interruptions.

```powershell
python -B scripts/check-five-browser.py
python -B scripts/check-tour52.py
python -B scripts/check-directory52.py
python -B scripts/check-reels53.py
python -B scripts/check-phone52.py
python -B scripts/check-access52.py
python -B scripts/check-see-browser.py
python -B scripts/check-interrupt51.py
python -B scripts/check-pay51.py
python -B scripts/check-payment-browser.py
python -B scripts/check-qr51.py
```

See `tests/riri51-stop.test.ts`, `tests/riri51-motion.test.ts` and the alert replay in Device check for synthetic camera cases.

## Processing and control

- `src/modules/guide/walkVision.ts` combines estimates, turn detection, tracking, travel alignment and short-lived observations. `attention.ts` stabilizes ordinary cues while keeping urgent changes immediate. `src/core/feedback.ts` selects the event presented through the chosen outputs.
- `src/modules/see/See.tsx` handles the live session, print, voice, personal items, optional sightings and checkout review. Foreground tools release resources on Stop. A voice command or a microphone-based road alert can own the input at a time.
- `src/core/context5.ts` holds short-lived labels. `src/modules/companion` builds the local prompt, checks destinations against the catalogue and requires the user to start and advance the plan. The camera loop does not wait for text generation.
- The Android files in `android/app/src/live/java/org/guideagent/web/RiriReason*` import one approved binary, verify size and SHA-256, and run LiteRT-LM 0.19.1 in a separate process. Gemma receives a text request and optional short labels. It never receives a payment credential or drives a sensor directly.
- Import the [pinned E4B LiteRT-LM file](https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/tree/f254b5ba6e36f7d89cc7892e268e9877bc20f0a0) separately in Plan with Riri. Keep the exact hash in both RiriReasonModel.java and session.ts. Changing a model revision requires new runtime and quality tests.
- Before any release beyond evaluation, test with users in controlled settings. Verify accessibility with TalkBack, speech model availability, haptics, sensor accuracy, cold start, thermal behavior, memory pressure and ordinary cancellation. Use practice checkout for demonstrations.

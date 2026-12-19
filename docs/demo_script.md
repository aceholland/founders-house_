# Guide Agent live demo

## Before going offline

1. Use an Android 8.0+ phone with front/rear camera, microphone and vibrator. For Guide mode, verify its model is listed as Depth API supported on the [ARCore device list](https://developers.google.com/ar/devices). Install or update Google Play Services for AR while online.
2. Install an offline English (India or US) TTS voice, and optionally an offline Hindi voice in Android's text-to-speech settings. Verify that the system voice plays while offline.
3. Build the APK using the README. Transfer it over USB or install with `adb install -r app/build/outputs/apk/debug/app-debug.apk`; if sideloading, Android may require user approval.
4. Prepare a safe, stationary indoor demonstration space, a sighted spotter, a cane, a chair and an object of known distance. Use the provided CC0 [siren](demo_audio/siren.wav) and [horn](demo_audio/horn.wav) files on a separate speaker or phone. Prepare local examples of a smoke alarm, doorbell and knock as well. Play audio at comfortable levels.
5. In Android Settings, enable Guide Agent hands-free control under Accessibility. On Android versions that restrict sideloaded accessibility services, use the app-info Restricted settings option if needed. Read the service description before enabling.

## Airplane-mode acceptance steps

1. Turn on airplane mode. Verify mobile data and Wi-Fi are off. Leave USB connected if using ADB for installation or timing evidence.
2. Install the APK if not already installed and open Guide Agent. Read the first-run information with TalkBack or by touch, then choose **I understand — continue**.
3. Confirm the app opens the Mode and Settings screen. Confirm large buttons are reachable by TalkBack, labels are meaningful, controls announce values, and settings persist if you reopen the activity.
4. Keep all three feedback channels enabled. Select English (India) to start.

### Guide mode

1. Select **Guide — obstacles and distance**, grant camera permission, and hold the device upright approximately one metre above the floor, facing the clear test area.
2. Move the phone gently while standing in place until ARCore reports Guide active. Use a bright, textured indoor floor and keep a spotter nearby.
3. Place a chair about two metres to the left or ahead, then bring it to approximately one metre. Listen for a short label, direction and distance; watch the on-screen message. Check that the vibration pulse spacing becomes shorter. Hold the obstacle still and check that the same band stays quiet.
4. In a stationary test, bring a soft object close to the central camera view (approximately 0.8 metres or nearer). Verify the STOP text and distinctive long-pulse vibration. Do not approach an actual cliff or staircase. Possible drop-off detection is experimental and may be evaluated using a safely supervised low platform with the camera held over the floor, never with a participant stepping toward a drop.
5. Record the reported processed FPS and processing milliseconds. To measure full alert latency, use an external camera or two synchronized timestamps to identify the first frame with a visible obstacle and the first alert; repeat at several distances and log observed values. The targets are 10+ processed FPS and an obstacle alert within 500 ms from a usable tracked frame. Record any misses, jitter or warm-up delays.
6. Select **Stop active mode**. Confirm Guide status pauses and the rear-camera privacy indicator disappears.

### Sound mode

1. Disable speech if preferred and keep large text and vibration on. Select **Sound — environmental alerts** and grant microphone permission.
2. Play the saved siren from a separate speaker for about 3–5 seconds. Verify “Siren nearby” and its long-short-long pattern.
3. Leave silence for three seconds, then play the saved horn for 3–5 seconds. Verify “Vehicle horn nearby” and the short-long pattern.
4. Repeat for alarm (three medium pulses), doorbell (long-short), and knocking (three short pulses). Note misses or unexpected labels. Move sensitivity only if needed and record the value.
5. Play wind noise as a negative-control example, and verify whether the stricter road-sound thresholds suppress it. Record false alerts if any.
6. Stop the mode. Confirm microphone access ends.

### Hands-free Control mode

1. If the service was not enabled, select **Enable hands-free accessibility service**, enable it manually in Android settings, then return to Guide Agent.
2. In Settings, set **Smile action** to Click pointer and **Head-turn action** to Back (defaults). Set gesture size to 45% and hold time to 500 ms.
3. Select **Control — head and face gestures** and grant camera permission. Hold a neutral face for calibration. Verify the visible head cursor and the Stop control button.
4. Move your head gently to position the pointer on a harmless UI target. Hold a smile for about half a second and release. Verify the pointer click.
5. Hold a head turn and release. Verify Back. Remap head turn to Home and repeat on a harmless screen. Verify the two distinct actions and that holding a gesture does not repeatedly fire.
6. Select the floating **Stop control** button or the foreground notification's Stop action. Confirm the pointer and camera privacy indicator disappear.
7. Reopen Guide Agent in airplane mode and select a different mode. Confirm no other module retains the camera or microphone.

## Record evidence

Use a dated demo log with device model, Android version, ARCore version, offline voice, sensitivity, lighting, measured guide cadence/latency, each sound outcome, both gesture actions, and any misses or false alerts. Record only test results. Guide Agent itself does not record camera or microphone media.

The build verifies unit tests and packaging. Each physical-device acceptance criterion must be observed before being described as passed.


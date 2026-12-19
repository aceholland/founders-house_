# Guide Agent

Guide Agent is an experimental offline Android assistance app for blind, deaf and motor-impaired users. It combines three trained-model modules through a shared, quiet-by-default feedback engine. It is designed to complement a cane or guide dog.

## Build and install

Requirements: JDK 17, Android SDK Platform 35, Android Build Tools 35 and an Android phone running Android 8.0 (API 26) or later.

On this Windows development machine, the JDK, SDK, Gradle distribution and build cache are installed in `D:\GuideAgent-toolchain`. The ignored `.toolchain-path` file tells `scripts/build.ps1` where to find them.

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

Build-time dependencies require connectivity on the first build. All three model binaries are already in `app/src/main/assets`. The build checks their SHA-256 digests. There is no model download at runtime. The merged APK does not request Android's INTERNET permission.

For Guide mode, prepare a phone on the [ARCore-supported device list](https://developers.google.com/ar/devices) with Depth API support and a current Google Play Services for AR installation. Install your preferred offline English or Hindi Android text-to-speech voice before enabling airplane mode. Sound and Control modes can work on devices without ARCore depth. For Control, enable Guide Agent in Android Accessibility settings, grant camera permission, return to the app and select Control. The on-screen stop button and foreground notification allow you to stop camera use.

The exact demo sequence is in [docs/demo_script.md](docs/demo_script.md).

## Demo modules

| Mode | On-device implementation |
| --- | --- |
| Guide | EfficientDet Lite0 INT8 detector plus ARCore metric depth, generic depth obstacles, directional and distance bands, and an urgent STOP shield for near collisions or possible drop-offs. |
| Sound | YAMNet, overlapping 0.975-second microphone windows, temporal confirmation, bounded adjustable thresholds and distinct vibration patterns. |
| Control | MediaPipe Face Landmarker with 52 blendshapes, forehead-point head pointer, neutral calibration, gesture hold/release gates and accessibility actions for click, back, home and scroll. |
| Settings | Mode router, independent speech/vibration/text channels, English and basic Hindi alert phrases, sensitivity, gesture size and hold time, configurable smile and head-turn actions. |

All camera and microphone buffers are temporary in-memory sensor data. Guide and Sound pause when the app leaves the foreground. Control uses a foreground accessibility service and an explicit stop action so it can operate outside Guide Agent. The rear camera runs in Guide mode and the front camera runs in Control mode. Modes are mutually exclusive.

The guide uses Google Play Services for AR, which is provided by Google and governed by the [Google Privacy Policy](https://policies.google.com/privacy). Guide Agent uses local Depth API only and does not enable Cloud Anchors or Geospatial APIs.

## Structure

```
app/src/main/java/org/guideagent/
  core/                 ModeRouter, Profile, FeedbackEngine, output adapters
  modules/guide/        ARCore camera/depth, detector, risk and shield
  modules/sound/        YAMNet microphone inference and alert gating
  modules/control/      Head camera, face tracker, gesture gates and accessibility
  ui/                   TalkBack-compatible native Mode and Settings screen
app/src/main/assets/    Pinned model files and attribution
app/src/test/           Unit tests
docs/                   Decisions, third-party provenance and demo script
upstream/               Local reference checkouts (ignored by Git)
```

The event and output interfaces are extension points for future modules and feedback channels. [Technical decisions](docs/decisions.md) and [third-party provenance](docs/third_party.md) document integration choices.

## Verification and limitations

- Android Lint passed with zero errors (six warnings for pinned dependency versions, target SDK and portrait orientation). The APK signature verifies.
- Build and 15 unit tests passed, covering priority preemption, top-risk selection, repeated event suppression, sound confirmation/expiry, guide risk and shield decisions, gesture hold/release and exclusive mode routing.
- The APK's minSdk is 26 and all three model binaries are included. The APK manifest was checked for the absence of INTERNET permission.
- Physical-device installation, actual sensor inference, TalkBack navigation, vibration confirmation, collision/drop-off performance, 10+ processed FPS and the 500 ms end-to-end guide target require the live device checks in the demo script. No measured accuracy or latency result is claimed.
- ARCore requires a supported depth device and installed services. Metric depth and floor tracking can fail on dark, reflective, low-texture, moving or stationary scenes. EfficientDet has a limited object vocabulary. Narrow hazards, poles, steps and drop-offs can be missed. The floor heuristic assumes an upright phone around waist height. Guide Agent is assistance and cannot validate a safe path.
- Sound thresholds are initial engineering values. Real traffic, wind, speaker playback, microphone differences and competing sounds can cause misses or false alerts. This demo is not an emergency alarm replacement.
- Control needs an enabled AccessibilityService and camera permission. Device policies, lighting, glasses, face position and portrait orientation can affect tracking. Facial gestures are personalized by threshold and hold time; no real-user validation has been performed.
- The interface is in English. Core hazard alerts support English voices and short Hindi phrases, with generic labels for unfamiliar objects. Speech needs a locally installed offline TTS voice and may be silent if unavailable.
- User research and safety validation with blind, deaf and mobility-impaired participants are outstanding. Scene memory, social cues, payments, sign translation, routing and Braille are outside this demo.


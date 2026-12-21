# Riri v3 · Contest prototype

Riri runs on React, Vite and Capacitor. This branch builds a separate Android app with the ID `org.guideagent.web.contest`. The reviewed Guide baseline is commit `e8b546f` on top of `2fb62a7`. The previous [Guide instructions](GUIDE-v3-reference.md) describe that historical build only. Model inputs come from the sibling app/src/main/assets directory.

## Rebuild and verify

Use Node 24, npm, JDK 17, the Android SDK and the checked-in Gradle wrapper. Set JAVA_HOME and ANDROID_HOME. Run from this web directory. The browser checks use Python, Playwright and Chrome.

~~~powershell
npm.cmd ci
npm.cmd test -- --no-cache
npm.cmd run build:contest
.\node_modules\.bin\cap.cmd sync android
node scripts/verify-contest.mjs android/app/src/main/assets/public
Push-Location android
try { .\gradlew.bat :app:assembleContestDebug } finally { Pop-Location }
python -B scripts/verify-contest-apk.py
node scripts/portable.mjs release
python -B scripts/check-prototype.py
python -B scripts/check-prototype.py release/Riri-Prototype.html
python -B scripts/check-payment-browser.py
python -B scripts/check-runtime-browser.py
~~~

The APK is android/app/build/outputs/apk/contest/debug/app-contest-debug.apk. The portable HTML bundles the same React screens into a local file. It omits the model and media packs. For a local development server run npm.cmd run assets followed by .\node_modules\.bin\vite.cmd --host 127.0.0.1. The presentation recording is optional and uses Python Playwright with its FFmpeg runtime plus the ffmpeg command. Run python -B scripts/record-demo.py release after building the portable file.

## Prototype boundaries

- Home opens without a setup or sensor requirement. Select My preferences or Settings to configure profiles. Speech services depend on the device and may use online recognition.
- All 13 Guide routes are reachable. Acceptance for blind, deaf, deafblind, motor-impaired and wheelchair users needs supervised trials. Field accuracy, battery life, speech language packs and TalkBack have not been verified on hardware.
- Use Plan my trip for the fictional Lotus Clinic scenario. Sample alerts are labelled. Location and camera tools require explicit activation. Use your own mobility aids. The emergency screen only prepares a draft.
- Checkout is a simulator. Use public/riri-sample.svg, review the called-out amount and choose a reply. The Android build excludes the Guide payment plugin and external sharing. There is no bank handoff or transfer. Do not point the prototype at private or authentication screens.
- Face recognition uses consenting, temporary enrolment. Some preferences, memories, local notes and learned examples persist in app storage. Use fictional data in demonstrations.
- Stop all clears the active session. To return to the initial home cards, select Settings and use Reset profile. Saved content has separate controls. For an entirely fresh browser demonstration use a new browser profile.

## Acceptance baseline

The first milestone covers a working outing. Use scripts/check-prototype.py for the complete flow, sound samples and delayed permissions. Use scripts/check-payment-browser.py for mock QR, speech and cancellation. scripts/check-runtime-browser.py covers private drafts, selected notes, lesson playback, Braille and interrupted camera access. None of these scripts sends money or contacts anyone.

Review the full product backlog separately before accepting any later milestone. Partner integrations and live payments remain outside the prototype.

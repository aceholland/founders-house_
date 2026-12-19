# Guide Agent live demo

## Preparation

1. Use an Android 8.0+ phone with front/rear camera, microphone and vibrator. For Guide mode, verify its model is listed as Depth API supported on the [ARCore device list](https://developers.google.com/ar/devices). Install or update Google Play Services for AR while online.
2. Configure the developer's ElevenLabs key in `backend/.env`, start the voice server and configure ADB reverse using the README. Keep internet enabled for the voice and caption acceptance tests.
3. Build the APK using the README. Transfer it over USB or install with `adb install -r app/build/outputs/apk/debug/app-debug.apk`; if sideloading, Android may require user approval.
4. Prepare a safe, stationary indoor demonstration space, a sighted spotter, a cane, a chair and an object of known distance. Use the provided CC0 [siren](demo_audio/siren.wav) and [horn](demo_audio/horn.wav) files on a separate speaker or phone. Prepare local examples of a smoke alarm, doorbell and knock as well. Play audio at comfortable levels.
5. In Android Settings, enable Guide Agent hands-free control under Accessibility. On Android versions that restrict sideloaded accessibility services, use the app-info Restricted settings option if needed. Read the service description before enabling.

## Connected voice and local assistance acceptance steps

1. Begin with internet connected for voice and caption testing. Leave USB connected if using ADB for installation or timing evidence.
2. Install the APK if not already installed and open Guide Agent. Read the first-run information with TalkBack or by touch, then choose **I understand — continue**.
3. On **Make Guide Agent yours**, select Vision assistance, Hearing assistance, Hands-free assistance, or any combination. Toggle whether to apply recommended feedback and input defaults and choose **Save my preferences**.
4. Confirm the personalized assistant opens, with the chosen needs and relevant requests. Open **Modes & settings** using the bottom navigation to verify that all three tools remain available and that feedback and gesture preferences can be changed independently. Keep all three feedback channels enabled for the general sensor tests. Select English (India) to start.
5. Verify personalization separately. With Vision selected and recommended defaults applied, Guide is recommended and voice interaction is primary. With Hearing selected, Sound is recommended and vibration/large text and text-first interaction are suggested. With Vision and Hearing selected together, the touch-and-vibration interaction and vibration feedback are suggested. With Mobility selected, Control is recommended and voice-first interaction is suggested. Change the selections and reopen the app to verify persistence.

### Assistant interaction

1. On the **Assistant** screen, type or speak “Check obstacles ahead”, “Listen for vehicle horns”, or “Start hands-free control”. Verify the appropriate tool is selected and its actual status appears in the live alert panel and conversation.
2. Ask “What is the current alert?” or “Repeat alert” with a live mode selected. Verify the answer reflects its current detection or sensor readiness. Verify an active warning or danger takes priority over ordinary assistant speech.
3. Ask “Set sensitivity to 75 percent”, then open **Modes & settings** and check the slider. Ask “Personalize my assistant” to edit your selected assistance needs. Change them and return to the assistant to check that recommendations change.
4. Try an unfamiliar paraphrase such as “I want to know if someone is ringing my doorbell”. If a model suggestion appears, confirm the tool with its button or “Yes”. Check that the suggestion itself has not started a sensor. Try “Don't start Guide mode” and verify the sensor mode does not change.
5. Enable Speech in the app's feedback settings. In Assistant, tap **Speak a request**, allow the microphone, say “Stop everything”, and confirm the transcript and spoken reply. The app should work without any API-key prompt. Try a Hindi command after switching language. While Sound mode is running, a voice request briefly pauses monitoring and resumes it when the request finishes. Use text to keep sound monitoring continuous.

### Live captions and connectivity

1. In the Assistant, tap **Start live captions**. With internet available, speak several sentences and verify partial text updates, then finalized lines appear after a pause.
2. Say “Start Guide mode” during captions and verify it appears only as a caption. Tap **Stop live captions** and verify microphone use ends. Repeat with **Clear captions**, and verify captions remain outside assistant history.
3. Start Sound, then start live captions. Confirm Sound stops; start Sound again and verify captions stop. Background the app during transcription and verify the microphone is released.
4. Turn on airplane mode and switch off Wi-Fi. Verify spoken output and captions report unavailable, while Guide, Sound, Control, typed requests, large text and vibration remain usable. Restore connectivity before checking spoken sensor feedback below.
5. In a safe stationary Guide test with a spotter, create an alert while assistant speech is playing. Verify the local STOP text and vibration take priority and stale speech is interrupted. Measure cloud speech latency separately from local alert latency.
6. Stop the local voice backend and verify both voice features report that the service is unavailable, then restart it and confirm they recover without app-user configuration.

### Local database and request history

1. In **Modes & settings**, enable **Save recent requests on this phone**. Return to Assistant, type “Set sensitivity to 75 percent”, and then ask “What is the current alert?” Verify the conversation and sensitivity slider.
2. After the replies appear, wait briefly for the background history writes. Force-stop Guide Agent from Android app settings, reopen it in airplane mode and confirm the sensitivity, assistance choices, and recent conversation survived. Verify that restored messages have no active confirmation buttons and the sensor mode is paused.
3. Disable saving new requests in Modes & settings. Send a distinctive text request, wait briefly, then force-stop and reopen to verify that the new message was excluded from persistent history.
4. Select **Clear request history** and confirm. Reopen the app to verify the conversation is empty and your assistance needs and sensitivity are still saved.
5. To test upgrading from the previous APK, first configure distinctive preferences in version 0.4.0. Install version 0.5.0 over it using the same signing key and verify that the selected needs, input preference, channel settings, sensitivity and gesture choices migrated without first-run setup returning. Open Trusted contact and save and remove a fictional contact to exercise the new schema.

### Combined vision and hearing assistance

1. Open **Personalize assistance**, select Vision and Hearing together and apply the recommended preferences. Confirm that the Assistant now begins with **Touch and vibration** and has vibration as its default feedback channel.
2. Tap **Feel selection**. Feel the two short introductory pulses, then one pulse for Guide. Tap **Next tool** to feel two pulses for Sound, and then three for Control. Cycle back to Sound.
3. Tap **Start Sound** and grant microphone permission if needed. The longer attention cue indicates required setup; a Sound mode cue identifies the selected tool. Tap **Repeat alert** with no active sensor alert and verify the current mode cue.
4. Play the saved siren from a separate phone. Verify its sensor vibration. During the alert, try **Feel selection** or **Next tool** and verify that the sensor alert retains priority and menu vibration is suppressed. Tap **Repeat alert** to replay the siren vibration.
5. Tap **Stop assistance**. Verify the introductory pulses followed by the longer paused cue, and confirm sensors stop. Test all menu and hazard patterns with a spotter in a stationary indoor area. A mode cue communicates the selected mode. Actual usability of the tactile patterns with deafblind users requires dedicated testing.
6. In Modes & settings, enable large text or speech if preferred, or switch back to text-first or voice-first interaction. Restore the desired profile before proceeding to the sensor demos.

### Guide mode

1. Ask the assistant “Check obstacles ahead” or open **Modes & settings** and select the yellow **Guide** card (Obstacles and distance). Grant camera permission, and hold the device upright approximately one metre above the floor, facing the clear test area.
2. Move the phone gently while standing in place until ARCore reports Guide active. Use a bright, textured indoor floor and keep a spotter nearby.
3. Place a chair about two metres to the left or ahead, then bring it to approximately one metre. Listen for a short label, direction and distance; watch the on-screen message. Check that the vibration pulse spacing becomes shorter. Hold the obstacle still and check that the same band stays quiet.
4. In a stationary test, bring a soft object close to the central camera view (approximately 0.8 metres or nearer). Verify the STOP text and distinctive long-pulse vibration. Do not approach an actual cliff or staircase. Possible drop-off detection is experimental and may be evaluated using a safely supervised low platform with the camera held over the floor, never with a participant stepping toward a drop.
5. Record the reported processed FPS and processing milliseconds. To measure full alert latency, use an external camera or two synchronized timestamps to identify the first frame with a visible obstacle and the first alert; repeat at several distances and log observed values. The targets are 10+ processed FPS and an obstacle alert within 500 ms from a usable tracked frame. Record any misses, jitter or warm-up delays.
6. Select **Stop active mode**. Confirm Guide status pauses and the rear-camera privacy indicator disappears.

### Sound mode

1. Disable speech if preferred and keep large text and vibration on. Ask the assistant “Listen for sounds” or select the blue **Sound** card (Environmental alerts) in **Modes & settings**. Grant microphone permission.
2. Play the saved siren from a separate speaker for about 3–5 seconds. Verify “Siren nearby” and its long-short-long pattern.
3. Leave silence for three seconds, then play the saved horn for 3–5 seconds. Verify “Vehicle horn nearby” and the short-long pattern.
4. Repeat for alarm (three medium pulses), doorbell (long-short), and knocking (three short pulses). Note misses or unexpected labels. Move sensitivity only if needed and record the value.
5. Play wind noise as a negative-control example, and verify whether the stricter road-sound thresholds suppress it. Record false alerts if any.
6. Stop the mode. Confirm microphone access ends.

### Hands-free Control mode

1. If the service was not enabled, select **Enable hands-free accessibility service** in **Modes & settings** or ask the assistant “Enable accessibility service”, enable it manually in Android settings, then return to Guide Agent.
2. In Settings, set **Smile action** to Click pointer and **Head-turn action** to Back (defaults). Set gesture size to 45% and hold time to 500 ms.
3. Select the green **Control** card (Head and face gestures) and grant camera permission. Hold a neutral face for calibration. Verify the visible head cursor and the Stop control button.
4. Move your head gently to position the pointer on a harmless UI target. Hold a smile for about half a second and release. Verify the pointer click.
5. Hold a head turn and release. Verify Back. Remap head turn to Home and repeat on a harmless screen. Verify the two distinct actions and that holding a gesture does not repeatedly fire.
6. Select the floating **Stop control** button or the foreground notification's Stop action. Confirm the pointer and camera privacy indicator disappear.
7. Reopen Guide Agent in airplane mode and select a different mode. Confirm no other module retains the camera or microphone.

## Additional tools with local inference and connected voice

Perform these tests while stationary and keep the voice backend and internet connected for speech. Open **More assistance tools**, or submit the tool's request directly in the Assistant. Grant camera or microphone permission when prompted, and verify the sensor privacy indicator turns off when the session ends.

### Printed text, scene memory and facial cues

1. Ask “Read printed text”. Select English (or Hindi for a separate printed sample). Tap **Start camera**, point at a printed page and tap **Capture and read**. Alternatively, choose a preloaded local test image using **Read a selected image**. Check the recognized text and confidence. Edit a misread word, test **Read text aloud**, and optionally save a repeated substitution under **Remember a correction**. Repeat with a handwriting sample and record the observed limitations.
2. Ask “Describe surroundings”. Tap **Describe current scene** with several familiar objects in view. Verify the returned labels and camera-relative directions. If a fresh valid Guide frame exists, **Describe recent Guide frame** can include the earlier metric depth estimates.
3. Enable **Scene memory**, enter a place and a note, then choose **Save this sighting** and confirm. Return to the assistant and ask “Where did I leave my keys?” if your note mentioned keys. Verify the saved result and timestamp. Delete the test sighting afterwards.
4. Open **Facial cues**, tell the volunteer what will be analyzed, enable the optional vibration setting if desired, and tap **Start cue scan**. Try a smile-like mouth shape, a lifted brow and a neutral face. Check the description while avoiding conclusions about the volunteer's feelings. Verify the scan automatically ends.

### Taught sign phrases and spoken captions

1. Open **Sign and speak** with a consenting ISL signer or a volunteer teaching a clearly labeled test gesture. Give the phrase a short text label. Capture two or three examples under **Teach a sign phrase** and choose **Save taught phrase**.
2. Tap **Recognize a learned sign** and perform that phrase again. Review the result, then choose **Speak matched phrase** if appropriate. Try an unfamiliar gesture and record whether the match is uncertain or rejected. Record misses and false matches, and have a fluent signer validate any claimed ISL phrase.
3. Tap **Listen to a short spoken message** and speak one short sentence. Verify Scribe produces an accurate caption. Start **Live captions**, verify interim and finalized text across several phrases, and stop the session before speaking a typed reply. Type a reply and choose **Speak typed message**.
4. Open **Sign playback**, enter the exact taught phrase, and play its saved landmarks. Rotate the skeleton view using its controls. Try an untaught phrase and verify the tool asks for a known phrase. This is a learned-phrase playback prototype.

### Custom sounds and name alerts

1. Open **Custom sounds and names**. Stop monitoring, enter a sound label and capture the same sound three times in a quiet setting. Choose its alert priority and tap **Save learned sound**. Start sound monitoring and replay the sound. Record whether the alert triggers reliably and whether similar sounds cause a false alert.
2. Stop environmental monitoring, choose a spoken name under **Name notifications**, and tap **Start name listening**. With the volunteer's awareness, have them say the name and then a different word. Check the vibratory/large-text alert, verify finalized Scribe matching, note missed intervals, and stop listening. Name listening needs the connected voice service.

### Accessible routes and Braille

1. Open **Accessible routes**. The synthetic example is selected by default. With Library as the start, Museum as the destination, and the default manual-wheelchair profile, choose **Plan accessible route**. Check that the fictional 160-meter ramp route appears with three segments. Change the mobility preferences and compare the result.
2. Select a segment under **Local accessibility reports**, choose a test observation and expiry, and confirm the condition. Plan again and check the effect on the route. Remove the test report. Test a local WGS84 GeoJSON graph if available, following the app's field instructions. The example is fictional and the planner performs no live navigation.
3. Open **Braille touch reader** and type `ab 12`. Choose **Load typed text**. Select each of the six labeled dots and verify raised dots vibrate. Advance cells using **Next cell**. Try **Use latest assistant reply** and an unsupported character. The prototype requires an actual vibrator for tactile evaluation.

### Voice workflows and trusted contact

1. Ensure the phone has a secure Android screen lock. On the vision profile tap **Voice workflows**, or ask “Open voice workflows”. Press **Enroll owner voice** and complete Android device authentication.
2. Listen to each ElevenLabs challenge, select **Record the phrase**, and speak its complete English text. Repeat for all three samples. Verify enrollment completes only when the local recognition and Scribe transcripts agree and the speaker sample is usable. Confirm no camera or microphone media is written to app storage.
3. Select **Prepare voice request**. Listen to the new challenge, then record the full challenge followed by `read text`. Verify the reading tool opens after an accepted match. Repeat with `open settings`, `open phone`, `start guide`, or another supported command. Home, Back, and Scroll down require the enabled accessibility service.
4. With the enrolled user's consent, test an incorrect challenge, a different volunteer's voice and a prerecorded sample in a controlled environment. Record every success, failure and false acceptance. After three rejected workflow attempts verify the 30-second retry pause. A fresh enrolled-owner attempt is required for the next protected action.
5. Open **Trusted contact**, enter a fictional name and reserved test phone number such as +1 202-555-0199, then save it. Reopen the tool and verify persistence. The verified commands `prepare help call` and `prepare help message` open a dialer or message draft. Verify the displayed recipient and cancel. The manual buttons also allow people who cannot speak to prepare the handoff. Remove the fictional contact after the check.
6. Erase the voice template using **Erase enrolled voice** and authenticate with the device credential when prompted. Verify new protected voice workflows are unavailable until the owner enrolls again.

### Kiosk and payment review

1. Open **Kiosk and payment assistance**. Point the rear camera at a printed mock kiosk screen, tap **Start camera**, wait for the preview, and choose **Read screen now**. Verify OCR text and approximate screen positions. Use the synthetic screen for the demonstration.
2. In **Payment review**, enter fictional values such as UPI ID `demo@example`, recipient `Demo recipient` and amount `10.00`. Test **Practise reviewing payment** and listen to the exact displayed recipient, ID and rupee amount. Confirm no payment app opens.
3. Validate the protected flow without sending money. Start Voice workflows from the kiosk and record a fresh matching challenge followed by `prepare payment`. Return to the payment review within two minutes and verify the data is available for review. Cancel the review dialog, wait until the two-minute grant expires, and try reviewing again. A handoff without a fresh voice grant should direct the user to Voice workflows.
4. Abort any real handoff before external authorization. The demo must never submit a real UPI payment. Test fictional payment data only. Bank-approved authentication, real payment-app interoperability and security validation are future device tests.

## Record evidence

Use a dated demo log with device model, Android version, ARCore version, network conditions, ElevenLabs voice and caption outcomes, sensitivity, lighting, measured guide cadence/latency, each sound outcome, both gesture actions, and any misses or false alerts. Record only test results. Guide Agent itself does not save camera or microphone media.

The build verifies unit tests and packaging. Emulator checks cover installation, selected UI and local inference paths. Each physical-device acceptance criterion must be observed before being described as passed.


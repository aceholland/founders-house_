# Guide Agent live demo

## Before going offline

1. Use an Android 8.0+ phone with front/rear camera, microphone and vibrator. For Guide mode, verify its model is listed as Depth API supported on the [ARCore device list](https://developers.google.com/ar/devices). Install or update Google Play Services for AR while online.
2. Install an offline English (India or US) TTS voice, and optionally offline Hindi, Tamil and Telugu voices in Android's text-to-speech settings. Verify that the system voice plays while offline. For voice requests, use Android 12+ with an available on-device speech recognizer and offline language pack.
3. Build the APK using the README. Transfer it over USB or install with `adb install -r app/build/outputs/apk/debug/app-debug.apk`; if sideloading, Android may require user approval.
4. Prepare a safe, stationary indoor demonstration space, a sighted spotter, the participant's mobility aid, a chair and an object of known distance. Use the provided CC0 [siren](demo_audio/siren.wav) and [horn](demo_audio/horn.wav) files on a separate speaker or phone. Prepare local examples of a smoke alarm, doorbell, knock and shouting. Play audio at comfortable levels. For extra tools, preload local OCR test images, a consented test person, a short captioned MP4 and corresponding SRT/VTT file, and an authorized pedestrian map export for the test location.
5. In Android Settings, enable Guide Agent hands-free control under Accessibility. On Android versions that restrict sideloaded accessibility services, use the app-info Restricted settings option if needed. Read the service description before enabling.

## Airplane-mode acceptance steps

1. Turn on airplane mode. Verify mobile data and Wi-Fi are off. Leave USB connected if using ADB for installation or timing evidence.
2. Install the APK if not already installed and open Guide Agent. Read the first-run information with TalkBack or by touch, then choose **I understand — continue**.
3. On **Make Guide Agent yours**, select Vision assistance, Hearing assistance, Hands-free assistance, or any combination. Toggle whether to apply recommended feedback and input defaults and choose **Save my preferences**.
4. Confirm the personalized assistant opens, with the chosen needs and relevant requests. Open **Modes & settings** using the bottom navigation to verify that all three tools remain available and that feedback and gesture preferences can be changed independently. Keep all three feedback channels enabled for the general sensor tests. Select English (India) to start.
5. Verify personalization separately. With Vision selected and recommended defaults applied, Guide is recommended and voice interaction is primary. With Hearing selected, Sound is recommended and vibration/large text and text-first interaction are suggested. With Vision and Hearing selected together, the touch-and-vibration interaction and vibration feedback are suggested. With Mobility selected, Control is recommended and voice-first interaction is suggested. Change the selections and reopen the app to verify persistence.

### Assistant interaction

1. On the **Assistant** screen, type or speak “Check obstacles ahead”, “Listen for vehicle horns”, or “Start hands-free control”. Verify the appropriate tool is selected and its actual status appears in the live alert panel and conversation.
2. Ask “What is the current alert?” or “Repeat alert” with a live mode selected. Verify the answer reflects its current detection or sensor readiness. Verify an active warning or danger takes priority over ordinary assistant speech.
3. Ask “Set sensitivity to 75 percent”, then open **Modes & settings** and check the slider. Ask “Personalize my assistant” to edit your selected assistance needs. Change them and return to the assistant to check that recommendations change.
4. Try an unfamiliar paraphrase such as “I want to know if someone is ringing my doorbell”. If a model suggestion appears, confirm the tool with its button or “Yes”. Check that the suggestion itself has not started a sensor. Try “Don't start Guide mode” and verify the sensor mode does not change.
5. On a phone with offline voice recognition, tap **Speak a request**, allow the microphone if requested, say “Stop everything”, and confirm the transcript and paused status. If speech recognition is unavailable, verify that typed requests and the recommended buttons still work. While Sound mode is running, a voice request briefly pauses monitoring and resumes it when the request finishes. Use text to keep sound monitoring continuous.

### Local database and request history

1. In **Modes & settings**, enable **Save recent requests on this phone**. Return to Assistant, type “Set sensitivity to 75 percent”, and then ask “What is the current alert?” Verify the conversation and sensitivity slider.
2. After the replies appear, wait briefly for the background history writes. Force-stop Guide Agent from Android app settings, reopen it in airplane mode and confirm the sensitivity, assistance choices, and recent conversation survived. Verify that restored messages have no active confirmation buttons and the sensor mode is paused.
3. Disable saving new requests in Modes & settings. Send a distinctive text request, wait briefly, then force-stop and reopen to verify that the new message was excluded from persistent history.
4. Select **Clear request history** and confirm. Reopen the app to verify the conversation is empty and your assistance needs and sensitivity are still saved.
5. To test upgrading from the previous APK, first configure distinctive preferences in version 0.5.0. Install version 0.6.0 over it using the same signing key and verify that the selected needs, input preference, channel settings, sensitivity and gesture choices migrated without first-run setup returning. Verify that the new Guide mobility and Braille settings can be saved and that any fictional trusted contact survives.

### Combined vision and hearing assistance

1. Open **Personalize assistance**, select Vision and Hearing together and apply the recommended preferences. Confirm that the Assistant now begins with **Touch and vibration** and has vibration as its default feedback channel.
2. Tap **Feel selection**. Feel the two short introductory pulses, then one pulse for Guide. Tap **Next tool** to feel two pulses for Sound, and then three for Control. Cycle back to Sound.
3. Tap **Start Sound** and grant microphone permission if needed. The longer attention cue indicates required setup; a Sound mode cue identifies the selected tool. Tap **Repeat alert** with no active sensor alert and verify the current mode cue.
4. Play the saved siren from a separate phone. Verify its sensor vibration. During the alert, try **Feel selection** or **Next tool** and verify that the sensor alert retains priority and menu vibration is suppressed. Tap **Repeat alert** to replay the siren vibration.
5. Tap **Stop assistance**. Verify the introductory pulses followed by the longer paused cue, and confirm sensors stop. Test all menu and hazard patterns with a spotter in a stationary indoor area. A mode cue communicates the selected mode. Actual usability of the tactile patterns with deafblind users requires dedicated testing.
6. In Modes & settings, enable large text or speech if preferred, or switch back to text-first or voice-first interaction. Restore the desired profile before proceeding to the sensor demos.

### Guide mode

1. In **Modes & settings**, configure your mobility aid, **Body or device width** and **Phone mount height**. For example, choose Manual wheelchair, its actual width, and the measured height of the safely mounted upright phone. Ask “Check obstacles ahead” or select the yellow **Guide** card. Grant camera permission.
2. Move the phone gently while remaining in place until the Guide status is ready. Use a bright, textured indoor floor and keep a spotter nearby. Check whether the device reports direct metric depth, a calibrated model estimate or camera-only relative depth. The fallback reports distance unavailable when metric scale is unresolved.
3. Place a chair about two metres to the left or ahead, then bring it to approximately one metre. Listen for a short label, direction and distance; watch the on-screen message. Check that the vibration pulse spacing becomes shorter. Hold the obstacle still and check that the same band stays quiet.
4. In a stationary test, bring a soft object close to the central camera view (approximately 0.8 metres or nearer). Verify the STOP text and distinctive long-pulse vibration. Do not approach an actual cliff or staircase. Possible drop-off detection is experimental and may be evaluated using a safely supervised low platform with the camera held over the floor, never with a participant stepping toward a drop.
5. Ask “Describe guide path” and “Check left path”. Test “Find chair” and “Find doorway” from a stationary position. Record supported observations and any unresolved results. A possible-opening cue is a ground-geometry advisory. Toggle directional stereo tones if desired and verify their direction at a safe volume.
6. If already enrolled in verified voice workflows, tap **Verified guide voice command** while Guide is active. Record a fresh challenge followed by `describe guide path` or `check left path` while stationary. Verify the camera continues monitoring and that an active warning or danger takes priority over the challenge.
7. Record the reported processed FPS and processing milliseconds. To measure full alert latency, use an external camera or two synchronized timestamps to identify the first frame with a visible obstacle and the first alert. Repeat at several distances and log observed values. The targets are 10+ processed FPS and an obstacle alert within 500 ms from a usable tracked frame. Record any misses, jitter or warm-up delays.
8. Select **Stop active mode**. Confirm Guide status pauses and the rear-camera privacy indicator disappears. Repeat stationary checks under a walking/white cane and wheelchair profile, checking the selected dimensions and resulting warnings.

### Sound mode

1. Disable speech if preferred and keep large text and vibration on. Ask the assistant “Listen for sounds” or select the blue **Sound** card (Environmental alerts) in **Modes & settings**. Grant microphone permission.
2. Play the saved siren from a separate speaker for about 3–5 seconds. Verify “Siren nearby” and its long-short-long pattern.
3. Leave silence for three seconds, then play the saved horn for 3–5 seconds. Verify “Vehicle horn nearby” and the short-long pattern.
4. Repeat for alarm (three medium pulses), doorbell (long-short), and knocking (three short pulses). Note misses or unexpected labels. Move sensitivity only if needed and record the value.
5. Play a shouting sample at a comfortable volume and check for a distinct warning. Play wind noise and conversational background as negative-control examples. Record false alerts or missed detections.
6. Stop the mode. Confirm microphone access ends.

### Hands-free Control mode

1. If the service was not enabled, select **Enable hands-free accessibility service** in **Modes & settings** or ask the assistant “Enable accessibility service”, enable it manually in Android settings, then return to Guide Agent.
2. In Settings, set **Smile action** to Click pointer and **Head-turn action** to Back (defaults). Set gesture size to 45% and hold time to 500 ms.
3. Select the green **Control** card (Head and face gestures) and grant camera permission. Hold a neutral face for calibration. Verify the visible head cursor and the Stop control button.
4. Move your head gently to position the pointer on a harmless UI target. Hold a smile for about half a second and release. Verify the pointer click.
5. Hold a head turn and release. Verify Back. Remap head turn to Home and repeat on a harmless screen. Verify the two distinct actions and that holding a gesture does not repeatedly fire. Remap one gesture to Start Guide or Trusted contact and check the transition while stationary, then stop it.
6. Select the floating **Stop control** button or the foreground notification's Stop action. Confirm the pointer and camera privacy indicator disappear.
7. Reopen Guide Agent in airplane mode and select a different mode. Confirm no other module retains the camera or microphone.

## Additional offline tools

Perform these tests while stationary. Open **More assistance tools**, or submit the tool's request directly in the Assistant. Grant camera or microphone permission when prompted, and verify the sensor privacy indicator turns off when the session ends.

### Printed text, scene memory and facial cues

1. Ask “Read printed text”. Select English or Hindi and test the printed Tesseract reader from **Start camera** and **Capture and read**, or choose a preloaded local image using **Read a selected image**. Check the recognized text and confidence. Edit a misread word, test **Read text aloud**, and optionally save a repeated substitution under **Remember a correction**. Then enable **Advanced OCR for handwriting and print (experimental)**, test an English and Devanagari sample, and select Tamil and Telugu for two more tests. Use **Single isolated line** for a prepared isolated line. Confirm the displayed engine, text and model confidence. Record errors, including on handwritten text. Check supported offline speech for the selected script.
2. Ask “Describe surroundings”. Tap **Describe current scene** with several familiar objects in view. Verify the returned labels and camera-relative directions. If a fresh valid Guide frame exists, **Describe recent Guide frame** can include the earlier metric depth estimates.
3. Ask “What is closest?” and a visible-object count question. Enable **Scene memory**, enter a place and a note, choose **Save this sighting** and confirm. Use **Compare a revisit with this sighting**, change a visible object while stationary, capture the current view and ask “What changed?”. Check whether the reported observations reflect the two scenes. Return to the assistant and ask “Where did I leave my keys?” if your note mentioned keys. Verify the saved result and timestamp. Delete the test sighting afterwards.
4. Open **Facial cues**, tell the volunteer what will be analyzed, enable the optional vibration setting if desired, and tap **Start cue scan**. Try a smile-like mouth shape, a lifted brow and a neutral face. Check the visible description and confirm the scan automatically ends.
5. Under known people, choose **Enroll a consenting person** with the person's explicit agreement and take the requested three samples. Use **Check one consenting person** to review a match or uncertainty, then test a different consenting volunteer. Delete all test templates. Record any false match or failure without recording images.

### Reference signs, taught phrases, media and accessible stories

1. Open **Sign and speak** with a consenting fluent ISL signer. Browse the included reference vocabulary, watch a labelled INCLUDE video (for example doctor or thank you), and try recognition. Check whether the app attributes a reference match or indicates uncertainty. This is a sign prototype and recognition must be tested across signers.
2. Give a new test phrase a short text label. Capture two or three examples under **Teach a sign phrase** and choose **Save taught phrase**. Tap **Recognize a sign** and perform that phrase again. Review the result, then choose **Speak matched phrase** where appropriate. Try an unfamiliar gesture and record whether it is rejected, and log any incorrect matches or misses.
3. Tap **Listen to a short spoken message** and speak one short sentence. Verify the device's on-device speech recognizer produces a caption while offline. Type a reply and choose **Speak typed message**.
4. Open **Sign playback**, play a reference label and the exact taught phrase. Rotate the taught hand/body skeleton using its controls. Try an unfamiliar phrase and confirm the tool identifies missing references. Use the local media panel to **Choose local video**, **Choose caption file** (SRT/VTT), then **Play video**. Verify caption timings and optional matching sign cues. Try a caption with unrecognized words and check that the caption remains legible.
5. Ask “Open accessible stories”. Choose **The little bird**, then **Play story**. Check that the current word/phrase and caption stay synchronized with available reference clips, including good morning, bird, mother, doctor and thank you. Test **Replay current sign**, previous/next, and optionally enable narration. Open the original Hindi story or choose a local text file and **Open this story**. Record caption alignment and missing signs. Text captions remain available across the entire story.

### Custom sounds and name alerts

1. Open **Custom sounds and names**. Stop monitoring, enter a sound label and capture the same sound three times in a quiet setting. Choose its alert priority and tap **Save learned sound**. Start sound monitoring and replay the sound. Record whether the alert triggers reliably and whether similar sounds cause a false alert.
2. Stop environmental monitoring, choose a spoken name under **Name notifications**, and tap **Start name listening**. Have a volunteer say the name and then a different word. Check the vibratory/large-text alert, note missed intervals, and stop listening. Name listening requires an offline speech recognizer on Android 12+.

### Accessible routes and Braille

1. Open **Accessible routes**. The synthetic example is selected by default. With Library as the start, Museum as the destination, and the default manual-wheelchair profile, choose **Plan accessible route**. Check that the fictional 160-meter ramp route appears with three segments. Change the mobility preferences and compare the result.
2. Select a segment under **Local accessibility reports**, choose a test observation and expiry, and confirm the condition. Plan again to compare the route. Remove the test report. The synthetic example provides an offline planning test.
3. Choose **Import local pedestrian map file** for a real authorized OpenStreetMap `.osm` or OpenSidewalks/GeoJSON file with WGS84 network geometry. Choose start and destination, your mobility profile, width/slope constraints and **Plan accessible route**. At a safe test location, select **Start GPS route progress**, grant precise foreground location and wait for a fresh fix. Check estimated segment and distance. Stop GPS, then choose **Start Guide with this route** and confirm the camera Guide opens, the selected mobility profile is used, and mapped segment progress appears once GPS is confident. Stop the mode and confirm that GPS and camera cease. Perform a GPS test only with a spotter and mobility-aid checks. Record weak-signal and junction behavior.
4. In the planner choose **Capture one camera view as evidence** or **Attach recent Guide observation** for a selected test segment, review the observed labels, select a report and confirm before storing. Check the shared Guide advisory and remove the fictional report after testing.
5. Open **Braille touch reader**, select English and type `ab 12`, then **Load typed text**. Select each of the six labeled dots and verify raised dots vibrate. Advance cells using **Next cell**. Select Hindi/Bharati and test `नमस्ते`. Enable **Prepare tactile Braille for current alerts** in Modes & settings and check **Pause and read alert in Braille** after a test sensor alert. Try the latest reply and unsupported character. Use an actual phone vibrator and a consenting tactile-reader tester for evaluation.

### Voice workflows and trusted contact

1. Ensure the phone has a secure Android screen lock. On the vision profile tap **Voice workflows**, or ask “Open voice workflows”. Press **Enroll owner voice** and complete Android device authentication.
2. Listen to each challenge, select **Record the phrase**, and speak its complete English text. Repeat for all three samples. Verify enrollment completes. Confirm no camera or microphone media is written to storage.
3. Select **Prepare voice request**. Listen to the new challenge, then record the full challenge followed by `read text`. Verify the reading tool opens after an accepted match. Repeat with `open settings`, `open phone`, `start guide`, `open calculator`, or another supported command. Test `prepare five minute timer` and review the external clock screen. With the accessibility service enabled, try `read display settings` and confirm that available non-sensitive screen labels are spoken. Home, Back and Scroll require the service.
4. With the enrolled user's consent, test an incorrect challenge, a different volunteer's voice and a prerecorded sample in a controlled environment. Record every success, failure and false acceptance. After three rejected workflow attempts verify the 30-second retry pause. A fresh enrolled-owner attempt is required for the next protected action.
5. Open **Trusted contact**, enter a fictional name and reserved test phone number such as +1 202-555-0199, then save it. Reopen the tool and verify persistence. The verified commands `prepare help call` and `prepare help message` open a dialer or message draft. Verify the displayed recipient and cancel. The manual buttons also allow people who cannot speak to prepare the handoff. Remove the fictional contact after the check.
6. Erase the voice template using **Erase enrolled voice** and authenticate with the device credential when prompted. Verify new protected voice workflows are unavailable until the owner enrolls again.

### Kiosk and payment review

1. Open **Kiosk and payment assistance**. Point the rear camera at a printed mock kiosk screen, tap **Start camera**, wait for the preview, and choose **Read screen now**. Verify OCR text and approximate screen positions. Enter a visible label or use **Dictate label to find**, then **Locate label in last reading**. Try two identical labels, an absent label and a new reading. Verify the app identifies ambiguity, missing or stale observations. Use the synthetic screen for the demonstration.
2. In **Payment review**, enter fictional values such as UPI ID `demo@example`, recipient `Demo recipient` and amount `10.00`. Test **Practise reviewing payment** and listen to the exact displayed recipient, ID and rupee amount. Confirm no payment app opens.
3. Validate the protected flow without sending money. Start Voice workflows from the kiosk and record a fresh matching challenge followed by `prepare payment`. Return to the payment review within two minutes and verify the data is available for review. Cancel the review dialog, wait until the two-minute grant expires, and try reviewing again. A handoff without a fresh voice grant should direct the user to Voice workflows.
4. Keep the device offline and abort any real handoff before external authorization. The demo must never submit a real UPI payment. Bank-approved authentication, real payment-app interoperability and security validation are future device tests.

## Collaborative wheelchair and Guide demonstration (0.7)

1. In airplane mode, open **Accessible routes** and select **Open Bengaluru practice map**. The map credits OpenStreetMap and preselects the Cubbon Park/RBI Side entrance and a path junction. Choose **Manual wheelchair**. For this desk exercise, enable **Include paths with unknown slope, curb or requested width details** and tap **Plan accessible route**. With the preset and no added reports, expect seven segments and about 318 m. Inspect the unmeasured attributes before interpreting the result.
2. For a repeatable file exchange at a desk, copy the same [fictional test map](demo_maps/shared_practice.osm) by USB to each test device. Select **Import local pedestrian map file**. This independent graph keeps demonstration conditions separate from public map data. Choose **Practice start** and **Practice finish**, then **Plan accessible route**. The second segment is named **Practice exit path**. Its ID is `way/20/0-1`. GPS progress at the desk has no relationship to these fictional coordinates.
3. On device A, select the exit segment and a condition you are demonstrating on a controlled fixture, such as **Bump or uneven transition**. For a physical trial, secure the phone to the chair and select **Observe wheelchair motion** during ordinary rolling on a verified, supervised segment. Review the suggested label or the message that no candidate was found. A participant can enter a first-hand observation manually. Check the confirmation box and choose **Save confirmed report**.
4. Keep the same condition and segment selected. Tap **Export my selected condition** and save the JSON to local storage. Copy the file by USB. On device B, select **Review a hazard file**, check the displayed segment and condition, and choose **Import observation**. One outside observation appears as pending. Importing the same file again contributes no additional vote.
5. If B independently observed the same test condition, save its own first-hand report. Open the exchange section. The condition now has two contributing installations. **Export corroborated hazard heatmap** writes a coarse GeoJSON cell. To demonstrate an advance warning to someone who did not personally observe it, send A's and B's first-hand files to a third installation using the same test map. There, select the segment and **Share selected segment advisory with Guide** for a stationary advisory. On a real matching map, **Start Guide with this route** needs accurate foreground GPS to announce an upcoming segment. A live camera STOP takes priority.
6. For a closure, repeat with the controlled test condition **Obstacle or closed / missing path** on the fictional exit path. Replan after importing two observations. The destination becomes unreachable under this graph. The sender can remove its own observations with **Remove my reports for this segment**. Use **Forget imported reports for this map** on receivers at the end.

The instrumented Android test also injects an accurate test GPS point about 27 m before the fixture junction. It checks the upcoming bump message, then checks closure and expiry. This exercises the GPS matcher and Guide route code without sending a participant toward a hazard.

## Wake phrase, dwell, reading and signed lesson

1. In **Custom sounds and names**, enter `hark` and tap **Listen for sounds and an English wake phrase**. Wait for the ready message. From a second speaker or volunteer, try “hark”, “hawk”, “hard” and “park”, separated by silence. Wait ten seconds before repeating the target. Try the horn and siren separately while the listener is active. Record misses and false alerts, then stop monitoring. This phrase triggers a notification.
2. In **Modes & settings**, configure distinct actions for a smile and a head turn. Enable **Click after moving the pointer and holding it still** and set **Pointer dwell time** to 1200 ms. With Control running, move to a harmless control, hold still once, and stay still. Confirm one click. Move away before attempting a second click.
3. In Reading, choose **Open a local text document** or capture printed text. Choose **Read key passages**, enter a question, then **Find related passages**. Compare the returned passage with its source. **Dictate a reading question** uses a compatible installed offline speech pack.
4. In **Accessible stories**, select **Starting to read** or **Independent reading**, open a story then use **Play story**, **Next caption** and **Previous caption**. In **Sign playback**, tap **Open classroom practice video**. The local 20-second clip cycles through Hello, Teacher, School and Thank you with authentic vocabulary clips. Try a signer-approved local exact-phrase video using **Choose phrase video**, select **Confirm and link** after reviewing its label, then unlink it after the demo.

## Record evidence

Use a dated demo log with device model, Android version, ARCore version, offline voice, sensitivity, lighting, measured guide cadence/latency, each sound outcome, both gesture actions, and any misses or false alerts. Record only test results. Guide Agent itself does not record camera or microphone media.

The build verifies unit tests and packaging. Emulator checks cover installation, selected UI and local inference paths. Each physical-device acceptance criterion must be observed before being described as passed.


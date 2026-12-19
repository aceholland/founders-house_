import java.security.MessageDigest
import java.net.URI

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
providers.gradleProperty("guideAgentBuildDir").orNull?.let {
    layout.buildDirectory.set(file(it))
}
val voiceBackendUrl = providers.gradleProperty("voiceBackendUrl")
    .orElse("http://127.0.0.1:8787/").get()
val backendUri = URI(voiceBackendUrl)
require(backendUri.host != null && (backendUri.scheme == "https" ||
    backendUri.scheme == "http" && backendUri.host == "127.0.0.1")) {
    "voiceBackendUrl must use HTTPS or the local debug loopback address"
}
require(backendUri.rawUserInfo == null && backendUri.rawQuery == null && backendUri.rawFragment == null) {
    "voiceBackendUrl must be a server base URL without credentials, query or fragment"
}
android {
    namespace = "org.guideagent"
    compileSdk = 35
    defaultConfig {
        applicationId = "org.guideagent"
        minSdk = 26
        targetSdk = 34
        buildConfigField("String", "VOICE_BACKEND_URL", "\"$voiceBackendUrl\"")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        versionCode = 9
        versionName = "0.8.1"
        // The pinned MediaPipe vision and text native libraries share these three supported ABIs.
        val supportedAbis = setOf("arm64-v8a", "armeabi-v7a", "x86")
        val selectedAbi = providers.gradleProperty("guideAgentAbi").orNull
        require(selectedAbi == null || selectedAbi in supportedAbis) { "Unsupported APK ABI: $selectedAbi" }
        ndk.abiFilters.addAll(if (selectedAbi == null) supportedAbis else setOf(selectedAbi))
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures {
        aidl = true
        buildConfig = true
    }
    androidResources { noCompress += listOf("tflite", "task", "onnx", "mp4") }
    sourceSets.getByName("androidTest").assets.srcDir("src/test/resources")
    sourceSets.getByName("androidTest").assets.srcDir(rootProject.file("docs/demo_audio"))
    sourceSets.getByName("androidTest").assets.srcDir(rootProject.file("docs/demo_maps"))
}
dependencies {
    implementation("com.google.mediapipe:tasks-vision:0.10.21")
    implementation("com.google.mediapipe:tasks-text:0.10.21")
    implementation("com.google.ar:core:1.48.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("cz.adaptech.tesseract4android:tesseract4android:4.9.0")
    implementation("com.alphacephei:vosk-android:0.3.75")
    implementation("com.google.ai.edge.litert:litert:1.4.2")
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}


val modelHashes = mapOf(
    "maps/cubbon_park.osm" to "e9de550bb3e96b1017d4ec5c70890b4b27128d3ba0a3d3895d5c43913f986343",
    "lesson/school.mp4" to "01d5643d8f3023f536cbfa7ba11c702f31ce41999f69de9aaf7616c784b1b96a",
    "lesson/school.vtt" to "45c0db70fe75245158892381bb25b405b1ff8e08e8c78a6aa60e65206a01e08f",
    "curbcut_roughness.onnx" to "9a68c2323d182bb5c53aebab2cccd17ad1d2a123c7c25d99b00e9d9a43d0f6f7",
    "yamnet.tflite" to "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf",
    "yamnet_label_list.txt" to "8e1267a120c1932b7273c0d0e0c5529edbb9a35512b437b1c8982baa59047051",
    "efficientdet_lite0_int8.tflite" to "0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb",
    "face_landmarker.task" to "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
    "universal_sentence_encoder.tflite" to "89ad3c74175dd8caa398cc22b657296d94302d20c525c12b58b29420f7249749",
    "hand_landmarker.task" to "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
    "pose_landmarker_lite.task" to "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
    "guideline_depth.tflite" to "55e7465a8470f8d3f96fcac0e03b42f1812c86bd79058eb767120e4b5bfc4e31",
    "intel0095_float32.tflite" to "0dd1addf3b165e61b1f1a1a957eeeaf1b9ce0c33472d48faa52b92a4fc9a83a0",
    "paddleocr/detector.onnx" to "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d",
    "paddleocr/devanagari.onnx" to "cb789212ce96c69d3e74728ae4309d179281d68cb3945d0616b67cafab41c986",
    "paddleocr/english.onnx" to "b5f833dfc5d0eb71da397b4efa06ebeee9b431b690a47d6af40d77d8eabc557f",
    "paddleocr/tamil.onnx" to "c6d2b682d2a0ea4cb1fccdba295976f93fd439964d16cdc666cadef531accbee",
    "paddleocr/telugu.onnx" to "8238bfc46d4cffe720ed6706e3842802467343497428693ff2bfb4e6b3caa36b",
    "paddleocr/devanagari.vocab" to "0971b9ee81af10e7e1c61a95c3ee3e6a3d467615c73a22a372a4abdf90ffae4d",
    "paddleocr/english.vocab" to "7edf5b42aa0e974c8cb8dd31799230932303479e6914b641d3e21f6225d40506",
    "paddleocr/tamil.vocab" to "5d38313b28ba89d3118a5b586d2b52a8850608458789d9f2420f8932bcacd0ce",
    "paddleocr/telugu.vocab" to "36ba73bc403fe28eba9979b250c86bf406efc40afa6aaacd2f71820e14e80dd3",
    "paddleocr/detector.yml" to "98069072e1b6b37d727fd9d9f11725faa46d6ea0de012f2ed26caea011c37699",
    "paddleocr/devanagari.yml" to "9bd172dd26440c8ce94d1cde5d5baea6aefdc7cf3c5c8492e0beedef656d4e54",
    "paddleocr/english.yml" to "27e91d0582f40168aa218303c76e184bc78fa7a5d105aad0cfbad8458b441067",
    "paddleocr/tamil.yml" to "88a28f5a1bb30cabe38a0985cb5e6619fa4f0c7c78e57a08274674228c5219a6",
    "paddleocr/telugu.yml" to "acebbe53f1831bf28ddfed75aedf58225d7aa5d09100c1d5a9140a2a53b137ce",
    "sign_reference/manifest.json" to "5f599b4ced74dbe80da3acaaec8f895bc8f363f2e6b6fd3bb07a0d0e8c8e813f",
    "sign_reference/reference_templates_manifest.json" to "6ec0722794979e0caaa56ac90f2cabda4e42286d1eb2d71e7ce4988f4596befb",
    "sign_reference/reference_templates.bin" to "55e7a323b409d45911ca0352e62bfb309b58d7a9b3e7343531ea2b0387b5e8f4",
    "sign_reference/hello.mp4" to "04b3e656b8fbaef4099e7e22594be5827a024e5635b5ec7004402a3bea7b9436",
    "sign_reference/good_morning.mp4" to "0d8f08e12b553ee14cf34bc9b47a73ec1af9f0a76d4c14e6dd3f7bf151013cb9",
    "sign_reference/thank_you.mp4" to "6c21cbaa1f8d5631c28766e0d017f385b6b544ee4742d220968e9fba7bbec7b7",
    "sign_reference/good_night.mp4" to "18cfc82ce6b2d20da1a61a006ff8b10ea00f6a53d6e8740e5fcd3d76a84071aa",
    "sign_reference/dog.mp4" to "3ad66869ccb2aa303e418ca2071f3a7580793e4c6a837dd99f08ae084e67837a",
    "sign_reference/cat.mp4" to "598c764d3d0d826df0a26c85d2004cc89d2a3ab1292b3404b9b59acea71b5052",
    "sign_reference/bird.mp4" to "291fc8ca3eee48deb372f0d61467a5598e1d7b1187def75d4a6b3b31f92d8566",
    "sign_reference/fish.mp4" to "572a2025f09c7b7aa1c902fd5468cad11bd271bed9b3a4b51e3676df9873ae3c",
    "sign_reference/mother.mp4" to "375d84e26236da28943dec0a02ed50a6ff737a5521d03ffe8ece792f8abc98bf",
    "sign_reference/father.mp4" to "88e39a0636d968e6de2cf2011bc32350cf910b53d4a80c1bae2b03ce6573e01d",
    "sign_reference/friend.mp4" to "fbc359ae1b27d3cd4da9da6b98d909d51231e46f6a48f00408ea2919381f0c1f",
    "sign_reference/teacher.mp4" to "f4a8e8e48aa02e8cff8bf63884ad20c2dceada5f418f4b642d8fdc49204a992c",
    "sign_reference/school.mp4" to "0b244031b3f9e1b118703875ebd53a38184afcb8b7a1b3afa84a83349e1aaa13",
    "sign_reference/hospital.mp4" to "b8867027569f8874c668a543b9dd682ac55120cc9c61cf0eb5d5db7b7f7c7455",
    "sign_reference/doctor.mp4" to "843cd6dfec383173343a53dafaa0adde07d96530ff6875f2ab32d9340c23451f",
    "sign_reference/medicine.mp4" to "e620b3d9051f4d8881e9dbb9b708458020d2c3ab342c44e4341f92ac8cf68220",
    "sign_reference/patient.mp4" to "767d96dfa19ccd7d71bcb9a4ad212cb75466eb609d47215ebd7a3cf442a651ce",
    "sign_reference/sick.mp4" to "5f9cbd1a1c20ac9e885cecefcdae186e0fec6e4db9cc17073044f0def82b8910",
    "sign_reference/healthy.mp4" to "02df191d8698bbade06fd379e3a31f8e5dc550971a3a0eb8439cc3a58d0d0aaa",
    "sign_reference/weak.mp4" to "68b0357cb5c93b4a5e9ffba46a8c0051cf6a764e3bf48ac631e9beae4ec70887",
    "sign_reference/cold.mp4" to "6d9d5bc5bb8edf9d37f380b6cd8a82dd7b691a28a060224499c94c63a3a9eb9c",
    "sign_reference/hot.mp4" to "87bb5ab34df1c252c3127e127cc06b47edf6bbdec6ff7bf0a171f65bbf9ae984",
    "sign_reference/bathroom.mp4" to "a021933e68f330346fa4337ed8c8f7b1d54726835e100ea1c3ff45419c1f6b49",
    "sign_reference/family.mp4" to "36ee096425e3491f272a15d1fa807cfad9e1e953cbb025f32e7e34242bd37486",
    "sign_reference/exercise.mp4" to "176063f64f6cae2277bde1d421921ae2ce3e485933e9beda3b4fdf5461267cba",
    "sign_reference/doctor_alt.mp4" to "2bfb378f24d2194c629c20a7c6f201d2c2529aaabf7082b37002592b807699ac",
    "sign_reference/hospital_alt.mp4" to "aa4aeb6ed472cd1361de17a771e6ae13ed611ef43f726bddff8f8bd826c6b008",
    "sign_reference/medicine_alt.mp4" to "6833ce206f22ee549a299f854987a2f734f9b9a71f4ab90f02e441ee88bfe81f",
    "sign_reference/patient_alt.mp4" to "0960a01a360235cb0bf3504f16ee95c48f1dcce0ed859b982d3a6784f9f8a3ab",
    "sign_reference/sick_alt.mp4" to "d392e368c078bbfba4cd471736be602965916b80e49334243eae7dbe5adc1c7e",
    "tessdata/eng.traineddata" to "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
    "tessdata/hin.traineddata" to "4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825",
    "voice/vosk-model-small-en-us-0.15.zip" to "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498",
    "voice/vosk-model-spk-0.4.zip" to "a74d8f51144484813e16af689bb0f916b7a111e2347f467c4933c1166097b5a7"
)
val verifyModels by tasks.registering {
    inputs.files(modelHashes.keys.map { file("src/main/assets/$it") })
    doLast {
        modelHashes.forEach { (name, expected) ->
            val model = file("src/main/assets/$name")
            check(model.isFile) { "Missing offline model $name" }
            val digest = MessageDigest.getInstance("SHA-256").digest(model.readBytes())
                .joinToString("") { "%02x".format(it) }
            check(digest == expected) { "Model checksum mismatch for $name" }
        }
    }
}
tasks.named("preBuild") { dependsOn(verifyModels) }

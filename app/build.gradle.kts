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
        versionCode = 5
        versionName = "0.5.0"
        buildConfigField("String", "VOICE_BACKEND_URL", "\"$voiceBackendUrl\"")
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    androidResources { noCompress += listOf("tflite", "task") }
}
dependencies {
    implementation("com.google.mediapipe:tasks-audio:0.10.21")
    implementation("com.google.mediapipe:tasks-vision:0.10.21")
    implementation("com.google.mediapipe:tasks-text:0.10.21")
    implementation("com.google.ar:core:1.48.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("cz.adaptech.tesseract4android:tesseract4android:4.9.0")
    implementation("com.alphacephei:vosk-android:0.3.75")
    testImplementation("junit:junit:4.13.2")
}


val modelHashes = mapOf(
    "yamnet.tflite" to "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf",
    "efficientdet_lite0_int8.tflite" to "0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb",
    "face_landmarker.task" to "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
    "universal_sentence_encoder.tflite" to "89ad3c74175dd8caa398cc22b657296d94302d20c525c12b58b29420f7249749",
    "hand_landmarker.task" to "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
    "pose_landmarker_lite.task" to "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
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

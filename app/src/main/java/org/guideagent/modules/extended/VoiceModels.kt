package org.guideagent.modules.extended

import android.content.Context
import android.os.Build
import java.io.File
import java.util.concurrent.CancellationException
import java.util.zip.ZipInputStream

/** Provisions Vosk's packaged model archives into app-private storage, entirely offline. */
internal object VoiceModels {
    const val UNSUPPORTED_MESSAGE = "This device cannot run the bundled speech model. Use a phone with native ARM support for this feature."

    // The x86 Android native bridge aborts with SIGILL while initializing the ARM64 decoder.
    // Check both ABIs before loading native code. A real ARM phone or a native x86 build can proceed.
    fun isSupported(context: Context): Boolean {
        val nativeHost = Build.SUPPORTED_ABIS.firstOrNull().orEmpty()
        val installedAbi = context.applicationInfo.nativeLibraryDir?.substringAfterLast('/').orEmpty()
        return !(nativeHost.startsWith("x86") && installedAbi.startsWith("arm64"))
    }

    internal const val SPEECH_MODEL = "vosk-model-small-en-us-0.15"
    internal const val SPEAKER_MODEL = "vosk-model-spk-0.4"
    private val speechFiles = listOf("am/final.mdl", "graph/HCLr.fst", "graph/Gr.fst",
        "graph/disambig_tid.int", "graph/phones/word_boundary.int", "conf/model.conf", "conf/mfcc.conf",
        "ivector/final.dubm", "ivector/final.ie", "ivector/final.mat", "ivector/splice.conf",
        "ivector/global_cmvn.stats", "ivector/online_cmvn.conf")
    private val speakerFiles = listOf("final.ext.raw", "mfcc.conf", "mean.vec", "transform.mat")

    @Synchronized fun paths(context: Context, active: () -> Boolean): Pair<File, File> {
        val speech = speechPath(context, active)
        val speaker = unpack(context, speech.parentFile!!, SPEAKER_MODEL, speakerFiles, active)
        return speech to speaker
    }

    @Synchronized fun speechPath(context: Context, active: () -> Boolean): File {
        check(isSupported(context)) { UNSUPPORTED_MESSAGE }
        val directory = File(context.noBackupFilesDir, "offline_voice_models")
        check(directory.isDirectory || directory.mkdirs()) { "Cannot prepare voice models" }
        return unpack(context, directory, SPEECH_MODEL, speechFiles, active)
    }

    private fun unpack(context: Context, directory: File, name: String, required: List<String>,
                       active: () -> Boolean): File {
        ensureActive(active)
        val target = File(directory, name)
        if (ready(target, required)) return target
        val temporary = File(directory, ".$name.partial")
        if (temporary.exists()) check(temporary.deleteRecursively()) { "Cannot prepare voice model" }
        check(temporary.mkdir())
        try {
            val rootPath = temporary.canonicalPath + File.separator
            val buffer = ByteArray(32 * 1024)
            var extracted = 0L
            context.assets.open("voice/$name.zip").use { raw ->
                ZipInputStream(raw).use { archive ->
                    while (true) {
                        ensureActive(active)
                        val entry = archive.nextEntry ?: break
                        check(entry.name.startsWith("$name/")) { "Unexpected voice model archive path" }
                        val relative = entry.name.removePrefix("$name/")
                        if (relative.isEmpty()) continue
                        val output = File(temporary, relative).canonicalFile
                        check(output.path.startsWith(rootPath)) { "Invalid voice model archive path" }
                        if (entry.isDirectory) {
                            check(output.isDirectory || output.mkdirs())
                        } else {
                            val parent = output.parentFile ?: error("Invalid voice model file")
                            check(parent.isDirectory || parent.mkdirs())
                            output.outputStream().use { destination ->
                                while (true) {
                                    ensureActive(active)
                                    val count = archive.read(buffer)
                                    if (count < 0) break
                                    extracted += count
                                    check(extracted <= 128L * 1024 * 1024) { "Voice model archive exceeds size limit" }
                                    destination.write(buffer, 0, count)
                                }
                            }
                        }
                        archive.closeEntry()
                    }
                }
            }
            ensureActive(active)
            File(temporary, ".complete").writeText(name)
            check(ready(temporary, required)) { "Offline voice model incomplete" }
            if (target.exists()) check(target.deleteRecursively())
            check(temporary.renameTo(target)) { "Cannot finish preparing voice model" }
            return target
        } finally {
            if (temporary.exists()) temporary.deleteRecursively()
        }
    }

    private fun ready(directory: File, required: List<String>): Boolean =
        File(directory, ".complete").isFile && required.all {
            val modelFile = File(directory, it)
            modelFile.isFile && modelFile.length() > 0
        }

    private fun ensureActive(active: () -> Boolean) {
        if (!active()) throw CancellationException()
    }
}

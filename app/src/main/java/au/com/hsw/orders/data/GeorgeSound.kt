package au.com.hsw.orders.data

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import androidx.core.content.ContextCompat
import au.com.hsw.orders.domain.MAX_RECORD_SECONDS
import au.com.hsw.orders.domain.VoiceInfo
import au.com.hsw.orders.domain.localVoice
import au.com.hsw.orders.domain.pieces
import au.com.hsw.orders.domain.speakable
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlin.math.sqrt

private const val RATE = 16_000
private const val FRAME = RATE / 20 // 50 ms of samples: the loudness is read as often as the web reads it

/**
 * One recording from the microphone (the web's startRecording): 16 kHz mono, encoded on the phone as AAC in an .m4a file, which the speech
 * service accepts. onLevel gets the loudness (the RMS of the samples, 0 to 1) and the milliseconds since the start, every 50 ms, on the
 * recording's own thread. It stops by itself after a minute and calls onLimit.
 */
class Recording internal constructor(private val dir: File, source: Int, private val onLevel: (Double, Double) -> Unit, private val onLimit: () -> Unit) {
    private val file = File(dir, "george-${System.nanoTime()}.m4a")
    @SuppressLint("MissingPermission") // asked before every recording
    private val record = AudioRecord(source, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), FRAME * 2 * 4))
    @Volatile private var running = true
    @Volatile private var wrote = false
    private val finished = CompletableDeferred<Unit>()
    private val main = Handler(Looper.getMainLooper())

    init {
        if (record.state != AudioRecord.STATE_INITIALIZED) { record.release(); throw IllegalStateException("No microphone") }
        record.startRecording()
        if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) { record.release(); throw IllegalStateException("No microphone") }
        Thread({ run() }, "george-recording").start()
    }

    private fun run() {
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        val muxer = MediaMuxer(file.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        var track = -1
        val info = MediaCodec.BufferInfo()
        fun drain(end: Boolean) {
            var tries = 0
            while (true) {
                val i = codec.dequeueOutputBuffer(info, if (end) 10_000 else 0)
                when {
                    i == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!end || ++tries > 200) return
                    i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> { track = muxer.addTrack(codec.outputFormat); muxer.start() }
                    i >= 0 -> {
                        val buf = codec.getOutputBuffer(i)!!
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
                        if (info.size > 0 && track >= 0) { buf.position(info.offset); buf.limit(info.offset + info.size); muxer.writeSampleData(track, buf, info); wrote = true }
                        codec.releaseOutputBuffer(i, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                    }
                }
            }
        }
        try {
            codec.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 32_000)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, FRAME * 2 * 4)
            }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            val frame = ShortArray(FRAME)
            var samples = 0L
            while (running) {
                val n = record.read(frame, 0, FRAME)
                if (n <= 0) { if (n < 0) break else continue }
                var sum = 0.0
                for (k in 0 until n) { val s = frame[k] / 32768.0; sum += s * s }
                val ms = samples * 1000.0 / RATE
                onLevel(sqrt(sum / n), ms)
                val bytes = ByteBuffer.allocate(n * 2).order(ByteOrder.LITTLE_ENDIAN).apply { asShortBuffer().put(frame, 0, n) }
                while (bytes.hasRemaining()) {
                    val i = codec.dequeueInputBuffer(10_000)
                    if (i < 0) { drain(false); continue }
                    val input = codec.getInputBuffer(i)!!
                    val take = minOf(input.remaining(), bytes.remaining())
                    val slice = bytes.duplicate().apply { limit(position() + take) }
                    input.put(slice); bytes.position(bytes.position() + take)
                    codec.queueInputBuffer(i, 0, take, samples * 1_000_000L / RATE, 0)
                }
                samples += n
                drain(false)
                if (samples >= MAX_RECORD_SECONDS * RATE.toLong()) { running = false; main.post(onLimit) }
            }
            val i = codec.dequeueInputBuffer(10_000)
            if (i >= 0) codec.queueInputBuffer(i, 0, 0, samples * 1_000_000L / RATE, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            drain(true)
        } catch (_: Exception) {
            wrote = false // a broken recording is never sent
        } finally {
            runCatching { record.stop() }; record.release()
            runCatching { codec.stop() }; codec.release()
            runCatching { if (track >= 0) muxer.stop() }; runCatching { muxer.release() }
            finished.complete(Unit)
        }
    }

    /** The recording as base64 to send, or null when nothing was recorded. */
    suspend fun stop(): Audio? {
        running = false
        finished.await()
        return withContext(Dispatchers.IO) {
            try { if (wrote && file.length() > 0) Audio(Base64.encodeToString(file.readBytes(), Base64.NO_WRAP), "m4a") else null } finally { file.delete() }
        }
    }

    /** Throws the recording away. */
    fun cancel() {
        running = false
        CoroutineScope(Dispatchers.IO).launch { finished.await(); file.delete() }
    }
}

/**
 * The microphone and the speaker for George: the web's voice.ts. Reading answers aloud uses only a voice that runs on the phone (one that needs the
 * network would send the words away). Talk mode plays George's natural voice from the speech service, and falls back to the phone's own voice.
 */
@Singleton
class GeorgeSound @Inject constructor(@ApplicationContext private val context: Context) {
    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var tts: TextToSpeech? = null
    private val _canSpeak = MutableStateFlow(false)
    /** A voice on the phone can read answers aloud. */
    val canSpeak: StateFlow<Boolean> = _canSpeak.asStateFlow()
    private var saying = 0 // a newer answer, or hush, makes anything still on its way count for nothing
    private var player: MediaPlayer? = null
    private var onDeviceEnd: (() -> Unit)? = null

    /** Starts the phone's voice once, so the read-aloud switch knows whether it can be offered. */
    fun prepare() {
        if (tts != null) return
        tts = TextToSpeech(context) { status ->
            val t = tts ?: return@TextToSpeech
            if (status != TextToSpeech.SUCCESS) return@TextToSpeech
            val voices = runCatching { t.voices.orEmpty().toList() }.getOrDefault(emptyList())
            val chosen = localVoice(voices.map { VoiceInfo(it.locale.toLanguageTag(), !it.isNetworkConnectionRequired, it.name) })
            val voice = chosen?.let { c -> voices.firstOrNull { it.name == c.name } }
            if (voice != null) { t.voice = voice; _canSpeak.value = true }
            t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) = Unit
                override fun onDone(id: String?) { main.post { if (id == "$saying") onDeviceEnd?.let { onDeviceEnd = null; it() } } }
                @Deprecated("Deprecated in Java") override fun onError(id: String?) { onDone(id) }
            })
        }
    }

    fun canRecord(): Boolean = context.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)
    fun mayRecord(): Boolean = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** Starts recording. forBarge: listening while George speaks, with the phone's echo cancelling so he does not hear himself. Throws when there is no microphone. */
    fun startRecording(onLevel: (Double, Double) -> Unit, onLimit: () -> Unit, forBarge: Boolean = false): Recording {
        if (!mayRecord()) throw IllegalStateException("No permission")
        val source = if (forBarge) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.VOICE_RECOGNITION
        return Recording(context.cacheDir, source, onLevel, onLimit)
    }

    /** Reads text aloud with the phone's own voice. onSilent: no voice could be had (onEnd still follows). */
    fun speak(text: String, onEnd: () -> Unit = {}, onSilent: () -> Unit = {}) {
        val words = speakable(text)
        if (words.isEmpty()) { onEnd(); return }
        val t = tts
        if (t == null || !_canSpeak.value) { onSilent(); onEnd(); return }
        onDeviceEnd = onEnd
        t.speak(words, TextToSpeech.QUEUE_FLUSH, null, "$saying")
    }

    /** Says an answer in George's natural voice, in up to two pieces asked for together and played in order; the phone's voice takes over if a piece cannot be had. */
    fun say(text: String, clip: suspend (String) -> String, onEnd: () -> Unit, onSilent: () -> Unit = {}) {
        hush()
        val mine = saying
        val parts = pieces(text)
        scope.launch {
            val clips = parts.map { p -> async { runCatching { clip(p) } } }
            for ((i, c) in clips.withIndex()) {
                val data = c.await().getOrNull()
                if (mine != saying) return@launch
                val played = data != null && play(data, mine)
                if (mine != saying) return@launch
                if (!played) { speak(parts.drop(i).joinToString(" "), onEnd, onSilent); return@launch }
            }
            onEnd()
        }
    }

    private suspend fun play(base64: String, mine: Int): Boolean {
        val f = withContext(Dispatchers.IO) { File(context.cacheDir, "george-say-$mine.mp3").apply { writeBytes(Base64.decode(base64, Base64.DEFAULT)) } }
        return try {
            suspendCancellableCoroutine { c ->
                val p = MediaPlayer()
                player = p
                p.setOnCompletionListener { if (c.isActive) c.resume(true) }
                p.setOnErrorListener { _, _, _ -> if (c.isActive) c.resume(false); true }
                try { p.setDataSource(f.path); p.setOnPreparedListener { it.start() }; p.prepareAsync() } catch (_: Exception) { if (c.isActive) c.resume(false) }
                c.invokeOnCancellation { runCatching { p.release() } }
            }
        } finally {
            player?.let { runCatching { it.release() } }; player = null
            f.delete()
        }
    }

    /** Stops whatever is being said. */
    fun hush() {
        saying++
        onDeviceEnd = null
        player?.let { runCatching { it.stop() }; runCatching { it.release() } }; player = null
        tts?.stop()
    }
}

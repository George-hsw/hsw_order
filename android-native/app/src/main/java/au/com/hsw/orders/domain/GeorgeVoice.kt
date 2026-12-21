package au.com.hsw.orders.domain

// Talking to George, the parts that are plain logic: the web app's src/lib/ai/voice.ts. When a spoken question is over, when someone has talked
// over George, how an answer is said and in how many pieces. The microphone and the speaker are in data/GeorgeVoice.kt.

const val MAX_RECORD_SECONDS = 60

private const val PAUSE_MS = 1000 // this much quiet after speech ends the question: long enough for a breath, short enough that George answers promptly
private const val GIVE_UP_MS = 8000 // this long with no speech at all ends the turn with nothing sent
private const val BURST_MS = 150 // a shorter burst of sound is a click or a knock and counts for nothing
private const val SPEECH_MS = 350 // this much speech in all before a recording is worth sending

enum class TurnVerdict { Wait, Send, Quit }

/** Decides from the microphone's loudness (0 to 1, the RMS of the samples) when a spoken question is over. The bar for speech rises with steady background noise. */
fun turnWatcher(): (Double, Double) -> TurnVerdict {
    var floor = 1.0; var voiced = 0.0; var burst = 0.0; var previous = 0.0; var lastVoice = 0.0
    return { level, ms ->
        floor = minOf(floor, level)
        if (level > minOf(maxOf(floor * 3, 0.02), 0.08)) {
            val step = ms - previous
            val counted = burst >= BURST_MS
            burst += step
            if (burst >= BURST_MS) { voiced += if (counted) step else burst; lastVoice = ms }
        } else burst = 0.0
        previous = ms
        if (voiced >= SPEECH_MS) { if (ms - lastVoice >= PAUSE_MS) TurnVerdict.Send else TurnVerdict.Wait }
        else if (ms >= GIVE_UP_MS) TurnVerdict.Quit else TurnVerdict.Wait
    }
}

/** While George speaks: true once someone has talked over him. The bar is higher and longer than for a question. */
fun bargeWatcher(): (Double, Double) -> Boolean {
    var since = -1.0
    return { level, ms ->
        if (ms < 600 || level < 0.12) { since = -1.0; false }
        else { if (since < 0) since = ms; ms - since >= 400 }
    }
}

/** A voice on the phone that can be used: its language, whether it runs on the phone, and its name. */
data class VoiceInfo(val lang: String, val local: Boolean, val name: String)

/** Only voices that run on the phone (one that needs the network would send the text away), Australian first. */
fun localVoice(voices: List<VoiceInfo>): VoiceInfo? {
    val local = voices.filter { it.local && Regex("^en\\b|^en-", RegexOption.IGNORE_CASE).containsMatchIn(it.lang) }
    return local.firstOrNull { Regex("en-AU", RegexOption.IGNORE_CASE).containsMatchIn(it.lang) }
        ?: local.firstOrNull { Regex("en-GB", RegexOption.IGNORE_CASE).containsMatchIn(it.lang) } ?: local.firstOrNull()
}

// Talk mode speaks like a local. Code adds a few words around an answer and never rewrites it, so a figure cannot change.
private val OPENERS = listOf("Righto.", "No worries.", "Too easy.", "Here you go, mate.")
private val SWAPS = listOf(Regex("^You are welcome\\.") to "No worries, mate.", Regex("^Bye for now\\.") to "See ya later.", Regex("^Sorry, I did not quite get that\\.") to "Sorry mate, I didn’t quite catch that.")
// An answer that says something is missing or could not be done gets no cheery opener.
private val NOT_CHEERY = Regex("^(sorry|i (am|could|can|do|did)|there (is|are) no|you have no|that\\b)", RegexOption.IGNORE_CASE)

/** plain: a real answer, not a refusal or a failure (those are said exactly as written). turn picks the opener, so it varies. */
fun aussie(text: String, plain: Boolean, turn: Int): String {
    SWAPS.firstOrNull { it.first.containsMatchIn(text) }?.let { (from, to) -> return from.replaceFirst(text, to) }
    return if (!plain || text.isEmpty() || NOT_CHEERY.containsMatchIn(text)) text else "${OPENERS[turn % OPENERS.size]} $text"
}

/** Answers as they should sound: no source markers or markup read out. */
fun speakable(text: String): String = text.replace(Regex("\\[\\d+]"), "").replace(Regex("[*_#`>]"), "").replace(Regex("\\s+"), " ").trim().take(600)

/** An answer in at most two pieces, so a long one starts playing while the rest is still being made. A decimal point never splits. */
fun pieces(text: String): List<String> {
    val words = speakable(text)
    if (words.isEmpty()) return emptyList()
    val cut = if (words.length > 110) Regex("[.!?] (?=[A-Z])").findAll(words).map { it.range.first + 1 }.firstOrNull { it >= 25 } else null // a short first piece is made and starts playing sooner
    return if (cut != null) listOf(words.substring(0, cut), words.substring(cut + 1)) else listOf(words)
}

/** Said after an answer that came with something to look at and save. */
const val CHECK_THE_CHAT = "Have a squiz in the chat."

const val NO_VOICE = "I could not say that aloud: no voice is available on this device. The answer is in the chat."

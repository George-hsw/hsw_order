package au.com.hsw.orders.ui.screens

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import au.com.hsw.orders.data.FunctionError
import au.com.hsw.orders.data.GeorgeBridge
import au.com.hsw.orders.data.GeorgePhotos
import au.com.hsw.orders.data.Usage
import au.com.hsw.orders.data.GeorgeReminders
import au.com.hsw.orders.data.GeorgeRepository
import au.com.hsw.orders.data.GeorgeSound
import au.com.hsw.orders.data.MemoryRow
import au.com.hsw.orders.data.QuoteError
import au.com.hsw.orders.data.Recording
import au.com.hsw.orders.domain.ChatSummary
import au.com.hsw.orders.domain.Chip
import au.com.hsw.orders.domain.Choice
import au.com.hsw.orders.domain.Conf
import au.com.hsw.orders.domain.DraftCard
import au.com.hsw.orders.domain.DraftMeta
import au.com.hsw.orders.domain.DraftResult
import au.com.hsw.orders.domain.FlowReply
import au.com.hsw.orders.domain.GeorgeEvent
import au.com.hsw.orders.domain.GeorgeStart
import au.com.hsw.orders.domain.Measured
import au.com.hsw.orders.domain.CHECK_THE_CHAT
import au.com.hsw.orders.domain.NO_VOICE
import au.com.hsw.orders.domain.QuoteCard
import au.com.hsw.orders.domain.QuoteContext
import au.com.hsw.orders.domain.QuoteFlow
import au.com.hsw.orders.domain.QuoteStep
import au.com.hsw.orders.domain.ReportCard
import au.com.hsw.orders.domain.Turn
import au.com.hsw.orders.domain.TurnVerdict
import au.com.hsw.orders.domain.Who
import au.com.hsw.orders.domain.agentForPage
import au.com.hsw.orders.domain.answerFlow
import au.com.hsw.orders.domain.applyDraft
import au.com.hsw.orders.domain.aussie
import au.com.hsw.orders.domain.bargeWatcher
import au.com.hsw.orders.domain.byTime
import au.com.hsw.orders.domain.chartAsk
import au.com.hsw.orders.domain.chartFor
import au.com.hsw.orders.domain.draftLines
import au.com.hsw.orders.domain.flowSummary
import au.com.hsw.orders.domain.nextChips
import au.com.hsw.orders.domain.readLabel
import au.com.hsw.orders.domain.reshape
import au.com.hsw.orders.domain.shaped
import au.com.hsw.orders.domain.staleNote
import au.com.hsw.orders.domain.startFlow
import au.com.hsw.orders.domain.startIntent
import au.com.hsw.orders.domain.statusFor
import au.com.hsw.orders.domain.toShown
import au.com.hsw.orders.domain.turnWatcher
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.time.LocalDateTime
import javax.inject.Inject
import kotlin.math.min

enum class VoiceState { Idle, Starting, Recording, Hearing }

/** Talk mode's stages: what the screen says, and what tapping the star does (the web's SAYS and TAP). */
enum class TalkStage(val says: String, val tap: String) {
    Starting("Starting the microphone…", "Starting"), Listening("Listening", "Send now"), Thinking("Hang on a tick…", "Thinking"),
    Speaking("George is speaking", "Stop George and talk"), Paused("Paused", "Start talking"),
}

/** An answer as talk mode says it. check: something to look at in the chat; plain: a real answer, not a refusal or failure. */
data class Spoken(val text: String, val check: Boolean, val plain: Boolean)

/** A photo waiting to be sent. line: the label codes read on the phone (the photo itself stays on the phone for this). */
class Attached(val thumb: ImageBitmap, val dataUrl: String, val line: Deferred<String>)

private data class Request(val text: String, val image: String?, val line: String)

private const val ALOUD_KEY = "hsw.george.aloud"
private const val BARGE_KEY = "hsw:george:barge" // may George be talked over on this phone (off unless chosen)
private const val MIC_OFF = "The microphone is not available. Allow it for this app, or type your question."

/**
 * George, the assistant (the web's George.tsx and GeorgeTalk.tsx). The star only appears when the server says George is switched on for this person;
 * the suggestions come from the server too. Every answer is the server's: this screen only shows it, and anything an answer prepares (a draft
 * order, a reminder, a quote) is saved only when the person taps Add or Save, as themselves.
 */
@HiltViewModel
class GeorgeViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val repo: GeorgeRepository,
    private val photos: GeorgePhotos,
    private val reminders: GeorgeReminders,
    val sound: GeorgeSound,
) : ViewModel() {
    private val prefs = context.getSharedPreferences("george", Context.MODE_PRIVATE)
    private val main = Handler(Looper.getMainLooper())
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages.asSharedFlow()
    private fun toast(text: String) { _messages.tryEmit(text) }

    var start by mutableStateOf<GeorgeStart?>(null); private set // null: not available, so nothing shows
    var open by mutableStateOf(false); private set
    var peek by mutableStateOf(false) // the star is tapped and its suggestions are showing
    var turns by mutableStateOf<List<Turn>>(emptyList()); private set
    var text by mutableStateOf("")
    var busy by mutableStateOf(false); private set
    var attached by mutableStateOf<Attached?>(null)
    var preparing by mutableStateOf(false); private set
    var measuring by mutableStateOf(false)
    var view by mutableStateOf("chat"); private set
    var chats by mutableStateOf<List<ChatSummary>?>(null); private set // null: loading
    var memory by mutableStateOf<List<MemoryRow>>(emptyList()); private set
    var making by mutableStateOf(false); private set // a quote or customer order is being made by chatting
    var voice by mutableStateOf(VoiceState.Idle); private set
    var aloud by mutableStateOf(prefs.getBoolean(ALOUD_KEY, false)); private set
    var hint by mutableStateOf(agentForPage(GeorgeBridge.page.value)); private set // the agent for the screen the person is on

    private var next = 1.0
    private var chatId: String? = null // the stored chat this conversation belongs to; the server gives it back after the first answer
    private var told: String? = null // the screen's store as of the last answered question: a different one now outranks the store the chat was about
    private var last: Request? = null
    private var recording: Recording? = null
    // A quote or customer order being made by chatting (quoteFlow). It runs on the phone: nothing typed during it goes to the server or a model.
    private var flow: QuoteFlow? = null
    private var flowData: Pair<QuoteContext, Map<String, String>>? = null

    init {
        viewModelScope.launch {
            // Ask the database first (a cheap call): only people the assistant is switched on for wake the assistant function at all.
            val s = if (repo.aiOk()) repo.api.loadChips(hint) else null
            start = s
            GeorgeBridge.setAvailable(s != null)
            if (s != null) {
                sound.prepare()
                repo.openReminders()?.let(reminders::sync) // reminders saved anywhere are notified on this phone when they fall due
            }
        }
        // The suggestions follow the screen: when the person moves to another one, ask for the chips that fit it.
        viewModelScope.launch {
            GeorgeBridge.page.collect { page ->
                val h = agentForPage(page)
                if (h == hint) return@collect
                hint = h
                if (start == null) return@collect
                repo.api.loadChips(h)?.let { start = it }
            }
        }
        // Other screens can hand George a question ("Ask George about this item"); they only offer it while George is available.
        viewModelScope.launch {
            GeorgeBridge.asks.collect { t -> peek = false; view = "chat"; open = true; if (!busy) send(t) }
        }
    }

    override fun onCleared() {
        GeorgeBridge.setAvailable(false)
        recording?.cancel(); drop(); sound.hush()
    }

    fun chips(): List<Chip> = start?.let { byTime(it.chips, LocalDateTime.now(), hint) } ?: emptyList()
    fun follow(): List<Chip> = nextChips(chips(), turns.filter { it.who == Who.Me }.map { it.text }, turns.lastOrNull { it.who == Who.George && it.agent != null }?.agent)
    fun lastCard(): Double? = turns.lastOrNull { it.card != null }?.id
    fun lastGeorge(): Double? = turns.lastOrNull { it.who == Who.George && it.text.isNotEmpty() }?.id // the rating buttons belong to the newest answer only

    fun enter() { peek = false; open = true }
    fun close() { recording?.cancel(); recording = null; voice = VoiceState.Idle; stopTalk(); sound.hush(); open = false }

    fun toggleAloud() {
        aloud = !aloud
        if (!aloud) sound.hush()
        prefs.edit().putBoolean(ALOUD_KEY, aloud).apply()
    }

    // ---------- Earlier chats ----------

    fun newChat() {
        if (busy) return
        stopTalk(); sound.hush(); endFlow(); turns = emptyList(); chatId = null; told = null; last = null; view = "chat"
    }

    fun toggleHistory() { if (view == "history") view = "chat" else showHistory() }

    private fun showHistory() {
        stopTalk(); view = "history"; chats = null
        viewModelScope.launch { memory = repo.memory() }
        viewModelScope.launch { chats = repo.listChats() }
    }

    fun reopen(c: ChatSummary) {
        if (busy) return
        viewModelScope.launch {
            val stored = repo.openChat(c.id)
            if (stored == null) { toast("That chat could not be opened."); chats = chats.orEmpty().filter { it.id != c.id }; return@launch }
            endFlow(); turns = toShown(stored); next = stored.size * 2 + 2.0; chatId = c.id; told = null; last = null; view = "chat"
        }
    }

    /** After the person confirmed. */
    fun remove(c: ChatSummary) {
        viewModelScope.launch {
            if (!repo.deleteChat(c.id)) { toast("Could not delete that chat."); return@launch }
            chats = chats.orEmpty().filter { it.id != c.id }
            if (chatId == c.id) { turns = emptyList(); chatId = null }
        }
    }

    fun changeMemory(row: MemoryRow, value: String) {
        viewModelScope.launch {
            if (!repo.changeMemory(row.key, value)) { toast("Could not change that."); return@launch }
            memory = memory.map { if (it.key == row.key) it.copy(value = value) else it }
        }
    }

    fun forgetMemory(row: MemoryRow) {
        viewModelScope.launch {
            if (!repo.forgetMemory(row.key)) { toast("Could not forget that."); return@launch }
            memory = memory.filter { it.key != row.key }
            toast("Forgotten.")
        }
    }

    // ---------- A photo ----------

    fun attach(uri: Uri) {
        if (!photos.usable(uri)) { toast("Choose a photo (JPEG, PNG or WebP)."); return }
        preparing = true
        viewModelScope.launch {
            try {
                val p = photos.prepare(uri)
                attached = Attached(p.bitmap.asImageBitmap(), p.dataUrl, viewModelScope.async { readLabel { photos.text(p.bitmap) }.second })
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                toast(e.message ?: "That photo could not be used.")
            } finally { preparing = false }
        }
    }

    fun cameraFile(): Uri = photos.cameraFile()

    suspend fun measure(uri: Uri): Measured {
        if (!photos.usable(uri)) throw FunctionError("Choose a photo (JPEG, PNG or WebP).")
        val p = try { photos.prepare(uri) } catch (e: IllegalArgumentException) { throw FunctionError(e.message ?: "That photo could not be used.") }
        return repo.api.measure(p.dataUrl) // shrunk on this phone before it is sent
    }

    // ---------- Asking ----------

    fun pick(c: Chip) { if (c.prefill) text = c.question else send(c.question) }
    fun send(message: String) { viewModelScope.launch { sendNow(message) } }

    private suspend fun sendNow(message: String) {
        val q = message.trim()
        if (busy || preparing || (q.isEmpty() && attached == null)) return
        val photo = attached
        if (photo == null) {
            if (flow != null) { text = ""; stepFlow(q); return }
            val intent = startIntent(q)
            if (intent != null) { text = ""; beginFlow(q, intent); return }
            // "Line chart?" redraws the chart just shown from the same figures: nothing is looked up again and no model is asked.
            val shape = chartAsk(q)
            val shown = if (shape != null) turns.lastOrNull { it.who == Who.George && it.chart != null }?.chart else null
            if (shape != null && shown != null) {
                val (say, chart) = reshape(shown, shape)
                val id = next; next += 1
                text = ""
                turns = turns + Turn(id, Who.Me, q) + Turn(id + 0.5, Who.George, say, at = System.currentTimeMillis(), revealed = true, chart = chart)
                return
            }
        }
        text = ""; attached = null
        val line = photo?.line?.await() ?: ""
        val s = start ?: return
        // The photo goes to the server only when a vision model is available; the label codes read here travel as plain words either way.
        if (photo != null && !s.photo && line.isEmpty()) toast("Photo search is not switched on, and I could not read a code on the label. Type what you are looking for.")
        if (q.isEmpty() && line.isEmpty() && !(photo != null && s.photo)) return
        run(Request(q, if (photo != null && s.photo) photo.dataUrl else null, line))
    }

    fun retry() { last?.let { r -> turns = turns.filter { !it.failed }; viewModelScope.launch { run(r) } } }

    private fun patch(id: Double, f: (Turn) -> Turn) { turns = turns.map { if (it.id == id) f(it) else it } }

    /** Sends one question. Returns what to say back; with quiet, the caller does the saying. */
    private suspend fun run(req: Request, quiet: Boolean = false, speakTurn: Int? = null, onSpeech: (GeorgeEvent.Speech) -> Unit = {}): Spoken {
        val id = next; next += 1
        last = req
        view = "chat"
        busy = true
        val shown = req.text.ifEmpty { "What is this item?" }
        val answer = id + 0.5
        turns = turns + Turn(id, Who.Me, shown, photo = if (req.image != null) "Photo attached" else if (req.line.isNotEmpty()) "Label read from photo" else null) +
            Turn(answer, Who.George, "", at = System.currentTimeMillis())
        val screen = GeorgeBridge.screen // the store (and vendor) chosen on the screen behind George
        var spoken = "" // the answer's words, to read aloud once it has all arrived
        var instead = "" // what the screen says when there is no answer (refused, or failed)
        var check = false // the answer came with something to look at and save
        var held = false // refused or failed: said exactly as written
        val onEvent = { e: GeorgeEvent ->
            // A reminder or report George prepared reaches the screen as a card to check. George does not save it.
            if (e is GeorgeEvent.ToolEnd) {
                e.result.report?.let { r -> patch(answer) { it.copy(report = ReportCard(e.result.rows ?: emptyList(), r.comparable, r.follow)) } }
                e.result.reminder?.let { r -> patch(answer) { it.copy(reminder = r) } }
            }
            statusFor(e)?.let { s -> patch(answer) { if (it.text.isNotEmpty()) it else it.copy(status = s) } }
            when {
                e is GeorgeEvent.Chat -> { chatId = e.chatId; told = screen.storeId }
                e is GeorgeEvent.Start && e.traceId.isNotEmpty() -> patch(answer) { it.copy(trace = e.traceId, question = shown, agent = e.agent) }
                e is GeorgeEvent.Token -> patch(answer) { it.copy(text = if (it.text.isNotEmpty()) "${it.text} ${e.text}" else e.text) }
                e is GeorgeEvent.ToolEnd && e.result.draft == null && chartFor(e.tool, e.result) != null -> patch(answer) { it.copy(chart = shaped(chartFor(e.tool, e.result), shown) ?: it.chart) }
                e is GeorgeEvent.ToolEnd && e.result.draft != null && e.result.rows != null -> patch(answer) { it.copy(draft = DraftCard(e.result.draft, draftLines(e.result.rows))) }
                e is GeorgeEvent.ToolEnd && e.result.asOf != null -> patch(answer) { it.copy(note = staleNote(e.result.asOf) ?: it.note) }
                e is GeorgeEvent.NoAnswer -> patch(answer) { it.copy(chart = null, report = null, draft = null, reminder = null, note = null) }
                e is GeorgeEvent.Sources -> patch(answer) { it.copy(sources = e.items) }
                e is GeorgeEvent.Confidence -> patch(answer) { it.copy(conf = Conf(e.level, e.reasons)) }
                // A held-back answer is followed by its own plain-words text, so that block says nothing on screen; every other block is the message itself.
                e is GeorgeEvent.Guardrail && e.layer != "output" -> patch(answer) { it.copy(text = e.reason) }
                e is GeorgeEvent.Breakpoint -> patch(answer) { it.copy(text = e.reason) }
                // asking again cannot help when the setup is wrong or the request was refused
                e is GeorgeEvent.Error -> patch(answer) { it.copy(text = e.message, failed = true, noRetry = e.retryable == false) }
                e is GeorgeEvent.End && e.degraded -> patch(answer) { it.copy(note = it.note?.let { n -> "$n. Showing figures only, the assistant is busy." } ?: "Showing figures only, the assistant is busy.") }
            }
        }
        try {
            repo.api.ask(listOf(req.text, req.line).filter { it.isNotEmpty() }.joinToString("\n"), req.image, chatId, hint, screen, screen.storeId != told, speakTurn) { e ->
                when (e) {
                    is GeorgeEvent.Speech -> onSpeech(e)
                    is GeorgeEvent.Token -> spoken = "$spoken ${e.text}"
                    is GeorgeEvent.NoAnswer -> { held = true; check = false }
                    is GeorgeEvent.Breakpoint -> instead = e.reason
                    is GeorgeEvent.Guardrail -> if (e.layer != "output") instead = e.reason
                    is GeorgeEvent.Error -> instead = e.message
                    is GeorgeEvent.ToolEnd -> if (e.result.draft != null || e.result.reminder != null) check = true
                    is GeorgeEvent.End -> if (aloud && !quiet) sound.speak(spoken, {}, { toast(NO_VOICE) })
                    else -> Unit
                }
                if (e is GeorgeEvent.Breakpoint || e is GeorgeEvent.Guardrail || e is GeorgeEvent.Error) held = true
                onEvent(e)
            }
        } catch (e: FunctionError) {
            held = true; instead = e.message ?: "George could not answer. Please try again."
            patch(answer) { it.copy(text = instead, failed = true) }
        } finally { busy = false }
        return Spoken(spoken.trim().ifEmpty { instead }, check, !held)
    }

    fun rate(t: Turn, rating: Int) {
        val trace = t.trace ?: return
        if (t.rated) return
        patch(t.id) { it.copy(rated = true) }
        viewModelScope.launch {
            // A thumbs-down sends this question and answer to be reviewed; a thumbs-up sends only the rating.
            val ok = repo.feedback(trace, rating, if (rating == -1) t.question ?: "" else null, if (rating == -1) t.text else null)
            if (ok) toast(if (rating == 1) "Thanks for letting us know." else "Thanks. This answer will be reviewed.")
            else { toast("Could not save your feedback."); patch(t.id) { it.copy(rated = false) } }
        }
    }

    fun markRevealed(id: Double) { patch(id) { it.copy(revealed = true) } }

    // ---------- Making a quote or customer order by chatting ----------

    private fun endFlow() { flow = null; making = false }

    private fun showReply(shown: String, r: FlowReply) {
        val id = next; next += 1
        flow = if (r.flow.step == QuoteStep.Cancelled) null else r.flow
        making = flow != null
        val card = if (r.review) flowData?.let { QuoteCard(r.flow.quote, flowSummary(r.flow, it.first)) } else null
        turns = turns.map { if (it.options != null) it.copy(options = null) else it } +
            Turn(id, Who.Me, shown) + Turn(id + 0.5, Who.George, r.say, at = System.currentTimeMillis(), revealed = true, options = r.options, card = card)
        view = "chat"
    }

    private suspend fun beginFlow(shown: String, docType: String?) {
        busy = true
        try {
            val data = repo.quoteContext()
            flowData = data
            showReply(shown, startFlow(docType, data.first))
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            toast("Could not start it: the stores or the price list did not load. Try again.")
        } finally { busy = false }
    }

    fun stepFlow(value: String, shown: String = value) { val f = flow; val d = flowData; if (f != null && d != null) showReply(shown, answerFlow(f, value, d.first)) }

    /** Saves the document made by chatting. Returns its number; throws with a plain message. */
    suspend fun saveFlow(): String {
        val f = flow; val d = flowData
        val storeId = if (f != null && d != null) d.second[f.quote.storeName] else null
        if (f == null || d == null || storeId == null) throw QuoteError("This one can no longer be saved. Start it again.")
        val number = repo.saveNewDocument(f.quote, storeId) { q -> flowSummary(f.copy(quote = q), d.first) }
        endFlow()
        turns = turns.map { if (it.options != null) it.copy(options = null) else it } // it is saved: nothing left to add to it
        return number
    }

    // ---------- Cards ----------

    suspend fun addDraft(meta: DraftMeta, rows: List<Choice>): DraftResult = applyDraft(meta.storeId, meta.vendorNo, rows, repo.draftDeps)
    fun markDraft(meta: DraftMeta, status: String) { viewModelScope.launch { repo.markDraft(meta.id, status) } }

    /** "" when saved (and set to notify on this phone when due), else why not. */
    suspend fun saveReminder(words: String, due: Instant): String {
        val why = repo.saveReminder(words, due)
        if (why.isEmpty()) { repo.openReminders()?.let(reminders::sync); GeorgeBridge.remindersChanged() } // the bell looks again
        return why
    }

    // ---------- Voice: a spoken question comes back into the message box, to be checked before it is sent ----------

    fun mic() {
        if (voice == VoiceState.Recording) { finishRecording(); return }
        if (voice != VoiceState.Idle) return
        sound.hush()
        voice = VoiceState.Starting
        try { recording = sound.startRecording({ _, _ -> }, { finishRecording() }); voice = VoiceState.Recording }
        catch (_: Exception) { voice = VoiceState.Idle; toast(MIC_OFF) }
    }

    fun micRefused() = toast(MIC_OFF)

    private fun finishRecording() {
        val r = recording ?: return
        recording = null
        voice = VoiceState.Hearing
        viewModelScope.launch {
            try {
                val audio = r.stop()
                if (audio == null) { toast("Nothing was recorded. Try again."); return@launch }
                val words = repo.api.transcribe(audio)
                text = (if (text.trim().isNotEmpty()) "${text.trim()} $words" else words).take(500)
            } catch (e: FunctionError) { toast(e.message ?: "Voice did not work. Type your question instead.") }
            catch (e: Exception) { if (e is CancellationException) throw e; toast("Voice did not work. Type your question instead.") }
            finally { voice = VoiceState.Idle }
        }
    }

    // ---------- Talk mode: listen until the person pauses, send, say the answer, listen again. Everything said is also in the chat. ----------

    var talking by mutableStateOf(false); private set
    var talkStage by mutableStateOf(TalkStage.Starting); private set
    var heard by mutableStateOf(""); private set
    var reply by mutableStateOf(""); private set
    var problem by mutableStateOf(""); private set
    var level by mutableFloatStateOf(0f); private set
    var barge by mutableStateOf(prefs.getBoolean(BARGE_KEY, false)); private set
    private var talkRec: Recording? = null
    private var turnNo = 0 // a newer turn, or closing, makes anything still on its way from an older one count for nothing
    private var answered = 0 // picks a different opener each time

    fun chooseBarge(on: Boolean) { barge = on; prefs.edit().putBoolean(BARGE_KEY, on).apply() }

    fun startTalk() { sound.hush(); view = "chat"; talking = true; heard = ""; reply = ""; problem = ""; listen() }
    fun stopTalk() { if (!talking) return; drop(); talking = false }

    private fun drop() { turnNo++; talkRec?.cancel(); talkRec = null; sound.hush(); level = 0f }
    private fun pause(why: String = "") { drop(); problem = why; talkStage = TalkStage.Paused }

    private fun listen() {
        drop()
        val mine = turnNo
        problem = ""; talkStage = TalkStage.Starting
        val watch = turnWatcher()
        var ended = false
        fun end(send: Boolean) {
            if (ended || mine != turnNo) return
            ended = true
            if (send) finishTalk(mine) else pause("Didn’t catch anything, mate. Tap the star to have a yarn.")
        }
        try {
            talkRec = sound.startRecording({ v, ms ->
                main.post {
                    if (mine != turnNo) return@post
                    level = min(1.0, v * 6).toFloat()
                    val verdict = watch(v, ms)
                    if (verdict != TurnVerdict.Wait) end(verdict == TurnVerdict.Send)
                }
            }, { end(true) })
            talkStage = TalkStage.Listening
        } catch (_: Exception) { pause(MIC_OFF) }
    }

    private fun finishTalk(mine: Int) {
        val r = talkRec ?: return
        talkRec = null
        level = 0f; talkStage = TalkStage.Thinking
        viewModelScope.launch {
            try {
                val audio = r.stop()
                if (mine != turnNo) return@launch
                if (audio == null) { pause("Nothing was recorded. Tap the star to try again."); return@launch }
                val t0 = System.currentTimeMillis()
                val words = repo.api.transcribe(audio)
                val t1 = System.currentTimeMillis()
                if (mine != turnNo) return@launch
                heard = words; reply = ""
                // The voice comes down the same reply as the answer, a piece at a time, and starts playing as soon as the first piece lands.
                val served = HashMap<String, CompletableDeferred<String?>>() // a spoken piece's words -> its clip (null: it could not be made)
                fun clipOf(piece: String) = served.getOrPut(piece) { CompletableDeferred() }
                var started = false
                val said = answerAloud(words, answered) { e ->
                    if (mine != turnNo) return@answerAloud
                    clipOf(e.piece).complete(e.audio)
                    if (started) return@answerAloud
                    started = true; answered++
                    Usage.track("voice_turn", mapOf("transcribe_ms" to (t1 - t0), "first_clip_ms" to (System.currentTimeMillis() - t1), "inline" to true)) // where the wait goes, for tuning
                    reply = e.line; talkStage = TalkStage.Speaking
                    aloud(if (e.check) "${e.line} $CHECK_THE_CHAT" else e.line, { p -> withTimeoutOrNull(8_000L) { clipOf(p).await() } ?: repo.api.speech(p, "george") }) { if (mine == turnNo) { if (e.check) stopTalk() else listen() } }
                }
                served.values.forEach { it.complete(null) } // the reply is over: a piece that never came is asked for on its own
                val t2 = System.currentTimeMillis()
                if (mine != turnNo || said == null || started) return@launch
                // No voice came with the answer (an older server, or the answer failed): ask for it separately, as before.
                Usage.track("voice_turn", mapOf("transcribe_ms" to (t1 - t0), "answer_ms" to (t2 - t1), "inline" to false))
                val line = aussie(said.text, said.plain, answered++)
                reply = line; talkStage = TalkStage.Speaking
                aloud(if (said.check) "$line $CHECK_THE_CHAT" else line) { if (mine == turnNo) { if (said.check) stopTalk() else listen() } }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                if (mine == turnNo) pause((e as? FunctionError)?.message ?: "Voice did not work. Type your question instead.")
            }
        }
    }

    /** A spoken question in talk mode. Making a quote moves back to the chat, where customer details are typed. */
    private suspend fun answerAloud(words: String, turn: Int, onSpeech: (GeorgeEvent.Speech) -> Unit): Spoken? {
        val intent = startIntent(words)
        if (intent != null) { stopTalk(); beginFlow(words, intent); return null }
        return run(Request(words.take(500), null, ""), quiet = true, speakTurn = turn, onSpeech = onSpeech)
    }

    // George's natural voice; the phone's own voice takes over if it cannot be had.
    private fun aloud(say: String, clip: suspend (String) -> String = { piece -> repo.api.speech(piece, "george") }, after: () -> Unit) {
        var silent = false
        val asked = System.currentTimeMillis()
        var first = true
        sound.say(say, { piece -> clip(piece).also { if (first) { first = false; Usage.track("voice_speech", mapOf("first_piece_ms" to (System.currentTimeMillis() - asked))) } } }, { if (silent) pause(NO_VOICE) else after() }, { silent = true })
        if (barge) watchForBarge(turnNo)
    }

    // Talking over George stops him and listens. What is heard meanwhile is thrown away, never sent.
    private fun watchForBarge(mine: Int) {
        val watch = bargeWatcher()
        try {
            val r = sound.startRecording({ v, ms -> main.post { if (mine == turnNo && watch(v, ms)) listen() } }, {}, forBarge = true)
            if (mine != turnNo) { r.cancel(); return }
            talkRec = r // the next turn, a tap or closing releases the microphone
        } catch (_: Exception) { /* no microphone: George just finishes speaking */ }
    }

    fun tapOrb() { if (talkStage == TalkStage.Listening) finishTalk(turnNo) else { sound.hush(); listen() } }
}

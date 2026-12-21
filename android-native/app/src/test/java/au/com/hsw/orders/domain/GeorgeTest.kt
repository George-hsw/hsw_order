package au.com.hsw.orders.domain

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDateTime

/** The web app's George tests: stream, chips, fresh, page, history (toShown), measure, voice, labels and reminders (checkReminder), case for case. */
class GeorgeTest {
    private fun sse(vararg json: String) = json.joinToString("") { "event: x\ndata: $it\n\n" }

    // ---------- chat.test.ts: parseSse ----------

    @Test fun parseSseReturnsWholeEventsAndKeepsAHalfReceivedOne() {
        val (events, rest) = parseSse(sse("""{"type":"token","text":"Hi"}""") + "event: x\ndata: {\"type\":\"tok")
        assertEquals(listOf(GeorgeEvent.Token("Hi")), events); assertTrue(rest.contains("\"type\":\"tok"))
    }

    @Test fun parseSseSkipsADamagedEvent() {
        assertEquals(listOf(GeorgeEvent.Token("ok")), parseSse("data: {nope\n\n" + sse("""{"type":"token","text":"ok"}""")).first)
    }

    @Test fun toolEndCarriesTheRowsReminderAndReport() {
        val e = parseSse(sse("""{"type":"tool_end","tool":"set_reminder","result":{"row_count":1,"as_of":null,"reminder":{"text":"Call Pat","due_at":"2026-12-04T01:00:00Z","label":"Fri 12 pm"},"report":{"title":"By division","comparable":true,"follow":[{"label":"Top","question":"Top items?"}]}}}""")).first.single() as GeorgeEvent.ToolEnd
        assertEquals(ReminderDraft("Call Pat", "2026-12-04T01:00:00Z", "Fri 12 pm"), e.result.reminder)
        assertEquals(ReportInfo("By division", true, listOf("Top" to "Top items?")), e.result.report)
    }

    // ---------- stream.test.ts ----------

    @Test fun statusForTellsThePersonWhatIsHappening() {
        assertEquals("Working out what you need", statusFor(GeorgeEvent.Start("t", "sales")))
        assertEquals("Looking at your sales", statusFor(GeorgeEvent.ToolStart("get_sales_report")))
        assertEquals("Looking at your data", statusFor(GeorgeEvent.ToolStart("something_new")))
        assertEquals("Checking and writing the answer", statusFor(GeorgeEvent.ToolEnd("get_stock", ToolResult(1, null, null, null, null, null, null))))
    }

    @Test fun statusForSaysNothingForEventsThatChangeNothing() {
        assertNull(statusFor(GeorgeEvent.Start("t", null))); assertNull(statusFor(GeorgeEvent.Token("x"))); assertNull(statusFor(GeorgeEvent.End(false, "m")))
    }

    private val text = "Sales last week were $50000.5 against $40000 the year before, which is up on last year."

    @Test fun advanceAlwaysReachesTheFullTextAndNeverGoesBackwards() {
        var shown = 0; var n = 0
        while (shown < text.length) { val next = advance(shown, text); assertTrue(next > shown); shown = next; n++ }
        assertEquals(text.length, shown); assertTrue(n <= frames(text.length) + 1)
    }

    @Test fun advanceStopsOnAWordEnd() {
        var shown = 0
        while (shown < text.length) { shown = advance(shown, text); if (shown < text.length) assertTrue(text[shown - 1].isWhitespace() || text[shown].isWhitespace()) }
    }

    @Test fun framesTakeAboutASecondForAnyLength() { assertEquals(20, frames(10)); assertEquals(50, frames(100)); assertEquals(70, frames(5000)) }
    @Test fun advanceHandlesEmptyAndCompleteText() { assertEquals(0, advance(0, "")); assertEquals(5, advance(5, "hello")) }

    // ---------- chips.test.ts ----------

    private fun c(id: String, agent: String, question: String = "$id?", prefill: Boolean = false) = Chip(id, id, question, agent, prefill)
    private val all = listOf(c("a", "planner"), c("b", "sales"), c("c", "sales"), c("d", "orders"), c("find", "orders", "Find: ", true))

    @Test fun nextChipsPutsTheAgentThatAnsweredFirst() { assertEquals(listOf("b", "c", "a", "d", "find"), nextChips(all, emptyList(), "sales").map { it.id }) }
    @Test fun nextChipsDropsQuestionsAlreadyAsked() { assertEquals(listOf("c", "a", "d", "find"), nextChips(all, listOf("B?", "Find: "), "sales").map { it.id }) }
    @Test fun nextChipsLimitsTheRowAndCopesWithNoAgent() {
        assertEquals(listOf("a", "b"), nextChips(all, emptyList(), null, 2).map { it.id }); assertEquals(emptyList<Chip>(), nextChips(emptyList(), emptyList(), "sales"))
    }

    private val ids = listOf("planner-today", "planner-reminders", "sales-last-week", "sales-compare", "quotes-overdue", "quotes-open", "orders-stock", "orders-ordered", "x")
    private val list = ids.map { Chip(it, it, "$it?", it.substringBefore('-')) }
    private fun order(d: LocalDateTime, page: String? = null) = byTime(list, d, page).map { it.id }
    private fun at(day: Int, hour: Int) = LocalDateTime.of(2026, 11, day, hour, 0)

    @Test fun mondayMorningIsTheDayPlanThenLastWeeksSales() { assertEquals(listOf("planner-today", "sales-last-week", "sales-compare"), order(at(23, 9)).take(3)) }
    @Test fun fridayAfternoonIsStock() { assertEquals(listOf("orders-stock", "orders-ordered"), order(at(27, 14)).take(2)) }
    @Test fun monthEndIsInvoicesAndEveningsAreReminders() {
        assertEquals(listOf("quotes-overdue", "quotes-open", "planner-reminders"), order(at(28, 11)).take(3))
        assertEquals("planner-reminders", order(at(25, 17))[0])
    }
    @Test fun aQuietMidweekMiddayLeavesTheServerOrder() { assertEquals(ids, order(at(25, 12))) }
    @Test fun onAnAgentsScreenOnlyThatAgentAndThePlannerMove() {
        assertEquals(listOf("planner-today", "sales-last-week", "sales-compare"), order(at(23, 9), "sales").take(3))
        assertEquals(listOf("planner-today", "planner-reminders", "sales-last-week"), order(at(23, 9), "orders").take(3))
        assertEquals(ids, order(at(27, 14), "sales"))
    }
    @Test fun byTimeNeverDropsOrRepeats() {
        assertEquals(ids.sorted(), order(at(30, 9)).sorted())
        assertEquals(list.drop(5).size, byTime(list.drop(5), at(30, 9)).size)
    }

    // ---------- fresh.test.ts ----------

    private val now = Instant.parse("2026-11-25T03:00:00Z")
    @Test fun staleNoteSaysNothingAboutThisWeek() { assertNull(staleNote("2026-11-23T23:59:59.000Z", now)); assertNull(staleNote("2026-11-18T05:00:00Z", now)) }
    @Test fun staleNoteNamesTheMelbourneDate() { assertEquals("Based on data from 11 Nov", staleNote("2026-11-10T23:59:59Z", now)) }
    @Test fun staleNoteSaysNothingWithoutADate() { assertNull(staleNote(null, now)); assertNull(staleNote("not a date", now)) }

    // ---------- page.test.ts ----------

    @Test fun agentForPageMapsEachScreen() {
        assertEquals("sales", agentForPage("sales")); assertEquals("quotes", agentForPage("docs")); assertEquals("orders", agentForPage("order"))
        assertEquals("labels", agentForPage("labels")); assertEquals("analytics", agentForPage("analytics")); assertEquals("planner", agentForPage("home"))
        for (s in listOf("stores", "users", "", "nonsense", null)) assertNull(agentForPage(s))
        for (s in listOf("transfers", "closures", "holds", "count", "counts", "price")) assertEquals("orders", agentForPage(s))
    }

    // ---------- history.test.ts (the parts that are not the database client) ----------

    @Test fun storedTurnsKeepsOnlyWellFormedOnes() {
        val turns = storedTurns(Json.parseToJsonElement("""[{"q":"one","a":"x"},{"q":5},null,{"q":"two","a":"y","held":true}]"""))
        assertEquals(listOf(StoredTurn("one", "x"), StoredTurn("two", "y", held = true)), turns)
        assertNull(storedTurns(null))
    }

    @Test fun toShownIsQuestionThenAnswerWithHeldBackMarked() {
        val shown = toShown(listOf(StoredTurn("Sales?", "Up.", sources = listOf(Source(1, "Weekly sales report", null, 1, emptyList()))), StoredTurn("Again?", "Held text.", held = true, photo = true)))
        assertEquals(listOf(Who.Me, Who.George, Who.Me, Who.George), shown.map { it.who })
        assertEquals(listOf(1.0, 2.0, 3.0, 4.0), shown.map { it.id })
        assertEquals(1, shown[1].sources!!.size); assertNull(shown[1].note)
        assertEquals("Photo attached", shown[2].photo); assertTrue(shown[3].note!!.contains("held back"))
        assertTrue(shown.all { it.restored })
    }

    // ---------- measure.test.ts ----------

    @Test fun spaceQuestionCarriesTheNumbersInTheToolsWords() {
        assertEquals("Will these fit in a space 910 wide, 400 deep and 1800 high, 3 shelves (measured from a photo, about 15% off): ITEMCODE:1?", spaceQuestion(910.0, 1800.0, 15.0, 400.0, 3))
        assertEquals("Will these fit in a space 900 wide, 300 deep and 600 high (measured from a photo, about 10% off): ITEMCODE:1?", spaceQuestion(900.0, 600.0, 10.0, 300.0, 1))
        assertTrue(spaceQuestion(900.0, 600.0, 10.2, 300.0, 1).contains("about 11% off"))
    }

    // ---------- voice.test.ts ----------

    @Test fun onlyReadsAloudWithAVoiceOnTheDeviceAustralianFirst() {
        assertEquals("au", localVoice(listOf(VoiceInfo("en-AU", false, "online"), VoiceInfo("en-US", true, "us"), VoiceInfo("en-AU", true, "au")))?.name)
        assertNull(localVoice(listOf(VoiceInfo("en-GB", false, "online"), VoiceInfo("fr-FR", true, "fr"))))
    }

    private fun hear(vararg levels: Pair<Double, Int>): Pair<TurnVerdict, Int> {
        val watch = turnWatcher(); var ms = 0
        for ((level, length) in levels) { val end = ms + length; while (ms < end) { val v = watch(level, ms.toDouble()); if (v != TurnVerdict.Wait) return v to ms; ms += 50 } }
        return TurnVerdict.Wait to ms
    }

    @Test fun sendsOnceThePersonHasSpokenThenPaused() { assertEquals(TurnVerdict.Send to 3450, hear(0.005 to 1000, 0.2 to 1500, 0.005 to 3000)) }
    @Test fun keepsListeningThroughABreath() { assertEquals(TurnVerdict.Wait, hear(0.2 to 800, 0.005 to 800, 0.2 to 800).first) }
    @Test fun givesUpWhenNobodySpeaksAndIgnoresAClick() {
        assertEquals(TurnVerdict.Quit to 8000, hear(0.005 to 9000)); assertEquals(TurnVerdict.Quit, hear(0.005 to 500, 0.4 to 50, 0.005 to 9000).first)
    }
    @Test fun knocksAreNotAQuestion() {
        val knocks = (1..8).flatMap { listOf(0.4 to 100, 0.005 to 600) }
        assertEquals(TurnVerdict.Quit, hear(0.005 to 500, *knocks.toTypedArray(), 0.005 to 9000).first)
    }
    @Test fun letsAPersonPauseToThink() { assertEquals(TurnVerdict.Wait, hear(0.2 to 700, 0.005 to 700, 0.2 to 700).first) }
    @Test fun hearsSpeechOverShopNoise() { assertEquals(TurnVerdict.Send, hear(0.03 to 1000, 0.2 to 1000, 0.03 to 3000).first) }

    @Test fun addsALocalOpenerWithoutTouchingTheWords() {
        assertEquals("Righto. In week 21 you sold $32,084.66.", aussie("In week 21 you sold $32,084.66.", true, 0))
        assertEquals("No worries. In week 21 you sold $32,084.66.", aussie("In week 21 you sold $32,084.66.", true, 1))
        assertEquals("No worries, mate. Ask me anything else about your store.", aussie("You are welcome. Ask me anything else about your store.", false, 0))
    }
    @Test fun saysRefusalsAndNothingFoundExactly() {
        val support = "I am sorry you are going through that, and I am not the right help for it."
        assertEquals(support, aussie(support, false, 0))
        assertEquals("George could not answer. Please try again.", aussie("George could not answer. Please try again.", false, 0))
        assertEquals("You have no open reminders.", aussie("You have no open reminders.", true, 0))
    }
    @Test fun speaksALongAnswerInTwoPiecesWithoutSplittingAFigure() {
        assertEquals(listOf("In week 21 you sold $32,084.66."), pieces("In week 21 you sold $32,084.66."))
        val long = "In week 21 you sold $32,084.66 across the whole store. ${"The same week last year was higher than that. ".repeat(4)}".trim()
        val two = pieces(long)
        assertEquals(2, two.size); assertEquals("In week 21 you sold $32,084.66 across the whole store.", two[0]); assertEquals(long, two.joinToString(" "))
    }
    @Test fun readsASpokenPieceSentWithTheAnswer() {
        val (events, rest) = parseSse("event: speech\ndata: {\"type\":\"speech\",\"index\":0,\"of\":2,\"line\":\"Righto. Sales were up.\",\"piece\":\"Righto.\",\"check\":true,\"audio\":\"AQID\"}\n\nevent: speech\ndata: {\"type\":\"speech\",\"index\":1,\"of\":2,\"line\":\"x\",\"piece\":\"y\",\"check\":false}\n\n")
        assertEquals("", rest)
        assertEquals(listOf(GeorgeEvent.Speech(0, 2, "Righto. Sales were up.", "Righto.", true, "AQID"), GeorgeEvent.Speech(1, 2, "x", "y", false, null)), events)
    }
    @Test fun doesNotReadMarkersOrMarkup() { assertEquals("Sales were up . Good news.", speakable("Sales were up [1]. **Good** news.")) }
    @Test fun talkingOverGeorgeNeedsLoudAndLasting() {
        val w = bargeWatcher()
        assertEquals(listOf(false, false, false, false, false, false, true), listOf(w(0.5, 100.0), w(0.5, 550.0), w(0.5, 700.0), w(0.02, 900.0), w(0.5, 1000.0), w(0.5, 1300.0), w(0.5, 1450.0)))
    }

    // ---------- labels.test.ts ----------

    @Test fun barcodesNeedTheRightCheckDigitAndLength() {
        assertTrue(validBarcode("9300675024235")); assertTrue(validBarcode("036000291452"))
        assertEquals(false, validBarcode("9300675024236")); assertEquals(false, validBarcode("93006750242")); assertEquals(false, validBarcode("abcdefghijklm"))
    }
    @Test fun findsItemCodesInNoisyText() { assertEquals(listOf("ANA0001"), extractCodes("TOWEL TO GO\nItem: ANA0001   Qty 12\nMade in China  AB 12").codes) }
    @Test fun forgivesLookalikesAndASpaceOrDash() {
        assertEquals(listOf("TAN040"), extractCodes("TAN04O").codes); assertEquals(listOf("ANA0001"), extractCodes("code ANA 0O01").codes); assertEquals(listOf("TAN051"), extractCodes("TAN-051").codes)
    }
    @Test fun wordsAreNotCodesAndTheListIsCapped() {
        assertEquals(emptyList<String>(), extractCodes("STORAGE WORLD HOWARDS").codes)
        assertEquals(listOf("ANA0001", "ANA0002"), extractCodes("ANA0001 ANA0001 ANA0002").codes)
        assertEquals(5, extractCodes((0 until 12).joinToString(" ") { "ABC${1000 + it}" }).codes.size)
    }
    @Test fun keepsOnlyCheckedBarcodesEvenWhenSplit() {
        assertEquals(listOf("9300675024235"), extractCodes("9300675024235").barcodes); assertEquals(listOf("9300675024235"), extractCodes("9300 6750 24235").barcodes)
        assertEquals(emptyList<String>(), extractCodes("9300675024236").barcodes)
    }
    @Test fun buildsTheLineForTheQuestion() {
        assertEquals("Label text shows: ANA0001, barcode 9300675024235.", labelLine(Found(listOf("ANA0001"), listOf("9300675024235"))))
        assertEquals("", labelLine(Found(emptyList(), emptyList())))
    }
    @Test fun imageSizingShrinksAndNeverScalesUp() {
        assertEquals(1024 to 768, fitWithin(4000, 3000, GEORGE_PHOTO_SIDE)); assertEquals(768 to 1024, fitWithin(3000, 4000, GEORGE_PHOTO_SIDE))
        assertEquals(800 to 600, fitWithin(800, 600, GEORGE_PHOTO_SIDE)); assertEquals(1 to 1, fitWithin(0, 0, GEORGE_PHOTO_SIDE))
    }
    @Test fun acceptsCommonPhotoTypesUpToASaneSize() {
        assertTrue(isImageFile("image/jpeg", 3_000_000)); assertTrue(isImageFile("image/heic", 3_000_000))
        assertEquals(false, isImageFile("image/svg+xml", 100)); assertEquals(false, isImageFile("application/pdf", 100))
        assertEquals(false, isImageFile("image/png", 40_000_000)); assertEquals(false, isImageFile("image/png", 0))
    }
    @Test fun readLabelTurnsTextIntoCodesAndNeverThrows() = runTest {
        val (found, line) = readLabel { "Item ANA0001" }
        assertEquals(listOf("ANA0001"), found.codes); assertEquals("Label text shows: ANA0001.", line)
        assertEquals(Found(emptyList(), emptyList()) to "", readLabel { throw IllegalStateException("ocr failed") })
    }

    // ---------- reminders.test.ts (checkReminder and the saved words) ----------

    private val t0 = System.currentTimeMillis()
    private fun later(h: Int) = t0 + h * 3_600_000L

    @Test fun acceptsAReminderWithWordsAndATimeAhead() { assertEquals("", checkReminder("Call Pat", later(5), t0)) }
    @Test fun refusesEachBadReminderInPlainWords() {
        assertEquals("Say what to be reminded about.", checkReminder("   ", later(5), t0))
        assertEquals("Keep it to 200 characters.", checkReminder("x".repeat(201), later(5), t0))
        assertEquals("Choose when.", checkReminder("Call Pat", null, t0))
        assertEquals("Choose a time that is still ahead.", checkReminder("Call Pat", later(-1), t0))
        assertEquals("A reminder can be at most a year ahead.", checkReminder("Call Pat", later(24 * 400), t0))
    }
    @Test fun savesOnlyTheTrimmedWords() { assertEquals("Call Pat", reminderText("  Call   Pat ")) }

    // en-AU as the browser writes it (checked in Node): the bell's reminder time and the history list's date
    @Test fun writesTimesAsTheBrowserDoesInAustralia() {
        val syd = java.time.ZoneId.of("Australia/Sydney")
        assertEquals("Sat, 4 July, 12:05 am", reminderWhen(Instant.parse("2026-07-03T14:05:00Z"), syd))
        assertEquals("3 June 2026, 2:05 pm", mediumWhen("2026-06-03T04:05:00Z", syd))
        assertEquals("Thu, 17 Sept, 12:00 pm", reminderWhen(Instant.parse("2026-09-17T02:00:00Z"), syd))
    }
}

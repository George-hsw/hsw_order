package au.com.hsw.orders.domain

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The web app's src/lib/aiDash.test.ts, aiDash.voice.test.ts and the alert cases of functions/_shared/ai/quality.test.ts, case for case. */
class AiDashTest {
    // ---------- percentile ----------
    @Test fun usesTheNearestRank() {
        val xs = listOf(900.0, 100.0, 300.0, 200.0, 500.0, 400.0, 700.0, 600.0, 800.0, 1000.0)
        assertEquals(500.0, percentile(xs, 0.5)); assertEquals(1000.0, percentile(xs, 0.95)); assertEquals(100.0, percentile(xs, 0.0))
    }
    @Test fun hasNothingToSayAboutNothing() { assertNull(percentile(emptyList(), 0.5)) }

    // ---------- byDay ----------
    private fun t(iso: String, ms: Double?, outcome: String = "ok") = TraceLite(iso, ms, outcome)

    @Test fun groupsByMelbourneDayOldestFirst() {
        val rows = listOf(
            t("2026-11-24T20:30:00Z", 100.0), // 25 Nov 07:30 in Melbourne
            t("2026-11-25T01:00:00Z", 300.0, "error"),
            t("2026-11-25T02:00:00Z", 200.0, "blocked"),
            t("2026-11-23T05:00:00Z", 400.0), // 23 Nov
        )
        assertEquals(listOf(DayRow("2026-11-23", 1, 400.0, 400.0, 0, 0), DayRow("2026-11-25", 3, 200.0, 300.0, 1, 1)), byDay(rows))
    }
    @Test fun skipsRowsWithABadDateAndIgnoresMissingLatencies() {
        assertEquals(listOf(DayRow("2026-11-25", 1, null, null, 0, 0)), byDay(listOf(t("nope", 5.0), t("2026-11-25T01:00:00Z", null))))
    }

    // ---------- latestRuns ----------
    private fun run(id: Long, subject: String, at: String, pass: Boolean) = EvalRun(id, subject, "agent", "", pass, emptyList(), emptyMap(), at)
    @Test fun keepsTheNewestRunOfEachSubject() {
        val out = latestRuns(listOf(run(1, "agent:sales@2", "2026-11-20T00:00:00Z", false), run(3, "agent:sales@2", "2026-11-25T00:00:00Z", true), run(2, "agent:quotes@2", "2026-11-22T00:00:00Z", true)))
        assertEquals(listOf("agent:sales@2" to true, "agent:quotes@2" to true), out.map { it.subject to it.pass })
    }

    // ---------- notAnswered ----------
    @Test fun namesEveryOutcomeItCounts() {
        assertEquals(12 to "6 held back, 4 errors, 2 figures only", notAnswered(mapOf("ok" to 108, "blocked" to 6, "error" to 4, "degraded" to 2)))
        assertEquals(4 to "3 not allowed, 1 error", notAnswered(mapOf("denied" to 3, "error" to 1)))
    }
    @Test fun saysNoneWhenEverythingWasAnswered() { assertEquals(0 to "None", notAnswered(mapOf("ok" to 5))) }

    // ---------- plain names ----------
    @Test fun writesDaysAsDayMonth() { assertEquals("4/11", dayLabel("2026-11-04")) }
    @Test fun namesAssistants() { assertEquals("Sales", agentWord("sales")); assertEquals("Sales quotes", agentWord("sales_quotes")); assertEquals("No assistant", agentWord("")) }
    @Test fun namesWhatAReleaseCheckWasAbout() {
        assertEquals("Sales assistant, version 3", subjectWord("agent:sales@3"))
        assertEquals("Ops instructions, version 1.1.0", subjectWord("prompt:ops@1.1.0"))
        assertEquals("Model nvidia:some/model", subjectWord("model:nvidia:some/model"))
        assertEquals("something else", subjectWord("something else"))
    }
    @Test fun namesTheCheckThatHeldAnAnswerBack() { assertEquals("the answer check", guardWord("output")); assertEquals("new-layer", guardWord("new-layer")) }

    // ---------- readNewest ----------
    private fun source(n: Int): suspend (Int, Int) -> List<Int> = { from, to -> (0 until n).toList().drop(from).take(to - from + 1) }
    @Test fun readsPageAfterPageUntilAShortOne() = runTest {
        val (rows, cut) = readNewest(source(2500), 1000, 5000)
        assertEquals(2500, rows.size); assertEquals(false, cut)
    }
    @Test fun stopsAtTheLimitAndSaysThereIsMore() = runTest {
        val (rows, cut) = readNewest(source(9000), 1000, 5000)
        assertEquals(5000, rows.size); assertEquals(true, cut)
    }
    @Test fun failsLoudlyNeverWithPartOfTheRows() = runTest {
        try { readNewest<Int>({ _, _ -> throw IllegalStateException("no") }, 1000, 5000); fail() } catch (e: IllegalStateException) { assertEquals("no", e.message) }
    }

    // ---------- metricText ----------
    @Test fun writesSharesTimesAndCounts() {
        assertEquals("95.3%", metricText(0.953, MetricFmt.Pct)); assertEquals("100%", metricText(1.0, MetricFmt.Pct))
        assertEquals("246 ms", metricText(246.0, MetricFmt.Ms)); assertEquals("15.0 s", metricText(15000.0, MetricFmt.Ms)); assertEquals("0", metricText(0.0, MetricFmt.Count))
        assertEquals("–", metricText(null, MetricFmt.Pct)); assertEquals("–", metricText(Double.NaN, MetricFmt.Ms))
    }

    // ---------- voice speed ----------
    @Test fun countsTriesAndFailuresAndTimesOnlyWhatWorked() {
        val rows = listOf(100.0, 200.0, 300.0, 4000.0).map { VoiceRow("voice", "ok", it) } + VoiceRow("voice", "error", 9.0) + VoiceRow("speech", "error", null)
        val v = voiceSpeed(rows)
        assertEquals(VoiceSpeed("voice", "Hearing the question", 5, 1, 200.0, 4000.0), v[0])
        assertEquals(VoiceSpeed("speech", "Making the spoken answer", 1, 1, null, null), v[1])
    }

    // ---------- alerts ----------
    private val nowMs = System.currentTimeMillis()
    private val base = Health(24, 100, 2, 1, 0, mapOf("nvidia:big" to 100), 30, 0, 1, 0, 3, jsIso(java.time.Instant.ofEpochMilli(nowMs)), 1000.0)
    private val cfg = AlertConfig("nvidia:big", 1_000_000.0, 14, 20)
    private fun ids(h: Health) = evaluateAlerts(h, nowMs, cfg).map { it.id }

    @Test fun aHealthyDayRaisesNothing() { assertEquals(emptyList<String>(), ids(base)) }
    @Test fun staleOrMissingSyncIsCritical() {
        assertEquals(listOf("sync-stale"), ids(base.copy(oldestOkSync = jsIso(java.time.Instant.ofEpochMilli(nowMs - 20 * 3_600_000L)))))
        assertEquals(listOf("sync-never"), ids(base.copy(oldestOkSync = null)))
        assertTrue(evaluateAlerts(base.copy(oldestOkSync = null), nowMs, cfg).single().critical)
    }
    @Test fun eachRateAlertsButOnlyWithEnoughQuestions() {
        assertEquals(listOf("fallback"), ids(base.copy(models = mapOf("nvidia:big" to 60, "ollama:qwen3:8b" to 40))))
        assertEquals(listOf("guardrail-spike"), ids(base.copy(blocked = 40)))
        assertEquals(listOf("errors"), ids(base.copy(errors = 15)))
        assertEquals(listOf("ungrounded"), ids(base.copy(ungrounded = 6)))
        assertEquals(emptyList<String>(), ids(base.copy(requests = 5, blocked = 4, errors = 3, models = mapOf("x" to 5), judged = 4, ungrounded = 4)))
    }
    @Test fun failedJobsABacklogAndTheTokenCapAlert() {
        assertEquals(listOf("jobs-failed"), ids(base.copy(jobsFailed = 2)))
        assertEquals(listOf("jobs-backlog"), ids(base.copy(jobsWaiting = 500)))
        assertEquals(listOf("cap-80"), ids(base.copy(tokensMonth = 850_000.0)))
        assertEquals(listOf("cap-hit"), ids(base.copy(tokensMonth = 1_000_000.0)))
    }
    @Test fun theScreenLeavesTheFallbackRuleOff() { // the web screen passes primaryModel: '' so a backup model never alerts there
        assertEquals(emptyList<String>(), evaluateAlerts(base.copy(models = mapOf("other" to 100)), nowMs, AlertConfig()).map { it.id })
    }
}

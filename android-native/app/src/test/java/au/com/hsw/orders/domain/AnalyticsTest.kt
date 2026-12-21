package au.com.hsw.orders.domain

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** The web app's src/lib/analytics/model.test.ts and place.test.ts, case for case. */
class AnalyticsTest {
    private var id = 0L
    private fun ev(
        at: String = "2026-11-05T01:00:00Z", email: String = "a@hsw.com.au", storeId: String? = null, sessionId: String = "s1", kind: String = "tab_view",
        detail: JsonObject = JsonObject(emptyMap()), device: String = "Chrome on Windows", deviceId: String = "d1",
    ) = AppEvent(++id, at, email, storeId, sessionId, kind, detail, device, deviceId)
    private val now = Instant.parse("2026-11-05T06:00:00Z") // 5pm Thursday in Sydney (daylight time)
    private fun msg(m: String, where: String? = null) = buildJsonObject { put("message", m); where?.let { put("where", it) } }

    // ---------- time in Sydney ----------
    @Test fun turnsAUtcTimeIntoTheSydneyDayAndHour() {
        assertEquals("2026-11-05", dayKey("2026-11-04T14:30:00Z")) // 1:30am the next day
        assertEquals(1, hourOf("2026-11-04T14:30:00Z"))
    }

    // ---------- summary ----------
    @Test fun countsPeopleSessionsAndWhatTheyDid() {
        val events = listOf(ev(kind = "session_start"), ev(kind = "order_copied"), ev(kind = "order_deleted", email = "b@hsw.com.au", sessionId = "s2"), ev(kind = "error", detail = msg("x")), ev(kind = "order_started"), ev(kind = "order_ordered"))
        assertEquals(UsageSummary(users = 2, sessions = 2, started = 1, copied = 1, ordered = 1, deleted = 1, errors = 1, events = 6), summarise(events))
    }

    @Test fun listsEachOfTheLastDaysIncludingQuietOnes() {
        val d = daily(listOf(ev(at = "2026-11-05T02:00:00Z"), ev(at = "2026-11-05T03:00:00Z", email = "b@hsw.com.au"), ev(at = "2026-11-03T02:00:00Z", kind = "order_copied")), 3, now)
        assertEquals(listOf("2026-11-03", "2026-11-04", "2026-11-05"), d.map { it.day })
        assertEquals(listOf(1, 0, 2), d.map { it.users })
        assertEquals(1, d[0].copied)
    }

    @Test fun countsSignInsByHour() {
        val h = byHour(listOf(ev(kind = "session_start", at = "2026-11-04T14:30:00Z"), ev(kind = "session_start", at = "2026-11-04T14:40:00Z"), ev(kind = "tab_view", at = "2026-11-04T14:40:00Z")))
        assertEquals(2, h[1])
        assertEquals(2, h.sum())
    }

    @Test fun ranksStoresAndPeople() {
        val e = listOf(ev(storeId = "s1"), ev(storeId = "s1", kind = "order_copied"), ev(storeId = "s2", email = "b@hsw.com.au"))
        val s = byStore(e)
        assertEquals(listOf("s1", "s2"), s.map { it.storeId })
        assertEquals(listOf(2, 1, 1), listOf(s[0].events, s[0].users, s[0].copied))
        assertEquals(1, s[1].events)
        val rows = userRows(listOf(ev(at = "2026-11-01T00:00:00Z"), ev(at = "2026-11-04T00:00:00Z", email = "b@hsw.com.au", device = "Safari on iPhone", detail = buildJsonObject { put("tab", "order") })), listOf(Person("a@hsw.com.au", "Ann", true)))
        assertEquals(listOf("b@hsw.com.au", "Ann"), rows.map { it.name }) // newest first; unknown emails shown as they are
        assertEquals("Safari on iPhone", rows[0].device)
    }

    @Test fun findsAccountsThatHaveNeverBeenUsed() {
        val people = listOf(Person("a@hsw.com.au", "A", true), Person("c@hsw.com.au", "C", true), Person("d@hsw.com.au", "D", false))
        assertEquals(listOf("C"), quietPeople(listOf(ev()), people).map { it.name })
    }

    // ---------- unusual activity ----------
    private fun at(h: Int, m: Int = 0) = "2026-11-05T${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:00Z"

    @Test fun saysNothingAboutAnOrdinaryDay() {
        assertEquals(emptyList<Finding>(), findings(listOf(ev(kind = "session_start", at = at(1)), ev(kind = "order_copied", at = at(2))), now))
    }

    @Test fun flagsADeviceThePersonHasNotUsedBefore() {
        val f = findings(listOf(ev(kind = "session_start", at = "2026-10-20T01:00:00Z"), ev(kind = "session_start", at = at(2), device = "Firefox on Linux", deviceId = "d2")), now)
        assertEquals(1, f.size)
        assertEquals(Severity.Medium, f[0].severity); assertEquals("Signed in on a new device", f[0].title); assertEquals("a@hsw.com.au", f[0].who)
    }

    @Test fun doesNotFlagAFirstEverSignInAsANewDevice() {
        assertEquals(emptyList<Finding>(), findings(listOf(ev(kind = "session_start", at = at(2))), now))
    }

    @Test fun flagsThreeDevicesInADayAsHigh() {
        val f = findings(listOf("d1", "d2", "d3").mapIndexed { i, d -> ev(kind = "session_start", at = at(1 + i), deviceId = d, device = d, sessionId = d) }, now)
        assertTrue(f.any { it.severity == Severity.High && it.title.contains("3 different devices") })
    }

    @Test fun flagsOvernightSignInsInSydneyTime() {
        val f = findings(listOf(ev(kind = "session_start", at = "2026-11-04T15:30:00Z")), now) // 2:30am
        assertTrue(f.map { it.title }.contains("Signed in overnight"))
    }

    @Test fun flagsBurstsErrorSpikesAndManyDeletes() {
        val burst = (0 until 8).map { ev(kind = "session_start", at = at(2, it), sessionId = "b$it") }
        val errs = (0 until 5).map { ev(kind = "error", at = at(3, it), detail = msg("boom")) }
        val dels = (0 until 5).map { ev(kind = "order_deleted", at = at(4, it)) }
        val titles = findings(burst + errs + dels, now).map { it.title }
        assertTrue(titles.contains("8 sign-ins within an hour"))
        assertTrue(titles.contains("5 errors"))
        assertTrue(titles.contains("5 orders deleted"))
    }

    @Test fun putsTheMostSeriousFirstAndIgnoresEventsOlderThanTheWindow() {
        val f = findings(listOf(ev(kind = "session_start", at = "2026-11-04T15:30:00Z")) + listOf("d1", "d2", "d3").map { ev(kind = "session_start", at = at(2), deviceId = it, device = it, sessionId = it) } + ev(kind = "error", at = "2026-10-01T00:00:00Z"), now)
        assertEquals(Severity.High, f[0].severity)
        assertTrue(f.all { it.title != "1 errors" })
    }

    @Test fun listsTheMostCommonErrorsWithHowManyPeopleHitThem() {
        val e = listOf(ev(kind = "error", detail = msg("A", "order")), ev(kind = "error", detail = msg("A"), email = "b@hsw.com.au"), ev(kind = "error", detail = msg("B")))
        val t = topErrors(e)
        assertEquals(listOf("A", "B"), t.map { it.message })
        assertEquals(2, t[0].count); assertEquals(2, t[0].people); assertEquals(1, t[1].count)
    }

    // ---------- where people signed in ----------
    private fun placeAt(h: Int) = "2026-11-05T${h.toString().padStart(2, '0')}:00:00Z"
    private fun place(h: Int, lat: Double, lng: Double, email: String = "a@hsw.com.au") =
        ev(kind = "sign_in_location", at = placeAt(h), email = email, detail = buildJsonObject { put("status", "shared"); put("lat", lat); put("lng", lng); put("acc", 20) })
    private val syd = -33.8097 to 151.1855
    private val mel = -37.8136 to 144.9631
    private val declined = buildJsonObject { put("status", "declined") }

    @Test fun showsEachPersonsNewestSharedPlaceOrThatTheyChoseNotToShare() {
        val rows = userRows(listOf(place(1, syd.first, syd.second), place(3, mel.first, mel.second), ev(kind = "sign_in_location", email = "b@hsw.com.au", detail = declined)), listOf(Person("a@hsw.com.au", "A", true), Person("b@hsw.com.au", "B", true)))
        val a = rows.first { it.email == "a@hsw.com.au" }.place!!.place as Place.Shared
        assertEquals(mel.first, a.lat, 0.0); assertEquals(mel.second, a.lng, 0.0)
        assertEquals(Place.None("declined"), rows.first { it.email == "b@hsw.com.au" }.place!!.place)
        assertNull(userRows(listOf(ev()), emptyList())[0].place)
    }

    @Test fun flagsASignInAbout716KmFromTheLastPlaceShared() {
        val f = findings(listOf(place(0, syd.first, syd.second), place(2, mel.first, mel.second)), now)
        assertEquals(1, f.size)
        assertEquals(Severity.Medium, f[0].severity); assertEquals("Signed in far from usual", f[0].title); assertEquals("a@hsw.com.au", f[0].who)
        assertTrue(f[0].detail.contains("716 km"))
    }

    @Test fun saysNothingForTheSamePlaceAFirstSignInOrANo() {
        assertEquals(emptyList<Finding>(), findings(listOf(place(0, syd.first, syd.second), place(2, -33.8101, 151.1859)), now))
        assertEquals(emptyList<Finding>(), findings(listOf(place(2, syd.first, syd.second)), now))
        assertEquals(emptyList<Finding>(), findings(listOf(place(0, syd.first, syd.second), ev(kind = "sign_in_location", at = placeAt(2), detail = declined)), now))
    }

    @Test fun comparesEachPersonWithTheirOwnEarlierPlace() {
        assertEquals(emptyList<Finding>(), findings(listOf(place(0, syd.first, syd.second, "a@hsw.com.au"), place(2, mel.first, mel.second, "b@hsw.com.au")), now))
    }

    // ---------- place.ts ----------
    @Test fun roundsToAboutTenMetresAndKeepsTheAccuracyInWholeMetres() {
        assertEquals(Place.Shared(-33.8097, 151.1855, 24.0), roundedPlace(-33.809712345, 151.185498765, 23.6))
        assertEquals(0.0, roundedPlace(1.0, 2.0, -5.0).acc, 0.0)
        assertEquals(99999.0, roundedPlace(1.0, 2.0, 1e9).acc, 0.0)
    }

    @Test fun readsAPlaceBackFromAnEventAndIgnoresAnythingThatIsNotOne() {
        assertEquals(Place.Shared(-33.8, 151.2, 30.0), placeOfDetail(buildJsonObject { put("status", "shared"); put("lat", -33.8); put("lng", 151.2); put("acc", 30) }))
        assertEquals(Place.None("declined"), placeOfDetail(declined))
        assertEquals(Place.None("denied"), placeOfDetail(buildJsonObject { put("status", "denied") }))
        assertNull(placeOfDetail(buildJsonObject { put("status", "shared"); put("lat", "x"); put("lng", 1) }))
        assertNull(placeOfDetail(buildJsonObject { put("status", "shared"); put("lat", 95); put("lng", 1) })) // not on Earth
        assertNull(placeOfDetail(buildJsonObject { put("tab", "order") }))
        assertNull(placeOfDetail(null))
    }

    @Test fun measuresDistanceInKilometres() {
        assertEquals(713L, Math.round(distanceKm(-33.8688, 151.2093, -37.8136, 144.9631))) // the usual great-circle figure
        assertEquals(0.0, distanceKm(-33.8688, 151.2093, -33.8688, 151.2093), 0.0)
        assertTrue(distanceKm(-33.8097, 151.1855, -33.8097, 151.1865) < 0.1) // about 9 metres
    }

    @Test fun linksToAMapAtThePlace() {
        assertEquals("https://www.openstreetmap.org/?mlat=-33.8097&mlon=151.1855#map=17/-33.8097/151.1855", mapLink(-33.8097, 151.1855))
    }
}

package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's address.test.ts, case for case. */
class AddressTest {
    private val heatherton = mapOf("housenumber" to "1212", "street" to "Heatherton Road", "district" to "Noble Park", "city" to "Melbourne", "state" to "Victoria", "postcode" to "3174")
    private val grandview = mapOf("housenumber" to "12-14", "street" to "Grandview Street", "city" to "Parramatta", "state" to "New South Wales", "postcode" to "2150")

    @Test fun buildsTheStreetAndTheSuburbStatePostcodeLines() {
        val s = toSuggestion(mapOf("housenumber" to "1128", "street" to "Nepean Highway", "district" to "Mornington", "city" to "Melbourne", "state" to "Victoria", "postcode" to "3931"))
        assertEquals(AddressSuggestion("1128 Nepean Highway", "Mornington VIC 3931", "1128 Nepean Highway, Mornington VIC 3931"), s)
    }

    @Test fun putsTheUnitBackOnTheStreetLine() {
        val s = toSuggestion(heatherton, "Unit 5")!!
        assertEquals("Unit 5, 1212 Heatherton Road", s.street)
        assertEquals("Noble Park VIC 3174", s.suburb)
    }

    @Test fun fallsBackToLocalityAndKeepsAnUnknownStateAsGiven() =
        assertEquals("Kew Elsewhere", toSuggestion(mapOf("street" to "Main Rd", "locality" to "Kew", "state" to "Elsewhere"))?.suburb)

    @Test fun skipsResultsWithNoStreetOrPlaceName() = assertNull(toSuggestion(mapOf("city" to "Mornington")))

    @Test fun takesAUnitOffTheFrontInTheUsualWays() {
        assertEquals(Typed("Unit 5", "1212 heather"), parseTyped("unit 5, 1212 heather"))
        assertEquals(Typed("Unit 5", "1212 Heatherton Rd"), parseTyped("Unit 5 1212 Heatherton Rd"))
        assertEquals(Typed("Unit 5", "1212 heather"), parseTyped("5/1212 heather"))
        assertEquals(Typed("Unit 12", "3 Smith St"), parseTyped("u12, 3 Smith St"))
        assertEquals(Typed("Shop 3", "40 High St"), parseTyped("Shop 3, 40 High St"))
    }

    @Test fun leavesAnOrdinaryAddressAlone() = assertEquals(Typed("", "1212 heather"), parseTyped("1212 heather"))

    @Test fun acceptsTheAddressThatWasTypedEvenPartTyped() {
        assertTrue(matchesTyped(heatherton, "1212 heather"))
        assertTrue(matchesTyped(heatherton, "1212 heatherton road noble"))
    }

    @Test fun rejectsAnUnrelatedStreetOrADifferentNumber() {
        assertFalse(matchesTyped(grandview, "1212 heather"))
        assertFalse(matchesTyped(heatherton, "1214 heather"))
    }

    @Test fun acceptsANumberInsideARangeLike12To14() = assertTrue(matchesTyped(grandview, "13 grandview"))

    private val street = mapOf("name" to "Heatherton Road", "osm_key" to "highway", "district" to "Noble Park", "city" to "Melbourne", "state" to "Victoria", "postcode" to "3174")

    @Test fun usesTheStreetAndSuburbWithTheNumberThatWasTyped() {
        val s = toSuggestion(street, "Unit 2", "999")!!
        assertEquals("Unit 2, 999 Heatherton Road", s.street)
        assertEquals("Noble Park VIC 3174", s.suburb)
    }

    @Test fun ignoresSuburbsAndLandmarksThatAreNotAStreet() = assertNull(toSuggestion(mapOf("name" to "Noble Park", "osm_key" to "place", "state" to "Victoria")))

    @Test fun findsTheHouseNumberWhereverTheWordsAre() {
        assertEquals("45", typedNumber("45 smith street fitzroy"))
        assertEquals("12-14", typedNumber("12-14 grandview st"))
        assertEquals("", typedNumber("heatherton road"))
    }

    @Test fun searchesOnlyOnceEnoughIsTypedAndPutsExactNumbersFirst() {
        assertNull(addressQuery("unit 5, 12"))
        assertTrue(addressQuery("1212 heather")!!.startsWith("https://photon.komoot.io/api/?q=1212%20heather&limit=10"))
        val got = suggestionsFrom("999 heatherton", listOf(street, heatherton.plus("housenumber" to "999")))
        assertEquals(listOf("999 Heatherton Road, Noble Park VIC 3174"), got.map { it.label })
    }

    // encodeURIComponent leaves ! ' ( ) ~ as they are, and writes a space as %20 and & as %26.
    @Test fun encodesTheSearchAsTheWebDoes() {
        assertEquals("https://photon.komoot.io/api/?q=12%20O'Brien%20St%20(rear)%20%26%20~co!&limit=10&lang=en&bbox=112,-44,154,-9", addressQuery("12 O'Brien St (rear) & ~co!"))
    }
}

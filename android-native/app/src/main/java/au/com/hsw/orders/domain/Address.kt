package au.com.hsw.orders.domain

// Address suggestions from Photon (komoot.io), a free search service built on OpenStreetMap: the web app's src/lib/address.ts.
// Only what is typed in the address box is sent (without any unit number), and only once it is long enough to search.

data class AddressSuggestion(
    val street: String, // "Unit 5, 12 Smith St" or the place name
    val suburb: String, // "Mornington VIC 3931", the format the quote and PDF already use
    val label: String, // the full line shown in the list
)

private val STATES = mapOf(
    "new south wales" to "NSW", "victoria" to "VIC", "queensland" to "QLD", "south australia" to "SA",
    "western australia" to "WA", "tasmania" to "TAS", "northern territory" to "NT", "australian capital territory" to "ACT",
)

/** One Photon result's properties. */
typealias Feature = Map<String, String?>

data class Typed(val unit: String, val rest: String)

private val UNIT_WORD = Regex("^(unit|apt|apartment|flat|shop|suite|level|lot|u)\\s*\\.?\\s*(\\w+)\\s*[,\\s-]+(?=\\d)", RegexOption.IGNORE_CASE)
private val UNIT_SLASH = Regex("^(\\d+[a-z]?)\\s*/\\s*(?=\\d)", RegexOption.IGNORE_CASE)
private val HOUSE_NUMBER = Regex("^\\d+[a-z]?(-\\d+[a-z]?)?$")
private val SEPARATORS = Regex("[\\s,]+")

/**
 * Splits a unit off the front of what was typed: "unit 5, 1212 heather" and "5/1212 heather" both give unit "Unit 5"
 * and rest "1212 heather". The search service does badly with unit numbers, so only the rest is searched.
 */
fun parseTyped(text: String): Typed {
    val t = text.trim()
    UNIT_WORD.find(t)?.let { word ->
        val kind = word.groupValues[1].lowercase()
        val label = if (kind == "u") "Unit" else if (kind == "apt") "Apartment" else kind[0].uppercase() + kind.drop(1)
        return Typed("$label ${word.groupValues[2].uppercase()}", t.substring(word.value.length))
    }
    UNIT_SLASH.find(t)?.let { slash -> return Typed("Unit ${slash.groupValues[1].uppercase()}", t.substring(slash.value.length)) }
    return Typed("", t)
}

private fun joined(vararg parts: String?) = parts.filter { !it.isNullOrEmpty() }.joinToString(" ")

/** Turns one Photon result into the two lines the quote uses. Returns null for results with no street or place. */
fun toSuggestion(p: Feature, unit: String = "", typedNumber: String = ""): AddressSuggestion? {
    // A whole street with no house number on the map: use the street and suburb, and the number that was typed.
    val streetOnly = p["street"].isNullOrEmpty() && p["osm_key"] == "highway" && !p["name"].isNullOrEmpty()
    if (p["street"].isNullOrEmpty() && !streetOnly) return null // not an address: a suburb, a landmark or the like
    val road = if (!p["street"].isNullOrEmpty()) joined(p["housenumber"] ?: typedNumber, p["street"]) else joined(typedNumber, p["name"])
    if (road.isEmpty()) return null
    val street = if (unit.isNotEmpty()) "$unit, $road" else road
    val place = p["district"] ?: p["locality"] ?: p["city"] ?: ""
    val state = p["state"]?.let { STATES[it.lowercase()] ?: it } ?: ""
    val suburb = joined(place, state, p["postcode"])
    return AddressSuggestion(street, suburb, listOf(street, suburb).filter { it.isNotEmpty() }.joinToString(", "))
}

/** The house number in what was typed, if any. */
fun typedNumber(rest: String): String = rest.lowercase().split(SEPARATORS).firstOrNull { HOUSE_NUMBER.matches(it) } ?: ""

/** True when a result really is what was typed: the house number agrees and every word typed starts a word of the result. */
fun matchesTyped(p: Feature, rest: String): Boolean {
    val tokens = rest.lowercase().split(SEPARATORS).filter { it.isNotEmpty() }
    val num = tokens.firstOrNull { HOUSE_NUMBER.matches(it) }
    if (num != null && !p["street"].isNullOrEmpty() && !p["housenumber"].isNullOrEmpty()) {
        val have = p["housenumber"]!!.lowercase().split(Regex("[-/]"))
        val want = num.split('-')
        val inRange = have.size == 2 && want.size == 1 && jsNumber(have[0]) <= jsNumber(want[0]) && jsNumber(want[0]) <= jsNumber(have[1])
        if (!want.all { it in have } && !inRange) return false
    }
    // Words typed must start a word of the street, or of the suburb. The metro city (Photon files Bulleen and Essendon
    // under "Melbourne") only counts when the result has no suburb of its own, so a typed suburb has to be the real one.
    fun words(vararg v: String?) = v.filter { !it.isNullOrEmpty() }.joinToString(" ").lowercase().split(SEPARATORS)
    val hasSuburb = !p["district"].isNullOrEmpty() || !p["locality"].isNullOrEmpty()
    val hay = words(p["street"], p["name"]) + words(p["district"], p["locality"], p["postcode"], if (hasSuburb) null else p["city"])
    return tokens.filter { it != num }.all { t -> hay.any { it.startsWith(t) } }
}

/** The Photon search for what is typed, or null when there is not enough to search. bbox is Australia, so overseas matches are left out. */
fun addressQuery(text: String): String? {
    val rest = parseTyped(text).rest
    if (rest.trim().length < 4) return null
    // encodeURIComponent: URLEncoder, less the characters JavaScript leaves as they are
    val q = java.net.URLEncoder.encode(rest.trim(), "UTF-8").replace("+", "%20")
        .replace("%21", "!").replace("%27", "'").replace("%28", "(").replace("%29", ")").replace("%7E", "~")
    return "https://photon.komoot.io/api/?q=$q&limit=10&lang=en&bbox=112,-44,154,-9"
}

/** Up to five Australian address suggestions from Photon's answer to what was typed. */
fun suggestionsFrom(text: String, features: List<Feature>): List<AddressSuggestion> {
    val (unit, rest) = parseTyped(text)
    val seen = mutableSetOf<String>()
    val exact = mutableListOf<AddressSuggestion>() // the house number is on the map
    val streets = mutableListOf<AddressSuggestion>() // only the street is: shown after, with the number that was typed
    for (f in features) {
        if (!matchesTyped(f, rest)) continue
        val s = toSuggestion(f, unit, typedNumber(rest)) ?: continue
        if (!seen.add(s.label)) continue
        (if (!f["housenumber"].isNullOrEmpty()) exact else streets) += s
    }
    return (exact + streets).take(5)
}

package au.com.hsw.orders.domain

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.math.max
import kotlin.math.roundToInt

// The live draft shared by one person's devices (the web app's src/lib/draftSync.ts) and photo sizing (src/lib/photos.ts).

/** Photos are large and stay on the device they were added on: the shared draft never carries them. */
fun noPhotos(q: QuoteInput): QuoteInput = if (q.photos.isNotEmpty()) q.copy(photos = emptyList()) else q

private fun obj(q: QuoteInput): JsonObject = quoteJson.encodeToJsonElement(QuoteInput.serializer(), q).jsonObject

/**
 * Three-way merge. `base` is what both devices last agreed on, `local` is this device now, `remote` is what the other
 * device just sent. A field changed here keeps this device's value, anything else takes the other device's. So typing a
 * customer name on the computer and scanning an item on the phone at the same moment keep both.
 */
fun mergeQuotes(base: QuoteInput, local: QuoteInput, remote: QuoteInput): QuoteInput {
    val b = obj(base); val l = obj(local); val r = obj(remote)
    val out = r.toMutableMap()
    for ((k, v) in l) {
        if (k == "lines" || k == "customer") continue
        if (v != b[k]) out[k] = v
    }
    val cl = l["customer"]!!.jsonObject; val cb = b["customer"]!!.jsonObject
    out["customer"] = JsonObject(r["customer"]!!.jsonObject.toMutableMap().apply { for ((k, v) in cl) if (v != cb[k]) this[k] = v })
    val ll = l["lines"] as JsonArray; val bl = b["lines"] as JsonArray
    out["lines"] = JsonArray((r["lines"] as JsonArray).mapIndexed { i, rl -> if (ll.getOrNull(i) == bl.getOrNull(i)) rl else ll.getOrNull(i) ?: rl })
    return quoteJson.decodeFromJsonElement(QuoteInput.serializer(), JsonObject(out))
}

/** The longest side a kept photo has: big enough to read on a printed page, small enough to save and email. */
const val PHOTO_MAX = 1280

/** The size a photo is shrunk to: its longest side becomes `max`, its shape stays the same. Never makes it bigger. */
fun fitWithin(w: Int, h: Int, maxSide: Int = PHOTO_MAX): Pair<Int, Int> {
    val scale = minOf(1.0, maxSide.toDouble() / max(max(w, h), 1))
    return max(1, jsRound(w * scale)) to max(1, jsRound(h * scale))
}

private fun jsRound(v: Double): Int = kotlin.math.floor(v + 0.5).roundToInt()

package au.com.hsw.orders.domain

import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// LS Retail Discount Offers (synced from NAV): which price an item sells at on a given day. The web app's lib/offers.ts, rule for rule.
// Used by Price check, quotes and labels, so all three agree.

/** One offer an item is in. Dates are yyyy-mm-dd, inclusive; null means open-ended. */
@Serializable
data class ItemOffer(
    val no: String,
    val name: String,
    val price: Double, // offer price including GST
    val priority: Int, // LS Priority: the lower number wins
    val starts: String? = null,
    val ends: String? = null,
    val member: Boolean = false, // members only: never the shelf price
)

/** How offers are read from Supabase (offer_lines and offers, migration 105). Always live, so an ended offer is never kept on a phone. */
const val OFFER_SELECT = "item_code,price,offers(no,description,priority,starts,ends,member)"

@Serializable
data class OfferLineRow(
    @kotlinx.serialization.SerialName("item_code") val itemCode: String,
    val price: Double,
    val offers: OfferHead,
)

@Serializable
data class OfferHead(val no: String, val description: String = "", val priority: Int = 0, val starts: String? = null, val ends: String? = null, val member: Boolean = false)

/** Offer lines -> the offers each item is in, by item code. */
fun groupOffers(rows: List<OfferLineRow>): Map<String, List<ItemOffer>> =
    rows.groupBy({ it.itemCode }) { r -> ItemOffer(r.offers.no, r.offers.description, r.price, r.offers.priority, r.offers.starts, r.offers.ends, r.offers.member) }

/** A day as yyyy-mm-dd in the phone's own time zone. */
fun dayOf(d: LocalDate = LocalDate.now()): String = d.toString()

private fun onDay(o: ItemOffer, day: String) = (o.starts == null || o.starts <= day) && (o.ends == null || o.ends >= day)

/** The offer that sets the price on [day]: the lowest Priority number, then the lower price. Member offers only when [member]. */
fun offerOn(offers: List<ItemOffer>?, day: String, member: Boolean = false): ItemOffer? =
    (offers ?: emptyList()).filter { it.member == member && onDay(it, day) }.minWithOrNull(compareBy<ItemOffer>({ it.priority }, { it.price }))

/** What an item sells for on [day]: its offer price when on offer, else its RRP. */
fun priceOn(price: Double?, offers: List<ItemOffer>?, day: String): Double? = offerOn(offers, day)?.price ?: price

private val DAY_LABEL = DateTimeFormatter.ofPattern("d MMM", Locale("en", "AU"))

/** "24 Dec" for a yyyy-mm-dd day. */
fun shortDay(day: String): String = LocalDate.parse(day).format(DAY_LABEL).replace(".", "")

/** "until 24 Dec" for an offer with an end date, else "". */
fun untilText(o: ItemOffer): String = o.ends?.let { "until ${shortDay(it)}" } ?: ""

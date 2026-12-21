package au.com.hsw.orders.domain

import au.com.hsw.orders.data.Product
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// The Promo tab: every item on a purchasing promotion at one store today, grouped by supplier. The web app's src/lib/promo.ts.

data class PromoGroup(val vendor: String, val products: List<Product>, val firstEnd: String, val lastEnd: String)

private val MELBOURNE = ZoneId.of("Australia/Melbourne")

/** Today in Melbourne as YYYY-MM-DD: a promotion ending today still runs. */
fun promoToday(now: Instant = Instant.now()): String = now.atZone(MELBOURNE).toLocalDate().toString()

/** True when the store's cost is a promotion still running on [today]. */
fun onPromo(p: Product, today: String): Boolean {
    val st = p.stock ?: return false
    val until = st.costPromoUntil ?: return false
    return until >= today && st.storeCost > 0
}

/** Groups promotion items by the supplier the store orders from: the supplier with the most items first, then by name; items by code. */
fun groupPromos(products: List<Product>): List<PromoGroup> {
    val by = LinkedHashMap<String, MutableList<Product>>()
    for (p in products) {
        val st = p.stock ?: continue
        val v = st.vendorNo
        if (v.isNullOrEmpty() || st.costPromoUntil == null) continue
        by.getOrPut(v) { mutableListOf() }.add(p)
    }
    return by.map { (vendor, list) ->
        val ends = list.map { it.stock!!.costPromoUntil!! }.sorted()
        PromoGroup(vendor, list.sortedWith { a, b -> compareStr(a.item.code, b.item.code) }, ends.first(), ends.last())
    }.sortedWith(compareBy<PromoGroup> { -it.products.size }.thenComparator { a, b -> compareStr(a.vendor, b.vendor) })
}

private fun compareStr(a: String, b: String) = java.text.Collator.getInstance(java.util.Locale.ENGLISH).compare(a, b)

private val DAY = DateTimeFormatter.ofPattern("d MMM", AU)

/** "24 Dec" for a YYYY-MM-DD day (the web's dayLabel). */
fun promoDay(day: String): String = DAY.format(LocalDate.parse(day))

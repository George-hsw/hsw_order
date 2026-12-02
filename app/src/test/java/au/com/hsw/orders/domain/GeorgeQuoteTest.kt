package au.com.hsw.orders.domain

import au.com.hsw.orders.data.documentRow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The web app's quoteFlow.test.ts, case for case. */
class GeorgeQuoteTest {
    private val store = QuoteStore("Artarmon", "1 St", "Artarmon NSW", "02 9000 0000", "ART", "art@x.test")
    private val items = listOf(
        PriceItem("ANA01093", "HUSH TUMBLER WHT", 15.95, "ACTIVE", "9325039010938"),
        PriceItem("ANA01096", "HUSH ROLL CANISTER WHT", 19.95, "ACTIVE"),
        PriceItem("ZED1", "No price thing", null, "ACTIVE"),
    )
    private fun ctxOf(stores: List<QuoteStore>) = QuoteContext(items, stores) { DEFAULT_SETTINGS.copy(legalName = "X Pty Ltd", abn = "1") }
    private val ctx = ctxOf(listOf(store))
    private fun talk(flow: QuoteFlow, vararg inputs: String): FlowReply = inputs.fold(FlowReply(flow, "")) { r, i -> answerFlow(r.flow, i, ctx) }
    private fun begin() = startFlow(DocType.QUOTE, ctx).flow
    private fun ready() = talk(begin(), "Mia", "0400000000", "m@x.test", "12 High St", "ANA01093", "1", "done")

    @Test fun startsOnARequestToMakeOne() {
        for (q in listOf("I want to make a quote", "new quote", "Create a customer order", "can you start a quote for a customer", "quote", "I need a new customer order please")) assertNotNull(q, startIntent(q))
        assertEquals(DocType.ORDER, startIntent("Create a customer order")); assertEquals(DocType.QUOTE, startIntent("make a quote"))
    }
    @Test fun leavesQuestionsAboutSavedOnesToGeorge() {
        for (q in listOf("How do I make a quote?", "show my quotes", "What is the status of quote 1001", "Which invoices are overdue?", "Give me a summary of our quotes and invoices", "I need to check a quote", "delete the quote", "customer orders to order", "what were our sales")) assertNull(q, startIntent(q))
    }

    @Test fun asksEachDetailThenShowsAReviewWithPriceListTotals() {
        var r = startFlow(DocType.QUOTE, ctx)
        assertTrue(r.say.contains("customer’s name")); assertEquals("Artarmon", r.flow.quote.storeName)
        r = talk(r.flow, "Mia Chen"); assertTrue(r.say.contains("phone"))
        r = talk(r.flow, "0400 000 000"); assertTrue(r.say.contains("email"))
        r = talk(r.flow, "Mia@Example.com"); assertTrue(r.say.contains("address"))
        r = talk(r.flow, "skip"); assertTrue(r.say.contains("Which item"))
        r = talk(r.flow, "ANA01093"); assertTrue(r.say.contains("How many"))
        r = talk(r.flow, "2"); assertTrue(r.say.contains("Another item"))
        r = talk(r.flow, "canister"); assertEquals(listOf("ANA01096"), r.options?.map { it.value })
        r = talk(r.flow, "ANA01096", "1", "done")
        assertTrue(r.review); assertEquals(QuoteStep.Review, r.flow.step)
        val c = flowSummary(r.flow, ctx)
        assertEquals(emptyList<String>(), c.problems); assertEquals(2L * 1595 + 1995, c.totalCents); assertEquals(Math.round((2 * 1595 + 1995) / 11.0), c.gstCents)
        val who = r.flow.quote.customer
        assertEquals(listOf("Mia Chen", "0400 000 000", "mia@example.com", ""), listOf(who.name, who.phone, who.email, who.address))
    }

    @Test fun refusesABadPhoneEmailQuantityOrAmount() {
        var r = talk(begin(), "Mia", "123"); assertEquals(QuoteStep.Phone, r.flow.step)
        r = talk(r.flow, "0400000000", "not-an-email"); assertEquals(QuoteStep.Email, r.flow.step)
        r = talk(r.flow, "m@x.test", "skip", "ANA01093", "lots"); assertEquals(QuoteStep.Qty, r.flow.step)
        r = talk(ready().flow, "delivery", "about fifty"); assertEquals(QuoteStep.Delivery, r.flow.step)
        r = talk(r.flow, "$55"); assertEquals(5500L, flowSummary(r.flow, ctx).deliveryCents); assertTrue(r.review)
    }

    @Test fun atReviewAddsRemovesAndChanges() {
        var r = talk(ready().flow, "add item", "ANA01093", "3", "done")
        assertEquals(1, flowSummary(r.flow, ctx).lines.size); assertEquals(4.0, flowSummary(r.flow, ctx).lines[0].qty, 0.0)
        r = talk(r.flow, "change phone", "0411111111"); assertTrue(r.review); assertEquals("0411111111", r.flow.quote.customer.phone)
        r = talk(r.flow, "add item", "9325039010938", "1", "done", "remove 1")
        assertTrue(r.say.contains("Removed")); assertEquals(0, flowSummary(r.flow, ctx).lines.size); assertTrue(flowSummary(r.flow, ctx).problems.contains("Add at least one item"))
    }

    @Test fun anItemWithNoPriceBlocksSaving() {
        val r = talk(begin(), "Mia", "0400000000", "m@x.test", "skip", "ZED1", "1", "done")
        assertTrue(flowSummary(r.flow, ctx).problems.contains("Fix the red item checks")); assertEquals(0L, flowSummary(r.flow, ctx).totalCents)
    }

    @Test fun cancelStopsAtAnyStep() {
        for (steps in listOf(emptyList(), listOf("Mia"), listOf("Mia", "0400000000", "m@x.test", "skip", "ANA01093"))) {
            val r = talk(begin(), *(steps + "cancel").toTypedArray())
            assertEquals(QuoteStep.Cancelled, r.flow.step); assertTrue(r.say.contains("Nothing was saved"))
        }
    }

    @Test fun asksTheTypeAndStoreWhenNotKnown() {
        val two = ctxOf(listOf(store, store.copy(name = "Bondi", code = "BON")))
        var r = startFlow(null, two); assertEquals(listOf(DocType.QUOTE, DocType.ORDER), r.options?.map { it.value })
        r = answerFlow(r.flow, "Customer order", two); assertTrue(r.say.contains("Which store"))
        r = answerFlow(r.flow, "bon", two); assertEquals("Bondi" to DocType.ORDER, r.flow.quote.storeName to r.flow.quote.docType)
        assertEquals(QuoteStep.Cancelled, startFlow(DocType.QUOTE, ctxOf(emptyList())).flow.step)
    }

    @Test fun savesTheSameShapeTheQuoteScreenSaves() {
        val r = ready()
        val flow = r.flow.copy(quote = r.flow.quote.copy(number = "1005"))
        val row = documentRow(flow.quote, flowSummary(flow, ctx), "1005", "store-id", "sam@x.test")
        fun s(k: String) = row[k]?.jsonPrimitive?.let { if (it.isString) it.content else it.toString() }
        assertEquals(listOf("store-id", "Quote", "Q-ART-1005", "Mia", "m@x.test", "1595", "null", "sam@x.test"), listOf("store_id", "doc_type", "doc_number", "customer_name", "customer_email", "total_cents", "due_date", "created_by").map(::s))
        val first = (row["payload"] as JsonObject)["lines"]!!.jsonArray[0].jsonObject
        assertEquals("ANA01093" to "1", first["code"]!!.jsonPrimitive.content to first["qty"]!!.jsonPrimitive.content)
    }
}

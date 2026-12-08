package au.com.hsw.orders.domain

// Making a quote or a customer order by chatting with George: the web app's src/lib/ai/quoteFlow.ts, line for line. Plain code asks one thing at a
// time and fills the same form the Quote screen fills (QuoteInput, saved as the document's JSON payload). No model is involved at any step, so a
// customer's name, phone, email and address never leave the app for a model, prices come only from the price list, and nothing is saved until the
// person taps Save on the review card.

enum class QuoteStep { Type, Store, Name, Phone, Email, Address, Item, Pick, Qty, Delivery, Install, Review, Cancelled }

class QuoteContext(val items: List<PriceItem>, val stores: List<QuoteStore>, val settings: (String) -> QuoteSettings) {
    val index = PriceIndex(items)
}
data class FlowOption(val label: String, val value: String)
/** choices: items offered to choose from (Pick), or the item waiting for its quantity (Qty). returning: changing one detail from the review card. */
data class QuoteFlow(val step: QuoteStep, val quote: QuoteInput, val choices: List<PriceItem>, val returning: Boolean)
data class FlowReply(val flow: QuoteFlow, val say: String, val options: List<FlowOption>? = null, val review: Boolean = false)

private val EMAIL = Regex("^[^@\\s,;<>]+@[^@\\s,;<>]+\\.[^@\\s,;<>]+$")
private val CANCEL = Regex("^\\s*(cancel|stop|quit|exit|never ?mind|forget it|start over)\\s*[.!]*\\s*$", RegexOption.IGNORE_CASE)
private val SKIP = Regex("^\\s*(skip|no|none|nope|n/a|not needed|-)\\s*[.!]*\\s*$", RegexOption.IGNORE_CASE)
private val DONE = Regex("^\\s*(done|finished?|that'?s (all|it)|no more|next|nothing else)\\s*[.!]*\\s*$", RegexOption.IGNORE_CASE)
private fun Regex.test(t: String) = containsMatchIn(t)
private fun ci(p: String) = Regex(p, RegexOption.IGNORE_CASE)

/** A request to start a document ("I want to make a quote", "new customer order"): the document type, or null when it is not one. Questions about existing ones are left for George. */
fun startIntent(text: String): String? {
    val t = text.trim()
    if (t.length > 120 || Regex("\\d").test(t)) return null
    if (ci("^\\s*(how|what|where|when|why|which|who|is|are|did|does|has|have|show|find|list|open)\\b").test(t)) return null
    if (ci("\\b(status|overdue|summary|expired|unpaid|search|look ?up|check|delete|cancel|void|pay(ment)?)\\b").test(t)) return null
    val noun = ci("\\b(quote|quotation|customer order)\\b").find(t) ?: return null
    val verb = ci("\\b(make|create|new|start|raise|write|prepare|do|build|need|want|add|set ?up)\\b").test(t) || ci("^\\s*(a\\s+)?(new\\s+)?(quote|quotation|customer order)\\s*[.!]*$").test(t)
    if (!verb) return null
    return if (ci("customer order").test(noun.value)) DocType.ORDER else DocType.QUOTE
}

private fun noun(t: String) = if (t == DocType.ORDER) "customer order" else "quote"
private val QUESTION = mapOf(
    QuoteStep.Name to "What is the customer’s name?",
    QuoteStep.Phone to "Their phone number?",
    QuoteStep.Email to "Their email address?",
    QuoteStep.Address to "Their address? Type it, or say skip.",
    QuoteStep.Item to "Which item? Type its code, barcode or name.",
    QuoteStep.Delivery to "Any delivery fee, including GST? Type an amount, or say skip.",
    QuoteStep.Install to "Any installation fee, including GST? Type an amount, or say skip.",
)
private val skippable = listOf(FlowOption("Skip", "skip"))
private val typeOptions = listOf(FlowOption("Quote", DocType.QUOTE), FlowOption("Customer order", DocType.ORDER))
private fun howMany() = listOf(1, 2, 3, 4, 6).map { FlowOption("$it", "$it") }

fun startFlow(docType: String?, ctx: QuoteContext, storeName: String? = null): FlowReply {
    var quote = emptyQuote()
    if (docType != null) quote = quote.copy(docType = docType)
    val flow = QuoteFlow(QuoteStep.Type, quote, emptyList(), false)
    if (ctx.stores.isEmpty()) return FlowReply(flow.copy(step = QuoteStep.Cancelled), "I cannot find a store you can write documents for. Ask your admin to check your access.")
    val only = if (ctx.stores.size == 1) ctx.stores[0].name else ctx.stores.firstOrNull { it.name == storeName }?.name
    val f = if (only != null) flow.copy(quote = quote.copy(storeName = only)) else flow
    val intro = "I will ask a few things, then show it to you to check. Nothing is saved until you tap Save, and you can say cancel at any time."
    if (docType == null) return FlowReply(f, "$intro Is this a quote or a customer order?", typeOptions)
    return advance(f, ctx, "New ${noun(docType)}. $intro")
}

/** The next thing that is still missing, in order. Reaching the end shows the review. */
private fun advance(flow: QuoteFlow, ctx: QuoteContext, lead: String = ""): FlowReply {
    val q = flow.quote
    fun say(s: String) = if (lead.isNotEmpty()) "$lead $s" else s
    fun to(step: QuoteStep, text: String, options: List<FlowOption>? = null) = FlowReply(flow.copy(step = step), say(text), options)
    if (q.storeName.isEmpty()) return to(QuoteStep.Store, if (ctx.stores.size > 12) "Which store is it for? Pick one, or type its name." else "Which store is it for?", ctx.stores.take(12).map { FlowOption(it.name, it.name) })
    if (q.customer.name.isEmpty()) return to(QuoteStep.Name, QUESTION[QuoteStep.Name]!!)
    if (q.customer.phone.isEmpty()) return to(QuoteStep.Phone, QUESTION[QuoteStep.Phone]!!)
    if (q.customer.email.isEmpty()) return to(QuoteStep.Email, QUESTION[QuoteStep.Email]!!)
    if (flow.step == QuoteStep.Email) return to(QuoteStep.Address, QUESTION[QuoteStep.Address]!!, skippable)
    if (q.lines.none { it.code.isNotEmpty() }) return to(QuoteStep.Item, QUESTION[QuoteStep.Item]!!)
    return review(flow, ctx, lead)
}

fun flowSummary(flow: QuoteFlow, ctx: QuoteContext): Computed =
    compute(flow.quote, ctx.index.byCode, ctx.stores, ctx.settings(flow.quote.storeName), ctx.items.size)

private fun review(flow: QuoteFlow, ctx: QuoteContext, lead: String = ""): FlowReply {
    val c = flowSummary(flow, ctx)
    val next = flow.copy(step = QuoteStep.Review, choices = emptyList(), returning = false)
    val text = if (c.problems.isNotEmpty()) "Before this can be saved: ${c.problems.joinToString(". ")}." else "Here is the ${noun(flow.quote.docType)}, ${money(c.totalCents)} including GST. Check it, then tap Save."
    return FlowReply(next, if (lead.isNotEmpty()) "$lead $text" else text, listOf(FlowOption("Add an item", "add item"), FlowOption("Delivery fee", "delivery"), FlowOption("Installation fee", "installation"), FlowOption("Cancel", "cancel")), review = true)
}

private fun money2(v: String): String? {
    val t = v.replace(Regex("[$,\\s]"), "")
    return if (Regex("^\\d{1,6}(\\.\\d{1,2})?$").matches(t)) t else null
}

private fun addLine(q: QuoteInput, item: PriceItem, qty: Int): QuoteInput? {
    val at = q.lines.indexOfFirst { it.code == item.code && it.ownDescription.isEmpty() && it.ownPrice.isEmpty() }
    if (at >= 0) return q.copy(lines = q.lines.mapIndexed { i, l ->
        if (i != at) l else { val had = jsNumber(l.qty).let { if (it.isNaN() || it == 0.0) 1.0 else it }; l.copy(qty = jsNum(had + qty)) }
    })
    val free = q.lines.indexOfFirst { it.code.isEmpty() && it.ownDescription.isEmpty() }
    if (free < 0) return null
    return q.copy(lines = q.lines.mapIndexed { i, l -> if (i == free) QuoteLine(code = item.code, qty = "$qty") else l })
}

private fun itemLabel(i: PriceItem): String {
    val p = priceOn(i.price, i.offers, dayOf())
    return "${i.code} ${i.description}${if (p != null && p != 0.0) ", $${jsFixed(p, 2)}" else ""}${if (offerOn(i.offers, dayOf()) != null) " on offer" else ""}"
}

/** One thing the person typed or tapped. */
fun answerFlow(flow: QuoteFlow, input: String, ctx: QuoteContext): FlowReply {
    val text = input.trim()
    val q = flow.quote
    fun stay(say: String, options: List<FlowOption>? = null) = FlowReply(flow, say, options, review = flow.step == QuoteStep.Review)
    if (CANCEL.test(text)) return FlowReply(flow.copy(step = QuoteStep.Cancelled), "Cancelled. Nothing was saved.")
    fun set(f: (Customer) -> Customer) = flow.copy(quote = q.copy(customer = f(q.customer)))
    fun onward(f: QuoteFlow) = if (f.returning) review(f, ctx) else advance(f, ctx)

    return when (flow.step) {
        QuoteStep.Type -> {
            val docType = if (ci("order").test(text)) DocType.ORDER else if (ci("quot").test(text)) DocType.QUOTE else null
            if (docType != null) advance(flow.copy(quote = q.copy(docType = docType)), ctx) else stay("Say quote or customer order.", typeOptions)
        }
        QuoteStep.Store -> {
            val found = ctx.stores.filter { it.name.lowercase().contains(text.lowercase()) }
            val store = ctx.stores.firstOrNull { it.name.lowercase() == text.lowercase() } ?: found.singleOrNull()
            if (store != null) advance(flow.copy(quote = q.copy(storeName = store.name)), ctx)
            else stay("I do not know that store. Pick one.", found.ifEmpty { ctx.stores }.take(12).map { FlowOption(it.name, it.name) })
        }
        QuoteStep.Name -> if (text.length in 2..80) onward(set { it.copy(name = text) }) else stay("Type the customer’s name.")
        QuoteStep.Phone -> if (text.replace(Regex("\\D"), "").length >= 8 && Regex("^[+\\d()\\s-]{8,20}$").matches(text)) onward(set { it.copy(phone = text) })
            else stay("That does not look like a phone number. Type it with at least 8 digits.")
        QuoteStep.Email -> if (EMAIL.matches(text)) onward(set { it.copy(email = text.lowercase()) }) else stay("That email address is not complete. For example name@example.com.")
        QuoteStep.Address -> {
            val f = if (SKIP.test(text)) flow else set { it.copy(address = text.take(160)) }
            if (f.returning) review(f, ctx) else advance(f.copy(step = QuoteStep.Address), ctx)
        }
        QuoteStep.Item -> {
            if (DONE.test(text)) return if (q.lines.any { it.code.isNotEmpty() }) review(flow, ctx) else stay("Add at least one item first.")
            val exact = findByScan(text, ctx.index)
            if (exact != null) return FlowReply(flow.copy(step = QuoteStep.Qty, choices = listOf(exact)), "${itemLabel(exact)}. How many?", howMany())
            val found = searchItems(ctx.items, text, 6)
            if (found.isEmpty()) stay("I cannot find that in the price list. Try the code, the barcode or fewer words.")
            else FlowReply(flow.copy(step = QuoteStep.Pick, choices = found), "Which one?", found.map { FlowOption(itemLabel(it), it.code) })
        }
        QuoteStep.Pick -> {
            val n = if (Regex("^\\d$").matches(text)) flow.choices.getOrNull(text.toInt() - 1) else null
            val picked = n ?: flow.choices.firstOrNull { it.code.lowercase() == text.lowercase() }
            if (picked != null) FlowReply(flow.copy(step = QuoteStep.Qty, choices = listOf(picked)), "${itemLabel(picked)}. How many?", howMany())
            else answerFlow(flow.copy(step = QuoteStep.Item, choices = emptyList()), text, ctx) // typed something else: search again
        }
        QuoteStep.Qty -> {
            val n = if (Regex("^\\d{1,3}$").matches(text)) text.toInt() else 0
            if (n < 1) return stay("How many? Type a whole number from 1 to 999.")
            val next = addLine(q, flow.choices[0], n) ?: return review(flow.copy(step = QuoteStep.Review), ctx, "All $MAX_LINES lines are in use.")
            FlowReply(flow.copy(quote = next, step = QuoteStep.Item, choices = emptyList()), "Added $n × ${flow.choices[0].description}. Another item? Type it, or say done.", listOf(FlowOption("Done", "done")))
        }
        QuoteStep.Delivery, QuoteStep.Install -> {
            val amount = if (SKIP.test(text)) "" else money2(text) ?: return stay("Type an amount such as 55 or 120.50, or say skip.", skippable)
            review(flow.copy(quote = if (flow.step == QuoteStep.Delivery) q.copy(deliveryFee = amount) else q.copy(installFee = amount)), ctx)
        }
        QuoteStep.Review -> {
            if (ci("^\\s*add( an?)?( item)?\\b").test(text)) return FlowReply(flow.copy(step = QuoteStep.Item), QUESTION[QuoteStep.Item]!!)
            Regex("^\\s*remove\\s+(?:line\\s+)?(\\d{1,2})\\s*$", RegexOption.IGNORE_CASE).find(text)?.let { m ->
                val used = flowSummary(flow, ctx).lines
                val line = used.getOrNull(m.groupValues[1].toInt() - 1) ?: return stay("There is no line ${m.groupValues[1]}.")
                val lines = q.lines.filterIndexed { i, _ -> i != line.index } + QuoteLine()
                return review(flow.copy(quote = q.copy(lines = lines)), ctx, "Removed ${line.description}.")
            }
            if (ci("\\bdelivery\\b").test(text)) return FlowReply(flow.copy(step = QuoteStep.Delivery), QUESTION[QuoteStep.Delivery]!!, skippable)
            if (ci("\\binstall(ation)?\\b").test(text)) return FlowReply(flow.copy(step = QuoteStep.Install), QUESTION[QuoteStep.Install]!!, skippable)
            ci("\\b(name|phone|email|address)\\b").find(text)?.let { m ->
                val step = when (m.groupValues[1].lowercase()) { "name" -> QuoteStep.Name; "phone" -> QuoteStep.Phone; "email" -> QuoteStep.Email; else -> QuoteStep.Address }
                return FlowReply(flow.copy(step = step, returning = true), QUESTION[step]!!, if (step == QuoteStep.Address) skippable else null)
            }
            stay("Tap Save when it is right. Or say: add item, remove 1, delivery, installation, or change name, phone, email or address.")
        }
        QuoteStep.Cancelled -> stay("This one is finished. Say new quote to start another.")
    }
}

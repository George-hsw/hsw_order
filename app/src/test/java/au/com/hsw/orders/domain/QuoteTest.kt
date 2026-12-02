package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

/** The web app's quote.test.ts, case for case, and a few checks of the screen text. */
class QuoteTest {
    private val stores = listOf(QuoteStore("Mornington", "1128 Nepean Hwy", "Mornington VIC 3931", "", "MOR", ""))
    private val settings = QuoteSettings("ABC Pty Ltd", "12 345 678 901", "hsw.com.au", 30, 7, "", "", "", "", "", "", "")
    private val items = listOf(
        PriceItem("ANA0001", "TOWEL", 59.95, "ACTIVE"),
        PriceItem("OLD1", "OLD", 10.0, "EX-APL"),
        PriceItem("ZERO", "ZERO", 0.0, "ACTIVE"),
    ).associateBy { it.code }

    private fun base() = emptyQuote().copy(
        storeName = "Mornington", number = "1001", date = "2026-01-10",
        customer = Customer(name = "Jo Smith", phone = "0400 000 000", email = "jo@example.com"),
    )
    private fun QuoteInput.line(i: Int, l: QuoteLine) = copy(lines = lines.mapIndexed { n, x -> if (n == i) l else x })
    private fun QuoteInput.code(i: Int, code: String, qty: String = "") = line(i, QuoteLine(code = code, qty = qty))
    private fun run(q: QuoteInput, s: QuoteSettings = settings, count: Int = items.size) = compute(q, items, stores, s, count)

    @Test fun buildsNumbersAndFileNameLikeTheWorkbook() {
        val q = base().code(0, "ANA0001")
        val c = run(q)
        assertEquals("Q-MOR-1001", c.docNumber)
        assertEquals("Q-MOR-1001 Jo Smith", c.fileName)
        assertEquals("INV-MOR-1001", run(q.copy(docType = DocType.INVOICE)).docNumber)
    }

    @Test fun lineTotalIsRoundedAndABlankQtyCountsAsOne() {
        val q = base().line(0, QuoteLine("ANA0001", "3", discPct = "10")).line(1, QuoteLine("ANA0001"))
        val c = run(q)
        assertEquals(16187L, c.lines[0].totalCents) // 3*59.95*0.9 = 161.865 -> 161.87
        assertEquals(5995L, c.lines[1].totalCents)
        assertEquals("Qty blank – counted as 1", c.lines[1].message)
    }

    @Test fun pricesIncludeGstAndADepositShowsOnQuotesAndInvoices() {
        val q = base().line(0, QuoteLine("", "2", "Custom wardrobe", "1000")).copy(deliveryFee = "100", installFee = "210", paid = "500")
        var c = run(q)
        assertEquals(231000L, c.totalCents)
        assertEquals(21000L, c.gstCents)
        assertEquals(50000L, c.paidCents)
        assertEquals(181000L, c.balanceCents)
        c = run(q.copy(docType = DocType.INVOICE))
        assertEquals(50000L, c.paidCents)
        assertEquals(181000L, c.balanceCents)
    }

    @Test fun ownPriceAndOwnDescriptionOverrideTheList() {
        val c = run(base().line(0, QuoteLine("ANA0001", "1", "Special", "50")))
        assertEquals("Special", c.lines[0].description)
        assertEquals(5000L, c.lines[0].unitCents)
    }

    @Test fun flagsUnknownCodeZeroPriceAndNonActiveStatus() {
        val c = run(base().code(0, "NOPE").code(1, "ZERO").code(2, "OLD1", "1"))
        assertEquals(LineState.Error, c.lines[0].state)
        assertEquals("Price is $0 in LS – type an own price", c.lines[1].message)
        assertEquals("OK, EX-APL", c.lines[2].message)
        assertFalse(c.ready)
        assertTrue("Fix the red item checks" in c.problems)
    }

    @Test fun discountIsClampedTo0To100() = assertEquals(0L, run(base().line(0, QuoteLine("ANA0001", "1", discPct = "250"))).lines[0].totalCents)

    @Test fun anInvoiceNeedsAnAbnAndLegalName() {
        val q = base().copy(docType = DocType.INVOICE).line(0, QuoteLine("ANA0001", "1"))
        assertTrue("This store has no ABN / legal name set – ask the admin" in run(q, settings.copy(abn = "[Enter your ABN]")).problems)
    }

    @Test fun validUntilIsDatePlus30AndDueIsDatePlus7UnlessOverridden() {
        val q = base().code(0, "ANA0001")
        assertEquals(9, run(q, count = 1).secondDate.dayOfMonth) // 10 Jan + 30 = 9 Feb
        val inv = q.copy(docType = DocType.INVOICE)
        assertEquals(17, run(inv, count = 1).secondDate.dayOfMonth)
        assertEquals(3, run(inv.copy(dueDate = "2026-03-01"), count = 1).secondDate.monthValue)
    }

    @Test fun customerPhoneAndEmailAreRequiredAndTheEmailMustBeValid() {
        val q = base().line(0, QuoteLine("ANA0001", "1"))
        var c = run(q.copy(customer = q.customer.copy(phone = "", email = "")))
        assertTrue("Enter the customer phone number" in c.problems)
        assertTrue("Enter the customer email" in c.problems)
        c = run(q.copy(customer = q.customer.copy(email = "not-an-email")))
        assertTrue("The customer email is not valid" in c.problems)
        assertFalse(c.ready)
    }

    @Test fun aQuoteCanCarryItsOwnValidUntilWhichCannotBeBeforeTheQuoteDate() {
        val q = base().line(0, QuoteLine("ANA0001", "1")).copy(validUntil = "2026-03-15")
        var c = run(q)
        assertEquals(3, c.secondDate.monthValue)
        assertEquals(15, c.secondDate.dayOfMonth)
        assertTrue(c.ready)
        c = run(q.copy(validUntil = "2026-01-05"))
        assertTrue("Valid until is before the quote date" in c.problems)
    }

    @Test fun readyWhenEverythingIsFilled() = assertTrue(run(base().line(0, QuoteLine("ANA0001", "1"))).ready)

    @Test fun picksTheFirstNameForTheEmailGreeting() {
        assertEquals("Jo", firstNameOf("Jo Smith"))
        assertEquals("Jo", firstNameOf("Smith, Jo"))
        assertEquals("Jo", firstNameOf("Mr Jo Smith"))
        assertEquals("Priya", firstNameOf("Dr. Priya Nair"))
        assertEquals("Jo", firstNameOf("JO SMITH"))
        assertEquals("Jo", firstNameOf("jo smith"))
        assertEquals("Jo-Anne", firstNameOf("Jo-Anne McDonald"))
        assertEquals("there", firstNameOf("  "))
    }

    @Test fun printsWidthHeightAndDepthInTheChosenUnit() {
        assertEquals("Pantry: W 900 × H 2100 × D 400 mm (left wall)", measurementText(Measurement("Pantry", "900", "2100", "400", "left wall"), "mm"))
        assertEquals("Measurement: W 1.2 m", measurementText(Measurement(width = "1.2"), "m"))
    }

    @Test fun anEmptyRowIsNotAMeasurement() = assertFalse(hasMeasurement(Measurement()))

    @Test fun aNewQuoteHasNoMeasurementsAndAnOldSavedOneWithoutTheFieldStillOpens() {
        assertEquals(emptyList<Measurement>(), emptyQuote().measurements)
        assertFalse(emptyQuote().measurePrint)
        val old = quoteJson.decodeFromString(QuoteInput.serializer(), """{"docType":"Quote","storeName":"Mornington","number":"1001","date":"2026-01-10","customer":{"name":"Jo"},"lines":[{"code":"A","qty":2}]}""")
        val n = normalise(old)
        assertEquals(MAX_LINES, n.lines.size)
        assertEquals("2", n.lines[0].qty) // a number in the saved form reads as text
        assertEquals("", n.customer.email)
        assertEquals(emptyList<Measurement>(), n.measurements)
    }

    private fun record() = emptyQuote().copy(
        docType = DocType.MEASURE, storeName = "Mornington", number = "1001",
        customer = Customer(name = "Jo Smith", address = "1 Test St"), measurements = listOf(Measurement("Pantry", "900", "2100", "400", "")),
    )

    @Test fun aMeasurementsRecordIsNumberedMAndNeedsANameAnAddressAndAMeasurementOrPhoto() {
        val c = run(record())
        assertEquals("M-MOR-1001", c.docNumber)
        assertEquals(emptyList<String>(), c.problems)
        assertTrue(c.ready)
        assertEquals(0L, c.totalCents)
    }

    @Test fun aMeasurementsRecordSaysWhatIsMissing() {
        val q = record().copy(customer = Customer(name = "Jo Smith"), measurements = emptyList())
        assertEquals(listOf("Enter the customer address", "Add a measurement or a photo"), run(q).problems)
        assertTrue(run(q.copy(customer = Customer(name = "Jo Smith", address = "1 Test St"), photos = listOf(Photo("a.jpg", "data:image/jpeg;base64,AA", 10.0, 10.0)))).ready)
    }

    @Test fun aMeasurementsRecordKeepsNoItemsOrFees() {
        val c = run(record().code(0, "ANA0001").copy(deliveryFee = "50"), count = 0)
        assertEquals(emptyList<ResolvedLine>(), c.lines)
        assertEquals(0L, c.totalCents)
        assertTrue(c.ready)
    }

    // ---------- the screen and email text ----------

    @Test fun showsMoneyAndDatesAsTheWebDoes() {
        assertEquals("$1,234,567.89", money(123456789))
        assertEquals("$0.05", money(5))
        assertEquals("$-5.00", money(-500))
        assertEquals("09 Feb 2026", dateAU(LocalDate.of(2026, 2, 9)))
        assertEquals("09 Sept 2026", dateAU(LocalDate.of(2026, 9, 9)))
        assertEquals("01 June 2026", dateAU(LocalDate.of(2026, 6, 1)))
    }

    @Test fun readsMoneyLikeExcel() {
        assertEquals(1234.5, num("$1,234.50")!!, 0.0)
        assertEquals(null, num(""))
        assertEquals(null, num("abc"))
        assertEquals(0.5, num(".5")!!, 0.0)
    }

    @Test fun writesTheEmailTheWebWrites() {
        val q = base().line(0, QuoteLine("ANA0001", "1")).copy(servedBy = " George ")
        val c = run(q)
        val store = StoreContact("Mornington", "(03) 5973 5399", "mornington@hsw.com.au")
        assertEquals("Quote Q-MOR-1001 from Howards Storage World Mornington", emailSubject(q, c, store))
        assertEquals(
            "Hi Jo,\n\nPlease find your quote Q-MOR-1001 attached.\n\nTotal (incl GST): $59.95\nValid until: 09 Feb 2026\n\n" +
                "If you have any questions, reply to this email or call us on (03) 5973 5399.\n\nKind regards,\nGeorge\nHowards Storage World Mornington" +
                "\nPhone: (03) 5973 5399\nEmail: mornington@hsw.com.au",
            emailBody(q, c, store),
        )
        val inv = q.copy(docType = DocType.INVOICE, paid = "59.95")
        assertTrue(emailBody(inv, run(inv), null).contains("Total (incl GST): $59.95\nPaid in full\n\nIf you have any questions, reply to this email.\n"))
        val m = record()
        assertEquals("Hi Jo,\n\nPlease find your measurement record M-MOR-1001 attached.\n\n\nIf you have any questions, reply to this email.\n\nKind regards,\nHowards Storage World", emailBody(m, run(m), null))
    }

    // The Builder's price list is the web's items.json, carried in the app as the web's phone build carries it.
    @Test fun readsTheBundledPriceListAsTheWebDoes() {
        val items = QUOTE_PRICE_LIST
        assertTrue(items.size > 4000)
        assertEquals(PriceItem("ANA01096", "HUSH ROLL CANISTER WHT", 79.95, "ACTIVE", "9325039010969"), items.first { it.code == "ANA01096" })
        val row = priceListFrom("""{"items":[["X1","No price",null,"NEW",""]]}""").single()
        assertEquals(PriceItem("X1", "No price", null, "NEW", null), row)
    }
}

package au.com.hsw.orders.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId

/** The web app's notifications.test.ts, case for case. JavaScript's months count from 0, so `local(2026, 10, 11)` is 11 November. */
class NoticesTest {
    private val zone = ZoneId.systemDefault()
    private fun local(y: Int, m: Int, d: Int, h: Int = 0, min: Int = 0): Instant = LocalDateTime.of(y, m + 1, 1, h, min).plusDays(d - 1L).atZone(zone).toInstant()
    private fun iso(t: Instant) = jsIso(t)
    private val now = local(2026, 10, 11, 10, 0) // Wednesday 11 Nov 2026
    private fun base(now: Instant = this.now, isAdmin: Boolean = false, stores: List<StoreRef> = listOf(StoreRef("s1", "Artarmon"))) = NoticeInput(now, isAdmin, stores)
    private val fresh = SyncRef("s1", iso(local(2026, 10, 11, 6, 0)), true, null)
    private fun co(id: String, store: String, lines: List<NeedLine> = listOf(NeedLine("A", 1, "T", "V1")), docNumber: String = id, name: String = "A") = CustomerOrderNeed(id, store, docNumber, name, "", lines)

    // ---------- buildNotices ----------
    @Test fun saysNothingWhenThereIsNothingToSay() {
        assertEquals(emptyList<Notice>(), buildNotices(base().copy(syncs = listOf(fresh))))
    }

    @Test fun tellsOperationsWhenAStoreAnswersOrReceivesForAWeek() {
        fun ref(id: String, status: String, daysAgo: Int, reason: String = "") = OpsRequestRef(id, "Parramatta closure", "Parramatta", "Artarmon", status, reason, iso(local(2026, 10, 11 - daysAgo, 9, 0)))
        val n = buildNotices(base(stores = emptyList()).copy(opsRequests = listOf(ref("a", "accepted", 1), ref("b", "declined", 2, "No room"), ref("c", "received", 0), ref("d", "accepted", 9), ref("e", "sent", 0))))
        assertEquals(listOf("closure:b:declined", "closure:a:accepted", "closure:c:received"), n.map { it.key })
        assertEquals(NoticeLevel.Info, n[1].level); assertEquals("Artarmon accepted stock from Parramatta", n[1].title); assertEquals(Target("closures"), n[1].go)
        assertEquals(NoticeLevel.Warn, n[0].level)
        assertTrue(n[0].detail!!.contains("No room"))
        assertEquals(emptyList<Notice>(), buildNotices(base(stores = emptyList()).copy(opsRequests = emptyList())))
    }

    @Test fun aWaitingCustomerIsUrgentAndGoesToTheVendorThatSuppliesTheItem() {
        val n = buildNotices(base().copy(customerOrders = listOf(co("d1", "s1", listOf(NeedLine("A", 2, "Tumbler", "ANAS001")), "CO-1", "Mia Chen"))))
        assertEquals(1, n.size)
        assertEquals(NoticeLevel.Bad, n[0].level); assertEquals("co:d1", n[0].key); assertEquals(Target("order", "s1", "ANAS001"), n[0].go)
        assertTrue(n[0].detail!!.contains("2 × A Tumbler"))
    }

    @Test fun lowStockAndNewItemsAreCountedPerVendorAndOpenTheOrderTabFiltered() {
        val n = buildNotices(base().copy(lowStock = listOf(Counted("s1", "V1", 12)), newItems = listOf(Counted("s1", "V1", 1))))
        assertEquals(listOf("12 items low at V1", "1 new item in V1"), n.map { it.title })
        assertEquals("low", n[0].go?.show)
        assertEquals(NoticeLevel.Info, n[1].level); assertEquals("new", n[1].go?.show)
    }

    @Test fun namesTheStoreOnlyWhenThePersonHasMoreThanOne() {
        val two = base(stores = listOf(StoreRef("s1", "Artarmon"), StoreRef("s2", "Aspley"))).copy(lowStock = listOf(Counted("s2", "V1", 3)))
        assertEquals("3 items low at V1 at Aspley", buildNotices(two)[0].title)
    }

    @Test fun flagsAnOrderCopiedTwoOrMoreDaysAgoButNotARecentOne() {
        val old = iso(local(2026, 10, 8)); val recent = iso(local(2026, 10, 10))
        val n = buildNotices(base().copy(orders = listOf(OrderRef("s1", "V1", "copied", old), OrderRef("s1", "V2", "copied", recent), OrderRef("s1", "V3", "ordered", old))))
        assertEquals(listOf("copied:s1:V1"), n.map { it.key })
        assertTrue(n[0].title.contains("3 days ago"))
    }

    @Test fun addsOverdueInvoicesPerStoreWithTheTotal() {
        val n = buildNotices(base().copy(overdue = listOf(OverdueInvoice("s1", "INV-1", "Al", 10000, "2026-11-01"), OverdueInvoice("s1", "INV-2", "Bo", 5050, "2026-11-05"))))
        assertEquals(NoticeLevel.Bad, n[0].level); assertEquals("2 invoices overdue", n[0].title)
        assertTrue(n[0].detail!!.contains("$150.50"))
        assertTrue(n[0].detail!!.contains("INV-1"))
    }

    @Test fun warnsAStoreAboutStaleStockButIsQuietAboutAStoreThatHasNeverSynced() {
        val old = fresh.copy(finishedAt = iso(local(2026, 10, 8, 6, 0)))
        assertEquals(listOf("stale:s1"), buildNotices(base().copy(syncs = listOf(old))).map { it.key })
        assertEquals(emptyList<Notice>(), buildNotices(base().copy(syncs = emptyList())))
        assertEquals(emptyList<Notice>(), buildNotices(base().copy(syncs = listOf(fresh))))
    }

    @Test fun givesTheAdminOneLineForFailedSyncsAndOneForStaleStores() {
        val stores = listOf(StoreRef("s1", "A"), StoreRef("s2", "B"), StoreRef("s3", "C"))
        val n = buildNotices(base(isAdmin = true, stores = stores).copy(syncs = listOf(fresh.copy(storeId = "s1", ok = false, message = "feed empty"), fresh.copy(storeId = "s2", ok = false, message = "x"), fresh.copy(storeId = "s3", finishedAt = iso(local(2026, 10, 5))))))
        assertEquals(listOf("syncfail", "stale"), n.map { it.key })
        assertEquals("The LS sync failed for 2 stores", n[0].title)
    }

    @Test fun adminExtrasLateSalesReportsAndTheWorstFindingsCapped() {
        fun f(sev: Severity, t: String) = Finding(sev, "x@hsw.com.au", t, "d", "")
        val n = buildNotices(base(isAdmin = true).copy(salesWeekEnds = listOf("2026-11-01"), findings = listOf(f(Severity.High, "H"), f(Severity.Medium, "M1"), f(Severity.Medium, "M2"), f(Severity.Medium, "M3"), f(Severity.Low, "L"))))
        assertEquals(NoticeLevel.Warn, n.first { it.key.startsWith("salesweek") }.level)
        assertEquals(3, n.count { it.key.startsWith("finding:") })
        assertEquals("1 more to look at in Analytics", n.first { it.key == "findings:more" }.title)
        assertEquals(emptyList<Notice>(), buildNotices(base(isAdmin = false).copy(salesWeekEnds = listOf("2026-11-01"))))
    }

    @Test fun ordersUrgentFirstThenThingsToCheckThenInformation() {
        val n = buildNotices(base().copy(newItems = listOf(Counted("s1", "V", 1)), lowStock = listOf(Counted("s1", "V", 2)), overdue = listOf(OverdueInvoice("s1", "I", "C", 100, "2026-11-01"))))
        assertEquals(listOf(NoticeLevel.Bad, NoticeLevel.Warn, NoticeLevel.Info), n.map { it.level })
    }

    // ---------- keeping the list short ----------
    private fun many(n: Int) = List(n) { k -> Counted("s1", "V$k", n - k) }

    @Test fun listsTheBiggestFewVendorsAndSumsTheRestIntoOneLine() {
        val n = buildNotices(base().copy(lowStock = many(6), newItems = many(4)))
        val low = n.filter { it.key.startsWith("low:") }
        assertEquals(listOf("6 items low at V0", "5 items low at V1", "4 items low at V2", "3 items low at V3", "2 more vendors with items running low"), low.map { it.title })
        assertTrue(low.last().detail!!.contains("3 items in all"))
        assertEquals(listOf("4 new items in V0", "3 new items in V1", "2 more vendors with new items"), n.filter { it.key.startsWith("new:") }.map { it.title })
    }

    @Test fun doesNotAddASummaryLineWhenEverythingFits() {
        assertFalse(buildNotices(base().copy(lowStock = many(4))).any { it.key == "low:more" })
    }

    // ---------- Sales week timing ----------
    @Test fun findsTheLastSundayBeforeToday() {
        assertEquals("2026-11-08", lastSunday(local(2026, 10, 11), zone)) // Wednesday
        assertEquals("2026-11-01", lastSunday(local(2026, 10, 8), zone)) // on a Sunday: the one before
    }

    @Test fun flagsAMissingWeekFromTuesdayNotOnMondayAndNotWhenItIsLoaded() {
        assertEquals("2026-11-08", salesWeekMissing(listOf("2026-11-01"), local(2026, 10, 11), zone))
        assertNull(salesWeekMissing(listOf("2026-11-08"), local(2026, 10, 11), zone))
        assertNull(salesWeekMissing(listOf("2026-11-01"), local(2026, 10, 9), zone)) // Monday: reports are still coming
        assertNull(salesWeekMissing(emptyList(), local(2026, 10, 11), zone))
    }

    // ---------- hiding ----------
    private val list = buildNotices(base().copy(lowStock = listOf(Counted("s1", "V", 2)), newItems = listOf(Counted("s1", "V", 1))))

    @Test fun hidesWhatIsDismissedUntilItsTimeThenShowsItAgain() {
        val hidden = mapOf("low:s1:V" to iso(local(2026, 10, 12, 10)))
        assertEquals(listOf("new:s1:V"), visible(list, hidden, now).map { it.key })
        assertEquals(listOf("low:s1:V", "new:s1:V"), visible(list, hidden, local(2026, 10, 12, 10, 1)).map { it.key })
    }

    @Test fun informationStaysHiddenForAWeekAnythingElseForADay() {
        assertEquals(24 * 3_600_000L, Instant.parse(hideUntil(NoticeLevel.Warn, now)).toEpochMilli() - now.toEpochMilli())
        assertEquals(24 * 7 * 3_600_000L, Instant.parse(hideUntil(NoticeLevel.Info, now)).toEpochMilli() - now.toEpochMilli())
    }

    @Test fun theBadgeCountsWhatIsShowingAndWhetherAnyIsUrgent() {
        assertEquals(Badge(2, false), badge(list))
        assertEquals(Badge(0, false), badge(emptyList()))
    }

    // ---------- what needs ordering ----------
    private fun need(vendor: String, items: Int, cost: Double, customers: Int = 0, held: Int = 0) = OrderNeed("s1", vendor, items, items * 2.0, cost, held, customers)

    @Test fun isOneNoticeForEachVendorBiggestFirstAndACustomerWaitingMakesItUrgent() {
        val n = buildNotices(base().copy(orderNeeds = listOf(need("V1", 3, 120.0), need("V2", 5, 900.0), need("V3", 1, 40.0, 1))))
        assertEquals(listOf("need:s1:V3", "need:s1:V2", "need:s1:V1"), n.map { it.key }) // urgent first, then by cost
        assertEquals(NoticeLevel.Bad, n[0].level); assertEquals("1 item to order from V3", n[0].title); assertEquals(Target("order", "s1", "V3"), n[0].go)
        assertTrue(n[1].detail!!.contains("$900.00"))
        assertTrue(n[0].detail!!.contains("1 item for waiting customers"))
    }

    @Test fun replacesTheLowStockLinesWhenItIsThere() {
        val low = listOf(Counted("s1", "V1", 4))
        assertEquals(listOf("need:s1:V1"), buildNotices(base().copy(lowStock = low, orderNeeds = listOf(need("V1", 2, 50.0)))).map { it.key })
        assertEquals(listOf("low:s1:V1"), buildNotices(base().copy(lowStock = low, orderNeeds = null)).map { it.key })
    }

    @Test fun keepsTheNeedsListShort() {
        val many = List(6) { k -> need("V$k", 6 - k, (6 - k) * 100.0) }
        val n = buildNotices(base().copy(orderNeeds = many)).filter { it.key.startsWith("need:") }
        assertEquals(listOf("6 items to order from V0", "5 items to order from V1", "4 items to order from V2", "3 items to order from V3", "2 more vendors need ordering"), n.map { it.title })
        assertTrue(n.last().detail!!.contains("3 items in all"))
    }

    @Test fun saysNothingForAVendorWithOnlyItemsForThePersonToDecide() {
        assertEquals(emptyList<Notice>(), buildNotices(base().copy(orderNeeds = listOf(need("V1", 0, 0.0, 0, 2)))))
    }

    @Test fun holdsBackASuggestionUnderTheVendorsMinimumOrderValue() {
        val n = buildNotices(base().copy(orderNeeds = listOf(need("ANAS001", 3, 600.0), need("KESR001", 3, 300.0), need("V1", 2, 20.0)))) // ANA needs 750, KES 300, V1 has none
        assertEquals(listOf("need:s1:KESR001", "need:s1:V1"), n.map { it.key })
    }

    @Test fun doesNotHoldBackUnderMinimumNeedsWhenACustomerIsWaiting() {
        assertEquals(listOf("need:s1:ANAS001"), buildNotices(base().copy(orderNeeds = listOf(need("ANAS001", 1, 40.0, 1)))).map { it.key })
    }

    @Test fun countsAnOpenOrderForTheVendorTowardsTheMinimum() {
        fun open(cost: Double) = listOf(OrderRef("s1", "ANAS001", "open", null, cost))
        assertEquals(emptyList<String>(), buildNotices(base().copy(orderNeeds = listOf(need("ANAS001", 1, 40.0)), orders = open(400.0))).map { it.key }) // 440 of 750: still held
        assertEquals(listOf("need:s1:ANAS001"), buildNotices(base().copy(orderNeeds = listOf(need("ANAS001", 1, 40.0)), orders = open(710.0))).map { it.key }) // 750 reached
    }

    // ---------- price update labels from operations ----------
    private val sent = listOf("s1" to "2026-11-10T01:00:00Z", "s1" to "2026-11-11T02:00:00Z", "s2" to "2026-11-09T00:00:00Z")

    @Test fun countsTheWaitingItemsForEachStoreWithWhenTheNewestWasSent() {
        assertEquals(listOf(PriceLabelRef("s1", 2, "2026-11-11T02:00:00Z"), PriceLabelRef("s2", 1, "2026-11-09T00:00:00Z")), priceLabelRefs(sent))
        assertEquals(emptyList<PriceLabelRef>(), priceLabelRefs(emptyList()))
    }

    @Test fun tellsTheStorePointingAtLabelsAndSaysNothingOnceNoneWait() {
        val n = buildNotices(base().copy(priceLabels = priceLabelRefs(sent.take(2))))
        assertEquals(1, n.size)
        assertEquals(NoticeLevel.Warn, n[0].level); assertEquals("Labels", n[0].group)
        assertEquals("Price update: 2 items need new labels", n[0].title); assertEquals(Target("labels", "s1"), n[0].go)
        assertEquals("Price update: 1 item needs a new label", buildNotices(base().copy(priceLabels = listOf(PriceLabelRef("s1", 1, "x"))))[0].title)
        assertEquals(emptyList<Notice>(), buildNotices(base().copy(priceLabels = emptyList())))
    }

    @Test fun namesTheStoreOfAPriceUpdateForSomeoneWithMoreThanOne() {
        val n = buildNotices(base(stores = listOf(StoreRef("s1", "Artarmon"), StoreRef("s2", "Aspley"))).copy(priceLabels = priceLabelRefs(sent.drop(2))))
        assertEquals("Price update: 1 item at Aspley needs a new label", n[0].title)
    }

    @Test fun aNewSendIsHeardOfAfterAnEarlierOneWasHidden() {
        val first = buildNotices(base().copy(priceLabels = listOf(PriceLabelRef("s1", 2, "a"))))
        val later = buildNotices(base().copy(priceLabels = listOf(PriceLabelRef("s1", 3, "b"))))
        val hidden = mapOf(first[0].key to "2999-01-01T00:00:00.000Z")
        assertEquals(0, visible(first, hidden, now).size)
        assertEquals(1, visible(later, hidden, now).size)
    }

    // ---------- stock offered by a closing store ----------
    private val tBase = NoticeInput(Instant.parse("2026-11-05T01:00:00Z"), false, listOf(StoreRef("s1", "Alpha")))

    @Test fun raisesOneNoticeForEachRequestStillWaitingPointingAtTransfers() {
        val n = buildNotices(tBase.copy(transfers = listOf(TransferRef("r1", "s1", "Parramatta", 3, 14), TransferRef("r2", "s1", "Penrith", 1, 1))))
        val t = n.filter { it.group == "Transfers" }
        assertEquals(listOf("transfer:r1", "transfer:r2"), t.map { it.key })
        assertEquals(NoticeLevel.Warn, t[0].level); assertEquals("Stock transfer from Parramatta to copy", t[0].title); assertEquals(Target("transfers", "s1"), t[0].go)
        assertEquals("3 items, 14 units to receive. Copy it into LS, then mark it done.", t[0].detail)
        assertEquals("1 item, 1 unit to receive. Copy it into LS, then mark it done.", t[1].detail)
    }

    @Test fun namesTheStoreWhenThePersonWorksInMoreThanOne() {
        val n = buildNotices(tBase.copy(stores = listOf(StoreRef("s1", "Alpha"), StoreRef("s2", "Beta")), transfers = listOf(TransferRef("r1", "s2", "Parramatta", 2, 5))))
        assertEquals("Stock transfer from Parramatta at Beta to copy", n.first { it.key == "transfer:r1" }.title)
    }

    @Test fun asksAStoreToOrderItemsWhenThereIsNoSendingStore() {
        val t = buildNotices(tBase.copy(transfers = listOf(TransferRef("r1", "s1", "", 2, 9)))).filter { it.group == "Transfers" }
        assertEquals("Management asks you to order items", t[0].title); assertEquals(Target("transfers", "s1"), t[0].go)
        assertTrue(t[0].detail!!.contains("9 units to order"))
        // As on the web, this runs at the closing-store case's time (5 Nov) against a request on 11 Nov: a negative age counts as within the week.
        val ops = buildNotices(tBase.copy(stores = emptyList(), opsRequests = listOf(OpsRequestRef("q", "Spring push", "", "Artarmon", "accepted", "", iso(local(2026, 10, 11, 9))))))
        assertEquals("Artarmon accepted your request to order items", ops[0].title)
    }

    @Test fun saysNothingWhenThereAreNoTransfers() {
        assertFalse(buildNotices(tBase).any { it.group == "Transfers" })
        assertFalse(buildNotices(tBase.copy(transfers = emptyList())).any { it.group == "Transfers" })
    }

    // ---------- summary notices for operations and admin ----------
    private val two = listOf(StoreRef("s1", "Alpha"), StoreRef("s2", "Beta"))
    private fun inv(n: String, store: String, cents: Long) = OverdueInvoice(store, n, "A", cents, "2026-11-01")

    @Test fun countsCustomerOrdersAndOverdueInvoicesInsteadOfListingEach() {
        val n = buildNotices(base(stores = two).copy(summary = true, customerOrders = listOf(co("c1", "s1"), co("c2", "s2"), co("c3", "s2")), overdue = listOf(inv("I1", "s1", 10000), inv("I2", "s2", 5050))))
        assertEquals(listOf("sum:customers", "sum:overdue"), n.map { it.key }.sorted())
        assertEquals("3 customer orders waiting across 2 stores", n.first { it.key == "sum:customers" }.title)
        assertTrue(n.first { it.key == "sum:overdue" }.detail!!.contains("$150.50"))
    }

    @Test fun rollsSuspiciousSignInsIntoOneSecurityLine() {
        fun f(severity: Severity, title: String) = Finding(severity, "x", title, "d", "2026-11-10T01:00:00Z")
        val n = buildNotices(base(isAdmin = true).copy(summary = true, salesWeekEnds = listOf("2026-11-08"), findings = listOf(f(Severity.High, "Signed in on 3 devices"), f(Severity.Medium, "Signed in on a new device"), f(Severity.Low, "x"))))
        val s = n.filter { it.group == "Security" }
        assertEquals(1, s.size)
        assertEquals("2 things to review in Analytics", s[0].title)
        assertEquals(NoticeLevel.Bad, s[0].level)
    }

    @Test fun leavesStoreUsersWithTheItemByItemLines() {
        assertTrue(buildNotices(base().copy(customerOrders = listOf(co("c1", "s1")))).any { it.key == "co:c1" })
    }

    // ---------- reminders in the bell ----------
    private val rNow = local(2026, 10, 25, 10, 15)
    private fun at(h: Int) = iso(rNow.plusMillis(h * 3_600_000L))

    @Test fun onlyRemindersThatAreDueAppearOldestFirstEachWithADone() {
        val n = reminderNotices(listOf(ReminderRef("b", "Later today", at(5)), ReminderRef("c", "Call Pat", at(-1)), ReminderRef("a", "Ring Sam", at(-3))), rNow)
        assertEquals(listOf("Reminder: Ring Sam", "Reminder: Call Pat"), n.map { it.title })
        assertEquals(listOf("a", "c"), n.map { it.done })
        assertTrue(n.all { it.group == "Reminders" && it.key.startsWith("reminder:") })
    }

    @Test fun oneMoreThanADayLateIsUrgentOneJustDueNeedsALook() {
        val n = reminderNotices(listOf(ReminderRef("a", "Old", at(-30)), ReminderRef("b", "New", at(-1))), rNow)
        assertEquals(listOf(NoticeLevel.Bad, NoticeLevel.Warn), n.map { it.level })
    }

    @Test fun showsAtMostFiveAndCountsTheRest() {
        val many = List(8) { i -> ReminderRef("r$i", "Task $i", at(-i - 1)) }
        val n = reminderNotices(many, rNow)
        assertEquals(MAX_REMINDER_NOTICES + 1, n.size)
        assertEquals("reminder:more", n.last().key); assertEquals("3 more reminders due", n.last().title); assertEquals(NoticeLevel.Info, n.last().level)
        assertNull(n.last().done)
    }

    @Test fun hidingOneReminderHidesOnlyThatOne() {
        assertEquals(emptyList<Notice>(), reminderNotices(emptyList(), rNow))
        val n = reminderNotices(listOf(ReminderRef("a", "Ring Sam", at(-3)), ReminderRef("b", "Call Pat", at(-2))), rNow)
        assertEquals(listOf("b"), visible(n, mapOf(n[0].key to hideUntil(n[0].level, rNow)), rNow).map { it.done })
    }

    @Test fun theCountInTheBellIncludesThem() {
        assertEquals(1, badge(reminderNotices(listOf(ReminderRef("a", "x", at(-1))), rNow)).count)
    }

    @Test fun aReminderReadsItsDueTimeAsTheBellWritesIt() {
        val n = reminderNotices(listOf(ReminderRef("a", "Ring Sam", iso(local(2026, 10, 25, 9, 5)))), rNow)
        assertEquals("Due Wed, 25 Nov, 9:05 am.", n[0].detail)
    }

    @Test fun aPurchasingPromotionJustOpenedTellsTheManagerAndOpensItsPromotions() {
        val p = PromoCounted("s1", "SHEL001", 4, "2026-12-08", "2026-12-24")
        val n = buildNotices(base().copy(newPromos = listOf(p))).first { it.key.startsWith("promo:") }
        assertEquals("promo:s1:SHEL001:2026-12-08", n.key)
        assertEquals("New promotion buying period open now: SHEL001", n.title)
        assertEquals("4 items on a promotional cost until 24 Dec. Ask George for the best promo buys.", n.detail)
        assertEquals(Target("order", "s1", "SHEL001", "promo"), n.go)
        assertFalse(buildNotices(base().copy(newPromos = listOf(p), summary = true)).any { it.key.startsWith("promo:") })
    }

    @Test fun aPromoPushOpensThePromotionFilter() {
        assertEquals("promo", pushTarget(mapOf("view" to "order", "vendor" to "SHEL001", "show" to "promo")::get)?.show)
    }
}

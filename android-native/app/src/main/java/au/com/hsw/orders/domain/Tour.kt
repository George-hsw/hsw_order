package au.com.hsw.orders.domain

// The guided tour's steps (the web app's src/Tour.tsx stepsFor): what each person is shown, in order. The steps they cannot use are left out.

enum class Scene { Welcome, Build, Scan, Phone, Send, Docs, Sales, Pay, Stores, Done }

/** tab: the web view the app moves to first. target: the control the web rings (vendor, scan, copy, bell, george); here only a name. */
data class TourStep(val scene: Scene, val title: String, val body: String, val tab: String? = null, val target: String? = null)

/**
 * manager: a manager somewhere, or the admin: they also take payments and see reports. orders: may open Order, Sales and Stock transfers
 * (a store manager or the admin). ops: operations or the admin, who send stock and price update labels to stores. george: the assistant
 * is switched on for this person.
 */
fun tourSteps(isAdmin: Boolean, manager: Boolean, orders: Boolean = true, ops: Boolean = false, george: Boolean = false): List<TourStep> {
    val steps = everyStep(isAdmin, manager, orders, ops, george)
    val shown = if (orders) steps else steps.filter { !(it.tab == "order" || it.tab == "orders" || it.tab == "promo" || it.tab == "sales" || it.title in ORDER_ONLY) } // store staff do not order or see sales
    return shown + TourStep(Scene.Done, "You are ready", "You can replay this tour from the question mark at the top. If you cannot sign in, contact support@hsw.com.au.")
}

private val ORDER_ONLY = setOf("Type a quantity, or scan", "Hold it and start the next", "Copy into LS") // Order steps that open no tab of their own

private fun everyStep(isAdmin: Boolean, manager: Boolean, orders: Boolean, ops: Boolean, george: Boolean): List<TourStep> = buildList {
    add(TourStep(Scene.Welcome, "Welcome to HSW", "Home lists what you can open, such as customer orders, price check, labels and stock take. Press Home or the logo any time to come back. Use Next to move on, or Skip any time."))
    add(TourStep(Scene.Build, "Quotes and invoices", "Under Customer order, choose New, then the store and the customer, then add items by scanning or searching. The total, GST and due date are worked out for you. An item on offer comes in at its offer price.", tab = "new"))
    add(TourStep(Scene.Send, "Send it to the customer", "Download the PDF, or choose Email PDF. A quote can be turned into an invoice, and an invoice can carry the customer’s own reference. Documents lists everything made so far."))
    add(TourStep(Scene.Scan, "Choose a vendor", "A purchase order is made for one vendor. Pick the vendor and the whole range your store orders from them is listed, with stock, what is on order and the MOQ. Needs ordering lists the vendors to look at first. Suggested order works out what to order from recent sales: change any quantity, then add the lines to the order.", tab = "order", target = "vendor"))
    add(TourStep(Scene.Build, "Type a quantity, or scan", "Type how many to order beside each item and press Enter to move to the next one, or tap Scan to jump to one. Each item shows its cost, with a Promo cost tag while a cheaper cost applies, and a purple No stock tag marks an item with none. It saves as you go, and a repeat scan never doubles a line.", target = "scan"))
    add(TourStep(Scene.Phone, "Hold it and start the next", "Save and start another order leaves this vendor on hold. Pick it again later under Orders in progress. The phone and the computer show the same order."))
    add(TourStep(Scene.Send, "Copy into LS", "When the order looks right, choose Copy for LS and paste it into the LS purchase order for that vendor. Then record the LS order number.", target = "copy"))
    add(TourStep(Scene.Docs, "Find past orders in Orders", "Each order shows its status and LS number. Open one to see its lines, or copy it for LS again.", tab = "orders"))
    add(TourStep(Scene.Docs, "The bell", "The bell at the top lists what needs attention: customers waiting on an order, items to order, overdue invoices, stock transfers, price update labels and a supplier promotion that has just opened. Head office sees counts instead of every item. Press Open to go straight to it, or Hide to put it away for a day.", target = "bell"))
    add(TourStep(Scene.Docs, "Customer orders", "For something a customer wants that is not in stock, make a Customer Order under Customer order and take a deposit. It stays open after the deposit, so it can still be changed and ticked Ordered and Arrived. In Documents, choose Customer orders to find them by supplier.", tab = "new"))
    add(TourStep(Scene.Scan, "Tansel pull-outs", "Measuring a customer’s cabinet for pull-out baskets? Type the inside width, depth, height and hinges. It tells you which Tansel basket, slides and battens fit, and lists the codes with their prices.", tab = "tansel"))
    add(TourStep(Scene.Scan, "Check a price", "Price check: scan a barcode, or type an item number or part of the name, to see the item’s photo, its price and the stock here. An item on offer shows the offer price, with the member price beside it. Press How it has sold here for its sales history, or press Add to print queue and it will be waiting in Labels.", tab = "price"))
    add(TourStep(Scene.Scan, "Print labels", "Labels is its own area on Home. Choose shelf or clearance labels, press Scan to add one label for each barcode read, or search for items and give the number of each. Add your own item covers anything that is not on the system, and Separate by label type keeps a list for each type. Price updates sent by head office wait here too. Print to any printer on the same Wi-Fi, and reprint an earlier job from the list below.", tab = "labels"))
    add(TourStep(Scene.Docs, "Stock take", "Stock take is its own area on Home. Start a Full stock take to count every item in the store, or a Rolling count for one vendor or category, or just a few items you scan. Counts lists each count with what differed from the system, ready to copy for LS.", tab = "count"))
    if (orders) add(TourStep(Scene.Phone, "Stock transfers", "Stock that management sends to your store waits under Stock transfers. Open each one, choose Copy for LS and paste it into LS, then mark it done. If your store cannot take it, decline it and say why.", tab = "transfers"))
    if (manager) add(TourStep(Scene.Pay, "Payments and reports", "Record a deposit or payment on an invoice and the store managers are told. Under Customer order, Reports shows each person’s quotes and invoices.", tab = "new"))
    add(TourStep(Scene.Sales, "See how your store is selling", "Sales shows a week or a longer period (last 4 or 13 weeks, a month, the year to date, or weeks you choose) against last year, day by day, and where your store ranks. Items lists what to act on: out of stock, not selling, below or above the chain average. Open an item and press Order this item to jump straight to it.", tab = "sales"))
    add(TourStep(Scene.Sales, "Sales on every item", "Open Details on any item in the Order tab to see its photo, its cost, how it sold at your store in recent weeks, its rank, and the sales lost while it was out of stock. Item sales are before GST and leave out Elfa.", tab = "order"))
    if (ops) add(TourStep(Scene.Send, "Send to stores", "Send to stores on Home is for operations. Send a list of items to all stores or some, or share a closing store’s stock, and see how each store answers. Always in stock sets a minimum a store must hold, and Labels sends price update labels for stores to print.", tab = "closures"))
    if (george) add(TourStep(Scene.Welcome, "Ask George", "The star in the corner is George, your assistant. Type or say a question about sales, stock or what needs ordering, or ask him to start a quote or a customer order. He answers only from what you can see in this app.", target = "george"))
    if (isAdmin) add(TourStep(Scene.Send, "Load the weekly reports", "In Sales, open Upload and add the three Power BI files. Each is checked against its own totals before anything is saved, and a store sees only its own figures.", tab = "sales"))
    if (isAdmin) add(TourStep(Scene.Pay, "Analytics", "See who is using the app, what they do, any errors, and anything unusual such as a new device or overnight sign-ins.", tab = "analytics"))
    if (isAdmin) add(TourStep(Scene.Stores, "Stores and users", "Stores lists each store and its last sync. Users is where you add people: store managers and staff, and other admins.", tab = "stores"))
}

/** The tour is shown once per account: the account remembers it (user_metadata.tour_seen), and the phone keeps its own copy. */
fun tourKey(email: String) = "hsw-orders-tour-v1:$email"

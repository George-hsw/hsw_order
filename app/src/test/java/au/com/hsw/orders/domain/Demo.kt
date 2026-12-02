package au.com.hsw.orders.domain

import au.com.hsw.orders.data.ItemRow
import au.com.hsw.orders.data.OrderLine
import au.com.hsw.orders.data.StockRow

// The web app's demo data (src/lib/demo.ts) that its order tests run on.

private fun i(code: String, description: String, vendor: String, vendorItem: String, barcode: String, division: String, category: String, price: Double, status: String = "ACTIVE", blocked: Boolean = false, promotion: String? = null) =
    ItemRow(code, description, vendor, vendorItem, barcode, division, category, status, price, blocked, promotion, "EA", "EA", false)

fun demoItems(): List<ItemRow> = listOf(
    i("TAN009", "S/S BASKET 500W X 100H X 485D", "", "TAN009", "9325039020091", "KITCHEN", "KIT-PULL_OUTS", 64.95),
    i("TAN029", "S/S BASKET 500W X 150H X 485D", "", "TAN029", "9325039020299", "KITCHEN", "KIT-PULL_OUTS", 74.95),
    i("TAN088", "ACRYLIC NON-SLIP BASE 500MM", "", "TAN088", "9325039020886", "KITCHEN", "KIT-PULL_OUTS", 14.95),
    i("TAN070", "SIDE MOUNT SLIDES ADJ SPACER PAIR", "", "TAN070", "9325039020701", "KITCHEN", "KIT-PULL_OUTS", 39.95),
    i("ANA01091", "HUSH SOAP DISPENSER WHT", "ANAS001", "IHUW-06", "9325039010914", "BATHROOM", "BATH-SETS_ACCS", 24.95, promotion = "15% off to 30 Nov"),
    i("ANA01092", "HUSH SOAP DISH WHT", "ANAS001", "IHUW-03", "9325039010921", "BATHROOM", "BATH-SETS_ACCS", 12.95),
    i("ANA01093", "HUSH TUMBLER WHT", "ANAS001", "IHUW-05", "9325039010938", "BATHROOM", "BATH-SETS_ACCS", 12.95),
    i("ANA01095", "HUSH TOILET BRUSH WHT", "ANAS001", "IHUW-17", "9325039010952", "BATHROOM", "BATH-TOILET_BRUSH", 49.95, promotion = "10% off"),
    i("ANA01096", "HUSH ROLL CANISTER WHT", "ANAS001", "IHUW-15", "9325039010969", "BATHROOM", "BATH-TOILET_BRUSH", 69.95, status = "NEW"),
    i("ANA01394", "HUSH TOILET BRUSH BLACK", "ANAS001", "IHUB-17", "9325039013946", "BATHROOM", "BATH-TOILET_BRUSH", 49.95, blocked = true),
    i("MYH0001", "STORAGE BOX 32L CLEAR", "MYHO001", "SB-32", "9325039030013", "HOME", "HOME-BOXES", 19.95, status = "TOS"),
    i("MYH0002", "STORAGE BOX 52L CLEAR", "MYHO001", "SB-52", "9325039030020", "HOME", "HOME-BOXES", 29.95),
    i("ANA0001", "TOWEL TO GO BALI ANTHRACITE", "ANAS001", "TTG-01", "9325039000011", "ON_THE_GO", "OTG-TRAVEL_OUTDOOR", 54.5, status = "NEW"),
)

private fun s(store: String, code: String, inventory: Double, onPo: Double, moq: Double, cost: Double, sales: Double, vendor: String = "ANAS001", poBlocked: Boolean = false) =
    StockRow(code, inventory, onPo, if (code == "ANA01095") 4.0 else 0.0, null, moq, vendor, store, if (code == "ANA01092") 1.0 else 0.0, cost, sales, poBlocked, "")

fun demoStock(store: String): List<StockRow> = listOf(
    s(store, "ANA01091", 6.0, 0.0, 6.0, 9.78, 0.0), s(store, "ANA01092", 0.0, 0.0, 6.0, 5.12, 3.0), s(store, "ANA01093", 6.0, 0.0, 6.0, 5.12, 0.0),
    s(store, "ANA01095", 1.0, 0.0, 6.0, 20.43, 4.0), s(store, "ANA01096", 5.0, 6.0, 6.0, 29.04, 3.0),
    s(store, "ANA0001", 0.0, 0.0, 1.0, 24.1, 0.0, "MYHO001"), s(store, "ANA01394", 2.0, 0.0, 6.0, 20.43, 1.0, "MYHO001", true),
    s(store, "MYH0001", 3.0, 0.0, 4.0, 8.5, 0.0, "MYHO001"), s(store, "MYH0002", 1.0, 0.0, 4.0, 12.2, 0.0, "MYHO001"),
)

fun demoLines(): List<OrderLine> = listOf(
    OrderLine("l1", "o1", "ANA01092", 12, 5.12, "ANAS001", "BATHROOM", null, "EA", "HUSH SOAP DISH WHT", null, 1, "sam@hsw.com.au", ""),
    OrderLine("l2", "o1", "ANA01095", 6, 20.43, "ANAS001", "BATHROOM", null, "EA", "HUSH TOILET BRUSH WHT", null, 1, "sam@hsw.com.au", ""),
)

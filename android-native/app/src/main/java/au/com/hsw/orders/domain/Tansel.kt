package au.com.hsw.orders.domain

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// The Tansel Pull-Out Finder: the web app's src/lib/tansel.ts, formula by formula (itself ported from Tansel_Pull-Out_Finder.xlsx).
// It works out which Tansel basket, slides and battens fit a cabinet. There are no prices here, on purpose: prices come from the item
// list. The names in comments (K10, K46 ...) are the workbook's own helper cells, so the two can be compared.

enum class TanselProduct(val key: String, val label: String) {
    Baskets("baskets", "Pull-out baskets"), Laundry("laundry", "Laundry hamper"), UnderSink("undersink", "Under-sink double rack"),
    Frame("frame", "Multi-frame (side frame + hanging baskets)"),
}
enum class MountPref { Auto, Bottom, Side }
enum class Hinges(val label: String) { Left("Hinges on LEFT"), Right("Hinges on RIGHT"), Both("Hinges on BOTH sides"), None("No hinges") }
enum class RackModel(val code: String, val label: String) {
    Auto("auto", "Auto (largest that fits)"), TAN040("TAN040", "TAN040 Spice rack 100/100"), TAN050("TAN050", "TAN050 Detergent 100/150"),
    TAN051("TAN051", "TAN051 Detergent 100/200"), TAN052("TAN052", "TAN052 Detergent 150/200"),
}

/** What staff type in. A blank box is 0 (or the default shown beside it). Everything is millimetres. */
@Serializable
data class CabinetInput(
    val product: TanselProduct = TanselProduct.Baskets,
    val mount: MountPref = MountPref.Auto,
    val across: Int = 1, // bottom mount: baskets side by side
    val depthChoice: Int = 0, // 0 = auto, else 485, 400, 600 or 700
    val width: Double = 0.0, // internal cabinet width
    val depth: Double = 0.0, // internal cabinet depth
    val fixedShelves: Boolean = false,
    val heightFree: Double = 0.0, // height with all shelves removed (adjustable shelves)
    val heightFixed: Double = 0.0, // height between fixed shelves
    val hinges: Hinges = Hinges.Left,
    val hingeWidth: Double = 0.0, // 0 = assume the default
    val count: Int = 0, // baskets; 0 = recommended
    val tall: Int = 0, // of those, how many 150 mm high
    val calico: Boolean = false,
    val rack: RackModel = RackModel.Auto,
    val units: Int = 1, // laundry or under-sink units
    val mf100: Int = 0,
    val mf200: Int = 0,
    val mf300: Int = 0,
)

val BLANK_CABINET = CabinetInput()

/** The pantry the workbook's Example tab uses, for training. */
val EXAMPLE_CABINET = CabinetInput(width = 568.0, depth = 560.0, heightFree = 1400.0, hinges = Hinges.Right, hingeWidth = 22.0, tall = 1)

/** The workbook's Settings tab. Change these only if Tansel confirms different numbers. */
private object S {
    const val sideTol = 1; const val spMax = 72; const val spMin = 64; const val offN = 24; const val clears = 25; const val defaultHinge = 25
    const val offB = 27; const val tolB = 1; const val pitch = 250; const val depthMargin = 0
    const val ldyH = 500; const val usrH = 430; const val raise = 10; const val mfH = 580; const val mfD = 490; const val mfExtra = 30
    const val weight = 40; const val weightCut = 10; const val discsLayer = 4; const val discsPack = 12
}

@Serializable
private class TanselData(val packs: List<List<Double>>, val descs: List<String>, val codes: List<List<String>>)

/** The workbook's PackTable and Product Codes sheets (data/tansel.json, the same file the web app reads). */
private object Table {
    private val data: TanselData by lazy {
        val text = Table::class.java.getResourceAsStream("/tansel.json")!!.use { it.readBytes().toString(Charsets.UTF_8) }
        Json { ignoreUnknownKeys = true }.decodeFromString(TanselData.serializer(), text)
    }
    val packs get() = data.packs
    val descs get() = data.descs
    val codes: Map<String, Pair<String, String>> by lazy { data.codes.associate { it[0] to (it[1] to it[2]) } }
}

private object P { const val left = 0; const val right = 1; const val total = 2; const val pieces = 3; const val score = 4; const val descL = 5; const val descR = 6; const val n21 = 10; const val n25 = 11; const val spacers = 12; const val batten = 13 }
private val BATTENS = listOf("11" to 7, "16" to 8, "18" to 9, "21" to 10, "25" to 11)

private fun has(key: String) = Table.codes.containsKey(key)

fun describeCode(code: String): String = Table.codes.values.firstOrNull { it.first == code }?.second ?: ""

/** Does any packer combination exist with these limits? (COUNTIFS) and which rows. */
private fun packRows(packs: List<List<Double>>, minL: Double, minR: Double, minTot: Double, maxTot: Double, exactTot: Double? = null): List<Int> {
    val out = mutableListOf<Int>()
    packs.forEachIndexed { i, p ->
        if (exactTot != null) { if (p[P.total] == exactTot) out += i; return@forEachIndexed }
        if (p[P.left] >= minL && p[P.right] >= minR && p[P.total] >= minTot && p[P.total] <= maxTot) out += i
    }
    return out
}
private fun lowestScore(packs: List<List<Double>>, rows: List<Int>) = rows.fold(Double.POSITIVE_INFINITY) { m, i -> min(m, packs[i][P.score]) }
private fun rowOfScore(packs: List<List<Double>>, score: Double) = packs.indexOfFirst { it[P.score] == score } // -1 when none; the workbook's MATCH is 1-based
private fun fmt1(n: Double) = jsNum(Math.round(n * 10) / 10.0) // TEXT(n,"0.#")
private fun mm(n: Double) = jsNum(n)

private val WIDTHS = List(17) { 100 + 50 * it } // 100 ... 900

data class CodeLine(val code: String, val description: String, val qty: Int)
data class MountRow(val label: String, val star: Boolean, val biggest: String, val left: String, val right: String, val spacer: String, val weight: String)
data class TanselResult(
    val fits: Boolean, val headline: String, val pick: String, val slides: String, val packersLeft: String, val packersRight: String,
    val weight: String, val height: String, val depthCheck: String, val notes: String,
    val wide: Int, // the widest (or, side by side, the narrowest) basket chosen, for the depth fallback
    val compare: List<MountRow>, val codes: List<CodeLine>,
)

private const val FRAME_NAME = "Multi-frame"

/** 400, 600 and 700 deep come from Tansel as a made-to-order range: widths 300 to 550 only, and battens of 11, 16 and 18mm only. */
private fun isMadeToOrder(depth: Int) = depth == 400 || depth == 600 || depth == 700
private const val MTO_MIN = 300
private const val MTO_MAX = 550

/** The deepest range that fits the cabinet: 700+, 600, 485 (APL, in stock), 400. Under 400 nothing fits. */
fun autoDepth(D: Double): Int = if (D >= 700) 700 else if (D >= 600) 600 else if (D >= 485) 485 else if (D >= 400) 400 else 0

private const val NOTE_WIDE = "600 and 700 deep baskets come in 300-550mm wide. For this cabinet we've used our standard 485 deep basket. To use the deeper baskets, choose 2 baskets side by side."
private const val NOTE_NARROW = "The deeper baskets start at 300mm wide. For this cabinet we've used our standard 485 deep basket."

/** Auto depth picks the deepest range, but the made-to-order range is only 300-550 wide: outside that the 485 (APL) basket is used and the staff are told why. */
fun fit(c: CabinetInput): TanselResult {
    if (c.product != TanselProduct.Baskets || c.depthChoice != 0) return run(c, if (c.depthChoice == 0) null else c.depthChoice)
    val want = autoDepth(c.depth)
    if (!isMadeToOrder(want) || want == 400) return run(c, if (want == 0) null else want) // under 485 deep there is no stock basket to fall back to
    val apl = run(c, 485)
    if (!apl.fits || apl.wide == 0) return apl
    val split = c.across > 1
    if (apl.wide < MTO_MIN) return apl.copy(notes = "$NOTE_NARROW ${apl.notes}".trim())
    if (!split && apl.wide > MTO_MAX) return apl.copy(notes = "$NOTE_WIDE ${apl.notes}".trim())
    return run(c, want)
}

private fun run(c: CabinetInput, forceDepth: Int?): TanselResult {
    val fam = when (c.product) { TanselProduct.Baskets -> "BSK"; TanselProduct.Laundry -> "LDY"; TanselProduct.UnderSink -> "USR"; TanselProduct.Frame -> "MF" }
    val W = c.width; val D = c.depth // K10 and C15
    val isAuto = c.depthChoice == 0
    val split = if (fam == "BSK") c.across else 1 // K22
    val hingeW = if (c.hingeWidth > 0) c.hingeWidth else S.defaultHinge.toDouble() // K6
    val hL = if (c.hinges == Hinges.Left || c.hinges == Hinges.Both) hingeW else 0.0 // K7
    val hR = if (c.hinges == Hinges.Right || c.hinges == Hinges.Both) hingeW else 0.0 // K8
    val hasHinge = hL + hR > 0 // K9
    val clear = W - hL - hR // K11
    val reqL = max(0.0, hL - S.clears); val reqR = max(0.0, hR - S.clears) // K12, K13
    val H = if (c.fixedShelves) c.heightFixed else c.heightFree // K5
    val recBaskets = floor(H / S.pitch).toInt() // K14
    val total = if (fam == "BSK") (if (c.count > 0) c.count else recBaskets) else 0 // K15
    val q150 = if (fam == "BSK") min(c.tall, total) else 0 // K16
    val q100 = total - q150 // K17
    val levels = if (fam == "BSK") total else if (fam == "LDY" || fam == "USR") c.units else 0 // K18

    // K3: basket depth
    val depth = if (fam != "BSK") 485 else if (forceDepth != null) forceDepth else if (isAuto) autoDepth(D - S.depthMargin) else c.depthChoice
    val depthOK = if (fam == "MF") D >= S.mfD else depth > 0 && D >= depth + S.depthMargin // K4
    // no 21 or 25mm battens in the made-to-order lengths
    val packs = if (isMadeToOrder(depth)) Table.packs.filter { it[P.n21] == 0.0 && it[P.n25] == 0.0 } else Table.packs
    val usrSel = c.rack // K23
    val usrW = when (usrSel) { RackModel.TAN040 -> 100; RackModel.TAN050 -> 150; RackModel.TAN051, RackModel.TAN052 -> 200; else -> 0 } // K24

    // The width grid, rows 27 to 43
    fun avail(w: Int): Boolean = when (fam) {
        "BSK" -> !((q100 > 0 || total == 0) && !has("BSK|$depth|100|$w")) && !(q150 > 0 && !has("BSK|$depth|150|$w"))
        "LDY" -> w == 300 || w == 400 || w == 500
        "USR" -> if (usrSel == RackModel.Auto) w == 100 || w == 150 || w == 200 else w == usrW
        else -> false
    }
    var Wb = 0; var Ws = 0; var Wn = 0 // K46, K47, K48
    for (w in WIDTHS) {
        if (!avail(w)) continue
        if (clear >= w + S.offB + S.tolB) Wb = max(Wb, w)
        val hiS = W - w - S.spMin + S.sideTol; val loS = W - w - S.spMax - S.sideTol
        if (hiS >= 0 && packRows(packs, reqL, reqR, max(0.0, loS), hiS).isNotEmpty()) Ws = max(Ws, w)
        val hiN = W - w - S.offN + S.sideTol; val loN = W - w - S.offN - S.sideTol
        // COUNTIFS on the total only: the left and right limits are not used for the no-spacer mount
        if (!hasHinge && hiN >= 0 && packs.any { it[P.total] >= max(0.0, loN) && it[P.total] <= hiN }) Wn = max(Wn, w)
    }

    // The packers for the spacer mount (K49 to K54) and the no-spacer mount (K55 to K57)
    var rowS = -1; var rowN = -1
    if (Ws > 0) {
        val loTol = W - Ws - S.spMax - S.sideTol; val hiTol = W - Ws - S.spMin + S.sideTol
        rowS = rowOfScore(packs, lowestScore(packs, packRows(packs, reqL, reqR, max(0.0, loTol), hiTol)))
    }
    if (Wn > 0) {
        val target = W - Wn - S.offN
        val exact = packs.filter { it[P.total] == target }
        val rows = if (exact.isNotEmpty()) packRows(packs, 0.0, 0.0, 0.0, 0.0, target)
        else packs.indices.filter { packs[it][P.total] >= max(0.0, target - S.sideTol) && packs[it][P.total] <= target + S.sideTol }
        rowN = rowOfScore(packs, lowestScore(packs, rows))
    }
    val piecesS = if (rowS >= 0) packs[rowS][P.pieces] else 0.0 // K58
    val piecesN = if (rowN >= 0) packs[rowN][P.pieces] else 0.0 // K59
    val maxW = maxOf(Wb, Ws, Wn) // K60
    val rankB = if (maxW > 0 && Wb == maxW) 1.0 else 9999.0
    val rankS = if (maxW > 0 && Ws == maxW) piecesS * 10 else 9999.0
    val rankN = if (maxW > 0 && Wn == maxW) piecesN * 10 + 2 else 9999.0
    val lowest = minOf(rankB, rankS, rankN)
    val autoMount = if (maxW == 0) "" else if (rankS == lowest) "S" else if (rankB == lowest) "B" else "N" // K64
    val sideBest = if (hasHinge) "S" else if (Ws > Wn) "S" else if (Wn > Ws) "N" else if (piecesN < piecesS) "N" else "S" // K66
    val mount = if (fam == "MF") "" else if (split > 1) "B" else when (c.mount) { MountPref.Bottom -> "B"; MountPref.Side -> sideBest; MountPref.Auto -> autoMount } // K67
    val wide = when (mount) { "B" -> Wb; "S" -> Ws; "N" -> Wn; else -> 0 } // K68
    val pairRow = if (mount == "S" && Ws > 0) rowS else if (mount == "N" && Wn > 0) rowN else -1 // K69
    val pair = if (pairRow >= 0) packs[pairRow] else null
    val battens = pair != null && pair[P.batten] == 1.0 // K70
    val weight = S.weight - (if (battens) S.weightCut else 0) // K71

    // Splitting a wide space into 2 or 3 bottom-mount baskets (K72 to K79)
    val splitTotal = if (split > 1) min((split * (if (isMadeToOrder(depth)) MTO_MAX else 900)).toDouble(), floor((clear - split * S.offB - S.tolB) / 50) * 50).toInt() else 0
    val splitBase = if (split > 1) (floor(splitTotal.toDouble() / split / 50) * 50).toInt() else 0
    val splitExtra = if (split > 1) (splitTotal - split * splitBase) / 50 else 0
    val WA = if (split == 1) wide else if (splitExtra > 0) splitBase + 50 else splitBase
    val nA = if (split == 1) 1 else if (splitExtra > 0) splitExtra else split
    val WB = if (split > 1 && splitExtra > 0) splitBase else 0
    val nB = if (split > 1 && splitExtra > 0) split - splitExtra else 0
    val splitOK = if (split == 1) true else splitBase >= (if (isMadeToOrder(depth)) MTO_MIN else 100)

    val needH = when (fam) { "LDY" -> S.ldyH + (if (mount == "B") S.raise else 0); "USR" -> S.usrH + (if (mount == "B") S.raise else 0); "MF" -> S.mfH; else -> S.pitch } // K80
    val heightOK = H >= needH // K81
    val mfWidest = if (clear >= 300 + S.mfExtra) 300 else if (clear >= 200 + S.mfExtra) 200 else if (clear >= 100 + S.mfExtra) 100 else 0 // K82
    val mfNeed = if (c.mf300 > 0) 300 else if (c.mf200 > 0) 200 else if (c.mf100 > 0) 100 else 0 // K83
    val mfQty = c.mf100 + c.mf200 + c.mf300 // K84

    // Codes from the table (K85 to K95)
    fun look(key: String) = Table.codes[key]?.first
    fun basketCode(wd: Int, h: Int) = look("BSK|$depth|$h|$wd") ?: "MISSING"
    val codeA100 = if (fam == "BSK" && WA > 0 && q100 > 0) basketCode(WA, 100) else ""
    val codeA150 = if (fam == "BSK" && WA > 0 && q150 > 0) basketCode(WA, 150) else ""
    val codeB100 = if (fam == "BSK" && WB > 0 && q100 > 0) basketCode(WB, 100) else ""
    val codeB150 = if (fam == "BSK" && WB > 0 && q150 > 0) basketCode(WB, 150) else ""
    val insA = if (fam == "BSK" && WA > 0) look("INS|$depth|$WA") ?: "MISSING" else ""
    val insB = if (fam == "BSK" && WB > 0) look("INS|$depth|$WB") ?: "MISSING" else ""
    val unitCode = if (wide == 0) "" else when (fam) {
        "LDY" -> look("LDY|$wide") ?: ""
        "USR" -> if (usrSel == RackModel.Auto) (if (wide == 100) "TAN040" else if (wide == 150) "TAN050" else "TAN052") else usrSel.code
        else -> ""
    }
    val usrInsT = if (fam == "USR" && unitCode.isNotEmpty()) look("USRT|$unitCode") ?: "" else ""
    val usrInsB = if (fam == "USR" && unitCode.isNotEmpty()) look("USRB|$unitCode") ?: "" else ""
    val slideCode = if (mount == "" || wide == 0) "" else look("SLIDE|$depth|$mount") ?: ""
    val spacerEach = if (mount == "S" && pair != null) max(S.spMin / 2.0, min(S.spMax / 2.0, (W - wide - pair[P.total]) / 2)) else 0.0
    val missing = "MISSING" in listOf(codeA100, codeA150, codeB100, codeB150, insA, insB)

    // The RESULT box (B35)
    fun small(n: Double) = n > 0 && n < 100
    val headline = when {
        small(W) || small(D) || small(H) -> "✗ Check your numbers - type millimetres (e.g. 568), not centimetres"
        W == 0.0 -> "Enter the internal cabinet width (step 2)"
        D == 0.0 -> "Enter the internal cabinet depth (step 2)"
        H == 0.0 -> "Enter the cabinet height (step 2)"
        !depthOK -> "✗ Cabinet too shallow - need at least ${if (fam == "MF") S.mfD else (if (fam == "BSK") 400 else 485) + S.depthMargin}mm deep. Call Tansel 02 9440 9800"
        fam == "MF" -> when {
            mfWidest == 0 -> "✗ Too narrow for the multi-frame (needs ${100 + S.mfExtra}mm clear of hinges)"
            mfNeed > mfWidest -> "✗ A ${mfNeed}mm basket will not fit - widest that fits is ${mfWidest}mm"
            !heightOK -> "✗ Not enough height - frame needs ${S.mfH}mm, cabinet has ${mm(H)}mm"
            mfQty == 0 -> "✓ Frame fits (up to ${mfWidest}mm wide baskets) - now enter how many baskets (step 4)"
            else -> "✓ It fits - see the set-up below"
        }
        !heightOK -> "✗ Not enough height - needs ${needH}mm, cabinet has ${mm(H)}mm" +
            if (mount == "B" && (fam == "LDY" || fam == "USR") && H >= needH - S.raise && Ws > 0) " - change Mount preference to Side mount (no height added)" else ""
        split > 1 && !splitOK -> "✗ Too narrow to split into $split baskets - choose fewer"
        split == 1 && maxW == 0 -> "✗ Nothing fits this width - call Tansel 02 9440 9800 for a custom solution"
        split == 1 && wide == 0 -> "✗ Nothing fits with ${when (c.mount) { MountPref.Bottom -> "Bottom mount"; MountPref.Side -> "Side mount"; MountPref.Auto -> "Recommended" }} - change Mount preference to Recommended"
        missing -> "✗ That width isn't made in this height/depth - change the 150mm-high count or depth"
        else -> "✓ It fits - see the set-up below"
    }
    val fits = headline.startsWith("✓")

    // What to pick, slides, packers, weight (C37 to C41)
    val pickText = if (!fits) "" else when (fam) {
        "BSK" -> "${if (split == 1) "${WA}mm wide basket" else "$nA x ${WA}mm${if (nB > 0) " + $nB x ${WB}mm" else ""} baskets side by side"}, ${depth}mm deep${if (isMadeToOrder(depth)) " (made to order)" else ""}  -  $total${if (split > 1) " levels high" else if (total == 1) " basket high" else " baskets high"}: ${if (q100 > 0) "$q100 x 100mm high" else ""}${if (q100 > 0 && q150 > 0) " + " else ""}${if (q150 > 0) "$q150 x 150mm high" else ""}"
        "LDY" -> "$levels x ${wide}mm laundry hamper ($unitCode)${if (c.calico) " + calico bag" else ""}"
        "USR" -> "$levels x under-sink double rack $unitCode"
        else -> "$FRAME_NAME TAN055 + ${listOf(if (c.mf100 > 0) "${c.mf100} x 100W" else "", if (c.mf200 > 0) "${c.mf200} x 200W" else "", if (c.mf300 > 0) "${c.mf300} x 300W" else "").filter { it.isNotEmpty() }.joinToString(" ")} hanging baskets"
    }
    val slidesText = if (!fits) "" else if (fam == "MF") "Frame fixes to ONE side wall - fit it on the side WITHOUT hinges"
    else when (mount) {
        "B" -> "Bottom mount slides ($slideCode) - one pair per basket${if (split > 1) " ($split pairs per level)" else ""}"
        "S" -> "Side mount slides with ADJUSTABLE spacer ($slideCode) - set spacer to about ${fmt1(spacerEach)}mm each side"
        else -> "Side mount slides, NO spacer ($slideCode) - must be exact +/-${S.sideTol}mm"
    }
    fun packers(left: Boolean): String {
        if (!fits) return ""
        if (fam == "MF") return "-"
        val h = if (left) hL else hR
        if (mount == "B") return if (h > 0) "None - but keep the slide/basket at least ${mm(h + 1)}mm in from the ${if (left) "left" else "right"} wall to clear the hinge" else "None needed"
        val d = if (pair != null) Table.descs[pair[if (left) P.descL else P.descR].toInt()] else ""
        return d + if (mount == "S" && h > 0) " (spacer clears the hinge)" else ""
    }
    val weightText = if (!fits || fam == "MF") "" else "$weight kg per drawer${if (battens) "  (reduced by ${S.weightCut}kg because battens are used)" else ""}"

    val heightText = if (H == 0.0) "" else if (fam == "BSK")
        "Recommended: $recBaskets baskets (${mm(H)}mm height, 1 per ${S.pitch}mm)${if (c.count > 0) "   |   Customer chose $total${if (total > recBaskets) " - MORE than recommended, check their items will fit" else if (total < recBaskets) " - fewer than recommended (taller items)" else ""}" else ""}"
    else if (heightOK) "✓ OK - needs ${needH}mm${if (mount == "B" && (fam == "LDY" || fam == "USR")) " (incl. ${S.raise}mm for bottom mount)" else ""}, cabinet has ${mm(H)}mm"
    else "✗ Needs ${needH}mm, cabinet only has ${mm(H)}mm"
    val depthText = if (D == 0.0) "" else if (depthOK) "✓ OK - ${mm(D)}mm deep${if (fam == "BSK") " (using ${depth}mm deep baskets)" else ""}" else "✗ Too shallow - ${mm(D)}mm"

    // Notes for staff (C44)
    val notes = if (!fits) {
        if (W > 0 && maxW == 0 && fam != "MF") "Not a standard size. Call Tansel on 02 9440 9800 or email sales2@tansel.com.au with measurements + photos." else ""
    } else {
        val n = mutableListOf<String>()
        if (isMadeToOrder(depth)) n += "Made to order by Tansel. Please allow extra time for delivery."
        if (pair != null && pair[P.total] > 0) n += "Packers listed are for EACH drawer - the code list multiplies them."
        if (mount == "S" && reqL + reqR > 0) n += "Hinge is bigger than ${S.clears}mm so it is packed out on that side."
        if (hasHinge && mount == "S") n += "Cabinet has hinges, so side mount = spacer slides ($slideCode)."
        if (mount != "" && autoMount != "" && mount != autoMount && split == 1) n += "The Recommended mount would be different - see the comparison below."
        if (fam == "BSK" && split == 1 && Wb >= 600) n += "Tip: this space could also take 2 smaller bottom-mount baskets side by side."
        if (fam == "USR" && usrSel == RackModel.Auto && wide == 200) n += "TAN051 (100mm top) also fits - pick the one that clears the plumbing."
        if (fam == "USR") n += "Check the sink plumbing/waste pipes before ordering."
        if (fam == "BSK" && isMadeToOrder(depth) && isAuto && D >= 485 + S.depthMargin) n += "485 deep (APL) is the in-stock option - choose 485 in Basket depth if the customer prefers stock."
        if (fam == "MF") n += "Widest basket that fits: ${mfWidest}mm."
        n.joinToString(" ")
    }

    // All mounting options compared (rows 48 to 50)
    val blank = fam == "MF" || W == 0.0
    fun desc(row: Int, col: Int) = Table.descs[packs[row][col].toInt()]
    fun kg(row: Int) = "${S.weight - (if (packs[row][P.batten] == 1.0) S.weightCut else 0)}kg"
    val compare = if (blank) emptyList() else listOf(
        MountRow("Bottom mount", autoMount == "B", if (Wb == 0) "Doesn't fit" else "${Wb}mm", if (Wb == 0) "" else "None", if (Wb == 0) "" else "None",
            if (Wb == 0) "" else "${mm(clear - Wb - S.offB)}mm spare", if (Wb == 0) "" else "${S.weight}kg"),
        MountRow("Side mount WITH spacer (TAN070)", autoMount == "S", if (Ws == 0) "Doesn't fit" else "${Ws}mm",
            if (Ws == 0 || rowS < 0) "" else desc(rowS, P.descL), if (Ws == 0 || rowS < 0) "" else desc(rowS, P.descR),
            if (Ws == 0 || rowS < 0) "" else "~${fmt1(max(S.spMin / 2.0, min(S.spMax / 2.0, (W - Ws - packs[rowS][P.total]) / 2)))}mm each side",
            if (Ws == 0 || rowS < 0) "" else kg(rowS)),
        MountRow("Side mount NO spacer (TAN071)", autoMount == "N", if (hasHinge) "Not used - cabinet has hinges" else if (Wn == 0) "Doesn't fit" else "${Wn}mm",
            if (Wn == 0 || rowN < 0) "" else desc(rowN, P.descL), if (Wn == 0 || rowN < 0) "" else desc(rowN, P.descR),
            if (Wn == 0 || rowN < 0) "" else "${mm(W - Wn - packs[rowN][P.total] - S.offN)}mm",
            if (Wn == 0 || rowN < 0) "" else kg(rowN)),
    )

    // The code list (rows 54 to 76): one line per item, in this order, skipping empty ones
    val raw = mutableListOf<Pair<String, Int>>()
    if (fits) {
        val p = pair
        fun n(col: Int) = if (p != null) (p[col] * levels).toInt() else 0
        raw += listOf(codeA100 to q100 * nA, codeA150 to q150 * nA, codeB100 to q100 * nB, codeB150 to q150 * nB, insA to total * nA, insB to total * nB)
        raw += (if (fam == "MF") "TAN055" else unitCode) to (if (fam == "MF") (if (mfQty > 0) 1 else 0) else if (fam == "LDY" || fam == "USR") levels else 0)
        raw += usrInsT to (if (usrInsT == "") 0 else (if (usrInsT == usrInsB) 2 else 1) * levels)
        raw += usrInsB to (if (usrInsB == "" || usrInsT == usrInsB) 0 else levels)
        raw += (if (fam == "LDY" && c.calico) look("BAG|$wide") ?: "" else "") to (if (fam == "LDY" && c.calico) levels else 0)
        if (fam == "MF") raw += listOf("TAN056" to c.mf100, "TAN080" to c.mf100, "TAN057" to c.mf200, "TAN082" to c.mf200, "TAN058" to c.mf300, "TAN084" to c.mf300)
        raw += slideCode to (if (slideCode == "") 0 else if (fam == "BSK") total * split else levels)
        for ((size, col) in BATTENS) raw += (if (n(col) > 0) look("BAT|$depth|$size") ?: "" else "") to n(col)
        raw += "TAN076" to (if (p != null) ceil(p[P.spacers] * S.discsLayer * levels / S.discsPack).toInt() else 0)
    }
    val codes = raw.filter { (code, qty) -> qty > 0 && code != "" && code != "MISSING" }.map { (code, qty) -> CodeLine(code, describeCode(code), qty) }

    return TanselResult(fits, headline, pickText, slidesText, packers(true), packers(false), weightText, heightText, depthText, notes, if (split > 1 && WB > 0) WB else WA, compare, codes)
}

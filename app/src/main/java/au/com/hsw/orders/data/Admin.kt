package au.com.hsw.orders.data

import au.com.hsw.orders.domain.AppEvent
import au.com.hsw.orders.domain.Chunk
import au.com.hsw.orders.domain.EvalRun
import au.com.hsw.orders.domain.Health
import au.com.hsw.orders.domain.SizeLine
import au.com.hsw.orders.domain.StoreForm
import au.com.hsw.orders.domain.SyncRun
import au.com.hsw.orders.domain.TraceLite
import au.com.hsw.orders.domain.VoiceRow
import au.com.hsw.orders.domain.cleanStoreCode
import au.com.hsw.orders.domain.cleanStoreEmail
import au.com.hsw.orders.domain.jsIso
import au.com.hsw.orders.domain.latestSyncRuns
import au.com.hsw.orders.domain.readNewest
import au.com.hsw.orders.domain.storeDeleteMessage
import au.com.hsw.orders.domain.storeSaveMessage
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.mfa.AuthenticatorAssuranceLevel
import io.github.jan.supabase.postgrest.exception.PostgrestRestException
import io.github.jan.supabase.postgrest.from
import io.github.jan.supabase.postgrest.postgrest
import io.github.jan.supabase.postgrest.query.Columns
import io.github.jan.supabase.postgrest.query.Count
import io.github.jan.supabase.postgrest.query.Order
import io.github.jan.supabase.postgrest.query.filter.FilterOperator
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/** A store with every detail the admin edits (the stores table). */
@Serializable
data class AdminStore(
    val id: String, val name: String = "", val code: String = "", val address: String = "", val suburb: String = "", val phone: String = "",
    val email: String? = null, @SerialName("owner_email") val ownerEmail: String? = null, @SerialName("legal_name") val legalName: String = "",
    val abn: String = "", @SerialName("bank_name") val bankName: String = "", val bsb: String = "", val account: String = "", val active: Boolean = true,
) {
    fun form() = StoreForm(name, code, email.orEmpty(), phone, address, suburb, legalName, abn, bankName, bsb, account, active)
}

/** Everyone, every store and who is in which: what the admin's Stores and Users screens show (the web shell's loadStores and loadPeople). */
data class AdminData(val stores: List<AdminStore>, val people: List<AppUser>, val members: List<Member>)

/** The admin's view of two-step sign-in (TwoStep.tsx). */
data class MfaInfo(val mode: String, val rows: List<Triple<String, String, Boolean>>, val mine: Boolean, val aal2: Boolean)

// ---------- the AI assistant's numbers (AiQuality.tsx) ----------
data class AgentStat(val agent: String, val requests: Int, val p50: Double?, val p95: Double?, val problems: Int, val avgConfidence: Double?)
data class Dash(
    val requests: Int, val outcomes: Map<String, Int>, val confidence: Map<String, Int>, val guardLayers: Map<String, Int>, val byAgent: List<AgentStat>,
    val p50: Double?, val p95: Double?, val fallbacks: Int, val cacheHits: Int, val tokens: Double, val costUsd: Double, val judged: Int, val ungrounded: Int, val thumbsUp: Int, val thumbsDown: Int,
)
data class TraceRow(val traceId: String, val at: String, val agent: String, val outcome: String, val latencyMs: Double?, val level: String, val guardLayer: String, val question: String, val fellBack: Boolean, val cached: Boolean)
data class SpanRow(val seq: Int, val name: String, val durationMs: Double?, val status: String, val tool: String?, val chose: String?, val model: String?)
data class AgentRow(val agent: String, val version: Int, val status: String)
/** Each part is null when it could not be read, so the screen says so instead of reporting that all is well. */
data class AiData(
    val dash: Dash, val health: Health?, val traces: List<TraceRow>?, val runs: List<EvalRun>?, val agents: List<AgentRow>, val days: List<TraceLite>?, val daysCut: Boolean,
    val voice: List<VoiceRow>?, val problems: List<TraceRow>?,
)

// ---------- AI settings ----------
data class AiDoc(val id: Long, val kind: String, val title: String, val version: String, val publishedAt: String, val roles: List<String>, val superseded: Boolean, val ready: Boolean, val embedModel: String, val chunks: Int)
data class Theme(val id: Long, val kind: String, val value: String, val theme: String)
data class RuleRow(val id: String, val name: String, val storeTag: String, val theme: String, val boostPct: Int, val months: List<Int>, val minSoldWeeks: Int, val active: Boolean)
data class RulesData(
    val stores: List<Pair<String, String>>, val tags: Map<String, List<String>>, val themes: List<Theme>, val rules: List<RuleRow>, val cats: List<String>,
    val covers: List<Pair<String, Int>>, val vendors: List<String>, val coverReady: Boolean,
)

private fun JsonObject.int(key: String) = (this[key] as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 0
private fun JsonObject.dbl(key: String) = (this[key] as? JsonPrimitive)?.doubleOrNull
private fun JsonObject.bool(key: String) = (this[key] as? JsonPrimitive)?.booleanOrNull ?: false
private fun JsonObject.counts(key: String): Map<String, Int> = (this[key] as? JsonObject)?.mapValues { (_, v) -> (v as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 0 } ?: emptyMap()
private fun JsonElement?.strings(): List<String> = (this as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content } ?: emptyList()

/** Everything the Admin area reads and writes, with the same tables, functions and edge functions as the web. Row Level Security is the real gate. */
@Singleton
class AdminRepository @Inject constructor(private val client: SupabaseClient, private val functions: Functions) {
    private val db get() = client.postgrest

    // ---------- people and stores ----------

    suspend fun load(): AdminData = coroutineScope {
        val stores = async { client.from("stores").select { order("name", Order.ASCENDING) }.rows<AdminStore>() }
        val people = async { client.from("app_users").select { order("full_name", Order.ASCENDING) }.rows<AppUser>() }
        val members = async { client.from("store_members").select(Columns.list("user_id", "store_id", "role")).rows<Member>() }
        AdminData(stores.await(), people.await(), members.await())
    }

    /** The newest sync of each store (the web's api.syncRuns). */
    suspend fun syncRuns(): List<SyncRun> = latestSyncRuns(
        client.from("sync_runs").select(Columns.raw("store_id,finished_at,ok,rows,message")) {
            filter { filterNot("store_id", FilterOperator.IS, "null"); filterNot("finished_at", FilterOperator.IS, "null") }
            order("finished_at", Order.DESCENDING); limit(500)
        }.rows<JsonObject>().map { SyncRun(it.str("store_id").orEmpty(), it.str("finished_at").orEmpty(), it.bool("ok"), it.str("message")) },
    )

    /** The manage-user edge function, the only thing that writes people. Its own message on failure. */
    suspend fun manageUser(body: Map<String, Any?>, fallback: String = "Could not save. Try again."): JsonObject = functions.invoke("manage-user", jsonOf(body), fallback)

    /** Saves a store's details: a new store when `id` is null. The password date is set by the server, never from this form. */
    suspend fun saveStore(id: String?, f: StoreForm, ownerEmail: String?): AdminStore {
        val row = buildJsonObject {
            put("name", f.name); put("code", cleanStoreCode(f.code)); put("address", f.address); put("suburb", f.suburb); put("phone", f.phone)
            put("email", cleanStoreEmail(f.email)); put("owner_email", ownerEmail); put("legal_name", f.legalName); put("abn", f.abn)
            put("bank_name", f.bankName); put("bsb", f.bsb); put("account", f.account); put("active", f.active)
        }
        return try {
            if (id != null) client.from("stores").update(row) { select(); filter { eq("id", id) } }.decodeSingle()
            else client.from("stores").insert(row) { select() }.decodeSingle()
        } catch (e: PostgrestRestException) { throw FunctionError(storeSaveMessage(e.code, e.error)) }
    }

    suspend fun deleteStore(id: String, name: String) {
        try { client.from("stores").delete { filter { eq("id", id) } } }
        catch (e: PostgrestRestException) { throw FunctionError(storeDeleteMessage(e.code, e.error, name)) }
    }

    // ---------- two-step sign-in ----------

    suspend fun mfa(): MfaInfo = coroutineScope {
        val mode = async { db.rpc("mfa_policy").decodeAs<String?>() ?: "off" }
        val rows = async { runCatching { db.rpc("mfa_overview").rows<JsonObject>().map { Triple(it.str("email").orEmpty(), it.str("role").orEmpty(), it.bool("enrolled")) } }.getOrDefault(emptyList()) }
        val mine = async { runCatching { client.auth.mfa.retrieveFactorsForCurrentUser().any { it.factorType == "totp" && it.isVerified } }.getOrDefault(false) }
        val aal = async { runCatching { client.auth.mfa.getAuthenticatorAssuranceLevel().current == AuthenticatorAssuranceLevel.AAL2 }.getOrDefault(false) }
        MfaInfo(mode.await(), rows.await(), mine.await(), aal.await())
    }

    /** The owner turns two-step sign-in off, on, or on including themselves. False when the database said no. */
    suspend fun setMfaMode(mode: String): Boolean = runCatching { db.rpc("set_mfa_mode", buildJsonObject { put("p_mode", mode) }).decodeAs<Boolean>() }.getOrDefault(false)

    // ---------- the usage log ----------

    /** The events since a time, newest first, up to 30,000 (and whether there were more). Admin only: Row Level Security returns nothing to anyone else. */
    suspend fun events(since: Instant): Pair<List<AppEvent>, Boolean> = readNewest({ from, to ->
        client.from("app_events").select(Columns.raw("id,at,email,store_id,session_id,kind,detail,device,device_id")) {
            filter { gte("at", jsIso(since)) }
            order("at", Order.DESCENDING); order("id", Order.DESCENDING); range(from.toLong(), to.toLong())
        }.rows<JsonObject>().map {
            AppEvent(it.dbl("id")?.toLong() ?: 0L, it.str("at").orEmpty(), it.str("email").orEmpty(), it.str("store_id"), it.str("session_id").orEmpty(), it.str("kind").orEmpty(),
                it["detail"] as? JsonObject ?: JsonObject(emptyMap()), it.str("device").orEmpty(), it.str("device_id").orEmpty())
        }
    }, 1000, 30000)

    /** Keeps six months of the log, quietly. */
    suspend fun pruneEvents() { db.rpc("app_events_prune", buildJsonObject { put("p_days", 180) }) }

    // ---------- the AI assistant ----------

    suspend fun ai(hours: Int): AiData = coroutineScope {
        val since = jsIso(Instant.now().minusSeconds(hours * 3600L))
        val d = async { db.rpc("ai_dashboard", buildJsonObject { put("p_hours", hours) }).decodeAs<JsonObject>() }
        val h = async { runCatching { health(db.rpc("ai_health", buildJsonObject { put("p_hours", hours) }).decodeAs<JsonObject>()) }.getOrNull() }
        val t = async { runCatching { client.from("ai_traces").select(Columns.raw("trace_id,at,agent,outcome,path,latency_ms,model,level,confidence,guard_layer,question,fell_back,cached")) { order("at", Order.DESCENDING); limit(25) }.rows<JsonObject>().map(::trace) }.getOrNull() }
        val ev = async {
            runCatching {
                client.from("ai_eval_runs").select(Columns.raw("id,subject,kind,git_sha,pass,failures,metrics,created_at")) { order("created_at", Order.DESCENDING); limit(80) }.rows<JsonObject>().map {
                    EvalRun(it.dbl("id")?.toLong() ?: 0, it.str("subject").orEmpty(), it.str("kind").orEmpty(), it.str("git_sha").orEmpty(), it.bool("pass"), it["failures"].strings(),
                        (it["metrics"] as? JsonObject)?.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.doubleOrNull?.let { k to it } }?.toMap() ?: emptyMap(), it.str("created_at").orEmpty())
                }
            }.getOrNull()
        }
        val ag = async { runCatching { client.from("ai_agents").select(Columns.raw("agent,version,status")) { order("agent", Order.ASCENDING) }.rows<JsonObject>().map { AgentRow(it.str("agent").orEmpty(), it.int("version"), it.str("status").orEmpty()) } }.getOrDefault(emptyList()) }
        val series = async {
            runCatching {
                readNewest({ from, to ->
                    client.from("ai_traces").select(Columns.raw("at,latency_ms,outcome")) { filter { gte("at", since) }; order("at", Order.DESCENDING); order("trace_id", Order.ASCENDING); range(from.toLong(), to.toLong()) }
                        .rows<JsonObject>().map { TraceLite(it.str("at").orEmpty(), it.dbl("latency_ms"), it.str("outcome").orEmpty()) }
                }, 1000, 5000)
            }.getOrNull()
        }
        val bad = async {
            runCatching {
                client.from("ai_traces").select(Columns.raw("trace_id,at,agent,outcome,latency_ms,guard_layer,question")) {
                    filter { isIn("outcome", listOf("error", "degraded")); gte("at", since) }; order("at", Order.DESCENDING); limit(10)
                }.rows<JsonObject>().map(::trace)
            }.getOrNull()
        }
        val said = async {
            runCatching {
                client.from("ai_audit").select(Columns.raw("tool,outcome,detail")) { filter { isIn("tool", listOf("voice", "speech")); gte("at", since) }; order("at", Order.DESCENDING); limit(1000) }
                    .rows<JsonObject>().map { VoiceRow(it.str("tool").orEmpty(), it.str("outcome").orEmpty(), ((it["detail"] as? JsonObject)?.get("ms") as? JsonPrimitive)?.takeIf { p -> !p.isString }?.doubleOrNull) }
            }.getOrNull()
        }
        val o = d.await()
        val latency = o["latency"] as? JsonObject
        val dash = Dash(
            o.int("requests"), o.counts("outcomes"), o.counts("confidence"), o.counts("guard_layers"),
            (o["by_agent"] as? JsonArray)?.map { it.jsonObject.let { a -> AgentStat(a.str("agent").orEmpty(), a.int("requests"), a.dbl("p50_ms"), a.dbl("p95_ms"), a.int("problems"), a.dbl("avg_confidence")) } } ?: emptyList(),
            latency?.dbl("p50"), latency?.dbl("p95"), o.int("fallbacks"), o.int("cache_hits"), o.dbl("tokens") ?: 0.0, o.dbl("cost_usd") ?: 0.0,
            o.int("judged"), o.int("ungrounded"), o.int("thumbs_up"), o.int("thumbs_down"),
        )
        val s = series.await()
        AiData(dash, h.await(), t.await(), ev.await(), ag.await(), s?.first, s?.second ?: false, said.await(), bad.await())
    }

    private fun trace(o: JsonObject) = TraceRow(o.str("trace_id").orEmpty(), o.str("at").orEmpty(), o.str("agent").orEmpty(), o.str("outcome").orEmpty(), o.dbl("latency_ms"),
        o.str("level").orEmpty(), o.str("guard_layer").orEmpty(), o.str("question").orEmpty(), o.bool("fell_back"), o.bool("cached"))

    private fun health(o: JsonObject) = Health(o.int("hours"), o.int("requests"), o.int("blocked"), o.int("denied"), o.int("errors"), o.counts("models"), o.int("judged"),
        o.int("ungrounded"), o.int("thumbs_down"), o.int("jobs_failed"), o.int("jobs_waiting"), o.str("oldest_ok_sync"), o.dbl("tokens_month") ?: 0.0)

    suspend fun spans(traceId: String): List<SpanRow> =
        client.from("ai_spans").select(Columns.raw("seq,name,started_ms,duration_ms,status,attrs")) { filter { eq("trace_id", traceId) }; order("seq", Order.ASCENDING) }.rows<JsonObject>().map {
            val a = it["attrs"] as? JsonObject
            fun attr(k: String) = (a?.get(k) as? JsonPrimitive)?.content?.takeIf { v -> v.isNotEmpty() && v != "null" && v != "false" && v != "0" }
            SpanRow(it.int("seq"), it.str("name").orEmpty(), it.dbl("duration_ms"), it.str("status").orEmpty(), attr("tool"), attr("chose"), attr("model"))
        }

    // ---------- procedures and documents ----------

    suspend fun docs(): List<AiDoc> = client.from("ai_docs").select(Columns.raw("id,kind,title,version,published_at,roles,superseded,ready,embed_model,ai_chunks(count)")) {
        order("published_at", Order.DESCENDING); limit(200)
    }.rows<JsonObject>().map {
        AiDoc(it.dbl("id")?.toLong() ?: 0, it.str("kind").orEmpty(), it.str("title").orEmpty(), it.str("version").orEmpty(), it.str("published_at").orEmpty(), it["roles"].strings(),
            it.bool("superseded"), it.bool("ready"), it.str("embed_model").orEmpty(), (it["ai_chunks"] as? JsonArray)?.firstOrNull()?.jsonObject?.int("count") ?: 0)
    }

    /** One call to the upload function: its reply, or its own plain message. */
    private suspend fun ingest(body: JsonObject): JsonObject {
        val (ok, o) = functions.raw("ai-ingest", body, "The document could not be added. Check your connection and try again.")
        if (!ok) throw FunctionError(o?.str("error") ?: "The document could not be added.")
        return o ?: JsonObject(emptyMap())
    }

    /**
     * Sends a document in small batches (the cloud function can only embed a few sections at a time). Nothing is searchable until the last step,
     * so a dropped connection leaves nothing half-used.
     */
    suspend fun uploadDoc(kind: String, title: String, version: String, roles: List<String>, chunks: List<Chunk>, progress: (String) -> Unit) {
        val made = ingest(buildJsonObject {
            put("action", "start"); put("kind", kind); put("title", title); put("version", version); putJsonArray("roles") { roles.forEach { add(JsonPrimitive(it)) } }; put("sections", chunks.size)
        })
        val id = made.dbl("doc_id")?.toLong() ?: 0L
        val batch = (made.dbl("batch")?.toInt()?.takeIf { it != 0 } ?: 5).coerceIn(1, 5)
        for (i in chunks.indices step batch) {
            progress("Adding section ${minOf(i + batch, chunks.size)} of ${chunks.size}")
            ingest(buildJsonObject {
                put("action", "add"); put("doc_id", id)
                putJsonArray("chunks") { chunks.subList(i, minOf(i + batch, chunks.size)).forEach { c -> add(buildJsonObject { put("ord", c.ord); put("heading", c.heading); put("body", c.body) }) } }
            })
        }
        progress("Finishing")
        ingest(buildJsonObject { put("action", "finish"); put("doc_id", id); put("sections", chunks.size) })
    }

    suspend fun deleteDoc(id: Long) { client.from("ai_docs").delete { filter { eq("id", id) } } }

    // ---------- small settings ----------

    suspend fun tone(): String = client.from("ai_settings").select(Columns.raw("value")) { filter { eq("key", "tone") } }.rows<JsonObject>().firstOrNull()?.str("value") ?: ""
    suspend fun saveTone(text: String) { client.from("ai_settings").upsert(buildJsonObject { put("key", "tone"); put("value", text); put("updated_at", jsIso(Instant.now())) }) { onConflict = "key" } }

    suspend fun safetyZ(): Double = client.from("order_settings").select(Columns.raw("value")) { filter { eq("key", "safety_z") } }.rows<JsonObject>().firstOrNull()?.dbl("value") ?: 0.0
    suspend fun saveSafetyZ(z: Double) { client.from("order_settings").upsert(buildJsonObject { put("key", "safety_z"); put("value", z); put("updated_at", jsIso(Instant.now())) }) { onConflict = "key" } }

    // ---------- ordering rules ----------

    suspend fun rules(): RulesData = coroutineScope {
        val s = async { client.from("stores").select(Columns.raw("id,name")) { filter { eq("active", true) }; order("name", Order.ASCENDING) }.rows<JsonObject>() }
        val c = async { client.from("ai_store_context").select(Columns.raw("store_id,tags")).rows<JsonObject>() }
        val t = async { client.from("ai_item_themes").select(Columns.raw("id,match_kind,match_value,theme")) { order("theme", Order.ASCENDING) }.rows<JsonObject>() }
        val r = async { client.from("ai_order_rules").select(Columns.raw("id,store_id,name,store_tag,theme,boost_pct,months,min_sold_weeks,active")) { order("name", Order.ASCENDING) }.rows<JsonObject>() }
        val cat = async { runCatching { client.from("items").select(Columns.raw("category")) { filter { filterNot("category", FilterOperator.IS, "null") }; limit(3000) }.rows<JsonObject>() }.getOrDefault(emptyList()) }
        val vc = async { runCatching { client.from("vendor_cover").select(Columns.raw("vendor_no,cover_weeks")) { order("vendor_no", Order.ASCENDING) }.rows<JsonObject>() } }
        val vend = async { runCatching { client.from("items").select(Columns.raw("vendor_no")) { filter { filterNot("vendor_no", FilterOperator.IS, "null") }; limit(5000) }.rows<JsonObject>() }.getOrDefault(emptyList()) }
        val covers = vc.await()
        RulesData(
            s.await().map { it.str("id").orEmpty() to it.str("name").orEmpty() },
            c.await().associate { it.str("store_id").orEmpty() to it["tags"].strings() },
            t.await().map { Theme(it.dbl("id")?.toLong() ?: 0, it.str("match_kind").orEmpty(), it.str("match_value").orEmpty(), it.str("theme").orEmpty()) },
            r.await().map { RuleRow(it.str("id").orEmpty(), it.str("name").orEmpty(), it.str("store_tag").orEmpty(), it.str("theme").orEmpty(), it.int("boost_pct"), (it["months"] as? JsonArray)?.mapNotNull { m -> (m as? JsonPrimitive)?.doubleOrNull?.toInt() } ?: emptyList(), it.int("min_sold_weeks"), it.bool("active")) },
            cat.await().mapNotNull { it.str("category")?.takeIf { v -> v.isNotEmpty() } }.distinct().sorted(),
            covers.getOrDefault(emptyList()).map { it.str("vendor_no").orEmpty() to it.int("cover_weeks") },
            vend.await().mapNotNull { it.str("vendor_no")?.takeIf { v -> v.isNotEmpty() } }.distinct().sorted(),
            covers.isSuccess,
        )
    }

    suspend fun saveTags(storeId: String, tags: List<String>) {
        client.from("ai_store_context").upsert(buildJsonObject { put("store_id", storeId); putJsonArray("tags") { tags.forEach { add(JsonPrimitive(it)) } }; put("updated_at", jsIso(Instant.now())) })
    }
    suspend fun saveVendorCover(vendor: String, weeks: Int) {
        val by = client.auth.currentUserOrNull()?.email ?: ""
        client.from("vendor_cover").upsert(buildJsonObject { put("vendor_no", vendor); put("cover_weeks", weeks); put("updated_by", by); put("updated_at", jsIso(Instant.now())) }) { onConflict = "vendor_no" }
    }
    suspend fun removeVendorCover(vendor: String) { client.from("vendor_cover").delete { filter { eq("vendor_no", vendor) } } }
    suspend fun addTheme(kind: String, value: String, theme: String) { client.from("ai_item_themes").insert(buildJsonObject { put("match_kind", kind); put("match_value", value); put("theme", theme) }) }
    suspend fun removeTheme(id: Long) { client.from("ai_item_themes").delete { filter { eq("id", id) } } }
    suspend fun addRule(name: String, storeTag: String, theme: String, boostPct: Int, months: List<Int>, minSoldWeeks: Int) {
        client.from("ai_order_rules").insert(buildJsonObject {
            put("name", name); put("store_tag", storeTag); put("theme", theme); put("boost_pct", boostPct); putJsonArray("months") { months.forEach { add(JsonPrimitive(it)) } }
            put("min_sold_weeks", minSoldWeeks); put("active", true); put("store_id", null as String?)
        })
    }
    suspend fun setRuleActive(id: String, active: Boolean) { client.from("ai_order_rules").update(buildJsonObject { put("active", active); put("updated_at", jsIso(Instant.now())) }) { filter { eq("id", id) } } }
    suspend fun deleteRule(id: String) { client.from("ai_order_rules").delete { filter { eq("id", id) } } }

    // ---------- product sizes ----------

    suspend fun sizesStored(): Long? = runCatching { client.from("ai_item_sizes").select(Columns.list("item_code")) { head = true; count(Count.EXACT) }.countOrNull() }.getOrNull()

    /** Which of these codes the catalogue has, 150 at a time. */
    suspend fun knownCodes(codes: List<String>): Set<String> {
        val known = HashSet<String>()
        for (part in codes.chunked(150)) client.from("items").select(Columns.raw("code")) { filter { isIn("code", part) } }.rows<JsonObject>().forEach { it.str("code")?.let(known::add) }
        return known
    }

    /** Saves sizes 200 at a time, replacing any saved for the same item code. */
    suspend fun saveSizes(lines: List<SizeLine>, file: String) {
        val source = "$file ${jsIso(Instant.now()).take(10)}".take(120)
        for (part in lines.chunked(200)) {
            val now = jsIso(Instant.now())
            val rows = part.map { l -> buildJsonObject { put("item_code", l.code); put("width_mm", l.widthMm); put("depth_mm", l.depthMm); put("height_mm", l.heightMm); put("stackable", l.stackable); put("source", source); put("updated_at", now) } }
            client.from("ai_item_sizes").upsert(rows) { onConflict = "item_code" }
        }
    }
}

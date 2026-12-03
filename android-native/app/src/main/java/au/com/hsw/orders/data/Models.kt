package au.com.hsw.orders.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Same account the web app treats as the owner: the only admin who adds or removes admins. A UI hint only; the database decides with RLS. */
const val ADMIN_EMAIL = "george.mridun@hsw.com.au"

@Serializable
data class AppUser(
    @SerialName("user_id") val userId: String,
    val email: String = "",
    @SerialName("full_name") val fullName: String = "",
    val active: Boolean = true,
    @SerialName("must_change_password") val mustChangePassword: Boolean = false,
    @SerialName("is_admin") val isAdmin: Boolean = false,
    @SerialName("sees_all_sales") val seesAllSales: Boolean = false,
    @SerialName("is_operations") val isOperations: Boolean = false,
    @SerialName("ai_enabled") val aiEnabled: Boolean = false,
)

@Serializable
data class StoreRow(val id: String, val name: String, val code: String = "", val active: Boolean = true)

@Serializable
data class Member(@SerialName("user_id") val userId: String, @SerialName("store_id") val storeId: String, val role: String)

/** What this person may do. Mirrors the checks in the web app's Shell; Row Level Security enforces the same rules on the server. */
data class Access(
    val email: String,
    val displayName: String,
    val isOwner: Boolean,
    val isAdmin: Boolean,
    val isArea: Boolean,
    val isOps: Boolean,
    val stores: List<StoreRow>,
    /** Full names by lower-case email, for "started by" and the like: everyone this person can see. */
    val names: Map<String, String> = emptyMap(),
    /** The stores this person manages (role manager), who may change a store's preferences. */
    val managerOf: Set<String> = emptySet(),
    /** The person's own name (app_users.full_name), for their initials; empty when not set. [displayName] can be a role ("Admin"). */
    val fullName: String = "",
    /** A store's shared login on a store device (app_users.is_store_account, migration 095): staff unlock it with an ID and passcode. */
    val isStoreAccount: Boolean = false,
) {
    /** Belongs to a store (or is an admin). */
    val works get() = isAdmin || stores.isNotEmpty()
    val noAccess get() = !isAdmin && !isArea && !isOps && stores.isEmpty()
    /** May pick the store. */
    val multi get() = isAdmin || stores.size > 1
    /** May change this store's preferences: its manager, or the admin. */
    fun canManage(storeId: String) = isAdmin || storeId in managerOf

    /** The stores whose transfers this person receives: stock operations sends to a store goes to its manager (an admin sees every store's). */
    val inbox: List<StoreRow> get() = stores.filter { canManage(it.id) }
    /** A person's name from their email, or the email itself; empty for none. */
    fun who(email: String?): String = if (email.isNullOrEmpty()) "" else names[email.lowercase()] ?: email
}

/**
 * [storeAccount] is app_users.is_store_account, false when the database does not have it yet. A store login is never an admin, area manager or
 * operations login (the server's check constraint), so those are off for it here too.
 */
fun buildAccess(email: String, userId: String, people: List<AppUser>, stores: List<StoreRow>, members: List<Member> = emptyList(), storeAccount: Boolean = false): Access {
    val e = email.lowercase()
    val me = people.firstOrNull { it.userId == userId }
    val isOwner = e == ADMIN_EMAIL
    val isStore = storeAccount && !isOwner
    val isAdmin = !isStore && (isOwner || (me?.isAdmin == true && me.active))
    val isArea = !isStore && !isAdmin && me?.seesAllSales == true && me.active
    val isOps = !isStore && (isAdmin || (me?.isOperations == true && me.active))
    val active = stores.filter { it.active }
    val name = when {
        isAdmin -> "Admin"
        isArea && active.isEmpty() -> "Manager"
        isOps && active.isEmpty() -> "Operations"
        else -> me?.fullName?.takeIf { it.isNotBlank() } ?: active.firstOrNull()?.name ?: ""
    }
    val names = people.associate { it.email.lowercase() to it.fullName }
    val managerOf = members.filter { it.userId == userId && it.role == "manager" }.map { it.storeId }.toSet()
    return Access(e, name, isOwner, isAdmin, isArea, isOps, active, names, managerOf, me?.fullName?.trim().orEmpty(), isStore)
}

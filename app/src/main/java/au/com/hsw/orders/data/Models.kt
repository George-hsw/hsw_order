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
) {
    /** Belongs to a store (or is an admin). */
    val works get() = isAdmin || stores.isNotEmpty()
    val noAccess get() = !isAdmin && !isArea && !isOps && stores.isEmpty()
}

fun buildAccess(email: String, userId: String, people: List<AppUser>, stores: List<StoreRow>): Access {
    val e = email.lowercase()
    val me = people.firstOrNull { it.userId == userId }
    val isOwner = e == ADMIN_EMAIL
    val isAdmin = isOwner || (me?.isAdmin == true && me.active)
    val isArea = !isAdmin && me?.seesAllSales == true && me.active
    val isOps = isAdmin || (me?.isOperations == true && me.active)
    val active = stores.filter { it.active }
    val name = when {
        isAdmin -> "Admin"
        isArea && active.isEmpty() -> "Manager"
        isOps && active.isEmpty() -> "Operations"
        else -> me?.fullName?.takeIf { it.isNotBlank() } ?: active.firstOrNull()?.name ?: ""
    }
    return Access(e, name, isOwner, isAdmin, isArea, isOps, active)
}

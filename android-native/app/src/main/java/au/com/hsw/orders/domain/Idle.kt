package au.com.hsw.orders.domain

// Signing people out when a device has been left alone, so a forgotten phone does not stay signed in (the web app's src/lib/idle.ts).

/** How long a device may sit with no activity before it is signed out. */
const val IDLE_LIMIT_MS = 2 * 60 * 60 * 1000L
/** The warning comes this long before the sign-out. */
const val IDLE_WARN_MS = 5 * 60 * 1000L

enum class IdleStatus { Active, Warn, Expired }

/** Where a device stands, given when it was last used. */
fun idleStatus(lastActive: Long, now: Long, limit: Long = IDLE_LIMIT_MS, warnBefore: Long = IDLE_WARN_MS): IdleStatus {
    val idle = now - lastActive
    if (idle >= limit) return IdleStatus.Expired
    return if (idle >= limit - warnBefore) IdleStatus.Warn else IdleStatus.Active
}

/** The minutes left, as the warning says them: at least one. */
fun idleMinutesLeft(lastActive: Long, now: Long): Int = maxOf(1, Math.ceil((IDLE_LIMIT_MS - (now - lastActive)) / 60_000.0).toInt())

/** The warning, as the web's toast words it. */
fun idleWarning(minutes: Int) = "This device has been idle. You will be signed out in about $minutes ${if (minutes == 1) "minute" else "minutes"}. Tap or press anything to stay signed in."

const val IDLE_SIGNED_OUT = "You were signed out after 2 hours without activity, to keep your account safe. Sign in again to carry on."

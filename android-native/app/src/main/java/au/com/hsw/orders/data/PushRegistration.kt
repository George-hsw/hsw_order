package au.com.hsw.orders.data

/** This phone's push token (Firebase Cloud Messaging in the app; a fake in tests). */
interface PushTokens {
    /** The current token, made if there is none; null when it cannot be had (no Play services, offline). */
    suspend fun current(): String?
    suspend fun delete()
}

/** The database's side: `register_push_device` and `unregister_push_device`. False when the call did not happen; never throws. */
interface PushServer {
    suspend fun register(token: String): Boolean
    suspend fun unregister(token: String): Boolean
}

/** What this phone remembers between runs: who it registered for, and with which token. */
interface PushMemory {
    var user: String?
    var token: String?
}

/**
 * When this phone is put on and taken off the server's list for push. After sign-in (the app is ready) its token is registered for the person;
 * a new token replaces the old one while they stay signed in; on sign-out the token is taken off while the session still exists, then deleted
 * from the phone, so a push for that person can no longer reach it. [signedInUser] is the person whose session the app holds now, if any.
 */
class PushRegistration(
    private val tokens: PushTokens,
    private val server: PushServer,
    private val memory: PushMemory,
    private val signedInUser: suspend () -> String?,
) {
    /** True while this phone is registered for someone (signed in, and not signed out since): only then is a push that arrives shown. */
    val registered: Boolean get() = memory.user != null

    suspend fun register(userId: String) {
        val token = tokens.current() ?: return
        memory.user = userId
        memory.token = token
        server.register(token)
    }

    /** Firebase gave the phone a new token: registered in place of the old one, for the person this phone is registered for, if still signed in. */
    suspend fun tokenChanged(token: String) {
        val user = memory.user ?: return // not registered: sign-in registers whatever token there is then
        if (signedInUser() != user) return
        val old = memory.token
        memory.token = token
        server.register(token)
        if (old != null && old != token) server.unregister(old)
    }

    /** Signing out: off the server's list first, while the session can still say so, then the token is deleted from the phone. */
    suspend fun unregister() {
        val token = memory.token ?: return // never registered, or already taken off
        if (signedInUser() != null) server.unregister(token) // after the session has gone the server would refuse it; the dead token is pruned when a send fails
        memory.user = null
        memory.token = null
        tokens.delete()
    }
}

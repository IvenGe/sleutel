// What the phone keeps (DESIGN device-control §2.8, §3.4): the terms and settings and the pairing, in the app's
// private storage, which Termux (another user id) cannot reach, under an HMAC-SHA256 whose key is the Android
// Keystore's. A change the app did not make (a MAC that does not hold, no MAC, not readable, gone after the app kept
// one) turns everything off and pauses, with the pairing kept so that the phone can still be unpaired. Also the mark of
// a running command, by which a phone that ended during one starts paused.
package io.github.ivenge.sleutel.core

import java.io.File
import java.security.MessageDigest

/** The MAC of the terms: the Keystore's HMAC key on the phone, made at the first save. */
interface Sealer {
    fun mac(body: ByteArray): ByteArray
    /** Whether the key exists: a terms file with no key to check it by is one the app did not write. */
    fun exists(): Boolean
}

/** The server this phone is paired with (the key is in the Keystore). */
data class PairingInfo(val origin: String, val device: String, val name: String, val paired: Long, val keyAt: Long = paired)

/**
 * filesWrote: when Files last wrote on this phone without a question (ms; 0: never). A file it wrote then is still there once
 * Files asks again and can steer a granted command, so a grant of some commands set before it asks until the person gives it
 * again (Job.filesWrote). Kept under the MAC: a file another program changed keeps none, and turns every kind off.
 */
data class DeviceState(val terms: TermsFile = TermsFile.defaults(), val pairing: PairingInfo? = null, val filesWrote: Long = 0)

class TermsStore(private val file: File, private val markFile: File, private val sealer: Sealer) {
    /** The state and, when another program changed it, the text that says so (the state then has everything off and paused). */
    @Synchronized fun load(): Pair<DeviceState, String?> {
        val key = sealer.exists()
        if (!file.exists()) return if (!key) DeviceState() to null else DeviceState(TermsFile.defaults().off()) to Texts.CHANGED_BY_OTHER
        val sealed = try { Json.parse(file.readText(Charsets.UTF_8)) as? Map<*, *> } catch (e: Exception) { null }
        val body = sealed?.get("state") as? String
        val mac = sealed?.get("mac") as? String
        val st = body?.let { try { Codec.state(Json.parse(it)) } catch (e: Exception) { null } }
        if (st != null && key && mac != null && MessageDigest.isEqual(Protocol.hex(sealer.mac(body.toByteArray(Charsets.UTF_8))).toByteArray(), mac.toByteArray())) {
            return st.copy(terms = st.terms.copy(terms = st.terms.terms.copy(cloned = false))) to null
        }
        return DeviceState(TermsFile.defaults().off(), st?.pairing) to Texts.CHANGED_BY_OTHER
    }

    /** Writes the state with its MAC, whole: a new file first, then renamed over the old one. `cloned` is the server's word and never kept. */
    @Synchronized fun save(s: DeviceState) {
        val body = Json.write(Codec.json(s.copy(terms = s.terms.copy(terms = s.terms.terms.copy(cloned = false)))))
        val text = Json.write(linkedMapOf("state" to body, "mac" to Protocol.hex(sealer.mac(body.toByteArray(Charsets.UTF_8)))))
        file.parentFile?.mkdirs()
        val tmp = File(file.path + ".new")
        tmp.writeText(text, Charsets.UTF_8)
        if (!tmp.renameTo(file)) { file.delete(); if (!tmp.renameTo(file)) throw java.io.IOException("the terms could not be written") }
    }

    /** Notes that a command runs, so that an app that ends meanwhile starts paused. */
    fun mark(job: String) { markFile.parentFile?.mkdirs(); markFile.writeText(job) }
    fun unmark() { markFile.delete() }
    fun marked(): String? = if (markFile.exists()) markFile.readText().trim().ifEmpty { "?" } else null
}

/** The state as JSON, field by field, so that a list that is none stays none and an empty one stays empty. */
@Suppress("UNCHECKED_CAST")
object Codec {
    private fun grant(g: Grant): Map<String, Any?> = linkedMapOf<String, Any?>("scope" to g.scope.id, "set" to g.set, "until" to g.until).apply {
        g.prefixes?.let { put("prefixes", it) }
        g.apps?.let { put("apps", it) }
    }

    fun json(s: DeviceState): Map<String, Any?> {
        val t = s.terms.terms
        val e = s.terms.settings
        val out = linkedMapOf<String, Any?>(
            "terms" to linkedMapOf("commands" to grant(t.commands), "input" to grant(t.input), "files" to grant(t.files), "screen" to grant(t.screen), "paused" to t.paused),
            "settings" to linkedMapOf("questionSeconds" to e.questionSeconds, "chatMinutes" to e.chatMinutes, "hideSecrets" to e.hideSecrets, "blanked" to e.blanked,
                "stayConnected" to e.stayConnected, "leaveTypedOut" to e.leaveTypedOut, "logDays" to e.logDays).apply {
                // The folders of Files with their content addresses and places: kept on this phone only, under the MAC.
                if (e.folders.isNotEmpty()) put("folders", e.folders.map { linkedMapOf("name" to it.name, "uri" to it.uri, "path" to it.path) })
            },
        )
        s.pairing?.let { out["pairing"] = linkedMapOf("origin" to it.origin, "device" to it.device, "name" to it.name, "paired" to it.paired, "keyAt" to it.keyAt) }
        if (s.filesWrote != 0L) out["filesWrote"] = s.filesWrote
        return out
    }

    private fun Map<String, Any?>.long(k: String) = (this[k] as? Number)?.toLong() ?: 0L
    private fun Map<String, Any?>.int(k: String, d: Int) = (this[k] as? Number)?.toInt() ?: d
    private fun Map<String, Any?>.bool(k: String, d: Boolean) = this[k] as? Boolean ?: d
    private fun Map<String, Any?>.strings(k: String) = (this[k] as? List<*>)?.map { it as String }

    private fun grantOf(v: Any?): Grant {
        val m = v as? Map<String, Any?> ?: return Grant()
        return Grant(Scope.of(m["scope"] as? String), m.long("set"), m.long("until"), m.strings("prefixes"), m.strings("apps"))
    }

    fun state(v: Any?): DeviceState {
        val m = v as Map<String, Any?>
        val t = m["terms"] as Map<String, Any?>
        val e = m["settings"] as? Map<String, Any?> ?: emptyMap()
        val d = Settings()
        val terms = Terms(grantOf(t["commands"]), grantOf(t["input"]), grantOf(t["files"]), grantOf(t["screen"]), paused = t.bool("paused", false))
        val settings = Settings(e.int("questionSeconds", d.questionSeconds), e.int("chatMinutes", d.chatMinutes), e.bool("hideSecrets", d.hideSecrets),
            e.strings("blanked") ?: emptyList(), e.bool("stayConnected", d.stayConnected), e.bool("leaveTypedOut", d.leaveTypedOut), e.int("logDays", d.logDays),
            (e["folders"] as? List<*>)?.map { val f = it as Map<String, Any?>; Folder(f["name"] as String, f["uri"] as String, f["path"] as String) } ?: emptyList())
        val p = (m["pairing"] as? Map<String, Any?>)?.let { PairingInfo(it["origin"] as String, it["device"] as String, it["name"] as? String ?: "", it.long("paired"), it.long("keyAt")) }
        return DeviceState(TermsFile(terms, settings), p, m.long("filesWrote"))
    }
}

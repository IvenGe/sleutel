// The phone's side of the protocol (clients/protocol/PROTOCOL.md, as the Go client's internal/proto): signed requests
// over the exact bytes sent, the clock offset from the server's `now`, what each answer means (Cloudflare's sign-in page
// and challenge included) with the phone's words for it, pairing with the new key's proof and the check code of the
// phone's own key, and the wait for the page's confirm.
package io.github.ivenge.sleutel.core

import java.io.IOException
import kotlin.math.abs

/** What the server or the way to it answered, when it is no answer to use. */
enum class Why { REVOKED, CLONED, CANCELLED, EXPIRED, BUSY, CODE, PROOF, REFUSED, UNREACHABLE, NOT_SLEUTEL, ACCESS, CHALLENGE, STATUS, ADDRESS }

class ClientError(val why: Why, val status: Int = 0, val detail: String = "") : Exception(if (detail.isEmpty()) why.name else "${why.name}: $detail")

/** What the server says to the phone: the routes of a device (PROTOCOL.md), as the agent uses them. */
interface Server {
    /** Posts a job's result; the answer's cancels are handed back. */
    fun post(result: Map<String, Any?>): List<String>
    /** Says the phone asks about a job or runs it; the answer's cancels are handed back. */
    fun state(job: String, state: String, step: Int? = null): List<String>
    /** Tells the server that the phone unpairs itself. */
    fun bye()
}

object Answers {
    /** The protocol's refusal an answer is, or null for an answer to use (a JSON object with a 2xx status). */
    fun classify(a: HttpAnswer): ClientError? {
        val body = String(a.body, Charsets.UTF_8)
        if (a.header("cf-mitigated").equals("challenge", ignoreCase = true) || body.contains("challenge-platform") || body.contains("<title>Just a moment")) return ClientError(Why.CHALLENGE, a.status)
        if (a.header("location").contains("cloudflareaccess.com") || body.contains("cloudflareaccess.com")) return ClientError(Why.ACCESS, a.status)
        val m = try { Json.parse(body) as? Map<*, *> } catch (e: Json.Error) { null } ?: return ClientError(Why.NOT_SLEUTEL, a.status)
        if (a.status in 200..299) return null
        val error = m["error"] as? String ?: ""
        val why = when (error) {
            "revoked" -> Why.REVOKED; "cloned" -> Why.CLONED; "cancelled" -> Why.CANCELLED; "expired" -> Why.EXPIRED
            "busy" -> Why.BUSY; "code" -> Why.CODE; "proof" -> Why.PROOF
            else -> when (a.status) { 429 -> Why.BUSY; 401, 403 -> Why.REFUSED; else -> Why.STATUS }
        }
        return ClientError(why, a.status, error)
    }

    /** What the phone says for an answer of the protocol (DESIGN device-control §1.3, with the phone's words); host names the server. */
    fun text(e: ClientError, host: String): String = when (e.why) {
        Why.CODE -> Protocol.CODE_WORDS
        Why.UNREACHABLE -> Texts.NOT_REACHED
        Why.NOT_SLEUTEL -> Texts.NOT_SLEUTEL
        Why.ACCESS -> Texts.ACCESS
        Why.CHALLENGE -> Texts.CHALLENGE
        Why.CANCELLED -> Texts.PAIR_CANCELLED
        Why.EXPIRED -> "Pairing was not confirmed in Sleutel within 10 minutes. Make a new code there and pair again."
        Why.BUSY -> "Sleutel has had too many tries from paired devices in the last minute. Wait a minute, then try again."
        Why.PROOF -> "Sleutel could not check this phone's new key. Use the address exactly as Pair a device… shows it."
        Why.REVOKED -> Texts.UNPAIRED
        Why.CLONED -> "Two programs answer as this phone. Its key may have been copied. Unpair it, then pair it again."
        Why.REFUSED -> "Sleutel at ${Show.oneLine(host)} refused this phone's request. If this goes on, unpair it and pair it again."
        Why.ADDRESS -> Protocol.ADDRESS_WORDS
        Why.STATUS -> "Sleutel answered ${e.status}" + (if (e.detail.isNotEmpty()) " " + Show.oneLine(e.detail).take(100) else "") + "."
    }

    @Suppress("UNCHECKED_CAST")
    internal fun objectOf(a: HttpAnswer): Map<String, Any?> = Json.parse(String(a.body, Charsets.UTF_8)) as Map<String, Any?>
}

/** The signed requests of one paired phone: its server's origin, its device id and key, and a run id new at every start. */
class Client(
    val origin: String, val device: String, private val key: DeviceKey, private val http: Http, private val version: String,
    private val clock: () -> Long = System::currentTimeMillis, private val base: String = origin, val run: String = Protocol.nonce(),
) : Server {
    @Volatile private var offset = 0L

    /** The server's clock less this phone's, in ms. */
    fun offset() = offset

    /** The server's time as this phone reckons it. */
    fun serverNow() = clock() + offset

    private val agent = userAgent(version)

    private fun takeNow(now: Any?, sent: Long, back: Long) {
        val n = (now as? Number)?.toLong() ?: return
        if (n > 0) offset = n - (sent + (back - sent) / 2)
    }

    /**
     * POST /api/client/<route>, signed over the bytes sent, and its answer. A refusal that may be about the time is sent
     * once more after the phone asked the server's time, when that moved the clock by 30 seconds or more.
     */
    fun call(route: String, body: Any?): Map<String, Any?> {
        val raw = Json.write(body ?: emptyMap<String, Any?>()).toByteArray(Charsets.UTF_8)
        val path = "/api/client/$route"
        for (attempt in 0..1) {
            val sent = clock()
            val headers = LinkedHashMap(Protocol.signedHeaders(key, origin, device, "POST", path, sent + offset, Protocol.nonce(), run, raw))
            headers["user-agent"] = agent
            val a = try { http.send(HttpRequest("POST", base.trimEnd('/') + path, headers, raw)) } catch (e: IOException) { throw ClientError(Why.UNREACHABLE, detail = e.message ?: "") }
            val err = Answers.classify(a)
            if (err == null) {
                val m = Answers.objectOf(a)
                takeNow(m["now"], sent, clock())
                return m
            }
            if (err.why == Why.REFUSED && attempt == 0) {
                val before = offset
                val asked = try { serverTime(); true } catch (e: ClientError) { false }
                if (asked && abs(offset - before) >= 30_000) continue
            }
            throw err
        }
        throw ClientError(Why.REFUSED)
    }

    /** Asks the server its time (GET /api/client/version, which needs no signature) and sets the offset by it. */
    fun serverTime() {
        val now = version(http, base, version).second
        offset = now - clock()
    }

    override fun post(result: Map<String, Any?>): List<String> = cancels(call("result", result))

    override fun state(job: String, state: String, step: Int?): List<String> {
        val b = linkedMapOf<String, Any?>("job" to job, "state" to state)
        if (step != null) b["step"] = step
        return cancels(call("state", b))
    }

    override fun bye() { call("bye", emptyMap<String, Any?>()) }

    private fun cancels(m: Map<String, Any?>): List<String> = (m["cancel"] as? List<*>)?.filterIsInstance<String>() ?: emptyList()

    companion object {
        /** What the phone says it is, plain, so that Cloudflare's checks can be told what it is. */
        fun userAgent(version: String) = "sleutel-client/$version (android)"

        /** The client version a server's checkout carries (none before the first release), and its time. */
        fun version(http: Http, base: String, version: String): Pair<String, Long> {
            val a = try { http.send(HttpRequest("GET", base.trimEnd('/') + "/api/client/version", mapOf("user-agent" to userAgent(version)), null)) } catch (e: IOException) { throw ClientError(Why.UNREACHABLE, detail = e.message ?: "") }
            Answers.classify(a)?.let { throw it }
            val m = Answers.objectOf(a)
            return (m["version"] as? String ?: "") to ((m["now"] as? Number)?.toLong() ?: 0L)
        }
    }
}

/** Pairing (PROTOCOL.md, Pairing): the post with the new key's proof, and the wait for the page's confirm. */
object Pairing {
    data class Paired(val origin: String, val device: String, val check: String, val now: Long)

    /**
     * What the phone says of an address before it tries it: Android lets an app that asks for no more (this one) reach
     * only https servers, so an http address would only ever be "could not be reached". The desktop clients and the
     * tests on the JVM reach http; only the phone's screen asks this.
     */
    fun onPhone(origin: String): String? = if (origin.startsWith("http://")) Texts.HTTPS_ONLY else null

    /** Posts the pairing. The person was asked in the app's own confirmation before this; the check code shown is the one of the phone's own key. */
    fun pair(http: Http, address: String, code: String, name: String, osText: String, version: String, can: List<String>, key: DeviceKey): Paired {
        val origin = Protocol.originOf(address)
        val c = Protocol.normalCode(code)
        if (c.isEmpty()) throw ClientError(Why.CODE)
        val pub = key.publicKey
        val body = linkedMapOf<String, Any?>("code" to c, "name" to name, "os" to "android", "osText" to osText, "kind" to "phone", "client" to version, "can" to can,
            "key" to pub, "proof" to key.sign(Protocol.pairText(origin, c, pub)))
        val headers = mapOf("x-sleutel" to "1", "content-type" to "application/json", "user-agent" to Client.userAgent(version))
        val a = try { http.send(HttpRequest("POST", "$origin/api/client/pair", headers, Json.write(body).toByteArray(Charsets.UTF_8))) } catch (e: IOException) { throw ClientError(Why.UNREACHABLE, detail = e.message ?: "") }
        Answers.classify(a)?.let { throw if (it.why == Why.REFUSED) ClientError(Why.CODE, it.status) else it }
        val m = Answers.objectOf(a)
        val id = m["id"] as? String
        // A key swapped on the way shows another check code in the page; a server that names another one now did not get this key.
        val own = Protocol.checkCode(pub)
        if (id == null || !Protocol.isDeviceId(id) || m["check"] != own) throw ClientError(Why.NOT_SLEUTEL, a.status)
        return Paired(origin, id, own, (m["now"] as? Number)?.toLong() ?: 0L)
    }

    /** Polls, signed, until the page confirms (it returns), cancels (CANCELLED) or the pairing expires (EXPIRED); sleep says false when the person left. */
    fun waitConfirm(c: Client, sleep: (Long) -> Boolean) {
        while (true) {
            val m = try { c.call("poll", mapOf("acked" to emptyList<String>())) } catch (e: ClientError) {
                if ((e.why == Why.STATUS || e.why == Why.UNREACHABLE) && sleep(2000)) continue
                throw e
            }
            if (m["paired"] == true || m["pending"] != true) return
        }
    }
}

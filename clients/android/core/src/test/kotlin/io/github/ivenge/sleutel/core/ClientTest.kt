// The phone's side of the protocol against a server by script (PROTOCOL.md, Signed requests, Pairing): what a signed
// request carries and that its signature is over the very bytes sent, the clock offset from the server's `now`, what
// each answer means (Cloudflare's sign-in page and challenge included), pairing with its proof and check code, and the
// wait for the page's confirm.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class ClientTest {
    private val key = SoftKey.generate()
    private val origin = "https://sleutel.example.org"
    private val device = "pd-k3m9q2x7v1c8a4tz"

    private fun client(http: Http, clock: FakeClock = FakeClock()) = Client(origin, device, key, http, "0.1.0", clock::read)

    @Test fun aSignedRequestCarriesTheHeadersOfTheProtocolAndIsSignedOverTheBytesSent() {
        val http = FakeHttp { FakeHttp.json(200, """{"jobs":[],"cancel":[],"now":1766650000500}""") }
        val clock = FakeClock()
        val c = client(http, clock)
        c.call("poll", linkedMapOf("report" to mapOf("paused" to false, "shell" to "bash"), "acked" to listOf("j-1"), "text" to "café \"quoted\"\n<b>"))
        val r = http.seen.single()
        assertEquals("POST", r.method)
        assertEquals("https://sleutel.example.org/api/client/poll", r.url)
        val h = r.headers
        assertEquals("1", h["x-sleutel"]); assertEquals("application/json", h["content-type"])
        assertEquals("sleutel-client/0.1.0 (android)", h["user-agent"])
        assertEquals(device, h["x-sleutel-device"]); assertEquals(c.run, h["x-sleutel-run"])
        assertTrue(Regex("[0-9a-f]{32}").matches(h["x-sleutel-nonce"]!!)); assertTrue(Regex("[0-9a-f]{32}").matches(c.run))
        assertEquals(clock.now.toString(), h["x-sleutel-time"])
        val text = Protocol.requestText(origin, device, "POST", "/api/client/poll", clock.now, h["x-sleutel-nonce"]!!, c.run, Protocol.bodySha(r.body!!))
        assertTrue("the server verifies it over the body's own bytes", Keys.verify(key.publicKey, text, h["x-sleutel-sig"]!!))
        assertEquals("""{"report":{"paused":false,"shell":"bash"},"acked":["j-1"],"text":"café \"quoted\"\n<b>"}""", r.bodyText())
        assertEquals("the offset is the server's time less this phone's at the middle of the request", 500L, c.offset())
        assertEquals(clock.now + 500, c.serverNow())
        c.call("poll", emptyMap<String, Any?>())
        assertFalse("a nonce is new for every request", http.seen[0].headers["x-sleutel-nonce"] == http.seen[1].headers["x-sleutel-nonce"])
        assertEquals("the next request carries the server's time", (clock.now + 500).toString(), http.seen[1].headers["x-sleutel-time"])
    }

    @Test fun whatEachAnswerMeans() {
        fun why(status: Int, body: String, headers: Map<String, String> = emptyMap()) = Answers.classify(FakeHttp.json(status, body, headers))?.why
        assertNull(why(200, "{}"))
        assertEquals(Why.REVOKED, why(401, """{"error":"revoked"}"""))
        assertEquals(Why.CLONED, why(401, """{"error":"cloned"}"""))
        assertEquals(Why.CANCELLED, why(401, """{"error":"cancelled"}"""))
        assertEquals(Why.EXPIRED, why(401, """{"error":"expired"}"""))
        assertEquals(Why.BUSY, why(429, """{"error":"busy"}""")); assertEquals(Why.BUSY, why(429, "{}"))
        assertEquals(Why.CODE, why(401, """{"error":"code"}""")); assertEquals(Why.PROOF, why(401, """{"error":"proof"}"""))
        assertEquals(Why.REFUSED, why(401, "{}")); assertEquals(Why.REFUSED, why(403, "{}"))
        assertEquals(Why.STATUS, why(502, """{"error":"bad gateway"}"""))
        assertEquals("a page that is not JSON is not Sleutel", Why.NOT_SLEUTEL, why(200, "<html>hello</html>"))
        assertEquals("JSON that is no object is not Sleutel either", Why.NOT_SLEUTEL, why(200, "[]"))
        assertEquals(Why.CHALLENGE, why(403, "<html>", mapOf("CF-Mitigated" to "challenge")))
        assertEquals(Why.CHALLENGE, why(403, "<html><title>Just a moment...</title>"))
        assertEquals(Why.CHALLENGE, why(200, "<script src=/cdn-cgi/challenge-platform/x>"))
        assertEquals(Why.ACCESS, why(302, "", mapOf("Location" to "https://team.cloudflareaccess.com/cdn-cgi/access/login")))
        assertEquals(Why.ACCESS, why(200, "<a href=https://team.cloudflareaccess.com/>"))
    }

    @Test fun eachRefusalHasThePhonesWords() {
        val host = "sleutel.example.org"
        assertEquals("This pairing code has expired or was already used. Make a new one in Sleutel.", Answers.text(ClientError(Why.CODE), host))
        assertEquals("Sleutel could not be reached at this address. Check it, and that this phone is online.", Answers.text(ClientError(Why.UNREACHABLE), host))
        assertEquals("This address answered, but not as Sleutel. Check the address.", Answers.text(ClientError(Why.NOT_SLEUTEL), host))
        assertEquals(Texts.ACCESS, Answers.text(ClientError(Why.ACCESS), host))
        assertEquals(Texts.CHALLENGE, Answers.text(ClientError(Why.CHALLENGE), host))
        assertEquals("Pairing was cancelled in Sleutel.", Answers.text(ClientError(Why.CANCELLED), host))
        assertEquals("Pairing was not confirmed in Sleutel within 10 minutes. Make a new code there and pair again.", Answers.text(ClientError(Why.EXPIRED), host))
        assertEquals("This phone was unpaired from Sleutel. Pair it again to use it.", Answers.text(ClientError(Why.REVOKED), host))
        assertEquals("Sleutel at sleutel.example.org refused this phone's request. If this goes on, unpair it and pair it again.", Answers.text(ClientError(Why.REFUSED), host))
        for (w in Why.entries) {
            val t = Answers.text(ClientError(w, 502, "bad gateway"), host)
            assertFalse(t, t.contains("!") || t.contains("computer"))
        }
    }

    @Test fun aRequestRefusedForItsTimeIsSentOnceMoreAfterTheClientAskedTheServersTime() {
        val clock = FakeClock()
        var polls = 0
        val http = FakeHttp { r ->
            when {
                r.method == "GET" -> FakeHttp.json(200, """{"version":"none","now":${clock.now + 600_000}}""")
                polls++ == 0 -> FakeHttp.json(401, "{}")
                else -> FakeHttp.json(200, """{"ok":true}""")
            }
        }
        val c = client(http, clock)
        assertEquals(true, c.call("result", mapOf("job" to "j-1"))["ok"])
        assertEquals(listOf("POST", "GET", "POST"), http.seen.map { it.method })
        assertEquals("https://sleutel.example.org/api/client/version", http.seen[1].url)
        assertEquals("the second try carries the server's time", (clock.now + 600_000).toString(), http.seen[2].headers["x-sleutel-time"])
        val refused = FakeHttp { r -> if (r.method == "GET") FakeHttp.json(200, """{"version":"none","now":${clock.now}}""") else FakeHttp.json(401, "{}") }
        assertEquals("a refusal that is not about the time stays one", Why.REFUSED, assertThrows(ClientError::class.java) { client(refused, clock).call("poll", emptyMap<String, Any?>()) }.why)
        assertEquals(listOf("POST", "GET"), refused.seen.map { it.method })
    }

    @Test fun aServerThatCannotBeReachedIsSaidSo() {
        val c = client(FakeHttp { throw IOException("connect timed out") })
        assertEquals(Why.UNREACHABLE, assertThrows(ClientError::class.java) { c.call("poll", emptyMap<String, Any?>()) }.why)
    }

    @Test fun theRoutesOfADevice() {
        val http = FakeHttp { r -> FakeHttp.json(200, if (r.route() == "bye") """{"ok":true}""" else """{"ok":true,"cancel":["j-2"],"now":1}""") }
        val c = client(http)
        assertEquals(listOf("j-2"), c.post(mapOf("job" to "j-1", "status" to "done")))
        assertEquals(listOf("j-2"), c.state("j-1", "running", 3))
        c.state("j-1", "asking")
        c.bye()
        assertEquals(listOf("result", "state", "state", "bye"), http.seen.map { it.route() })
        assertEquals(mapOf("job" to "j-1", "state" to "running", "step" to 3L), http.seen[1].bodyJson())
        assertEquals("asking names no step", mapOf("job" to "j-1", "state" to "asking"), http.seen[2].bodyJson())
        assertEquals(emptyMap<String, Any?>(), http.seen[3].bodyJson())
    }

    @Test fun pairingSendsThePhonesKeyWithItsProofAndShowsTheCheckCodeOfItsOwnKey() {
        val check = Protocol.checkCode(key.publicKey)
        val http = FakeHttp { FakeHttp.json(200, """{"id":"pd-k3m9q2x7v1c8a4tz","check":"$check","now":1766650000000}""") }
        val p = Pairing.pair(http, "Sleutel.Example.org/", "k7q4 m2xd", "Phone", "Android 16", "0.1.0", listOf("commands"), key)
        assertEquals(Pairing.Paired(origin, device, check, 1766650000000L), p)
        val r = http.seen.single()
        assertEquals("https://sleutel.example.org/api/client/pair", r.url)
        assertEquals("1", r.headers["x-sleutel"]); assertNull("pairing is not signed", r.headers["x-sleutel-sig"])
        val b = r.bodyJson()
        assertEquals("K7Q4M2XD", b["code"]); assertEquals("Phone", b["name"]); assertEquals("android", b["os"]); assertEquals("Android 16", b["osText"])
        assertEquals("phone", b["kind"]); assertEquals("0.1.0", b["client"]); assertEquals(listOf("commands"), b["can"]); assertEquals(key.publicKey, b["key"])
        assertTrue("the proof is the new key's signature of the pairing text", Keys.verify(key.publicKey, Protocol.pairText(origin, "K7Q4M2XD", key.publicKey), b["proof"] as String))
    }

    @Test fun whatPairingRefuses() {
        fun pairWith(status: Int, body: String) = assertThrows(ClientError::class.java) {
            Pairing.pair(FakeHttp { FakeHttp.json(status, body) }, origin, "K7Q4-M2XD", "Phone", "Android 16", "0.1.0", listOf("commands"), key)
        }.why
        assertEquals(Why.CODE, pairWith(401, """{"error":"code"}"""))
        assertEquals("a plain 401 is a code that did not work", Why.CODE, pairWith(401, "{}"))
        assertEquals(Why.BUSY, pairWith(429, """{"error":"busy"}"""))
        assertEquals("a server that names another check code did not get this key", Why.NOT_SLEUTEL, pairWith(200, """{"id":"pd-k3m9q2x7v1c8a4tz","check":"000000"}"""))
        assertEquals("a device id of another shape is not Sleutel's", Why.NOT_SLEUTEL, pairWith(200, """{"id":"pd-../../x","check":"${Protocol.checkCode(key.publicKey)}"}"""))
        val none = FakeHttp { FakeHttp.json(200, "{}") }
        assertEquals("a code that is none is refused before anything is sent", Why.CODE,
            assertThrows(ClientError::class.java) { Pairing.pair(none, origin, "hello", "Phone", "Android 16", "0.1.0", listOf("commands"), key) }.why)
        assertEquals(0, none.seen.size)
        assertThrows(Protocol.AddressError::class.java) { Pairing.pair(none, "ftp://x", "K7Q4M2XD", "Phone", "Android 16", "0.1.0", listOf("commands"), key) }
    }

    @Test fun thePhoneWaitsForThePagesConfirm() {
        val answers = ArrayDeque(listOf<() -> HttpAnswer>(
            { FakeHttp.json(200, """{"pending":true,"now":1}""") },
            { throw IOException("reset") },
            { FakeHttp.json(502, "{}") },
            { FakeHttp.json(200, """{"paired":true,"jobs":[],"cancel":[],"now":2}""") },
        ))
        val http = FakeHttp { answers.removeFirst()() }
        val slept = ArrayList<Long>()
        Pairing.waitConfirm(client(http)) { slept += it; true }
        assertEquals(4, http.seen.size)
        assertTrue(http.seen.all { it.route() == "poll" && it.bodyJson() == mapOf("acked" to emptyList<String>()) })
        assertEquals("a server that cannot be reached is asked again after 2 seconds", listOf(2000L, 2000L), slept)
        val cancelled = FakeHttp { FakeHttp.json(401, """{"error":"cancelled"}""") }
        assertEquals(Why.CANCELLED, assertThrows(ClientError::class.java) { Pairing.waitConfirm(client(cancelled)) { true } }.why)
        val stopped = FakeHttp { throw IOException("down") }
        assertEquals("the wait ends when the person leaves it", Why.UNREACHABLE, assertThrows(ClientError::class.java) { Pairing.waitConfirm(client(stopped)) { false } }.why)
    }

    @Test fun aSleutelAtAnHttpAddressIsSaidBeforeThePhoneTriesIt() {
        // Android lets an app that asks for no more reach only https servers: the phone says so instead of "could not be reached".
        assertEquals(Texts.HTTPS_ONLY, Pairing.onPhone("http://sleutel.example.org"))
        assertEquals(Texts.HTTPS_ONLY, Pairing.onPhone("http://sleutel.example.org:8787"))
        assertEquals(null, Pairing.onPhone("https://sleutel.example.org"))
        assertEquals(null, Pairing.onPhone("https://sleutel.example.org:8443"))
    }
}

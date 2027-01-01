// The texts a device signs, exactly as vectors/canonical.json writes them, signed with ECDSA P-256 over SHA-256 in DER
// (base64url without padding), and checked against the signatures Node made; pairing codes as typed; check codes.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class CanonicalTest {
    @Test fun theSignedTextsOfTheVectorsAndTheSignaturesNodeMade() {
        val requests = Vectors.cases("canonical.json", "request")
        assertTrue(requests.size >= 3)
        for (c in requests) {
            assertEquals(c.str("name"), c.str("bodySha256"), Protocol.bodySha(c.str("body").toByteArray(Charsets.UTF_8)))
            val text = Protocol.requestText(c.str("origin"), c.str("device"), c.str("method"), c.str("path"), c.long("time"), c.str("nonce"), c.str("run"), c.str("bodySha256"))
            assertEquals(c.str("name"), c.str("text"), text)
            assertTrue(c.str("name"), Keys.verify(c.str("key"), c.str("text"), c.str("sig")))
            assertFalse(c.str("name"), Keys.verify(c.str("key"), c.str("text") + "x", c.str("sig")))
        }
        assertEquals("a method is written in upper case", requests[0].str("text"),
            Protocol.requestText(requests[0].str("origin"), requests[0].str("device"), "post", requests[0].str("path"), requests[0].long("time"), requests[0].str("nonce"), requests[0].str("run"), requests[0].str("bodySha256")))
        for (c in Vectors.cases("canonical.json", "pair")) {
            assertEquals(c.str("name"), c.str("text"), Protocol.pairText(c.str("origin"), c.str("code"), c.str("key")))
            assertTrue(c.str("name"), Keys.verify(c.str("key"), c.str("text"), c.str("sig")))
        }
        for (c in Vectors.cases("canonical.json", "rotate")) {
            assertEquals(c.str("name"), c.str("text"), Protocol.rotateText(c.str("origin"), c.str("device"), c.str("key")))
            assertTrue(c.str("name"), Keys.verify(c.str("key"), c.str("text"), c.str("sig")))
        }
    }

    @Test fun checkCodesAndPairingCodesAsTyped() {
        for (c in Vectors.cases("canonical.json", "check")) assertEquals(c.str("key"), c.str("check"), Protocol.checkCode(c.str("key")))
        for (c in Vectors.cases("canonical.json", "code")) {
            assertEquals(c.str("typed"), c.str("code"), Protocol.normalCode(c.str("typed")))
            if (c.str("code") != "") assertEquals(c.str("code"), c.str("shown"), Protocol.shownCode(c.str("code")))
        }
        assertEquals("482 913", Protocol.showCheck("482913"))
    }

    @Test fun aKeyOfThisClientSignsAsTheServerReads() {
        val k = SoftKey.generate()
        val der = Base64.getDecoder().decode(k.publicKey)
        assertEquals("standard base64 with padding, the one way it is written", k.publicKey, Base64.getEncoder().encodeToString(der))
        assertTrue("the SPKI of a P-256 key", k.publicKey.startsWith("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE"))
        val sig = k.sign("SLEUTEL-CLIENT-2\nabc")
        assertFalse("base64url without padding: $sig", sig.any { it == '+' || it == '/' || it == '=' })
        assertTrue(Keys.verify(k.publicKey, "SLEUTEL-CLIENT-2\nabc", sig))
        assertFalse(Keys.verify(k.publicKey, "SLEUTEL-CLIENT-2\nabd", sig))
        assertFalse("another key's signature", Keys.verify(SoftKey.generate().publicKey, "SLEUTEL-CLIENT-2\nabc", sig))
        assertFalse("no signature at all", Keys.verify(k.publicKey, "x", "not base64url!"))
    }

    @Test fun aSignedRequestCarriesTheHeadersOfTheProtocol() {
        val k = SoftKey.generate()
        val body = """{"report":{},"acked":[]}""".toByteArray(Charsets.UTF_8)
        val h = Protocol.signedHeaders(k, "https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "POST", "/api/client/poll", 1766650000000L, "00112233445566778899aabbccddeeff", "ffeeddccbbaa99887766554433221100", body)
        assertEquals(listOf("x-sleutel", "content-type", "x-sleutel-device", "x-sleutel-time", "x-sleutel-nonce", "x-sleutel-run", "x-sleutel-sig"), h.keys.toList())
        assertEquals("1", h["x-sleutel"]); assertEquals("application/json", h["content-type"]); assertEquals("1766650000000", h["x-sleutel-time"])
        val text = Protocol.requestText("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "POST", "/api/client/poll", 1766650000000L, "00112233445566778899aabbccddeeff", "ffeeddccbbaa99887766554433221100", Protocol.bodySha(body))
        assertTrue(Keys.verify(k.publicKey, text, h.getValue("x-sleutel-sig")))
        val nonce = Protocol.nonce()
        assertTrue("16 random bytes in lower-case hex: $nonce", Regex("^[0-9a-f]{32}$").matches(nonce))
        assertFalse(nonce == Protocol.nonce())
    }

    @Test fun originsAndPairingLinks() {
        for ((input, want) in mapOf(
            "https://Sleutel.Example.org/" to "https://sleutel.example.org", "https://sleutel.example.org:443" to "https://sleutel.example.org",
            "http://127.0.0.1:8787" to "http://127.0.0.1:8787", "http://127.0.0.1:80/" to "http://127.0.0.1",
            "sleutel.example.org" to "https://sleutel.example.org", " https://sleutel.example.org/x?y " to "https://sleutel.example.org",
        )) assertEquals(input, want, Protocol.originOf(input))
        for (bad in listOf("", "ftp://x", "https://", "https://user:pw@host", "javascript:alert(1)", "https://host:99999")) {
            assertThrows(bad, Protocol.AddressError::class.java) { Protocol.originOf(bad) }
        }
        assertEquals(Pair("https://sleutel.example.org", "K7Q4M2XD"), Protocol.parseLink("https://sleutel.example.org/#pair=k7q4-m2xd"))
        assertThrows(Protocol.AddressError::class.java) { Protocol.parseLink("https://sleutel.example.org/") }
        assertEquals("sleutel.example.org", Protocol.hostOf("https://sleutel.example.org"))
        assertEquals("127.0.0.1:8787", Protocol.hostOf("http://127.0.0.1:8787"))
    }

    @Test fun idsOfJobsAndDevicesAreReadStrictly() {
        assertTrue(Protocol.isJobId("j-3f9k2m8qa1b2"))
        for (bad in listOf("j-3f9k2m8q", "j-3f9k2m8qa1b2x", "j-3F9K2M8QA1B2", "j-3f9k2m8qa1bi", "j-3f9k2m8qa1b;", "../j-3f9k2m8qa1", "")) assertFalse(bad, Protocol.isJobId(bad))
        assertTrue(Protocol.isDeviceId("pd-k3m9q2x7v1c8a4tz"))
        assertFalse(Protocol.isDeviceId("pd-k3m9q2x7v1c8a4t"))
    }
}

// The phone's update notice against clients/protocol/vectors/update.json, the cases the desktop client's Go tests read
// too (DESIGN device-control §6.6, P12, decision 3): which version is newer, when a check is due, what the notice names
// for a server's word and GitHub's list, and its words. Then what the app keeps between its starts (the last check, Not
// now, the notice), that a check sends nothing of the phone's, and that the release key is the desktop clients' own.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class UpdateTest {
    private val base = "https://sleutel.example.org"
    private val vectors = Vectors.read("update.json")
    private val words = vectors.map("words")

    @Suppress("UNCHECKED_CAST")
    private fun cases(key: String) = vectors[key] as List<Map<String, Any?>>

    @Test fun everyNewerCaseOfTheVectors() {
        val all = cases("newer")
        assertTrue(all.size >= 20)
        for (c in all) assertEquals("newer(${c["a"]}, ${c["b"]})", c.bool("newer"), Update.newer(c.str("a"), c.str("b")))
    }

    @Test fun everyDueCaseOfTheVectors() {
        for (c in cases("due")) assertEquals(c.str("name"), c.bool("due"), Update.due((c["last"] as Number?)?.toLong(), c.long("now")))
    }

    /** Each notice case against a server and a GitHub list by script: no server answers 500, no list answers what is no JSON. */
    @Test fun everyNoticeCaseOfTheVectors() {
        val all = cases("notice")
        assertTrue(all.size >= 10)
        for (c in all) {
            val http = FakeHttp { r ->
                when (r.url) {
                    "$base/api/client/version" -> c["server"]?.let { FakeHttp.json(200, Json.write(mapOf("version" to it, "now" to 1766650000000L))) } ?: FakeHttp.json(500, "")
                    Update.RELEASES -> (c["releases"] as List<*>?)?.let { FakeHttp.json(200, Json.write((it as List<Map<String, Any?>>).map { r -> mapOf("tag_name" to r["tag"], "draft" to r["draft"], "prerelease" to r["prerelease"]) })) } ?: FakeHttp.json(200, "not json")
                    else -> FakeHttp.json(404, "{}")
                }
            }
            val got = UpdateCheck(http, c.str("current")).newest(base, c["dismissed"] as String?)
            assertEquals(c.str("name"), c["notice"], got)
            if (got != null) assertEquals(c.str("name"), words.str("notice").replace("{version}", got), Update.text(got))
        }
    }

    @Test fun theWordsAreTheVectors() {
        assertEquals(words.str("notice").replace("{version}", "0.5.0"), Update.text("0.5.0"))
        assertEquals("Sleutel client 0.5.0 is available.", Update.text("0.5.0"))
        assertEquals(words.str("open"), Update.OPEN)
        assertEquals(words.str("notNow"), Update.NOT_NOW)
        assertEquals("Updates", Texts.CHANNEL_UPDATES)
        assertTrue("every word is in the list the texts test reads", Texts.all().containsAll(listOf(Update.text("0.5.0"), Update.OPEN, Update.NOT_NOW, Texts.CHANNEL_UPDATES)))
    }

    /** The release page of a version is the tag client-v<version> of the project's repository, as the desktop client and the page link it. */
    @Test fun theReleasePageIsTheTagOfThatVersion() {
        assertEquals("https://github.com/ivenge/sleutel/releases/tag/client-v0.5.0", Update.page("0.5.0"))
        assertEquals("https://api.github.com/repos/ivenge/sleutel/releases?per_page=30", Update.RELEASES)
    }

    /** A check asks two addresses and sends nothing of the phone's: no key, no signature, no device id, no terms, no body. */
    @Test fun aCheckSendsNothingOfThePhone() {
        val http = FakeHttp { r -> if (r.url == Update.RELEASES) FakeHttp.json(200, """[{"tag_name":"client-v0.5.0","draft":false,"prerelease":false}]""") else FakeHttp.json(200, """{"version":"0.4.0","now":1}""") }
        assertEquals("0.5.0", UpdateCheck(http, "0.4.0").newest(base, null))
        assertEquals(listOf("$base/api/client/version", Update.RELEASES), http.seen.map { it.url })
        for (r in http.seen) {
            assertEquals("GET", r.method)
            assertNull(r.body)
            assertEquals("sleutel-client/0.4.0 (android)", r.headers["user-agent"])
            assertEquals(emptyList<String>(), r.headers.keys.filter { it !in setOf("user-agent", "accept") })
        }
        assertEquals("application/vnd.github+json", http.seen[1].headers["accept"])
        // With no server (the phone is not paired), GitHub's list alone is asked.
        val alone = FakeHttp { FakeHttp.json(200, "[]") }
        assertNull(UpdateCheck(alone, "0.4.0").newest(null, null))
        assertEquals(listOf(Update.RELEASES), alone.seen.map { it.url })
    }

    @Test fun aListThatIsNoListOrTooLargeOrNotOkCountsAsNone() {
        val ok = """[{"tag_name":"client-v0.5.0","draft":false,"prerelease":false}]"""
        assertEquals(1, Update.releasesOf(FakeHttp.json(200, ok))!!.size)
        assertNull("not OK", Update.releasesOf(FakeHttp.json(404, ok)))
        assertNull("an object", Update.releasesOf(FakeHttp.json(200, """{"tag_name":"client-v0.5.0"}""")))
        assertNull("no JSON", Update.releasesOf(FakeHttp.json(200, "<html>")))
        assertNull("over 4 MB", Update.releasesOf(HttpAnswer(200, emptyMap(), ("[" + " ".repeat(Update.MAX_LIST) + "]").toByteArray())))
        val mixed = """[1, "x", null, {"draft":false}, {"tag_name":"client-v0.5.0","draft":false,"prerelease":false}]"""
        assertEquals("what is no release is left out", listOf("client-v0.5.0"), Update.releasesOf(FakeHttp.json(200, mixed))!!.map { it.tag })
        // A server that cannot be reached, or a list that cannot be read, is no notice and no error.
        val down = FakeHttp { throw IOException("no network") }
        assertNull(UpdateCheck(down, "0.4.0").newest(base, null))
    }

    private class Kept : UpdateKept {
        override var last: Long? = null
        override var dismissed: String? = null
        override var notice: String? = null
    }

    /**
     * What the app keeps between its starts: a check at most once a day (the Go rule, the clock set back included), the
     * notice the last check found, shown while it is newer than this app and not put off with Not now, and Not now for
     * that version only.
     */
    @Test fun theNoticeIsCheckedOnceADayKeptAcrossStartsAndNotNowHidesThatVersionOnly() {
        val clock = FakeClock(1_798_761_600_000L)
        val kept = Kept()
        var newest: String? = "0.5.0"
        val asked = mutableListOf<String?>()
        fun updates(current: String = "0.4.0") = Updates(kept, current, clock::read) { d -> asked += d; newest.takeIf { it != d } }
        val u = updates()
        assertNull("nothing is shown before a check", u.shown())
        assertEquals("the first check is due at once", "0.5.0", u.daily())
        assertEquals("0.5.0", u.shown())
        clock.now += 23 * 3_600_000L
        assertNull("not again within a day", u.daily())
        assertEquals(1, asked.size)
        assertEquals("the app started anew shows the notice it kept", "0.5.0", updates().shown())
        u.notNow("0.5.0")
        assertNull("Not now hides it", u.shown())
        assertNull(updates().shown())
        clock.now += 3_600_000L
        assertNull("a day later the check runs, and says nothing of the version put off", u.daily())
        assertEquals(listOf(null, "0.5.0"), asked)
        assertNull(u.shown())
        newest = "0.5.1"
        clock.now += Update.DAY_MS
        assertEquals("a newer version than the one put off is shown", "0.5.1", u.daily())
        assertEquals("0.5.1", u.shown())
        newest = null
        clock.now += Update.DAY_MS
        assertNull("a check that finds nothing (no network) keeps the last notice", u.daily())
        assertEquals("0.5.1", u.shown())
        assertNull("once the app is that version, the notice is gone", updates("0.5.1").shown())
        assertNull(updates("0.6.0").shown())
        val checks = asked.size
        clock.now -= 3_600_000L
        assertNull("the clock set back is no day gone by", u.daily())
        assertEquals(checks, asked.size)
    }

    /** The Terms screen reads the notice on Android's main thread: it never waits while a check waits for the network. */
    @Test fun theScreenNeverWaitsForACheck() {
        val kept = Kept().apply { notice = "0.5.0" }
        val inCheck = CountDownLatch(1)
        val network = CountDownLatch(1)
        val u = Updates(kept, "0.4.0", { 1_798_761_600_000L }) { inCheck.countDown(); network.await(); "0.5.1" }
        val checking = Thread { u.daily() }.apply { start() }
        assertTrue(inCheck.await(5, TimeUnit.SECONDS))
        var seen: String? = null
        val screen = Thread { seen = u.shown(); u.notNow("0.5.0") }.apply { start() }
        screen.join(2000)
        val waited = screen.isAlive
        network.countDown()
        checking.join(5000); screen.join(5000)
        assertFalse("shown() and Not now waited for the network", waited)
        assertEquals("0.5.0", seen)
        assertEquals("the check's notice once it is back", "0.5.1", u.shown())
    }

    /** The app checks nothing with the release key (Android checks the APK's own signing key), but it holds the desktop clients' very key: one string, in one place. */
    @Test fun theReleaseKeyIsTheOneOfTheDesktopClients() {
        val go = File(Vectors.protocol, "../desktop/internal/proto/releasekey.go").readLines()
        val line = go.filter { it.startsWith("const ReleaseKey = ") }
        assertEquals("releasekey.go holds one line const ReleaseKey = \"…\"", 1, line.size)
        val key = Regex("^const ReleaseKey = \"([A-Za-z0-9+/=]*)\"$").matchEntire(line[0])?.groupValues?.get(1)
        assertEquals(key, ReleaseKey.KEY)
        if (ReleaseKey.KEY.isNotEmpty()) assertEquals("the base64 of a 32-byte Ed25519 public key", 32, Base64.getDecoder().decode(ReleaseKey.KEY).size)
        assertFalse("never a private half", go.any { it.contains("PRIVATE") || it.contains("SLEUTEL RELEASE KEY") })
    }
}

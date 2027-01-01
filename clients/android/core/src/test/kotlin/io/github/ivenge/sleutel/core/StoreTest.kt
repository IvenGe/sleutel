// The terms kept on the phone (DESIGN device-control §2.8): in the app's private storage under an HMAC-SHA256 whose key
// is the Keystore's, so that a change the app did not make turns everything off and pauses, with the pairing kept so
// that the phone can still be unpaired; a new phone starts with the defaults; `cloned` is never kept; and the mark of a
// running command, by which a phone that ended during one starts paused.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.File

class StoreTest {
    private val pairing = PairingInfo("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "Phone", 1_766_650_000_000L, 1_766_650_000_000L)
    private val now = 1_766_650_000_000L
    private val terms = TermsFile(
        Terms(commands = Grant(Scope.ALLOW, set = now, until = now + 3_600_000, prefixes = listOf("git status")), screen = Grant(Scope.ASK), input = Grant(Scope.ALLOW, set = now, until = now + 60_000, apps = listOf("org.example.notes")), cloned = true),
        Settings(questionSeconds = 90, chatMinutes = 60, hideSecrets = false, blanked = listOf("org.example.bank"), stayConnected = false, leaveTypedOut = true, logDays = 7),
    )

    @Test fun theTermsComeBackAsTheyWereKeptButNeverCloned() {
        val dir = tempDir()
        val s = TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer())
        assertEquals("a first start has the defaults and says nothing", DeviceState(TermsFile.defaults(), null) to null, s.load())
        s.save(DeviceState(terms, pairing))
        val (st, said) = s.load()
        assertNull(said)
        assertEquals(DeviceState(terms.copy(terms = terms.terms.copy(cloned = false)), pairing), st)
    }

    @Test fun aChangeTheAppDidNotMakeTurnsEverythingOffAndPausesButKeepsThePairing() {
        val dir = tempDir()
        val file = File(dir, "terms.json")
        val s = TermsStore(file, File(dir, "running"), SoftSealer())
        s.save(DeviceState(TermsFile.defaults(), pairing))
        file.writeText(file.readText().replace("\\\"off\\\"", "\\\"allow\\\""))
        assertEquals(DeviceState(TermsFile.defaults().off(), pairing) to Texts.CHANGED_BY_OTHER, s.load())
        file.writeText("not json")
        assertEquals("unreadable: off, and no pairing to keep", DeviceState(TermsFile.defaults().off(), null) to Texts.CHANGED_BY_OTHER, s.load())
        file.delete()
        assertEquals("gone after the app kept one", DeviceState(TermsFile.defaults().off(), null) to Texts.CHANGED_BY_OTHER, s.load())
        s.save(DeviceState(TermsFile.defaults(), pairing))
        val other = TermsStore(file, File(dir, "running"), SoftSealer(ByteArray(32) { 7 }).apply { present = true })
        assertEquals("a MAC of another key does not hold", Texts.CHANGED_BY_OTHER, other.load().second)
        val noKey = TermsStore(file, File(dir, "running"), SoftSealer())
        assertEquals("a file with no key to check it by does not hold", Texts.CHANGED_BY_OTHER, noKey.load().second)
    }

    @Test fun theMarkOfARunningCommand() {
        val dir = tempDir()
        val s = TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer())
        assertNull(s.marked())
        s.mark("j-3f9k2m8qa1b2")
        assertEquals("j-3f9k2m8qa1b2", s.marked())
        s.unmark()
        assertNull(s.marked())
    }
}

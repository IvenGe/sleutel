// Which changes of the terms widen what Sleutel may do on the phone (DESIGN device-control §1.9, §2.8), as the Go
// client's internal/terms widen.go: only those need the app's own confirmation; the log line of each change with where
// it was made; the confirmation's words; what the Terms screen refuses; and that nothing widens while Sleutel works here.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

class TermsChangeTest {
    private val now = 1_766_650_000_000L // Thu 25 Dec 2025 08:06 UTC
    private val hour = 3_600_000L
    private val base = TermsFile(Terms(commands = Grant(Scope.ASK)), Settings())
    private fun with(t: Terms = base.terms, s: Settings = base.settings) = TermsFile(t, s)
    private fun widens(to: TermsFile, from: TermsFile = base) = TermsChange.widens(from, to, now)

    @Test fun whatNarrowsAndWhatWidens() {
        assertFalse(widens(with(Terms(commands = Grant(Scope.OFF)))))
        assertTrue(widens(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour)))))
        assertTrue(widens(with(Terms(commands = Grant(Scope.ASK), screen = Grant(Scope.ASK)))))
        val allow = with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + 2 * hour)))
        assertFalse("an earlier end narrows", widens(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour))), allow))
        assertTrue("a later end widens", widens(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + 3 * hour))), allow))
        assertTrue("a grant set anew widens", widens(with(Terms(commands = Grant(Scope.ALLOW, set = now + 1, until = now + 2 * hour))), allow))
        val pre = with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour, prefixes = listOf("git status", "ls"))))
        assertFalse("fewer prefixes narrow", widens(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour, prefixes = listOf("ls")))), pre))
        assertTrue("no prefixes (any command) widens", widens(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour))), pre))
        assertFalse("a pause narrows", widens(with(base.terms.copy(paused = true))))
        assertTrue("a resume widens", widens(base, with(base.terms.copy(paused = true))))
        assertTrue(widens(with(s = Settings(questionSeconds = 120)))); assertFalse(widens(with(s = Settings(questionSeconds = 30))))
        assertTrue(widens(with(s = Settings(chatMinutes = 60)))); assertFalse(widens(with(s = Settings(chatMinutes = 5))))
        assertTrue("hiding keys turned off widens", widens(with(s = Settings(hideSecrets = false))))
        assertFalse(widens(with(s = Settings(blanked = listOf("org.example.bank")))))
        assertTrue("a blanked app taken off widens", widens(base, with(s = Settings(blanked = listOf("org.example.bank")))))
        assertTrue(widens(with(s = Settings(stayConnected = true)), with(s = Settings(stayConnected = false))))
        assertFalse(widens(with(s = Settings(stayConnected = false))))
        assertTrue("leaving typed text out either way is asked", widens(with(s = Settings(leaveTypedOut = true))))
        assertTrue("a shorter log widens: less of the record is kept", widens(with(s = Settings(logDays = 7))))
        assertFalse("a longer log narrows", widens(with(s = Settings(logDays = 60))))
    }

    @Test fun eachChangeAsTheLogWritesItWithWhereItWasMade() {
        TermsChange.zone = ZoneOffset.UTC
        val to = with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour), paused = true), Settings(chatMinutes = 60))
        assertEquals(listOf(
            "Run commands: Ask every time → Allow without asking until Thu 09:06 (in this app)",
            "Paused (in this app)",
            "“Allow this chat” lasts: 15 minutes → 60 minutes (in this app)",
        ), TermsChange.changes(base, to, now).map { it.line(Source.APP) })
        assertEquals("Paused (in the notification)", TermsChange.changes(base, with(base.terms.copy(paused = true)), now).single().line(Source.NOTIFICATION))
        assertEquals("Resumed (in this app)", TermsChange.changes(with(base.terms.copy(paused = true)), base, now).single().line(Source.APP))
        assertEquals(emptyList<TermsChange.Change>(), TermsChange.changes(base, base, now))
        assertEquals("Thu 09:06", TermsChange.whenText(now + hour, now))
        assertEquals("Thu 1 Jan 09:06", TermsChange.whenText(now + 7 * 24 * hour + hour, now))
    }

    @Test fun theConfirmationSaysWhatWouldWidenInThePhonesWords() {
        TermsChange.zone = ZoneOffset.UTC
        assertEquals(listOf("Allow Sleutel to run any command without asking, until Thu 09:06?",
            "Any command means anything: Sleutel could also change these terms. Anyone who can use your Sleutel account can then run them here while you are away."),
            TermsChange.confirmation(base, with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour))), now))
        assertEquals(listOf("Let Sleutel ask you here before it may tap and type?", "Let Sleutel ask you here before it may see the screen?"),
            TermsChange.confirmation(base, with(Terms(commands = Grant(Scope.ASK), screen = Grant(Scope.ASK), input = Grant(Scope.ASK))), now))
        assertEquals(listOf("When nobody answers a question, the answer is No after: 60 seconds → 120 seconds?"), TermsChange.confirmation(base, with(s = Settings(questionSeconds = 120)), now))
        assertEquals(listOf("Resume Sleutel on this phone?"), TermsChange.confirmation(with(base.terms.copy(paused = true)), base, now))
        for (l in TermsChange.confirmation(base, with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour), screen = Grant(Scope.ASK), input = Grant(Scope.ASK)), Settings(hideSecrets = false)), now)) {
            assertFalse(l, l.contains("!") || l.contains("computer") || l.contains("mouse"))
        }
    }

    @Test fun whatTheTermsScreenRefuses() {
        assertNull(TermsChange.validate(base, now))
        assertEquals("The end of “Allow without asking” for Run commands has passed. Choose a later one.", TermsChange.validate(with(Terms(commands = Grant(Scope.ALLOW, set = now - 2, until = now - 1))), now))
        assertEquals(Texts.ANY_COMMAND, TermsChange.validate(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + 25 * hour))), now))
        assertEquals(Texts.INPUT_NEEDS_SCREEN, TermsChange.validate(with(Terms(input = Grant(Scope.ALLOW, set = now, until = now + hour))), now))
        assertEquals("“Allow without asking” for See the screen lasts at most 24 hours.", TermsChange.validate(with(Terms(screen = Grant(Scope.ALLOW, set = now, until = now + 25 * hour))), now))
        assertEquals("a prefix the closed rule refuses says what to list instead", Plain.verdictOf("python", "bash").text, TermsChange.validate(with(Terms(commands = Grant(Scope.ALLOW, set = now, until = now + hour, prefixes = listOf("python")))), now))
        // The Terms screen stamps a grant with the time it is given: a grant of commands set more than a minute after now was
        // not given now (a request made by another way, or a clock set back since), and Files' writes would never reach it.
        assertNull(TermsChange.validate(with(Terms(commands = Grant(Scope.ALLOW, set = now + 60_000, until = now + hour, prefixes = listOf("ls")))), now))
        assertEquals("“Allow without asking” for Run commands was given at a time that has not come yet on this phone's clock. Give it a new end time.",
            TermsChange.validate(with(Terms(commands = Grant(Scope.ALLOW, set = now + 60_001, until = now + hour, prefixes = listOf("ls")))), now))
        assertEquals("A question waits 30 to 300 seconds for an answer.", TermsChange.validateSettings(Settings(questionSeconds = 20)))
        assertEquals("“Allow this chat” lasts 5, 15 or 60 minutes.", TermsChange.validateSettings(Settings(chatMinutes = 10)))
        assertEquals("The log is kept 1 to 365 days.", TermsChange.validateSettings(Settings(logDays = 0)))
    }

    @Test fun nothingWidensWhileSleutelWorksHereOrWithin30SecondsAfter() {
        assertNull(TermsChange.mayWiden(Source.APP, running = false, lastEnd = 0, now = now))
        assertEquals(TermsChange.BUSY, TermsChange.mayWiden(Source.APP, running = true, lastEnd = 0, now = now))
        assertEquals(TermsChange.BUSY, TermsChange.mayWiden(Source.APP, running = false, lastEnd = now - 29_000, now = now))
        assertNull(TermsChange.mayWiden(Source.APP, running = false, lastEnd = now - 30_000, now = now))
        assertEquals("a notification's action is any program's", Agent.WIDEN_IN_APP, TermsChange.mayWiden(Source.NOTIFICATION, running = false, lastEnd = 0, now = now))
    }
}

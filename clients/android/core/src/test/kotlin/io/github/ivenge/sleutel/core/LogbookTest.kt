// What Sleutel did (DESIGN device-control §1.8, §3.8): the log on the phone, never sent anywhere, kept 30 days (1 to
// 365), cleared on request; a private chat is written without its id; typed text is kept whole unless the person chose
// to leave it out; and each line as the app's screen shows it.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.time.ZoneOffset

class LogbookTest {
    @Test fun linesAreKeptAndReadAndTrimmedAndCleared() {
        val clock = FakeClock()
        val dir = tempDir()
        val b = Logbook(File(dir, "log.jsonl"), clock::read)
        b.add(LogEntry(chat = "c1", title = "Plan the trip", from = "model", kind = "commands", act = "run", what = "git status", decision = "Asked: allowed once", result = "exit 0, 0.4 s"))
        b.add(LogEntry(chat = "c2", title = "Secret", private = true, from = "model", kind = "commands", what = "ls"))
        b.add(LogEntry(from = "stop", event = "Stopped and paused"))
        val read = b.read()
        assertEquals(3, read.size)
        assertEquals(clock.now, read[0].t)
        assertEquals("a private chat keeps neither its id nor its title", listOf("", "A private chat"), listOf(read[1].chat, read[1].title))
        assertEquals(listOf(
            "Today 08:06   Plan the trip   Run commands   git status   Asked: allowed once   exit 0, 0.4 s",
            "Today 08:06   A private chat   Run commands   ls",
            "Today 08:06   (stop)   Stopped and paused",
        ), read.map { Logbook.line(it, clock.now, ZoneOffset.UTC) })
        assertEquals("Yesterday 08:06   (stop)   Stopped and paused", Logbook.line(read[2], clock.now + 86_400_000, ZoneOffset.UTC))
        assertEquals("Thu 25 Dec 08:06   (stop)   Stopped and paused", Logbook.line(read[2], clock.now + 2 * 86_400_000, ZoneOffset.UTC))
        assertEquals("a line break is shown as one", "Today 08:06   (terms)   a ⏎ b", Logbook.line(LogEntry(t = clock.now, from = "terms", event = "a\nb"), clock.now, ZoneOffset.UTC))
        clock.now += 31L * 86_400_000
        b.add(LogEntry(from = "terms", event = "new"))
        b.trim(30)
        assertEquals(listOf("new"), b.read().map { it.event })
        b.clear()
        assertEquals(emptyList<LogEntry>(), b.read())
    }

    @Test fun typedTextIsLeftOutWhenThePersonChoseSo() {
        val dir = tempDir()
        val b = Logbook(File(dir, "log.jsonl"), FakeClock()::read)
        b.add(LogEntry(kind = "input", typed = "hello wörld"))
        b.leaveTypedOut = true
        b.add(LogEntry(kind = "input", typed = "hello wörld"))
        assertEquals(listOf("hello wörld" to 0, "" to 11), b.read().map { it.typed to it.typedLen })
        assertEquals(listOf("typed 11 characters: hello wörld", "typed 11 characters"), b.read().map { Logbook.line(it, it.t, ZoneOffset.UTC).split("   ")[2] })
    }

    @Test fun aLineThatCannotBeReadIsPassedOver() {
        val dir = tempDir()
        val f = File(dir, "log.jsonl")
        f.writeText("{\"t\":5,\"event\":\"a\"}\nnot json\n{\"event\":\"no time\"}\n")
        assertEquals(listOf("a"), Logbook(f).read().map { it.event })
    }
}

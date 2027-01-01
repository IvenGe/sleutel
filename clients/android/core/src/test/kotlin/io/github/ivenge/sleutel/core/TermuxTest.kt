// Commands on the phone run in Termux through its RUN_COMMAND intent (DESIGN device-control §6.5): the intent's extras,
// the wrapper that gives a command a session and a process group of its own and writes the group's id to a file, the
// second intent that ends that group (TERM, then KILL after 2 s), and what comes back, cut as the Go client cuts it.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class TermuxTest {
    @Test fun theIntentOfACommandAsTermuxReadsIt() {
        val c = Termux.run("j-3f9k2m8qa1b2", "ls -la ~/x", Termux.HOME)
        assertEquals("com.termux.RUN_COMMAND", c.action)
        assertEquals("com.termux", c.pkg); assertEquals("com.termux.app.RunCommandService", c.service)
        assertEquals("/data/data/com.termux/files/usr/bin/bash", c.extras["com.termux.RUN_COMMAND_PATH"])
        assertEquals(Termux.HOME, c.extras["com.termux.RUN_COMMAND_WORKDIR"])
        assertEquals(true, c.extras["com.termux.RUN_COMMAND_BACKGROUND"])
        assertEquals(listOf("-c", "setsid bash -lc \"\$1\" & echo \$! > ~/.sleutel/j-3f9k2m8qa1b2.pid; wait \$!", "_", "ls -la ~/x"), (c.extras["com.termux.RUN_COMMAND_ARGUMENTS"] as Array<*>).toList())
        assertEquals("com.termux.permission.RUN_COMMAND", Termux.PERMISSION)
        assertEquals("com.termux.RUN_COMMAND_PENDING_INTENT", Termux.EXTRA_PENDING_INTENT)
    }

    @Test fun theCommandIsNeverPartOfTheScriptTermuxRuns() {
        for (cmd in listOf("x'; rm -rf ~; '", "\$(reboot)", "a\nb", "\"\$1\"")) {
            val args = (Termux.run("j-3f9k2m8qa1b2", cmd, Termux.HOME).extras["com.termux.RUN_COMMAND_ARGUMENTS"] as Array<*>).toList()
            assertEquals(Termux.wrapper("j-3f9k2m8qa1b2"), args[1]); assertEquals(cmd, args[3])
        }
        for (bad in listOf("j-3f9k2m8qa1b2; rm -rf ~", "../../x", "j-\$(id)", "")) {
            assertThrows(bad, IllegalArgumentException::class.java) { Termux.run(bad, "ls", Termux.HOME) }
            assertThrows(bad, IllegalArgumentException::class.java) { Termux.kill(bad) }
        }
    }

    @Test fun stopAndTheTimeLimitEndTheGroupTermThenKillAfterTwoSeconds() {
        val k = Termux.kill("j-3f9k2m8qa1b2")
        val args = (k.extras["com.termux.RUN_COMMAND_ARGUMENTS"] as Array<*>).toList()
        assertEquals(listOf("-c", Termux.killScript("j-3f9k2m8qa1b2")), args)
        assertEquals("p=\$(cat ~/.sleutel/j-3f9k2m8qa1b2.pid) || exit 3; kill -TERM -- \"-\$p\" 2>/dev/null; sleep 2; kill -KILL -- \"-\$p\" 2>/dev/null; rm -f ~/.sleutel/j-3f9k2m8qa1b2.pid; exit 0", args[1])
        assertEquals(2000L, Termux.KILL_AFTER_MS)
        assertEquals("the command may still be running in Termux", Termux.MAY_STILL_RUN)
        assertEquals(Termux.MAY_STILL_RUN, Termux.stopWords(TermuxResult(exitCode = 3)))
        assertEquals(null, Termux.stopWords(TermuxResult(exitCode = 0)))
        assertEquals(Termux.MAY_STILL_RUN, Termux.stopWords(null))
    }

    @Test fun theTimeLimitOfAJob() {
        assertEquals(60_000L, Termux.limitMs(0)); assertEquals(1_000L, Termux.limitMs(1)); assertEquals(90_000L, Termux.limitMs(500)); assertEquals(30_000L, Termux.limitMs(30))
    }

    @Test fun whatComesBackIsCutAsTheGoClientCutsItWithKeysHiddenFirst() {
        val out = Termux.output(TermuxResult(stdout = "one\n", stderr = "two\n", exitCode = 2), hide = true, ms = 412, timedOut = false)
        assertEquals(RunOutput("one\ntwo\n", 2, 412, timedOut = false, clipped = false, hidden = 0, binary = false), out)
        val long = "a".repeat(20000) + "TAIL"
        val cut = Termux.output(TermuxResult(stdout = long, exitCode = 0), hide = false, ms = 1, timedOut = false)
        assertTrue(cut.clipped)
        assertEquals("a".repeat(8800) + "\n… [4004 characters left out] …\n" + "a".repeat(6396) + "TAIL", cut.text)
        val token = "TOKEN=" + "x".repeat(30)
        val hidden = Termux.output(TermuxResult(stdout = token + "\n", exitCode = 0), hide = true, ms = 1, timedOut = false)
        assertEquals("TOKEN=[hidden on the device: looks like a token]\n", hidden.text); assertEquals(1, hidden.hidden)
        assertEquals(token + "\n", Termux.output(TermuxResult(stdout = token + "\n", exitCode = 0), hide = false, ms = 1, timedOut = false).text)
        val trimmed = Termux.output(TermuxResult(stdout = "end", stdoutOriginalLength = 150_000, exitCode = 0), hide = false, ms = 1, timedOut = false)
        assertTrue("what Termux cut off is said", trimmed.clipped && trimmed.text.startsWith("… [149997 characters left out by Termux] …\n"))
    }

    @Test fun outputThatIsNotTextIsNamedNotSent() {
        val nul = Termux.output(TermuxResult(stdout = "ab\u0000cd", exitCode = 0), hide = true, ms = 1, timedOut = false)
        assertTrue(nul.binary); assertEquals("The command printed 5 bytes that are not text, so they were not sent.", nul.text)
        assertTrue(Termux.output(TermuxResult(stdout = "\ufffd".repeat(10) + "x".repeat(10), exitCode = 0), hide = true, ms = 1, timedOut = false).binary)
        assertFalse(Termux.output(TermuxResult(stdout = "\ufffd" + "x".repeat(100), exitCode = 0), hide = true, ms = 1, timedOut = false).binary)
    }

    @Test fun termuxThatRefusesIsNoTermuxWithTheDesignsWords() {
        assertEquals("Commands on this phone need the Termux app, set up as the Sleutel client app shows.", Termux.NO_TERMUX)
        assertEquals(Termux.Refusal("no-termux", Termux.NO_TERMUX), Termux.refusal(TermuxResult(err = 1, errmsg = "Termux allow-external-apps property is not set to true")))
        assertEquals(Termux.Refusal("failed", "Termux said: it broke"), Termux.refusal(TermuxResult(err = 2, errmsg = "it broke")))
        assertEquals(null, Termux.refusal(TermuxResult(err = -1, exitCode = 0)))
    }

    @Test fun aPrefixNeverHoldsAStandingGrantOnAPhoneAndTheQuestionSaysWhy() {
        val now = 1_800_000_000_000L
        val t = Terms(commands = Grant(Scope.ALLOW, set = now, until = now + 20 * 3_600_000L, prefixes = listOf("ls")))
        val job = Job(Kind.COMMANDS, "ls -la", "bash", "c1", changeable = Termux.PROGRAMS_CHANGEABLE)
        assertEquals(Decision.ASK, Decide.decide(t, emptyList(), job, Step(), now))
        assertEquals(Decision("allow", via = "standing"), Decide.decide(t.with(Kind.COMMANDS, t.commands.copy(prefixes = null)), emptyList(), job, Step(), now))
        val q = Questions.command(JobInfo("Plan the trip", "Anthropic", "model", emptyList()), "sleutel.example.org", "ls -la", Settings(), planted = "ls")
        assertTrue(q.notes.contains("Sleutel asks although you allowed commands that start with “ls”, because the programs in Termux are files that other commands can change."))
    }
}

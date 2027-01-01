// A command in Termux from start to end (DESIGN device-control §6.5): the folder of the pid files is made once before
// the first command, the command's intent goes out with the design's wrapper, its result comes back through the result
// intent, and at the time limit or a Stop the second intent ends its group, after which the result says what Termux sent
// back, and, when the kill did not end it for certain, that the command may still be running in Termux.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

class TermuxRunnerTest {
    /** Termux by script: answers each call by its kind, at once or when the test says. */
    private class FakeTermux : TermuxPort {
        val calls = CopyOnWriteArrayList<String>()
        val waiting = java.util.concurrent.ConcurrentHashMap<String, (TermuxResult) -> Unit>()
        var refuse: Termux.Refusal? = null
        var answer: (String, TermuxCall) -> TermuxResult? = { _, _ -> TermuxResult(exitCode = 0, err = Termux.ERR_NONE) }
        override fun send(call: TermuxCall, id: String, onResult: (TermuxResult) -> Unit): Termux.Refusal? {
            refuse?.let { return it }
            calls += id
            val r = answer(id, call)
            if (r != null) onResult(r) else waiting[id] = onResult
            return null
        }
        fun finish(id: String, r: TermuxResult) = waiting.remove(id)!!.invoke(r)
    }

    private val job = "j-3f9k2m8qa1b2"

    @Test fun aCommandRunsWithTheDesignsWrapperAndItsOutputComesBack() {
        val t = FakeTermux()
        val args = ArrayList<List<String>>()
        t.answer = { id, call ->
            @Suppress("UNCHECKED_CAST") args += (call.extras[Termux.EXTRA_ARGUMENTS] as Array<String>).toList()
            if (id.endsWith(".run")) TermuxResult(stdout = "hi\n", stderr = "", exitCode = 0, err = Termux.ERR_NONE) else TermuxResult(exitCode = 0, err = Termux.ERR_NONE)
        }
        val r = TermuxRunner(t, FakeClock()::read).run(job, "echo hi", 60_000, true, Stop())
        assertEquals(listOf(listOf("-c", Termux.PREPARE), listOf("-c", Termux.wrapper(job), "_", "echo hi")), args)
        assertEquals(listOf("prepare", "$job.run"), t.calls)
        assertEquals(RunOutput("hi\n", 0, 0, timedOut = false, clipped = false, hidden = 0, binary = false), r.output)
        assertNull(r.refusal); assertNull(r.words)
        TermuxRunner(t, FakeClock()::read).also { it.run(job, "echo hi", 60_000, true, Stop()); it.run("j-3f9k2m8qa1b3", "ls", 60_000, true, Stop()) }
        assertEquals("the folder is made once for each start of the app", 2, t.calls.count { it == "prepare" })
    }

    @Test fun aStopBeforeTheCommandIsSentSendsNothingButTheFolder() {
        val t = FakeTermux()
        val runner = TermuxRunner(t, FakeClock()::read)
        assertNull("the folder is made apart from the command, before the agent's last decision", runner.prepare())
        assertEquals(listOf("prepare"), t.calls)
        val r = runner.run(job, "rm -rf ~/notes", 60_000, true, Stop().apply { stop() })
        assertEquals("a command stopped before it was sent never goes to Termux", listOf("prepare"), t.calls)
        assertTrue(r.stopped); assertNull(r.output); assertNull(r.refusal)
    }

    @Test fun termuxThatIsNotThereOrSaysNoIsNoTermux() {
        val gone = FakeTermux().apply { refuse = Termux.Refusal("no-termux", Termux.NO_TERMUX) }
        assertEquals(Termux.Refusal("no-termux", Termux.NO_TERMUX), TermuxRunner(gone, FakeClock()::read).run(job, "ls", 60_000, true, Stop()).refusal)
        val off = FakeTermux().apply { answer = { _, _ -> TermuxResult(err = 1, errmsg = "RunCommandService requires allow-external-apps property to be set to true") } }
        assertEquals(Termux.Refusal("no-termux", Termux.NO_TERMUX), TermuxRunner(off, FakeClock()::read).run(job, "ls", 60_000, true, Stop()).refusal)
    }

    @Test fun atTheTimeLimitTheGroupIsEndedAndWhatItPrintedComesBack() {
        val t = FakeTermux()
        t.answer = { id, _ -> when { id == "prepare" -> TermuxResult(exitCode = 0, err = Termux.ERR_NONE); id.endsWith(".kill") -> null; else -> null } }
        val clock = FakeClock()
        val runner = TermuxRunner(t, clock::read)
        var r: Ran? = null
        val th = Thread { r = runner.run(job, "sleep 100", 200, true, Stop()) }.also { it.start() }
        waitFor("the kill") { t.waiting.containsKey("$job.kill") }
        clock.now += 250
        t.finish("$job.kill", TermuxResult(exitCode = 0, err = Termux.ERR_NONE))
        t.finish("$job.run", TermuxResult(stdout = "part\n", exitCode = 143, err = Termux.ERR_NONE))
        th.join(5000)
        assertEquals(listOf("prepare", "$job.run", "$job.kill"), t.calls)
        assertEquals("part\n", r!!.output!!.text); assertEquals(true, r!!.output!!.timedOut); assertEquals(143, r!!.output!!.exit)
        assertEquals(false, r!!.stopped); assertNull(r!!.words)
    }

    @Test fun aStopEndsTheGroupAndAKillThatDidNotEndItForCertainIsSaid() {
        val t = FakeTermux()
        t.answer = { id, _ -> if (id == "prepare") TermuxResult(exitCode = 0, err = Termux.ERR_NONE) else if (id.endsWith(".kill")) TermuxResult(exitCode = 3, err = Termux.ERR_NONE) else null }
        val stop = Stop()
        var r: Ran? = null
        val runner = TermuxRunner(t, FakeClock()::read, runGraceMs = 100)
        val th = Thread { r = runner.run(job, "sleep 100", 60_000, true, stop) }.also { it.start() }
        waitFor("the command") { t.waiting.containsKey("$job.run") }
        stop.stop()
        th.join(5000)
        assertTrue(t.calls.contains("$job.kill"))
        assertEquals(true, r!!.stopped)
        assertEquals(Termux.MAY_STILL_RUN, r!!.words)
        assertEquals("no result of the command came back: nothing printed is said", "", r!!.output!!.text)
    }
}

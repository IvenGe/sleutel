// A command in Termux from start to end (DESIGN device-control §6.5): once for each start of the app the folder of the
// pid files is made (prepare, which the agent calls before its last decision of the job, since Termux can take seconds
// to answer it), the command's RUN_COMMAND intent goes out with the design's wrapper unless a Stop came first, and its
// result comes back through the result intent. At the time limit or a Stop the second intent ends the command's group
// (TERM, then KILL after 2 s); the result then holds what Termux sent back and, when the kill did not end it for
// certain, says that the command may still be running in Termux. Termux that is not there, not allowed, or has
// allow-external-apps off is no-termux with the design's words.
package io.github.ivenge.sleutel.core

import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** How the app reaches Termux: the Android layer sends the intent with a PendingIntent for the result, which comes to onResult. */
interface TermuxPort {
    /** Sends a call named id; null when it went out, else why Termux cannot take it (not installed, no permission). */
    fun send(call: TermuxCall, id: String, onResult: (TermuxResult) -> Unit): Termux.Refusal?
}

/** What became of a command: its output, whether it was stopped, Termux's no, and words the result says besides. */
data class Ran(val output: RunOutput?, val stopped: Boolean = false, val refusal: Termux.Refusal? = null, val words: String? = null)

/** What runs a command for the agent: Termux on the phone, a stand-in in the tests. */
interface CommandRunner {
    /**
     * Makes ready what the first command needs (Termux's folder of the pid files), before the agent decides the job for
     * the last time; null when it is ready, else Termux's no. Done apart from run so that this wait, which can take
     * seconds, comes before that last decision and never between it and the command's start.
     */
    fun prepare(): Termux.Refusal? = null
    fun run(job: String, command: String, limitMs: Long, hide: Boolean, stop: Stop): Ran
}

class TermuxRunner(
    private val port: TermuxPort, private val clock: () -> Long,
    private val runGraceMs: Long = 5_000, private val killWaitMs: Long = Termux.KILL_AFTER_MS + 5_000, private val prepareWaitMs: Long = 5_000,
) : CommandRunner {
    @Volatile private var prepared = false

    private fun <T> within(f: CompletableFuture<T>, ms: Long): T? = try { f.get(ms, TimeUnit.MILLISECONDS) } catch (e: TimeoutException) { null }

    // The pid files go in ~/.sleutel, which nothing else makes; Termux's own no (allow-external-apps off) comes back here first.
    override fun prepare(): Termux.Refusal? {
        if (prepared) return null
        val f = CompletableFuture<TermuxResult>()
        port.send(Termux.prepare(), "prepare") { f.complete(it) }?.let { return it }
        within(f, prepareWaitMs)?.let { r -> Termux.refusal(r)?.takeIf { it.reason == "no-termux" }?.let { return it } }
        prepared = true
        return null
    }

    override fun run(job: String, command: String, limitMs: Long, hide: Boolean, stop: Stop): Ran {
        if (!Protocol.isJobId(job)) return Ran(null, refusal = Termux.Refusal("bad-job", "this client does not know that job"))
        prepare()?.let { return Ran(null, refusal = it) }
        // A Stop that came while the folder was made, or since the agent's last decision: the command is not sent at all.
        if (stop.stopped) return Ran(null, stopped = true)
        val start = clock()
        val done = CompletableFuture<TermuxResult>()
        port.send(Termux.run(job, command, Termux.HOME), "$job.run") { done.complete(it) }?.let { return Ran(null, refusal = it) }
        val stopped = CompletableFuture<Boolean>()
        stop.onStop { stopped.complete(true) }
        val ended = try { CompletableFuture.anyOf(done, stopped).get(limitMs, TimeUnit.MILLISECONDS); true } catch (e: TimeoutException) { false }
        if (ended && done.isDone) {
            val r = done.get()
            Termux.refusal(r)?.let { return Ran(null, refusal = it) }
            return Ran(Termux.output(r, hide, clock() - start, timedOut = false))
        }
        // The time limit or a Stop: the second intent ends the command's group, and what the command printed until then comes back.
        val timedOut = !ended
        val kill = CompletableFuture<TermuxResult>()
        val killSent = port.send(Termux.kill(job), "$job.kill") { kill.complete(it) } == null
        val killed = if (killSent) within(kill, killWaitMs) else null
        val r = within(done, runGraceMs)?.takeIf { Termux.refusal(it) == null }
        val out = r?.let { Termux.output(it, hide, clock() - start, timedOut) } ?: RunOutput("", -1, clock() - start, timedOut, clipped = false, hidden = 0, binary = false)
        return Ran(out, stopped = !timedOut, words = Termux.stopWords(killed))
    }
}

// The question open on the phone, handed between the agent and the app's question screen (DESIGN device-control §1.6,
// §2.8, §6.5): one at a time, an answer counts only for the question it was given for and only while it is open, no
// answer in time is its own answer (a No), and a job that is stopped closes its question at once. The screen listens to
// know when to show a question and when to close; the accessibility service of the next step asks pendingNow() and
// does nothing while a question is open. Also Stop, the signal by which a job is stopped.
package io.github.ivenge.sleutel.core

import java.util.concurrent.CompletableFuture
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/** The stop of one job: the page's Stop, the notification's Stop, a pause, or the time limit's end. */
class Stop {
    @Volatile var stopped = false
        private set
    private val latch = CountDownLatch(1)
    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    fun stop() {
        synchronized(this) { if (stopped) return; stopped = true }
        latch.countDown()
        listeners.forEach { it() }
    }

    /** Calls f when the job is stopped, at once when it is already. */
    fun onStop(f: () -> Unit) {
        listeners += f
        if (stopped) f()
    }

    /** Waits at most ms for the stop; says whether it came. */
    fun await(ms: Long): Boolean = latch.await(ms, TimeUnit.MILLISECONDS)
}

class QuestionBox<T> {
    /** An open question: the job it is about, what to show, when it opened. */
    class Open(val id: String, val what: Any, val since: Long)

    private val askLock = Object()
    @Volatile private var open: Open? = null
    @Volatile private var answer: CompletableFuture<Any?>? = null
    private val listeners = CopyOnWriteArrayList<(Open?) -> Unit>()
    private object Stopped

    fun current(): Open? = open

    /** Whether a question is open now: nothing of Sleutel's may act on the screen meanwhile. */
    fun pendingNow() = open != null

    /** Calls f with the open question now and each time one opens or closes (null). */
    fun listen(f: (Open?) -> Unit) { listeners += f; f(open) }
    fun unlisten(f: (Open?) -> Unit) { listeners -= f }

    private fun told() { val o = open; listeners.forEach { it(o) } }

    /** Gives an answer to the question about job id; false when that is not the question open now. */
    fun answer(id: String, value: T): Boolean {
        val f = synchronized(this) { if (open?.id == id) answer else null } ?: return false
        return f.complete(value)
    }

    /** Opens a question and waits for its answer: timeout when none comes within timeoutMs, null when the job was stopped. */
    @Suppress("UNCHECKED_CAST")
    fun ask(id: String, what: Any, timeoutMs: Long, timeout: T, stop: Stop): T? = synchronized(askLock) {
        if (stop.stopped) return null
        val f = CompletableFuture<Any?>()
        synchronized(this) { open = Open(id, what, System.currentTimeMillis()); answer = f }
        told()
        stop.onStop { f.complete(Stopped) }
        val got = try { f.get(timeoutMs, TimeUnit.MILLISECONDS) } catch (e: TimeoutException) { timeout }
        synchronized(this) { open = null; answer = null }
        told()
        if (got === Stopped) null else got as T
    }
}

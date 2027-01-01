// Stand-ins the core's tests use for what the phone has: an HTTP server that answers by a script and records every
// request, a clock, the server of a paired device, Termux, the person at the question screen, the notifications and
// the file the terms are kept in. None of them reaches a network or a real service.
package io.github.ivenge.sleutel.core

import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** An HTTP server by script: each request is answered by [answer]; every request is kept in [seen]. */
class FakeHttp(var answer: (HttpRequest) -> HttpAnswer) : Http {
    val seen = CopyOnWriteArrayList<HttpRequest>()
    override fun send(r: HttpRequest): HttpAnswer { seen += r; return answer(r) }

    companion object {
        fun json(status: Int, body: String, headers: Map<String, String> = emptyMap()) = HttpAnswer(status, headers, body.toByteArray(Charsets.UTF_8))
    }
}

fun HttpRequest.bodyText() = String(body ?: ByteArray(0), Charsets.UTF_8)
@Suppress("UNCHECKED_CAST")
fun HttpRequest.bodyJson() = Json.parse(bodyText()) as Map<String, Any?>
fun HttpRequest.route() = url.substringAfter("/api/client/")

/** A clock the test moves. */
class FakeClock(var now: Long = 1_766_650_000_000L) { fun read() = now }

/** The server as a paired device sees it: every result, state and bye it got, with the cancels it answers. */
class FakeServer : Server {
    val results = CopyOnWriteArrayList<Map<String, Any?>>()
    val states = CopyOnWriteArrayList<String>()
    var byes = 0
    var byeFails = false
    var cancels: List<String> = emptyList()
    override fun post(result: Map<String, Any?>): List<String> { results += result; return emptyList() }
    override fun state(job: String, state: String, step: Int?): List<String> { states += "$job $state" + (step?.let { " $it" } ?: ""); return cancels }
    override fun bye() { byes++; if (byeFails) throw ClientError(Why.UNREACHABLE) }
    fun last() = results.last()
}

/** Termux as the agent sees it: it runs what it is given at once, or waits until [release], and records each call. */
class FakeRunner : CommandRunner {
    val runs = CopyOnWriteArrayList<String>()
    var next: (String) -> Ran = { Ran(RunOutput("ok: $it", 0, 12, timedOut = false, clipped = false, hidden = 0, binary = false)) }
    var holdUntilStopped = false
    @Volatile var started = false
    override fun run(job: String, command: String, limitMs: Long, hide: Boolean, stop: Stop): Ran {
        runs += "$job $command $limitMs $hide"
        started = true
        if (holdUntilStopped) {
            stop.await(10_000)
            return Ran(RunOutput("", -1, 5, timedOut = false, clipped = false, hidden = 0, binary = false), stopped = true)
        }
        return next(command)
    }
}

/** The person at the question screen and at the app's confirmation window, by script. */
class FakeAsker : Asker {
    val asked = CopyOnWriteArrayList<Question>()
    val confirms = CopyOnWriteArrayList<Confirmation>()
    var answer: Answer? = Answer.ONCE
    var confirmAnswer = true
    var waitForStop = false
    var onAsk: () -> Unit = {}
    override fun ask(q: Question, job: ServerJob, stop: Stop): Answer? {
        asked += q
        onAsk()
        if (waitForStop) { stop.await(10_000); return null }
        return answer
    }
    override fun confirm(c: Confirmation): Boolean { confirms += c; return confirmAnswer }
}

class FakeNotify : Notify {
    val said = CopyOnWriteArrayList<String>()
    val lines = CopyOnWriteArrayList<String>()
    override fun say(text: String) { said += text }
    override fun status(state: State, line: String) { lines += line }
}

class FakePhone(var locked: Boolean = false, var accessibility: Boolean = false) : Phone {
    override fun locked() = locked
    override fun accessibility() = accessibility
}

/** The Keystore's HMAC key of the phone, as a fixed key in the JVM. */
class SoftSealer(private val key: ByteArray = ByteArray(32) { it.toByte() }) : Sealer {
    /** As the Keystore's key, it is made at the first MAC. */
    var present = false
    override fun mac(body: ByteArray): ByteArray { present = true; return Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(body) } }
    override fun exists() = present
}

/** Waits until cond holds; a test that waits in vain fails after 10 seconds instead of hanging the run. */
fun waitFor(what: String, cond: () -> Boolean) {
    val end = System.currentTimeMillis() + 10_000
    while (!cond()) {
        if (System.currentTimeMillis() > end) throw AssertionError("waited in vain for $what")
        Thread.sleep(5)
    }
}

fun tempDir(): File = kotlin.io.path.createTempDirectory("sleutel-core-test").toFile().also { it.deleteOnExit() }

fun job(id: String = "j-3f9k2m8qa1b2", command: String = "git status", chat: String = "chat-1", title: String = "Plan the trip", from: String = "model",
        tainted: List<String> = emptyList(), act: Map<String, Any?> = mapOf("do" to "run", "command" to command, "timeout" to 60), expires: Long = Long.MAX_VALUE, private: Boolean = false) =
    ServerJob(id, chat, title, private, from, "Anthropic", tainted, 0, expires, act)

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

class FakePhone(var locked: Boolean = false, var accessibility: Boolean = false, var notifies: Boolean = true) : Phone {
    override fun locked() = locked
    override fun accessibility() = accessibility
    override fun notifies() = notifies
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

/** A screenshot as plain pixels: what was painted black can be read back, and every operation is written in [ops]. */
class PixelRaster(override val width: Int, override val height: Int, val px: IntArray = IntArray(width * height) { WHITE },
                  val ops: MutableList<String> = CopyOnWriteArrayList(), var sizeOf: (Encoding, Int, Int) -> Int = { _, w, h -> w * h / 10 }) : Raster {
    fun at(x: Int, y: Int) = px[y * width + x]
    override fun black(r: Rect) {
        ops += "black ${r.left},${r.top},${r.right},${r.bottom}"
        for (y in r.top until r.bottom) for (x in r.left until r.right) px[y * width + x] = BLACK
    }
    override fun crop(r: Rect): Raster {
        ops += "crop ${r.left},${r.top},${r.right},${r.bottom}"
        return PixelRaster(r.width, r.height, IntArray(r.width * r.height) { px[(r.top + it / r.width) * width + r.left + it % r.width] }, ops, sizeOf)
    }
    override fun scaled(w: Int, h: Int): Raster {
        ops += "scale ${w}x$h"
        return PixelRaster(w, h, IntArray(w * h) { px[(it / w * height / h) * width + (it % w) * width / w] }, ops, sizeOf)
    }
    override fun encode(e: Encoding): ByteArray {
        ops += "encode ${e.type} ${e.quality}"
        return ByteArray(sizeOf(e, width, height)) { (px[it % px.size] and 0xff).toByte() }
    }
    var released = false
    override fun release() { released = true }

    companion object {
        const val WHITE = -1
        const val BLACK = 0xFF000000.toInt()
    }
}

/** The accessibility service's hands, by script: every call is written in [calls]. */
class FakeHands : Hands {
    val calls = CopyOnWriteArrayList<String>()
    var field: Field? = Field("org.example.notes", editable = true, password = false, text = "", selStart = 0, selEnd = 0, showingHint = false)
    var setTextWorks = true
    var hasIme = false
    var gestureWorks = true
    var imeEnterWorks = true
    var onGesture: () -> Unit = {}
    override fun gesture(strokes: List<Stroke>): Boolean { calls += "gesture " + strokes.joinToString(" ") { s -> s.path.joinToString("-") { "${it.first.toInt()},${it.second.toInt()}" } + "@${s.startMs}+${s.durationMs}" + (if (s.holdMs > 0) "~${s.holdMs}" else "") }; onGesture(); return gestureWorks }
    override fun global(action: Int): Boolean { calls += "global $action"; return true }
    override fun focused(): Field? = field
    override fun setText(text: String, cursor: Int): Boolean { calls += "setText $text|$cursor"; return setTextWorks }
    override fun ime() = hasIme
    override fun commit(text: String): Boolean { calls += "commit $text"; return true }
    override fun imeEnter(): Boolean { calls += "imeEnter"; return imeEnterWorks }
    override fun enterKey(): Boolean { calls += "enterKey"; return true }
}

class FakeFrame : Frame {
    val calls = CopyOnWriteArrayList<String>()
    @Volatile var showing = false
    override fun show(): Boolean { calls += "show"; showing = true; return true }
    override fun hide() { calls += "hide"; showing = false }
}

/** The phone's screen as the service gives it: its windows, screenshots by script, a tree, the apps' names. */
class FakeScreen(var size: Rect = Rect(0, 0, 1080, 2400)) : PhoneScreen {
    override val hands = FakeHands()
    override val frame = FakeFrame()
    @Volatile var wins: List<Window> = listOf(Window("org.example.notes", size, 1, focused = true, id = 7))
    val shots = java.util.concurrent.LinkedBlockingQueue<Taken>()
    var lastRaster: PixelRaster? = null
    var nodes: List<WindowNodes> = emptyList()
    val labels = mutableMapOf("org.example.notes" to "Notes", "com.termux" to "Termux", "org.example.bank" to "Bank", OWN to "Sleutel client")
    var onCapture: () -> Unit = {}
    var longPress = Actions.LONG_PRESS_TIMEOUT_MS
    override fun longPressTimeout() = longPress
    override fun bounds() = size
    override fun windows() = wins
    override fun capture(): Taken {
        onCapture()
        return shots.poll() ?: Taken.Pic(PixelRaster(size.width, size.height).also { lastRaster = it })
    }
    override fun tree() = nodes
    override fun label(pkg: String) = labels[pkg] ?: pkg

    companion object { const val OWN = "io.github.ivenge.sleutel" }
}

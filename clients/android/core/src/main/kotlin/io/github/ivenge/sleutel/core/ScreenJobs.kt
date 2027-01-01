// See the screen and Tap and type on the phone, as the Go client's agent does its screenshot and batch jobs (DESIGN
// device-control §1.6, §1.7, §2.3, §2.8, §4.4, §5.4, §6.5; PROTOCOL.md, A screenshot and A batch). Every step is decided
// by the terms on this phone at its own turn, with what is on the screen then: the window at its point (where a swipe or a
// scroll's finger lands too) or with the input focus, whether it is a blanked app, the app itself or Termux; a touch on the
// soft keyboard is the app it types into as well. At the first step that asks, one question covers it and
// every later step that asks; each step it names is bound to the window it named. The blanked apps and the app itself
// are black in every picture, and the core's guard checks each gesture, key and text right before the service sends it.
// A batch runs 60 seconds at most, stops when the server has not been reached for 30 seconds, when the phone locks while
// it acts, and at Stop Sleutel; the frame shows while Sleutel acts. The page and the server send the steps; they cannot
// make one happen that the terms here do not allow.
package io.github.ivenge.sleutel.core

import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

internal class ScreenJobs(private val a: Agent, private val own: String) {
    /**
     * What a step meets on the screen now: the app at its point or with the input focus (its package and name), and what
     * that app is; keyboard when it touches the soft keyboard, whose keys type into the app named; blankedLabel the name
     * of the blanked app it meets, for the refusal to say.
     */
    data class Facts(
        val app: String? = null, val label: String? = null, val terminal: String? = null, val blanked: Boolean = false,
        val own: Boolean = false, val locked: Boolean = false, val window: Int? = null, val fails: String? = null,
        val keyboard: Boolean = false, val blankedLabel: String? = null,
    )

    companion object {
        const val GESTURE_CANCELLED = "Not done: Android cancelled the touch, as it does when the screen changes under it."
        const val GESTURE_REFUSED = "Not done: Android does not take a touch there."
        const val KEY_REFUSED = "Not pressed: Android did not take the key."
        private val SEES = setOf("screenshot", "zoom", "screen_text")
        private val terminals by lazy { Shared.terminals["android"] ?: emptyList() }
        private val actWords = mapOf(Kind.SCREEN to "seeing the screen", Kind.INPUT to "tapping and typing")
    }

    private val shots = HashMap<String, Shot>()
    private val frameLock = Any()
    private var frameGen = 0

    // The batch's limits are durations, read on the phone's own steady clock, never the wall clock.
    private fun ms() = System.nanoTime() / 1_000_000

    private fun blankedNow() = a.settingsNow().blanked.toSet()

    private fun labels(ps: PhoneScreen, pkgs: Collection<String>) = pkgs.filter { it.isNotBlank() }.map { ps.label(it) }

    // ---- facts and decisions ----

    private fun factsOf(s: BatchStep, shot: Shot, ps: PhoneScreen, blanked: Set<String>): Facts {
        val locked = a.phone.locked()
        val wins = try { ps.windows() } catch (e: Exception) { emptyList() }
        val points = ArrayList<Pair<Int, Int>>()
        for (c in listOfNotNull(if (s.action == "left_click_drag") s.start else null, if (s.action in SEES || s.action == "type" || s.action == "key" || s.action == "wait") null else s.coordinate)) {
            // Where the touch lands: the point kept inside the screen's edges as Actions.plan keeps it.
            points += shot.point(c.first, c.second)?.let { Actions.inside(it, ps.bounds()) } ?: return Facts(locked = locked, fails = shot.outside(c.first, c.second))
        }
        if (s.action == "scroll" && s.coordinate == null) ps.bounds().let { b -> points += (b.left + b.right) / 2 to (b.top + b.bottom) / 2 }
        // A scroll's finger lands where its swipe starts, 20 % of the screen away from its point: maybe in another window.
        if (s.action == "scroll") (Actions.plan(s, shot, ps.bounds()) as? Planned.Do)?.actions?.filterIsInstance<PhoneAction.Gesture>()?.firstOrNull()
            ?.strokes?.forEach { st -> st.path.first().let { points += it.first.toInt() to it.second.toInt() } }
        val focused = wins.firstOrNull { it.focused }
        var keyboard = false
        val met: List<Window?> = when {
            // A key of the soft keyboard types into the window that has the input focus: the step is that app's first.
            points.isNotEmpty() -> points.map { Blank.windowAt(wins, it) }.flatMap { w -> if (w?.ime == true) { keyboard = true; listOf(focused, w) } else listOf(w) }
            s.action == "type" || s.action == "key" -> listOf(focused)
            else -> return Facts(locked = locked)
        }
        val first = met.firstOrNull()
        val pkgs = met.mapNotNull { it?.pkg }
        val blankedApp = pkgs.firstOrNull { it in blanked && it != own }
        return Facts(
            app = first?.pkg, label = first?.pkg?.let(ps::label), terminal = pkgs.firstNotNullOfOrNull { p -> terminals.firstOrNull { it.match == p }?.name },
            // A window whose app Android does not name could be a blanked app's: while any is blanked, it counts as one.
            blanked = blankedApp != null || (blanked.isNotEmpty() && met.any { it != null && it.pkg == null }),
            own = pkgs.any { it == own }, locked = locked, window = first?.id, keyboard = keyboard, blankedLabel = blankedApp?.let(ps::label),
        )
    }

    /** One step decided now. bound is what the question named for it: the very window it met then, another one there now is a change. */
    private fun decideStep(j: ServerJob, s: BatchStep, f: Facts, bound: Facts?): Decision {
        val t = a.termsNow()
        val kind = s.kind ?: return when { // a wait needs no permission, but nothing goes on while paused
            t.paused -> Decision.refuse("paused")
            t.cloned -> Decision.refuse("cloned")
            else -> Decision("allow")
        }
        var st = Step(terminal = f.terminal != null, blanked = f.blanked, own = f.own, locked = f.locked, typed = if (s.action == "type") s.text else "",
            app = if (s.action in SEES) null else (f.app ?: ""))
        if (bound != null && st.app != null) {
            var asked = bound.app ?: ""
            if (bound.window != f.window && asked == f.app) asked += " (another window)"
            st = st.copy(asked = asked)
        }
        val now = a.clockNow()
        return Decide.decide(t, a.grants.forJob(j.chatId, j.from, now), Job(kind, chat = ChatGrants.chatOf(j.chatId, j.from), tainted = j.tainted), st, now)
    }

    private fun decideShot(j: ServerJob): Decision {
        val now = a.clockNow()
        return Decide.decide(a.termsNow(), a.grants.forJob(j.chatId, j.from, now), Job(Kind.SCREEN, chat = ChatGrants.chatOf(j.chatId, j.from), tainted = j.tainted), Step(locked = a.phone.locked()), now)
    }

    /** A refused step: the app it met (the blanked app, the terminal, the app there now), never the app itself. */
    private fun refusedStep(d: Decision, f: Facts): Map<String, Any?> {
        val m = linkedMapOf<String, Any?>("status" to "refused", "reason" to d.reason)
        when (d.reason) {
            "blanked" -> f.blankedLabel?.let { m["text"] = it }
            "changed", "not-in-apps" -> f.label?.let { m["text"] = it }
            "terminal" -> f.terminal?.let { m["text"] = it }
        }
        return m
    }

    private fun failed(words: String) = linkedMapOf<String, Any?>("status" to "failed", "words" to words)
    private val done = mapOf<String, Any?>("status" to "done")
    private val stopped = mapOf<String, Any?>("status" to "stopped")

    // ---- the shot the model's pixels are in ----

    private fun shotFor(j: ServerJob, ps: PhoneScreen): Shot {
        val b = ps.bounds()
        val sp = j.act["space"] as? List<*>
        if (sp != null && sp.size == 2) {
            val w = (sp[0] as? Number)?.toLong() ?: 0; val h = (sp[1] as? Number)?.toLong() ?: 0
            if (w in 1..32768 && h in 1..32768) return Shot(b, w.toInt(), h.toInt())
        }
        synchronized(shots) { shots[j.chatId] }?.let { return it }
        val (w, h) = Fit.size(b.width, b.height, Fit.DEFAULT)
        return Shot(b, w, h)
    }

    private fun keepShot(j: ServerJob, s: Shot) = synchronized(shots) { shots[j.chatId] = s }

    // ---- the frame ----

    private fun frameOn(ps: PhoneScreen) {
        val ok = synchronized(frameLock) { frameGen++; ps.frame.show() }
        if (!ok) a.note(LogEntry(from = "screen", event = "The frame could not be shown"))
    }

    /** The frame goes a moment after Sleutel is done, unless it acts again before. */
    private fun frameLater(ps: PhoneScreen) {
        val gen = synchronized(frameLock) { frameGen }
        Thread {
            Thread.sleep(a.frameLingerMs)
            synchronized(frameLock) { if (frameGen == gen) ps.frame.hide() }
        }.apply { isDaemon = true }.start()
    }

    /** The frame goes at once: Stop Sleutel, a stop of everything. */
    fun frameOff(ps: PhoneScreen?) { synchronized(frameLock) { frameGen++; ps?.frame?.hide() } }

    // ---- a picture ----

    private fun imageOf(p: Picture, data: String) = linkedMapOf<String, Any?>("type" to p.type, "data" to data, "w" to p.w, "h" to p.h)

    /** A screenshot of the whole screen (region null) or of a part, black where it must be; the raster is let go at once. */
    private fun capture(ps: PhoneScreen, region: Rect?, fit: Fit, format: String, stop: Stop): Pair<Picture?, String?>? {
        val before = try { ps.windows() } catch (e: Exception) { emptyList() }
        return when (val got = Screenshots.take({ ps.capture() }, { ms -> !stop.await(ms) })) {
            Screenshots.Got.Stopped -> null
            is Screenshots.Got.Failed -> null to got.words
            is Screenshots.Got.Pic -> try {
                if (stop.stopped) null else {
                    // The windows before and after: one that opened or moved while the screen was taken is black too.
                    val after = try { ps.windows() } catch (e: Exception) { emptyList() }
                    val made = Screenshots.make(got.raster, before + after, blankedNow(), own, region, fit, format, frame = true)
                    if (made.first != null && region == null) lastSize = got.raster.width to got.raster.height
                    made
                }
            } finally { got.raster.release() }
        }
    }

    @Volatile private var lastSize: Pair<Int, Int>? = null

    private fun screenRect(ps: PhoneScreen) = lastSize?.let { Rect(0, 0, it.first, it.second) } ?: ps.bounds()

    // ---- the screenshot job ----

    fun screenshot(j: ServerJob, ps: PhoneScreen) {
        val d = decideShot(j)
        if (d.result == "refuse") return a.refuse(j, d.reason!!, Kind.SCREEN)
        var via = d.via ?: ""
        val asked = d.result == "ask"
        val settings = a.settingsNow()
        val stop = a.stopFor(j.id)
        a.acting(j, true)
        try {
            if (asked) {
                a.stateQuiet(j.id, "asking")
                val q = Questions.screen(JobInfo(j.chatTitle, j.to, j.from, j.tainted), settings, labels(ps, settings.blanked))
                val ans = a.askNow(q, j, stop)
                if (a.notAllowed(j, ans ?: Answer.NO, ans == null || stop.stopped, Kind.SCREEN)) return
                via = ans!!.id
                if (ans == Answer.CHAT) a.grants.add(ChatGrants.chatOf(j.chatId, j.from), Kind.SCREEN, a.clockNow(), settings.chatMinutes * 60_000L)
                val again = decideShot(j)
                if (again.result == "refuse") return a.refuse(j, again.reason!!, Kind.SCREEN)
            }
            a.stateQuiet(j.id, "running")
            if (stop.stopped) { a.post(mapOf("job" to j.id, "status" to "stopped")); return }
            frameOn(ps)
            @Suppress("UNCHECKED_CAST") val fm = j.act["fit"] as? Map<String, Any?>
            val fit = fm?.let { Fit((it["edge"] as? Number)?.toInt() ?: 0, (it["tokens"] as? Number)?.toInt() ?: 0).sane() } ?: Fit.DEFAULT
            val format = (j.act["format"] as? String)?.takeIf { it == "jpeg" || it == "png" } ?: ""
            val got = capture(ps, null, fit, format, stop)
            frameLater(ps)
            a.ended()
            val e = a.entry(j, Kind.SCREEN).copy(decision = Agent.decisionWords(via, asked, settings.chatMinutes))
            if (got == null || stop.stopped) { // stopped, paused, turned off or locked while Android took it: no picture goes
                val cause = a.causeOf(j.id)
                val r = linkedMapOf<String, Any?>("job" to j.id, "status" to "stopped")
                stopReason(cause, Kind.SCREEN)?.let { r["reason"] = it }
                a.post(r)
                a.note(e.copy(result = when {
                    cause == null -> "Stopped in Sleutel"
                    hereWords(cause) != null -> "Stopped: " + hereWords(cause)
                    else -> "Stopped: " + Texts.stepWords(cause)
                }))
                return
            }
            val again = decideShot(j)
            if (again.result == "refuse") return a.refuse(j, again.reason!!, Kind.SCREEN)
            val (pic, why) = got
            if (pic == null) {
                a.post(linkedMapOf("job" to j.id, "status" to "failed", "decision" to via, "words" to why))
                a.note(e.copy(result = "Not taken: $why"))
                return
            }
            keepShot(j, Shot(screenRect(ps), pic.w, pic.h))
            a.post(linkedMapOf("job" to j.id, "status" to "done", "decision" to via, "image" to imageOf(pic, pic.base64())))
            a.note(e.copy(what = "Screenshot " + pic.words()))
        } finally {
            a.acting(j, false)
        }
    }

    // ---- why a job stopped ----

    /** The reason a stop gives a step of a kind: paused for any; off only for a step whose own kind was turned off (a wait counts as tapping). */
    private fun stopReason(cause: String?, kind: Kind?): String? = when {
        cause == null -> null
        cause.startsWith("off:") -> if ((kind ?: Kind.INPUT).id in cause.removePrefix("off:").split(',')) "off" else null
        else -> cause
    }

    /** What the log says of a stop made on this phone: a pause, or a kind turned off here. */
    private fun hereWords(cause: String?): String? = when {
        cause == "paused" -> "Sleutel was paused on this phone"
        cause != null && cause.startsWith("off:") -> {
            val what = cause.removePrefix("off:").split(',').mapNotNull { actWords[Kind.entries.firstOrNull { k -> k.id == it }] }
            what.joinToString(" and ") + (if (what.size > 1) " were" else " was") + " turned off on this phone"
        }
        else -> null
    }

    private fun stopStep(cause: String?, kind: Kind?): Map<String, Any?> = when (cause) {
        "locked" -> mapOf("status" to "refused", "reason" to "locked") // as a step decided on a locked screen is
        else -> linkedMapOf<String, Any?>("status" to "stopped").also { m -> stopReason(cause, kind)?.let { m["reason"] = it } }
    }

    // ---- the batch ----

    /** The time limit of a batch and the last time it reached the server, both held while its question is open (batch.go clock). */
    private class Clock(var deadline: Long, var reached: Long) {
        // A steady clock may read any number, zero too: whether it is held is kept apart from when.
        private var holding = false
        private var held = 0L
        @Synchronized fun hold(now: Long) { held = now; holding = true }
        @Synchronized fun go(now: Long) { if (holding) { val d = now - held; deadline += d; reached += d; holding = false } }
        @Synchronized fun reach(now: Long) { if (!holding) reached = now }
        @Synchronized fun asking() = holding
        @Synchronized fun over(now: Long, server: Long): String? = when {
            holding -> null
            now > deadline -> "batch-time"
            now - reached > server -> "server-lost"
            else -> null
        }
    }

    fun batch(j: ServerJob, steps: List<BatchStep>, ps: PhoneScreen, kind: Kind) {
        val settings = a.settingsNow()
        val shot = arrayOf(shotFor(j, ps))
        val stop = a.stopFor(j.id)
        a.acting(j, true)
        val clk = Clock(ms() + a.batchLimitMs, ms())
        val at = AtomicInteger(0)
        val acts = AtomicBoolean(false)
        val over = AtomicBoolean(false)
        val watch = Thread({ watch(j, stop, clk, at, acts, over) }, "sleutel-batch-watch").apply { isDaemon = true; start() }
        val out = ArrayList<Map<String, Any?>>()
        var asked = false
        var answer: Answer? = null
        val bound = HashMap<Int, Facts>()
        var via = ""
        val pictures = IntArray(1)
        var framed = false
        val typed = ArrayList<String>()
        val summary = ArrayList<String>()
        var stoppedBy: String? = null
        fun stopNow(k: Kind?): Map<String, Any?> { stoppedBy = a.causeOf(j.id); return stopStep(stoppedBy, k) }
        try {
            for ((i, s) in steps.withIndex()) {
                at.set(i)
                if (stop.stopped) { out += stopNow(s.kind); break }
                var f = factsOf(s, shot[0], ps, blankedNow())
                if (f.fails != null) { out += failed(f.fails); break }
                val b = bound[i]
                val d = decideStep(j, s, f, b)
                if (d.result == "refuse") { out += refusedStep(d, f); break }
                if (d.result == "ask" && b == null) {
                    // Asks now, but did not when the question was asked: not what the person saw.
                    if (asked) { out += linkedMapOf<String, Any?>("status" to "refused", "reason" to "changed").also { m -> f.label?.let { m["text"] = it } }; break }
                    // The one question: this step and every later one that asks, each with what it meets now.
                    val fs = HashMap<Int, Facts>()
                    fs[i] = f
                    val question = arrayListOf(i)
                    for (k in i + 1 until steps.size) {
                        val fk = factsOf(steps[k], shot[0], ps, blankedNow())
                        if (fk.fails != null) continue // it fails at its turn
                        if (decideStep(j, steps[k], fk, null).result == "ask") { question += k; fs[k] = fk }
                    }
                    clk.hold(ms())
                    a.stateQuiet(j.id, "asking")
                    val q = Questions.batch(JobInfo(j.chatTitle, j.to, j.from, j.tainted), steps.mapIndexed { k, st -> StepFacts(st, fs[k]?.label, fs[k]?.terminal != null, fs[k]?.keyboard == true) },
                        question, settings, labels(ps, settings.blanked))
                    val ans = a.askNow(q, j, stop)
                    clk.go(ms())
                    asked = true
                    answer = ans
                    if (ans == null || stop.stopped) { out += stopNow(s.kind); break }
                    if (!ans.allows()) { out += mapOf("status" to if (ans == Answer.TIMEOUT) "timeout" else "denied"); break }
                    for (k in question) bound[k] = fs[k]!!
                    if (ans == Answer.CHAT) for (kd in question.mapNotNull { steps[it].kind }.distinct()) {
                        a.grants.add(ChatGrants.chatOf(j.chatId, j.from), kd, a.clockNow(), settings.chatMinutes * 60_000L)
                    }
                    if (a.stateQuiet(j.id, "running")) clk.reach(ms())
                    // Paused, turned off, a blanked app added, or the screen changed while the question was open: decided again.
                    f = factsOf(s, shot[0], ps, blankedNow())
                    if (f.fails != null) { out += failed(f.fails); break }
                    val d2 = decideStep(j, s, f, fs[i])
                    if (d2.result == "refuse") { out += refusedStep(d2, f); break }
                } else if (d.result == "allow" && via.isEmpty()) via = d.via ?: ""
                if (!framed) {
                    framed = true
                    frameOn(ps)
                    if (!asked && a.stateQuiet(j.id, "running")) clk.reach(ms())
                }
                summary += logLine(s, f)
                if (s.action == "type") typed += s.text
                if (stop.stopped) { out += stopNow(s.kind); break }
                acts.set(s.kind != null)
                var st = doStep(j, s, shot, ps, pictures, stop, settings)
                acts.set(false)
                // The phone locked while this step acted: it is refused as locked, also when its touch went on to its end.
                if ((stop.stopped && st["status"] != "done") || a.causeOf(j.id) == "locked") st = stopNow(s.kind)
                out += st
                if (st["status"] != "done") break
            }
        } finally {
            over.set(true)
            watch.join(1000)
            if (framed) frameLater(ps)
            a.acting(j, false)
            a.ended()
        }
        postBatch(j, steps, out, asked, answer, via, settings, summary, typed, stoppedBy, kind)
    }

    /** Keeps a batch within its limits: its state every 10 seconds, 60 seconds of time, 30 seconds without the server, and the lock while a step acts. */
    private fun watch(j: ServerJob, stop: Stop, clk: Clock, at: AtomicInteger, acts: AtomicBoolean, over: AtomicBoolean) {
        var next = ms() + a.stateEveryMs
        var nextLock = ms() + 200
        val telling = AtomicBoolean(false)
        while (!stop.await(20) && !over.get()) {
            val now = ms()
            if (now >= next && telling.compareAndSet(false, true)) {
                next = now + a.stateEveryMs
                // On a thread of its own: a request that hangs must not keep the limits from being checked.
                Thread {
                    try {
                        val ok = if (clk.asking()) a.stateQuiet(j.id, "asking") else a.stateQuiet(j.id, "running", at.get())
                        if (ok) clk.reach(ms())
                    } finally { telling.set(false) }
                }.apply { isDaemon = true }.start()
            }
            clk.over(now, a.serverLimitMs)?.let { a.stopWith(j.id, it, stop); return }
            // A phone that locks while a step acts ends the batch at once: its keys would go to the lock screen.
            if (now >= nextLock && acts.get()) {
                nextLock = now + 200
                if (a.phone.locked()) { a.stopWith(j.id, "locked", stop); return }
            }
        }
    }

    private fun doStep(j: ServerJob, s: BatchStep, shot: Array<Shot>, ps: PhoneScreen, pictures: IntArray, stop: Stop, settings: Settings): Map<String, Any?> {
        fun picture(region: Rect?): Map<String, Any?> {
            val got = capture(ps, region, Fit.DEFAULT, "", stop) ?: return stopped
            val (pic, why) = got
            pic ?: return failed(why!!)
            val data = pic.base64()
            if (pictures[0] + data.length > Screenshots.MAX_PICTURES) return failed(Screenshots.TOO_MANY)
            pictures[0] += data.length
            if (region == null) { shot[0] = Shot(screenRect(ps), pic.w, pic.h); keepShot(j, shot[0]) }
            return linkedMapOf("status" to "done", "image" to imageOf(pic, data))
        }
        return when (s.action) {
            "screenshot" -> picture(null)
            "zoom" -> {
                val r = s.region!!
                val part = shot[0].region(r[0], r[1], r[2], r[3]) ?: return failed("${r[0]}, ${r[1]} to ${r[2]}, ${r[3]} is no part of the last screenshot (${shot[0].w}×${shot[0].h}).")
                picture(part)
            }
            "screen_text" -> linkedMapOf("status" to "done", "text" to ScreenText.of(ps.tree(), blankedNow(), own, shot[0], settings.hideSecrets).text)
            "wait" -> if (stop.await(s.durationMs)) stopped else done
            else -> when (val p = Actions.plan(s, shot[0], ps.bounds(), ps.longPressTimeout())) {
                is Planned.Fails -> failed(p.words)
                is Planned.Do -> act(p.actions, ps, stop)
                is Planned.Screen -> failed(GESTURE_REFUSED)
            }
        }
    }

    /** Does a step's actions one after another, each checked by the guard right before the service sends it. */
    private fun act(actions: List<PhoneAction>, ps: PhoneScreen, stop: Stop): Map<String, Any?> {
        val h = ps.hands
        for (x in actions) {
            if (stop.stopped) return stopped
            val wins = try { ps.windows() } catch (e: Exception) { emptyList() }
            Guard.check(x, a.pending(), a.phone.locked(), wins, own)?.let { r ->
                return linkedMapOf<String, Any?>("status" to "refused", "reason" to r.reason).also { m -> r.words?.let { m["words"] = it } }
            }
            when (x) {
                is PhoneAction.Gesture -> {
                    if (!Guard.sane(x.strokes, ps.bounds())) return failed(GESTURE_REFUSED)
                    if (!h.gesture(x.strokes)) return if (stop.stopped) stopped else failed(GESTURE_CANCELLED)
                }
                is PhoneAction.Global -> if (!h.global(x.action)) return failed(KEY_REFUSED)
                is PhoneAction.Insert -> {
                    var route = Typing.route(h.focused(), x.text, h.ime())
                    if (route is TypeRoute.SetText && !h.setText(route.text, route.cursor)) route = Typing.refused(x.text, h.ime())
                    when (route) {
                        is TypeRoute.Commit -> if (!h.commit(route.text)) return failed(Typing.REFUSED)
                        is TypeRoute.Fails -> return failed(route.words)
                        is TypeRoute.SetText -> {}
                    }
                }
                PhoneAction.ImeEnter -> if (!h.imeEnter() && !(h.ime() && h.enterKey())) return failed(Typing.NO_RETURN)
                is PhoneAction.Wait -> if (stop.await(x.ms)) return stopped
            }
        }
        return done
    }

    /** A step as the log writes it: as the question names it, without the typed text, which the log keeps apart. */
    private fun logLine(s: BatchStep, f: Facts): String {
        var d = Questions.describe(StepFacts(s, f.label, f.terminal != null, f.keyboard)).replaceFirst(", in ", " in ")
        if (s.action == "type") d = d.substringBefore(':')
        d = d.removeSuffix(Questions.TERMINAL_NOTE)
        return d.replaceFirstChar { it.lowercaseChar() }
    }

    private fun stepWords(st: Map<String, Any?>, kind: Kind?): String {
        val reason = st["reason"] as String?
        val words = st["words"] as String?
        return when {
            st["status"] == "failed" || words != null -> words ?: ""
            st["status"] == "stopped" && reason == null -> "stopped in Sleutel"
            reason == "off" -> Agent.offWordsOf(kind ?: Kind.INPUT)
            reason != null -> Agent.reasonWordsOf(reason)
            else -> ""
        }
    }

    /** Posts what a batch came to (PROTOCOL.md, A result) and writes its line in the log, as the Go client's postBatch. */
    private fun postBatch(j: ServerJob, steps: List<BatchStep>, out: List<Map<String, Any?>>, asked: Boolean, answer: Answer?, viaIn: String, s: Settings,
                          summary: List<String>, typed: List<String>, stoppedBy: String?, kind: Kind) {
        var via = viaIn
        if (asked && answer?.allows() == true) via = answer.id
        val last = out.lastOrNull() ?: done
        val status = last["status"] as String
        val r = linkedMapOf<String, Any?>("job" to j.id, "status" to "done")
        if (status != "done") {
            r["status"] = status
            last["reason"]?.let { r["reason"] = it }
            last["words"]?.let { r["words"] = it }
        }
        if (via.isNotEmpty() && (status == "done" || status == "refused")) r["decision"] = via
        r["steps"] = out
        a.post(r)

        var what = summary.joinToString("; ")
        if (what.isNotEmpty()) what = what.replaceFirstChar { it.uppercaseChar() }
        var e = a.entry(j, kind).copy(what = what, typed = typed.joinToString(" · "))
        val lastKind = if (out.isEmpty()) kind else steps[out.size - 1].kind
        e = when {
            status == "denied" -> e.copy(decision = "Asked: not allowed")
            status == "timeout" -> e.copy(decision = "No answer")
            asked && answer?.allows() == true -> e.copy(decision = Agent.decisionWords(answer.id, true, s.chatMinutes))
            via.isNotEmpty() -> e.copy(decision = Agent.decisionWords(via, false, s.chatMinutes))
            status == "refused" && out.size == 1 -> e.copy(decision = "Not allowed: " + stepWords(last, steps[0].kind ?: kind))
            else -> e
        }
        if (status == "done") e = e.copy(result = "Done: ${out.size} of ${steps.size} actions")
        else if (!(status == "refused" && out.size == 1) && status != "denied" && status != "timeout") {
            val words = if (status == "stopped") hereWords(stoppedBy) ?: stepWords(last, lastKind) else stepWords(last, lastKind)
            e = e.copy(result = "Stopped at action ${out.size} of ${steps.size}: $words")
        }
        a.note(e)
    }
}

// The app at work, as the Go client's internal/agent: it takes the jobs the poll loop hears, decides each by the terms
// on this phone, asks the person in the app's own question screen when they say so, runs what was allowed in Termux,
// posts the result and writes the local log; and it carries out what the server says of the phone (revoked, cloned,
// restarted), the notification's Stop and Pause and a swipe that closes it, the page's Stop, and every change of the
// terms, of which only the app's own confirmation (a real touch) may widen any. Nothing the server or the page sends
// can widen the terms: they are read here, on the phone, for every job.
package io.github.ivenge.sleutel.core

import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/** A confirmation of the app's own: its title, lines, and the words of its two buttons; it takes only a real touch. */
data class Confirmation(val title: String, val lines: List<String>, val yes: String, val no: String)

/** The person at the phone: the question screen (announced by a notification) and the app's confirmations. */
interface Asker {
    /** Asks about a job; the answer, TIMEOUT when nobody answered in the question's time, null when the job was stopped meanwhile. */
    fun ask(q: Question, job: ServerJob, stop: Stop): Answer?
    fun confirm(c: Confirmation): Boolean
}

/** What the person at the phone is told: a notification for an event, the persistent notification's line. */
interface Notify {
    fun say(text: String)
    fun status(state: State, line: String)
}

/** What the phone says of itself now. */
interface Phone {
    fun locked(): Boolean
    /** Whether the Sleutel client accessibility service is on. */
    fun accessibility(): Boolean
    /** Whether Android shows this app's notifications: the permission, and the channels of the connection and of what Sleutel did. */
    fun notifies(): Boolean
}

class Agent(
    private val store: TermsStore, private val runner: CommandRunner, internal val asker: Asker, private val notify: Notify,
    private val log: Logbook, internal val phone: Phone, private val clock: () -> Long, private val zone: ZoneId = ZoneId.systemDefault(),
    /** The screen, hands and frame of the accessibility service while it is on; null while it is not. */
    private val screen: () -> PhoneScreen? = { null },
    /** The app's own package: its windows are black in screenshots and never tapped or typed in (§2.8). */
    private val own: String = "io.github.ivenge.sleutel",
) : LoopHandler {
    /** Whether a question or a confirmation of the app is open now: the service sends nothing meanwhile (§2.8). */
    @Volatile var pending: () -> Boolean = { false }
    // The limits of a batch (§1.7): 60 seconds, the question's time not counted; 30 seconds without the server; its
    // state every 10 seconds; the frame stays 2 seconds after Sleutel is done. Tests make them short.
    @Volatile var batchLimitMs = 60_000L
    @Volatile var serverLimitMs = 30_000L
    @Volatile var stateEveryMs = 10_000L
    @Volatile var frameLingerMs = 2_000L

    @Volatile var server: Server? = null
    /** Called when the pairing is forgotten, so that the Android layer deletes the Keystore's device key with it. */
    @Volatile var onForget: () -> Unit = {}

    private val lock = Any()
    private var st = DeviceState()
    private var cloned = false
    private var online = false
    private val queue = ArrayDeque<ServerJob>()
    private var current: ServerJob? = null
    private var asking = false
    private val stops = HashMap<String, Stop>()
    private val stopped = HashSet<String>()
    private val sent = LinkedHashMap<String, Pair<Map<String, Any?>, Long>>()
    private var lastEnd = 0L
    private val wake = Semaphore(0)
    val grants = ChatGrants()
    /** The job that acts on the screen now (a screenshot or a batch), and why a job was stopped by this phone: takeover, paused, off:<kinds>, or a limit of its batch. */
    private var actingId: String? = null
    private val causes = HashMap<String, String>()
    private val jobs = ScreenJobs(this, own)

    companion object {
        const val NOT_CHANGED = "The terms were not changed."
        const val WIDEN_IN_APP = TermsChange.WIDEN_IN_APP
        /** How long a result is tried and kept: as long as the server waits for a job it gave. */
        const val KEEP_MS = 10 * 60_000L
        private const val SHELL = "bash"
        private const val DAY = 86_400_000L

        fun offWordsOf(k: Kind) = offWords[k] ?: ""
        fun reasonWordsOf(reason: String) = reasonWords[reason] ?: Texts.stepWords(reason)
        private val offWords = mapOf(Kind.COMMANDS to "running commands is off", Kind.SCREEN to "seeing the screen is off", Kind.INPUT to "tapping and typing is off", Kind.FILES to "reading and writing files is off")
        private val reasonWords = mapOf("paused" to "Sleutel is paused here", "cloned" to "two programs answer with this phone's key", "bad-job" to "this client does not know that job", "expired" to "the job came too late")

        fun decisionWords(via: String, asked: Boolean, minutes: Int) = when {
            asked && via == "once" -> "Asked: allowed once"
            asked && via == "chat" -> "Asked: allowed this chat for $minutes minutes"
            via == "chat" -> "Chat grant"
            else -> "Standing grant"
        }

        fun resultWords(o: RunOutput, stopped: Boolean, words: String?): String {
            if (stopped) return "Stopped in Sleutel"
            var s = "exit ${o.exit}, " + String.format(Locale.ROOT, "%.1f", o.ms / 1000.0) + " s"
            if (o.timedOut) s += ", stopped at its time limit"
            if (o.binary) s += ", output not text"
            if (o.hidden > 0) s += ", ${o.hidden} hidden"
            if (words != null) s += ", $words"
            return s
        }
    }

    // ---- the state ----

    fun state(): DeviceState = synchronized(lock) { st }
    private fun settings() = state().terms.settings
    private fun host() = state().pairing?.origin?.let(Protocol::hostOf) ?: ""
    private fun name() = state().pairing?.name?.ifEmpty { null } ?: "this phone"

    private fun saveLocked() = store.save(st)

    internal fun termsNow(): Terms = synchronized(lock) { st.terms.terms.copy(cloned = cloned) }
    internal fun settingsNow() = settings()
    internal fun clockNow() = clock()

    internal fun note(e: LogEntry) = try { log.add(e) } catch (x: Exception) { /* a full disk must not stop what the person asked for */ }

    /** Reads the terms (a change by another program turns everything off and pauses), starts paused when a command ran when the app last ended, trims the log. */
    fun start() {
        val (s, said) = store.load()
        synchronized(lock) { st = s; if (said != null) saveLocked() }
        log.days = s.terms.settings.logDays
        log.leaveTypedOut = s.terms.settings.leaveTypedOut
        if (said != null) { note(LogEntry(from = "terms", event = said)); notify.say(said) }
        if (store.marked() != null) {
            synchronized(lock) { pauseLocked() }
            store.unmark()
            note(LogEntry(from = "restart", event = Texts.RESTARTED))
            notify.say(Texts.RESTARTED)
        }
        try { log.trim() } catch (e: Exception) { /* the log is kept as it is */ }
        pushStatus()
    }

    private fun pauseLocked() {
        st = st.copy(terms = st.terms.copy(terms = st.terms.terms.copy(paused = true)))
        grants.endAll()
        saveLocked()
    }

    // ---- the poll loop's handler ----

    override fun report(): Map<String, Any?> {
        val t = state().terms.terms
        val scopes = linkedMapOf<String, Any?>()
        val standing = linkedMapOf<String, Any?>()
        for (k in Kind.all) {
            val g = t.of(k)
            scopes[k.id] = g.scope.id
            if (g.scope == Scope.ALLOW) standing[k.id] = g.until
        }
        // The screen and tapping only while the Sleutel client accessibility service is on.
        val ps = screen()
        val rep = linkedMapOf<String, Any?>("terms" to scopes, "standing" to standing, "paused" to (t.paused || synchronized(lock) { cloned }), "locked" to phone.locked(),
            "shell" to SHELL, "workdir" to "~", "can" to listOf(Kind.COMMANDS.id))
        if (ps != null) {
            rep["can"] = listOf(Kind.COMMANDS.id, Kind.INPUT.id, Kind.SCREEN.id)
            ps.bounds().let { rep["screen"] = listOf(it.width, it.height) }
        }
        return rep
    }

    override fun jobs(jobs: List<ServerJob>) {
        synchronized(lock) { queue.addAll(jobs) }
        wake.release()
    }

    private fun queuedLocked(id: String) = current?.id == id || queue.any { it.id == id }

    /** The page's Stop: a question closes, a command ends with its group, a job that waits never runs; a job that is not here gets its result again, or stopped. */
    override fun cancel(ids: List<String>) {
        val toStop = ArrayList<Stop>()
        val again = ArrayList<Map<String, Any?>>()
        synchronized(lock) {
            for (id in ids) {
                val s = stops[id]
                if (s != null) toStop += s
                else if (!queuedLocked(id)) {
                    val kept = sent[id]
                    if (kept != null) again += kept.first else if (id !in stopped) again += mapOf("job" to id, "status" to "stopped")
                }
                stopped += id
            }
        }
        toStop.forEach { it.stop() }
        again.forEach { post(it) }
    }

    override fun restarted(job: String) {
        synchronized(lock) { pauseLocked() }
        note(LogEntry(from = "restart", event = Texts.RESTARTED))
        notify.say(Texts.RESTARTED)
        pushStatus()
    }

    override fun cloned() {
        synchronized(lock) { cloned = true; pauseLocked() }
        stopEverything()
        val text = "Two programs answer as “${Show.oneLine(name())}”. Its key may have been copied. Unpair it, then pair it again."
        note(LogEntry(from = "server", event = text))
        notify.say(text)
        pushStatus()
    }

    override fun revoked() {
        stopEverything()
        forget()
        note(LogEntry(from = "server", event = Texts.UNPAIRED))
        notify.say(Texts.UNPAIRED)
        pushStatus()
    }

    override fun connected(on: Boolean) {
        synchronized(lock) { online = on }
        pushStatus()
    }

    private fun forget() {
        synchronized(lock) {
            st = DeviceState()
            cloned = false
            grants.endAll()
            saveLocked()
        }
        onForget()
    }

    private fun stopEverything() {
        val all = synchronized(lock) {
            queue.forEach { stopped += it.id }
            // Also the job at hand, between its question and its start: its Stop is registered only once it starts.
            current?.let { stopped += it.id }
            stops.values.toList()
        }
        all.forEach { it.stop() }
        grants.endAll()
    }

    // ---- jobs ----

    /** Does every job that waits, one after another, on this thread (the connection's worker, and the tests). */
    fun drain() {
        while (true) {
            val j = synchronized(lock) { queue.removeFirstOrNull()?.also { current = it } } ?: return
            pushStatus()
            try { handle(j) } finally {
                synchronized(lock) { current = null; asking = false; stopped -= j.id; stops -= j.id; causes -= j.id }
                pushStatus()
            }
        }
    }

    /** The worker of the connection: does the jobs as they come until stopped. */
    fun work(ended: () -> Boolean) {
        while (!ended()) {
            drain()
            wake.tryAcquire(1, TimeUnit.SECONDS)
        }
    }

    private fun isStopped(id: String) = synchronized(lock) { id in stopped }

    internal fun stopFor(id: String): Stop {
        val s = Stop()
        val already = synchronized(lock) { stops[id] = s; id in stopped }
        if (already) s.stop()
        return s
    }

    internal fun entry(j: ServerJob, kind: Kind) = LogEntry(chat = j.chatId, title = j.chatTitle, private = j.private, from = j.from, kind = kind.id, act = j.doing, what = j.command)

    /** Posts a result. One that does not reach the server is sent again after 1, 2, 4 … 30 seconds, for 10 minutes at most; it is kept for a cancel meanwhile. */
    internal fun post(r: Map<String, Any?>) {
        val id = r["job"] as? String ?: return
        val t = clock()
        synchronized(lock) {
            sent.entries.removeAll { t - it.value.second > KEEP_MS }
            while (sent.size > 200) sent.remove(sent.keys.first())
            sent[id] = r to t
        }
        if (send(r)) return
        Thread {
            var wait = 1000L
            while (clock() - t < KEEP_MS) {
                Thread.sleep(wait)
                if (send(r)) return@Thread
                wait = minOf(2 * wait, 30_000)
            }
        }.apply { isDaemon = true }.start()
    }

    // Sends a result once; says whether that is done with (taken, or refused for good: unpaired, cloned).
    private fun send(r: Map<String, Any?>): Boolean {
        val s = server ?: return true
        return try {
            val cancels = s.post(r)
            if (cancels.isNotEmpty()) Thread { cancel(cancels) }.start()
            true
        } catch (e: ClientError) {
            e.why !in setOf(Why.UNREACHABLE, Why.STATUS, Why.NOT_SLEUTEL, Why.CHALLENGE, Why.BUSY)
        }
    }

    private fun postState(job: String, state: String) {
        val cancels = try { server?.state(job, state) ?: emptyList() } catch (e: ClientError) { emptyList() }
        if (cancels.isNotEmpty()) cancel(cancels)
    }

    internal fun refuse(j: ServerJob, reason: String, kind: Kind) {
        post(mapOf("job" to j.id, "status" to "refused", "reason" to reason))
        val words = if (reason == "off") offWords[kind] else reasonWords[reason] ?: Texts.stepWords(reason)
        note(entry(j, kind).copy(decision = "Not allowed: $words"))
    }

    private fun refuseWords(j: ServerJob, reason: String, words: String, kind: Kind) {
        post(mapOf("job" to j.id, "status" to "refused", "reason" to reason, "words" to words))
        note(entry(j, kind).copy(decision = "Not allowed: $words"))
    }

    private fun handle(j: ServerJob) {
        if (isStopped(j.id)) { post(mapOf("job" to j.id, "status" to "stopped")); return }
        when (j.doing) {
            "run" -> if (j.command.isBlank() || !Protocol.isJobId(j.id)) return refuse(j, "bad-job", Kind.COMMANDS)
            "screenshot", "batch" -> return screen(j)
            "files" -> return refuse(j, "off", Kind.FILES)
            else -> return refuse(j, "bad-job", Kind.COMMANDS)
        }
        val (d, planted) = decide(j)
        if (d.result == "refuse") return refuse(j, d.reason!!, Kind.COMMANDS)
        var via = d.via ?: ""
        val asked = d.result == "ask"
        val s = settings()
        if (asked) {
            val (answer, wasStopped) = ask(j, s, planted)
            if (notAllowed(j, answer, wasStopped)) return
            via = answer.id
            if (answer == Answer.CHAT) grants.add(ChatGrants.chatOf(j.chatId, j.from), Kind.COMMANDS, clock(), s.chatMinutes * 60_000L)
            // Paused, turned off or unpaired while the question was open: the answer no longer counts.
            val again = decide(j).first
            if (again.result == "refuse") return refuse(j, again.reason!!, Kind.COMMANDS)
        }
        run(j, via, asked, s)
    }

    /**
     * decide() for a command now. planted: the program a standing grant with prefixes would allow but for Termux's files,
     * for the question to say why it asks. A standing grant's only sign on a phone is the notice that the command ran
     * (§1.8): while Android shows none of this app's notifications, it asks instead, so nothing runs unseen.
     */
    private fun decide(j: ServerJob): Pair<Decision, String?> {
        val t = synchronized(lock) { st.terms.terms.copy(cloned = cloned) }
        val now = clock()
        val words = Plain.words(j.command, SHELL)
        val job = Job(Kind.COMMANDS, j.command, SHELL, ChatGrants.chatOf(j.chatId, j.from), j.tainted, changeable = Termux.PROGRAMS_CHANGEABLE && !words.isNullOrEmpty())
        val list = grants.forJob(j.chatId, j.from, now)
        val d = Decide.decide(t, list, job, Step(), now)
        var planted: String? = null
        if (d.result == "ask" && job.changeable) {
            val was = Decide.decide(t, list, job.copy(changeable = false), Step(), now)
            if (was.result == "allow" && was.via == "standing") planted = words!![0]
        }
        if (d.result == "allow" && d.via == "standing" && !phone.notifies()) return Decision.ASK to null
        return d to planted
    }

    private fun ask(j: ServerJob, s: Settings, planted: String?): Pair<Answer, Boolean> {
        postState(j.id, "asking")
        val q = Questions.command(JobInfo(j.chatTitle, j.to, j.from, j.tainted), host(), j.command, s, planted)
        val stop = stopFor(j.id)
        synchronized(lock) { asking = true }
        pushStatus()
        val a = try { asker.ask(q, j, stop) } finally { synchronized(lock) { asking = false; stops -= j.id } }
        pushStatus()
        return (a ?: Answer.NO) to (a == null || isStopped(j.id))
    }

    internal fun notAllowed(j: ServerJob, answer: Answer, wasStopped: Boolean, kind: Kind = Kind.COMMANDS): Boolean {
        val (status, words) = when {
            wasStopped -> "stopped" to "Stopped in Sleutel"
            answer == Answer.TIMEOUT -> "timeout" to "No answer"
            !answer.allows() -> "denied" to "Asked: not allowed"
            else -> return false
        }
        post(mapOf("job" to j.id, "status" to status))
        note(entry(j, kind).copy(decision = words))
        return true
    }

    // ---- what the screen jobs (ScreenJobs) use of the agent ----

    /** Asks with the job's own stop, which stays the job's for what comes after the question. */
    internal fun askNow(q: Question, j: ServerJob, stop: Stop): Answer? {
        synchronized(lock) { asking = true }
        pushStatus()
        try { return asker.ask(q, j, stop) } finally { synchronized(lock) { asking = false }; pushStatus() }
    }

    /** Tells the server the state of a job; says whether it was reached. */
    internal fun stateQuiet(job: String, state: String, step: Int? = null): Boolean = try {
        val cancels = server?.state(job, state, step) ?: return false
        if (cancels.isNotEmpty()) Thread { cancel(cancels) }.apply { isDaemon = true }.start()
        true
    } catch (e: ClientError) { false }

    internal fun acting(j: ServerJob, on: Boolean) {
        synchronized(lock) { actingId = if (on) j.id else null }
        pushStatus()
    }

    internal fun ended() = synchronized(lock) { lastEnd = clock() }

    internal fun causeOf(id: String): String? = synchronized(lock) { causes[id] }

    /** Stops a job for a reason of this phone's; the first reason given is the one it keeps. */
    internal fun stopWith(id: String, cause: String, stop: Stop) {
        synchronized(lock) { causes.putIfAbsent(id, cause) }
        stop.stop()
    }

    /** Stops the job that acts on the screen now, for a reason of this phone's: a pause, a kind turned off (§1.8). */
    private fun stopActing(cause: String) {
        val s = synchronized(lock) { val id = actingId ?: return; causes.putIfAbsent(id, cause); stops[id] }
        s?.stop()
    }

    private fun run(j: ServerJob, via: String, asked: Boolean, s: Settings) {
        postState(j.id, "running")
        val stop = stopFor(j.id)
        if (stopped(j, stop)) return // stopped between its question and its start (the page's Stop, Stop on the phone): nothing runs
        // Termux makes its folder first, which takes seconds the first time after each start of the app; a Stop, a pause,
        // commands turned off or an unpairing in those seconds must still keep the command out of Termux.
        runner.prepare()?.let { return termuxSaidNo(j, it, via, asked, s) }
        if (stopped(j, stop)) return
        // Paused, turned off or unpaired while the server heard "running" or Termux made its folder: decided once more,
        // right before the command goes to Termux, now that a Stop reaches it.
        decide(j).first.takeIf { it.result == "refuse" }?.let { return refuse(j, it.reason!!, Kind.COMMANDS) }
        store.mark(j.id)
        val r = try { runner.run(j.id, j.command, Termux.limitMs(j.timeout), s.hideSecrets, stop) } finally {
            store.unmark()
            synchronized(lock) { stops -= j.id; lastEnd = clock() }
        }
        r.refusal?.let { return termuxSaidNo(j, it, via, asked, s) }
        // Stopped right before it would have gone to Termux: nothing ran, so there is no output to post.
        if (r.output == null && r.stopped) { post(mapOf("job" to j.id, "status" to "stopped")); note(entry(j, Kind.COMMANDS).copy(decision = "Stopped in Sleutel")); return }
        val out = r.output ?: RunOutput("", -1, 0, timedOut = false, clipped = false, hidden = 0, binary = false)
        val wasStopped = r.stopped || stop.stopped
        val result = linkedMapOf<String, Any?>("job" to j.id, "status" to if (wasStopped) "stopped" else "done", "decision" to via,
            "output" to linkedMapOf("text" to out.text, "exit" to out.exit, "ms" to out.ms, "timedOut" to out.timedOut, "clipped" to out.clipped, "hidden" to out.hidden, "left" to out.left, "binary" to out.binary))
        r.words?.let { result["words"] = it }
        post(result)
        note(entry(j, Kind.COMMANDS).copy(decision = decisionWords(via, asked, s.chatMinutes), result = resultWords(out, wasStopped, r.words)))
        if (!asked && !wasStopped) notify.say(ranText(j, via))
    }

    /** A job stopped before anything of it went to Termux: posted and written as stopped. */
    private fun stopped(j: ServerJob, stop: Stop): Boolean {
        if (!stop.stopped) return false
        post(mapOf("job" to j.id, "status" to "stopped"))
        note(entry(j, Kind.COMMANDS).copy(decision = "Stopped in Sleutel"))
        return true
    }

    /** Termux's no: not there, not allowed, allow-external-apps off (refused), or its own error (failed, in its words; the server keeps no reason "failed"). */
    private fun termuxSaidNo(j: ServerJob, no: Termux.Refusal, via: String, asked: Boolean, s: Settings) {
        if (no.reason != "failed") return refuseWords(j, no.reason, no.words, Kind.COMMANDS)
        post(mapOf("job" to j.id, "status" to "failed", "words" to no.words))
        note(entry(j, Kind.COMMANDS).copy(decision = decisionWords(via, asked, s.chatMinutes), result = "Failed: " + no.words))
    }

    /** The notification of a command that ran under a grant, without a question (§1.8). */
    private fun ranText(j: ServerJob, via: String): String {
        var cmd = j.command.substringBefore('\n')
        if (cmd.codePointCount(0, cmd.length) > 60) cmd = cmd.substring(0, cmd.offsetByCodePoints(0, 60)) + "…"
        val now = clock()
        val how = if (via == "chat") {
            grants.forJob(j.chatId, j.from, now).firstOrNull { it.chat == ChatGrants.chatOf(j.chatId, j.from) && it.kind == Kind.COMMANDS }
                ?.let { "allowed in this chat until " + TermsChange.whenText(it.until, now, zone) } ?: "allowed in this chat for a while"
        } else "allowed until " + TermsChange.whenText(state().terms.terms.commands.until, now, zone)
        return "Sleutel ran “${Show.oneLine(cmd)}” for “${Show.oneLine(j.chatTitle)}” ($how)."
    }

    /** A screenshot or a batch: read, and done step by step by ScreenJobs while the accessibility service is on; else decided by the terms and refused. */
    private fun screen(j: ServerJob) {
        var kind = Kind.SCREEN
        var steps: List<BatchStep>? = null
        if (j.doing == "batch") {
            @Suppress("UNCHECKED_CAST")
            val raw = (j.act["steps"] as? List<*>)?.map { it as? Map<String, Any?> ?: emptyMap() } ?: emptyList()
            when (val b = BatchStep.batch(raw)) {
                is BatchStep.Batch.Bad -> return refuseWords(j, b.reason, b.words, Kind.INPUT)
                is BatchStep.Batch.Ok -> { steps = b.steps; if (b.steps.any { it.kind == Kind.INPUT }) kind = Kind.INPUT }
            }
        }
        val ps = screen()
        if (ps != null) return if (steps == null) jobs.screenshot(j, ps) else jobs.batch(j, steps, ps, kind)
        val t = synchronized(lock) { st.terms.terms.copy(cloned = cloned) }
        val now = clock()
        val d = Decide.decide(t, grants.forJob(j.chatId, j.from, now), Job(kind, chat = ChatGrants.chatOf(j.chatId, j.from), tainted = j.tainted), Step(locked = phone.locked()), now)
        if (d.result == "refuse") return refuse(j, d.reason!!, kind)
        refuseWords(j, "no-accessibility", Texts.stepWords("no-accessibility"), kind)
    }

    // ---- the person at the phone ----

    /** The persistent notification's state and line (§1.8). */
    fun status(): Pair<State, String> {
        val h = host()
        val s = synchronized(lock) {
            val c = current
            when {
                st.terms.terms.paused || cloned -> State.Paused
                c != null && asking -> State.Asking(c.chatTitle)
                c != null && actingId == c.id -> State.Acting(c.chatTitle)
                c != null -> State.Running(c.chatTitle)
                !online -> State.NotConnected
                else -> State.Idle
            }
        }
        return s to Texts.state(s, h)
    }

    private fun pushStatus() { val (s, line) = status(); notify.status(s, line) }

    /** The notification's Stop (and the overlay's Stop Sleutel): it stops what runs, ends every chat grant and pauses (§1.8). */
    fun stopNow() {
        synchronized(lock) { actingId?.let { causes.putIfAbsent(it, "takeover") }; pauseLocked() }
        stopEverything()
        jobs.frameOff(screen())
        note(LogEntry(from = "stop", event = "Stopped and paused"))
        notify.say(Texts.STOPPED)
        pushStatus()
    }

    /** Pause: it only narrows, so any source may; it stays paused until Resume in the app. */
    fun pause(src: Source): String? = changeTerms(state().terms.let { it.copy(terms = it.terms.copy(paused = true)) }, src)

    /** The person closed the persistent notification (Android 14 and later let them): the app pauses and says so. */
    fun swipedAway() {
        pause(Source.SWIPE)
        notify.say(Texts.SWIPED_AWAY)
    }

    /** Resume asks the app's own confirmation first. */
    fun resume(): String? = changeTerms(state().terms.let { it.copy(terms = it.terms.copy(paused = false)) }, Source.APP)

    /** Whether "Allow without asking until…" is offered for a kind here: for the screen and tapping only while the service that draws the frame is on (§1.8). */
    fun standing(kind: Kind) = kind == Kind.COMMANDS || screen() != null

    /** Why "Allow without asking until…" is not offered for the screen or tapping here (§1.8, §1.9). */
    fun noStanding(kind: Kind) = "Sleutel cannot show here when it acts, so it does not " + (if (kind == Kind.INPUT) "tap and type" else "see the screen") + " without asking."

    /** Whether the app's confirmation may ask for a widening now (a new pairing is one): not while Sleutel works here or within 30 seconds after. */
    fun mayWiden(): String? = synchronized(lock) { TermsChange.mayWiden(Source.APP, current != null, lastEnd, clock()) }

    /**
     * Changes the terms from a source. A narrowing is applied at once; a widening only after the app's own confirmation
     * said yes, never from a notification's action, and never while Sleutel works here (§2.8). Gives why not, or null.
     */
    fun changeTerms(next: TermsFile, src: Source): String? {
        val cur = state().terms
        val now = clock()
        val changes = TermsChange.changes(cur, next, now, zone)
        if (changes.isEmpty()) return null
        TermsChange.validateSettings(next.settings)?.let { return it }
        if (changes.any { it.widens }) {
            for (k in listOf(Kind.SCREEN, Kind.INPUT)) {
                val was = cur.terms.of(k); val g = next.terms.of(k)
                if (g.scope == Scope.ALLOW && !standing(k) && (was.scope != Scope.ALLOW || g.until > was.until || g.set != was.set)) return noStanding(k)
            }
            val busy = { synchronized(lock) { TermsChange.mayWiden(src, current != null, lastEnd, clock()) } }
            busy()?.let { return it }
            TermsChange.validate(next, now)?.let { return it }
            val c = if (cur.terms.paused && !next.terms.paused && changes.size == 1) Confirmation(Texts.RESUME_QUESTION, emptyList(), Texts.RESUME_BUTTONS[0], Texts.RESUME_BUTTONS[1])
            else Confirmation("Change what Sleutel may do on this phone?", TermsChange.confirmation(cur, next, now, zone), "Allow", "Cancel")
            if (!asker.confirm(c)) return NOT_CHANGED
            busy()?.let { return it } // Sleutel began to work here while the confirmation was open
        }
        synchronized(lock) {
            st = st.copy(terms = next)
            if (next.terms.paused) grants.endAll()
            saveLocked()
        }
        log.days = next.settings.logDays
        log.leaveTypedOut = next.settings.leaveTypedOut
        // A pause, or the screen or tapping turned Off, ends what acts on the screen at once (§1.8).
        val off = listOf(Kind.SCREEN, Kind.INPUT).filter { cur.terms.of(it).scope != Scope.OFF && next.terms.of(it).scope == Scope.OFF }
        when {
            next.terms.paused && !cur.terms.paused -> stopActing("paused")
            off.isNotEmpty() -> stopActing("off:" + off.joinToString(",") { it.id })
        }
        for (c in changes) note(LogEntry(from = "terms", event = c.line(src)))
        pushStatus()
        return null
    }

    /** Empties the log, once the app's own confirmation asked; the clearing itself is its first new line. */
    fun clearLog() {
        log.clear()
        note(LogEntry(from = "terms", event = "The log was cleared (${Source.APP.where})"))
    }

    /** A new pairing: its terms start with everything off (§1.3). */
    fun setPairing(p: PairingInfo) {
        synchronized(lock) {
            st = DeviceState(TermsFile.defaults(), p)
            cloned = false
            grants.endAll()
            saveLocked()
        }
        note(LogEntry(from = "pairing", event = "Paired with ${Protocol.hostOf(p.origin)} as “${p.name}”"))
        pushStatus()
    }

    /** Unpairs this phone from its side: it stops everything, says bye (signed), and deletes the key and the terms whether or not the server answered. Gives the text to show when it was not reached. */
    fun unpair(): String? {
        val n = name()
        stopEverything()
        val told = try { server?.bye(); true } catch (e: Exception) { false }
        forget()
        note(LogEntry(from = "pairing", event = "Unpaired on this phone"))
        pushStatus()
        return if (told) null else "Sleutel could not be reached. Unpair “${Show.oneLine(n)}” there too: Settings › Computer › Paired devices."
    }
}

// See the screen and Tap and type on a phone, as the Go client's agent does a screenshot and a batch (DESIGN
// device-control §1.6, §1.7, §2.3, §2.8, §4.4, §5.4, §6.5; PROTOCOL.md, A screenshot and A batch): each step decided by
// the terms on this phone at its own turn with what is on the screen then, one question for the steps that ask, the
// blanked apps and the app itself black and never touched, Termux decided as Run commands too, the lock, the limits of a
// batch, the frame, and the answers and log lines the server and the person get.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ScreenJobsTest {
    private val hour = 3_600_000L
    private val own = FakeScreen.OWN

    private inner class Fixture(terms: Terms = Terms(screen = Grant(Scope.ASK), input = Grant(Scope.ASK)), settings: Settings = Settings(), service: Boolean = true) {
        val clock = FakeClock()
        val dir = tempDir()
        val store = TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer())
        val log = Logbook(File(dir, "log.jsonl"), clock::read)
        val server = FakeServer()
        val asker = FakeAsker()
        val notify = FakeNotify()
        val phone = FakePhone(accessibility = service)
        val screen = FakeScreen()
        val agent: Agent

        init {
            store.save(DeviceState(TermsFile(terms, settings), PairingInfo("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "Phone", clock.now)))
            agent = Agent(store, FakeRunner(), asker, notify, log, phone, clock::read, java.time.ZoneOffset.UTC, screen = { if (service) screen else null }, own = own)
            agent.server = server
            agent.frameLingerMs = 20
            agent.start()
        }

        fun run(vararg jobs: ServerJob) { agent.jobs(jobs.toList()); agent.drain() }
        fun lines() = log.read().map { Logbook.line(it, clock.now, java.time.ZoneOffset.UTC) }
        fun steps() = server.last()["steps"] as List<*>
    }

    private fun batch(vararg steps: Map<String, Any?>, space: List<Long>? = listOf(655L, 1456L), id: String = "j-3f9k2m8qa1b2") =
        job(id = id, act = linkedMapOf<String, Any?>("do" to "batch", "steps" to steps.toList()).also { m -> space?.let { m["space"] = it } })

    private fun tap(x: Long, y: Long) = mapOf("do" to "left_click", "coordinate" to listOf(x, y))
    private val shot = Shot(Rect(0, 0, 1080, 2400), 655, 1456)
    private fun at(x: Int, y: Int) = shot.point(x, y)!!.let { "${it.first},${it.second}" }
    private fun standing(now: Long) = Grant(Scope.ALLOW, set = now, until = now + hour)

    @Test fun aScreenshotIsDecidedAskedAndTakenWithTheBlankedAppsAndTheAppItselfBlack() {
        val f = Fixture(settings = Settings(blanked = listOf("org.example.bank")))
        f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, focused = true, id = 7),
            Window("org.example.bank", Rect(0, 1200, 1080, 2400), 2, id = 8), Window(own, Rect(1000, 0, 1080, 60), 9, id = 9))
        f.run(job(act = mapOf("do" to "screenshot")))
        val q = f.asker.asked.single()
        assertEquals("Sleutel asks to see your screen", q.title)
        assertEquals(listOf("For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic.", "Blanked apps stay black: Bank."), q.lines)
        val r = f.server.last()
        assertEquals(listOf("job", "status", "decision", "image"), r.keys.toList())
        assertEquals("done" to "once", r["status"] to r["decision"])
        @Suppress("UNCHECKED_CAST") val img = r["image"] as Map<String, Any?>
        assertEquals(655L to 1456L, (img["w"] as Number).toLong() to (img["h"] as Number).toLong())
        val raster = f.screen.lastRaster!!
        assertEquals("the bank is black", PixelRaster.BLACK, raster.at(500, 2000))
        assertEquals("the frame's button is black", PixelRaster.BLACK, raster.at(1040, 30))
        assertEquals(PixelRaster.WHITE, raster.at(500, 500))
        assertEquals(listOf("j-3f9k2m8qa1b2 asking", "j-3f9k2m8qa1b2 running"), f.server.states)
        assertTrue(f.lines().single(), f.lines().single().matches(Regex("Today \\d\\d:\\d\\d   Plan the trip   See the screen   Screenshot 655×1456, \\d+ KB   Asked: allowed once")))
        assertEquals("the frame shows while Sleutel takes it", "show", f.screen.frame.calls.first())
        waitFor("the frame to go a moment after") { !f.screen.frame.showing }
        assertTrue("the raster is let go", raster.released)
    }

    @Test fun aScreenshotIsRefusedWhenTheTermsSayOrThePhoneIsLockedOrTheServiceIsOff() {
        val off = Fixture(Terms())
        off.run(job(act = mapOf("do" to "screenshot")))
        assertEquals("off", off.server.last()["reason"])
        val locked = Fixture()
        locked.phone.locked = true
        locked.run(job(act = mapOf("do" to "screenshot")))
        assertEquals(mapOf("job" to "j-3f9k2m8qa1b2", "status" to "refused", "reason" to "locked"), locked.server.last())
        val noService = Fixture(service = false)
        noService.run(job(act = mapOf("do" to "screenshot")))
        assertEquals("no-accessibility", noService.server.last()["reason"])
        assertTrue(off.asker.asked.isEmpty() && locked.asker.asked.isEmpty() && noService.asker.asked.isEmpty())
        assertNull("nothing was taken", off.screen.lastRaster ?: locked.screen.lastRaster ?: noService.screen.lastRaster)
    }

    @Test fun androidSayingTooFastIsWaitedOutOnceAndAnyOtherErrorIsTheStepsWords() {
        val f = Fixture(Terms(screen = standing(FakeClock().now)))
        f.screen.shots += Taken.Error(Screenshots.ERROR_INTERVAL_SHORT)
        val t0 = System.currentTimeMillis()
        f.run(job(act = mapOf("do" to "screenshot")))
        assertTrue("it waited a second", System.currentTimeMillis() - t0 >= 900)
        assertEquals("done" to "standing", f.server.last()["status"] to f.server.last()["decision"])
        f.screen.shots += Taken.Error(Screenshots.ERROR_SECURE_WINDOW)
        f.run(job(id = "j-3f9k2m8qa1b3", act = mapOf("do" to "screenshot")))
        assertEquals(mapOf("job" to "j-3f9k2m8qa1b3", "status" to "failed", "decision" to "standing", "words" to Screenshots.words(Screenshots.ERROR_SECURE_WINDOW)), f.server.last())
        assertTrue(f.lines().last().endsWith("Standing grant   Not taken: " + Screenshots.words(Screenshots.ERROR_SECURE_WINDOW)))
    }

    @Test fun aBatchThatTapsTypesAndPressesReturnIsAskedOnceAndDoneStepByStep() {
        val f = Fixture()
        f.run(batch(tap(328, 728), mapOf("do" to "type", "text" to "hi"), mapOf("do" to "key", "text" to "Return"), mapOf("do" to "screenshot")))
        val q = f.asker.asked.single()
        assertEquals("Sleutel asks to tap and type", q.title)
        assertEquals("1. Tap at 328, 728, in Notes\n2. Type 2 characters into Notes: hi\n3. Press Return in Notes\n4. Take a screenshot", q.box!!.text)
        assertEquals("Allow these 4", q.buttons[0])
        assertEquals(listOf("gesture ${at(328, 728)}@0+50", "setText hi|2", "imeEnter"), f.screen.hands.calls)
        val r = f.server.last()
        assertEquals("done" to "once", r["status"] to r["decision"])
        val steps = f.steps()
        assertEquals(listOf("done", "done", "done", "done"), steps.map { (it as Map<*, *>)["status"] })
        assertTrue((steps[3] as Map<*, *>).containsKey("image"))
        assertEquals(listOf("j-3f9k2m8qa1b2 asking", "j-3f9k2m8qa1b2 running"), f.server.states.take(2))
        assertTrue(f.lines().single(), f.lines().single().startsWith("Today 08:06   Plan the trip   Tap and type   Tap at 328, 728 in Notes; type 2 characters into Notes; press Return in Notes; take a screenshot · typed: hi   Asked: allowed once   Done: 4 of 4 actions"))
        assertEquals("show", f.screen.frame.calls.first())
    }

    @Test fun aTapIntoABlankedAppOrIntoTheAppItselfIsRefusedAndNothingIsSent() {
        val f = Fixture(Terms(input = standing(FakeClock().now), screen = standing(FakeClock().now)), Settings(blanked = listOf("org.example.bank")))
        f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, focused = true, id = 7),
            Window("org.example.bank", Rect(0, 1200, 1080, 2400), 2, id = 8), Window(own, Rect(1000, 0, 1080, 60), 9, id = 9))
        f.run(batch(tap(300, 1000)))
        assertEquals(mapOf("status" to "refused", "reason" to "blanked", "text" to "Bank"), f.steps().single())
        f.screen.wins = f.screen.wins + Window(null, Rect(0, 600, 1080, 700), 5, id = 11)
        f.run(batch(tap(300, 390), id = "j-3f9k2m8qa1b5"))
        assertEquals("a window whose app Android does not name, while apps are blanked", mapOf("status" to "refused", "reason" to "blanked"), f.steps().single())
        f.run(batch(tap(640, 10), id = "j-3f9k2m8qa1b3"))
        assertEquals("the app's own window is never named", mapOf("status" to "refused", "reason" to "own"), f.steps().single())
        // The app itself has the keyboard: no key and no text.
        f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, id = 7), Window(own, Rect(0, 0, 1080, 2400), 3, focused = true, id = 10))
        f.run(batch(mapOf("do" to "key", "text" to "Back"), id = "j-3f9k2m8qa1b4"))
        assertEquals("own", (f.steps().single() as Map<*, *>)["reason"])
        assertEquals(emptyList<String>(), f.screen.hands.calls)
        assertEquals(listOf("refused", "refused", "refused", "refused"), f.server.results.map { it["status"] })
        assertEquals("Not allowed: that app is blanked", f.log.read().first().decision)
    }

    @Test fun typingIntoTermuxIsDecidedAsRunCommandsToo() {
        val off = Fixture(Terms(input = standing(FakeClock().now)))
        off.screen.wins = listOf(Window("com.termux", Rect(0, 0, 1080, 2400), 1, focused = true, id = 5))
        off.run(batch(mapOf("do" to "type", "text" to "ls")))
        assertEquals(mapOf("status" to "refused", "reason" to "terminal", "text" to "Termux"), off.steps().single())
        // With Run commands on Ask, the standing grant of tapping does not hold into a terminal: it is asked, and the question says so.
        val ask = Fixture(Terms(commands = Grant(Scope.ASK), input = standing(FakeClock().now)))
        ask.screen.wins = off.screen.wins
        ask.screen.hands.field = Field("com.termux", editable = true, password = false, text = "", selStart = 0, selEnd = 0, showingHint = false)
        ask.run(batch(mapOf("do" to "type", "text" to "rm -rf ~")))
        val q = ask.asker.asked.single()
        assertTrue(q.box!!.text, q.box!!.text.endsWith("⟵ typing into a terminal runs commands"))
        assertTrue(q.notes.toString(), q.notes.any { it.contains("deletes many files or a disk") })
        assertEquals(listOf("setText rm -rf ~|8"), ask.screen.hands.calls)
    }

    @Test fun anotherWindowThereByTheStepsTurnIsChangedAndNothingIsSentToIt() {
        val f = Fixture()
        f.screen.hands.onGesture = { f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, focused = true, id = 8)) }
        f.run(batch(tap(10, 10), tap(20, 20)))
        assertEquals(listOf("done", "refused"), f.steps().map { (it as Map<*, *>)["status"] })
        assertEquals(mapOf("status" to "refused", "reason" to "changed", "text" to "Notes"), f.steps()[1])
        assertEquals(1, f.screen.hands.calls.size)
        assertEquals("refused" to "changed", f.server.last()["status"] to f.server.last()["reason"])
        assertEquals("once", f.server.last()["decision"])
    }

    @Test fun anAppBlankedWhileTheQuestionIsOpenIsNotTappedAfterTheAnswer() {
        val f = Fixture()
        // The person blanks the app the question named while it is open (a narrowing: at once), then allows the batch.
        f.asker.onAsk = { f.agent.changeTerms(f.agent.state().terms.let { it.copy(settings = it.settings.copy(blanked = listOf("org.example.notes"))) }, Source.APP) }
        f.run(batch(tap(10, 10)))
        assertEquals(mapOf("status" to "refused", "reason" to "blanked", "text" to "Notes"), f.steps().single())
        assertTrue(f.screen.hands.calls.isEmpty())
    }

    @Test fun aPhoneThatLocksWhileATouchIsUnderWayEndsTheStepAsLocked() {
        val f = Fixture(Terms(input = standing(FakeClock().now)))
        f.screen.hands.onGesture = { f.phone.locked = true; Thread.sleep(600) }
        f.run(batch(tap(10, 10), tap(20, 20)))
        assertEquals(listOf(mapOf("status" to "refused", "reason" to "locked")), f.steps())
        assertEquals(1, f.screen.hands.calls.size)
    }

    @Test fun aNoOrNoAnswerEndsTheBatchAtThatStepAndNothingIsSent() {
        val no = Fixture()
        no.asker.answer = Answer.NO
        no.run(batch(tap(10, 10), tap(20, 20)))
        assertEquals(mapOf("job" to "j-3f9k2m8qa1b2", "status" to "denied", "steps" to listOf(mapOf("status" to "denied"))), no.server.last())
        assertTrue(no.lines().single().contains("Asked: not allowed"))
        val none = Fixture()
        none.asker.answer = Answer.TIMEOUT
        none.run(batch(tap(10, 10)))
        assertEquals("timeout", none.server.last()["status"])
        assertTrue(no.screen.hands.calls.isEmpty() && none.screen.hands.calls.isEmpty())
        assertTrue("no frame for a batch that did nothing", no.screen.frame.calls.isEmpty())
    }

    @Test fun aLockedPhoneIsRefusedAndOneThatLocksInTheMiddleOfAStepGetsNoMoreKeys() {
        val f = Fixture(Terms(input = standing(FakeClock().now)))
        f.phone.locked = true
        f.run(batch(tap(10, 10)))
        assertEquals(mapOf("status" to "refused", "reason" to "locked"), f.steps().single())
        f.phone.locked = false
        f.screen.hands.field = null
        val locking = object : Hands by f.screen.hands {
            override fun global(action: Int): Boolean { f.screen.hands.calls += "global $action"; f.phone.locked = true; return true }
        }
        val g = Fixture(Terms(input = standing(FakeClock().now)))
        val s2 = object : PhoneScreen by g.screen { override val hands: Hands = locking }
        val agent = Agent(g.store, FakeRunner(), g.asker, g.notify, g.log, f.phone, g.clock::read, java.time.ZoneOffset.UTC, screen = { s2 }, own = own)
        agent.server = g.server
        agent.start()
        agent.jobs(listOf(batch(mapOf("do" to "key", "text" to "Back", "repeat" to 3L), mapOf("do" to "type", "text" to "x"))))
        agent.drain()
        assertEquals("one Back, then the lock", listOf("global 1"), f.screen.hands.calls)
        assertEquals(listOf(mapOf("status" to "refused", "reason" to "locked")), g.server.last()["steps"])
    }

    @Test fun nothingIsSentWhileAQuestionOrAConfirmationOfTheAppIsOpen() {
        val f = Fixture(Terms(input = standing(FakeClock().now)))
        f.agent.pending = { true }
        f.run(batch(tap(10, 10)))
        assertEquals(mapOf("status" to "refused", "reason" to "own", "words" to Guard.ASKING), f.steps().single())
        assertTrue(f.screen.hands.calls.isEmpty())
    }

    @Test fun aStandingGrantActsWithoutAQuestionAndTheFrameShowsWhileItDoes() {
        val now = FakeClock().now
        val f = Fixture(Terms(input = standing(now), screen = standing(now)))
        assertTrue(f.agent.standing(Kind.SCREEN) && f.agent.standing(Kind.INPUT))
        f.screen.hands.onGesture = { assertTrue("the frame is up while Sleutel taps", f.screen.frame.showing) }
        f.run(batch(tap(10, 10), mapOf("do" to "scroll", "scroll_direction" to "down", "scroll_amount" to 2L)))
        assertTrue(f.asker.asked.isEmpty())
        assertEquals("done" to "standing", f.server.last()["status"] to f.server.last()["decision"])
        assertEquals(3, f.screen.hands.calls.size)
        assertEquals("running", f.server.states.first().substringAfter(' '))
        waitFor("the frame to go") { f.screen.frame.calls == listOf("show", "hide") }
        val noService = Fixture(service = false)
        assertFalse("no frame without the service: no standing grant for the screen", noService.agent.standing(Kind.SCREEN))
        assertTrue(noService.agent.standing(Kind.COMMANDS))
    }

    @Test fun aBatchStopsAtItsTimeWhenTheServerIsLostAndWhenStopSleutelIsTapped() {
        val now = FakeClock().now
        val wait = mapOf("do" to "wait", "duration" to 5.0)
        val slow = Fixture(Terms(input = standing(now)))
        slow.agent.batchLimitMs = 100
        slow.run(batch(wait))
        assertEquals(mapOf("status" to "stopped", "reason" to "batch-time"), slow.steps().single())

        val lost = Fixture(Terms(input = standing(now)))
        lost.agent.serverLimitMs = 100
        lost.agent.stateEveryMs = 20
        lost.agent.server = object : Server by lost.server { override fun state(job: String, state: String, step: Int?): List<String> = throw ClientError(Why.UNREACHABLE) }
        lost.run(batch(wait))
        assertEquals(mapOf("status" to "stopped", "reason" to "server-lost"), (lost.server.last()["steps"] as List<*>).single())

        val stop = Fixture(Terms(input = standing(now)))
        Thread { Thread.sleep(150); stop.agent.stopNow() }.start()
        stop.run(batch(wait, tap(10, 10)))
        assertEquals(mapOf("status" to "stopped", "reason" to "takeover"), stop.steps().single())
        assertTrue(stop.agent.state().terms.terms.paused)
        assertTrue(stop.screen.hands.calls.isEmpty())
    }

    @Test fun aPauseOrTappingTurnedOffOnThePhoneEndsTheBatchWithItsReason() {
        val now = FakeClock().now
        val wait = mapOf("do" to "wait", "duration" to 5.0)
        val p = Fixture(Terms(input = standing(now), screen = standing(now)))
        Thread { Thread.sleep(150); p.agent.pause(Source.NOTIFICATION) }.start()
        p.run(batch(wait))
        assertEquals(mapOf("status" to "stopped", "reason" to "paused"), p.steps().single())
        assertTrue(p.lines().last(), p.lines().last().contains("Stopped at action 1 of 1: Sleutel was paused on this phone"))
        val o = Fixture(Terms(input = standing(now), screen = standing(now)))
        Thread { Thread.sleep(150); o.agent.changeTerms(o.agent.state().terms.let { it.copy(terms = it.terms.with(Kind.INPUT, Grant(Scope.OFF))) }, Source.APP) }.start()
        o.run(batch(wait))
        assertEquals(mapOf("status" to "stopped", "reason" to "off"), o.steps().single())
        assertTrue(o.lines().last(), o.lines().last().contains("tapping and typing was turned off on this phone"))
    }

    @Test fun zoomAndScreenTextInABatchLeaveOutWhatMayNotBeSeen() {
        val now = FakeClock().now
        val f = Fixture(Terms(screen = standing(now)), Settings(blanked = listOf("org.example.bank")))
        f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, focused = true, id = 7), Window("org.example.bank", Rect(0, 1200, 1080, 2400), 2, id = 8))
        f.screen.nodes = listOf(
            WindowNodes("org.example.notes", 1, Node("android.widget.TextView", "Shopping list", null, Rect(0, 100, 1080, 200), "org.example.notes")),
            WindowNodes("org.example.bank", 2, Node("android.widget.TextView", "Balance 1000", null, Rect(0, 1300, 1080, 1400), "org.example.bank")),
        )
        f.run(batch(mapOf("do" to "zoom", "region" to listOf(0L, 0L, 328L, 728L)), mapOf("do" to "screen_text")))
        val steps = f.steps()
        @Suppress("UNCHECKED_CAST") val img = (steps[0] as Map<String, Any?>)["image"] as Map<String, Any?>
        assertEquals(541L to 1200L, (img["w"] as Number).toLong() to (img["h"] as Number).toLong())
        val text = (steps[1] as Map<*, *>)["text"] as String
        assertTrue(text, text.contains("“Shopping list”") && !text.contains("Balance") && text.contains(ScreenText.LEFT_OUT))
        val ops = f.screen.lastRaster!!.ops
        assertEquals("black 0,1200,1080,2400", ops.first())
        // The blanked app, then the frame's four strips, are black before the zoom crops.
        assertEquals(5, ops.indexOfFirst { it.startsWith("crop") })
        assertTrue(ops.take(5).all { it.startsWith("black") })
    }

    @Test fun thePicturesOfOneBatchHaveABudgetAndAPointOutsideTheShotFailsItsStep() {
        val now = FakeClock().now
        val f = Fixture(Terms(screen = standing(now), input = standing(now)))
        f.screen.onCapture = { f.screen.shots += Taken.Pic(PixelRaster(1080, 2400, sizeOf = { _, _, _ -> 2_900_000 })) }
        f.run(batch(*Array(10) { mapOf("do" to "screenshot") }))
        val st = f.steps().map { (it as Map<*, *>)["status"] }
        assertEquals(listOf("done", "done", "done", "done", "done", "done", "failed"), st)
        assertEquals(Screenshots.TOO_MANY, (f.steps().last() as Map<*, *>)["words"])

        val g = Fixture(Terms(input = standing(now)))
        g.run(batch(tap(700, 10)))
        assertEquals(mapOf("status" to "failed", "words" to "Not done: 700, 10 is outside the last screenshot (655×1456)."), g.steps().single())
        assertTrue(g.screen.hands.calls.isEmpty())
    }

    @Test fun thePhoneSaysItCanSeeAndTapOnlyWhileTheServiceIsOn() {
        val on = Fixture()
        assertEquals(listOf("commands", "input", "screen"), on.agent.report()["can"])
        assertEquals(listOf(1080, 2400), on.agent.report()["screen"])
        val off = Fixture(service = false)
        assertEquals(listOf("commands"), off.agent.report()["can"])
        assertFalse(off.agent.report().containsKey("screen"))
    }

    @Test fun theNotificationSaysSleutelUsesTheScreenWhileABatchActs() {
        val now = FakeClock().now
        val f = Fixture(Terms(input = standing(now)))
        f.screen.hands.onGesture = { assertEquals(Texts.state(State.Acting("Plan the trip"), "sleutel.example.org"), f.agent.status().second) }
        f.run(batch(tap(10, 10)))
        assertTrue(f.notify.lines.contains(Texts.state(State.Acting("Plan the trip"), "sleutel.example.org")))
        assertFalse("no longer acting once the batch is done", f.agent.status().first is State.Acting)
    }

    /** The soft keyboard: a window of its own app (TYPE_INPUT_METHOD) over the lower part; the app above it, made smaller for it, has the input focus. */
    private fun keyboardOver(app: String) = listOf(
        Window(app, Rect(0, 0, 1080, 1500), 1, focused = true, id = 7),
        Window("com.example.keyboard", Rect(0, 1500, 1080, 2400), 5, id = 11, ime = true),
    )

    // Pixel (327, 1200) of the 655x1456 shot is 539,1978 on the screen: one of the keyboard's keys.
    @Test fun aTapOnTheKeyboardIsDecidedAsTypingIntoTheAppThatHasTheFocus() {
        val now = FakeClock().now
        val off = Fixture(Terms(commands = Grant(Scope.OFF), input = standing(now), screen = standing(now)))
        off.screen.wins = keyboardOver("com.termux")
        off.run(batch(tap(327, 1200), tap(300, 1250), tap(600, 1400)))
        assertEquals("with Run commands Off, no key that types into Termux is tapped", mapOf("status" to "refused", "reason" to "terminal", "text" to "Termux"), off.steps().single())
        assertTrue(off.screen.hands.calls.isEmpty())
        val bank = Fixture(Terms(input = standing(now), screen = standing(now)), Settings(blanked = listOf("org.example.bank")))
        bank.screen.wins = keyboardOver("org.example.bank")
        bank.run(batch(tap(327, 1200)))
        assertEquals("no key that types into a blanked app", mapOf("status" to "refused", "reason" to "blanked", "text" to "Bank"), bank.steps().single())
        assertTrue(bank.screen.hands.calls.isEmpty())
        val self = Fixture(Terms(input = standing(now), screen = standing(now)))
        self.screen.wins = keyboardOver(own)
        self.run(batch(tap(327, 1200)))
        assertEquals("no key that types into the app itself (its Pair fields)", mapOf("status" to "refused", "reason" to "own"), self.steps().single())
        assertTrue(self.screen.hands.calls.isEmpty())
        val notes = Fixture(Terms(input = standing(now), screen = standing(now)))
        notes.screen.wins = keyboardOver("org.example.notes")
        notes.run(batch(tap(327, 1200)))
        assertEquals("typing into Notes by its keys is tapping and typing in Notes", "done", notes.server.last()["status"])
        assertEquals(listOf("gesture 539,1978@0+50"), notes.screen.hands.calls)
    }

    @Test fun theQuestionOfATapOnTheKeyboardSaysItTypesAndIntoWhichApp() {
        val f = Fixture(Terms(commands = Grant(Scope.ASK), input = Grant(Scope.ASK), screen = Grant(Scope.ASK)))
        f.screen.wins = keyboardOver("com.termux")
        f.run(batch(tap(327, 1200)))
        assertEquals("1. Tap at 327, 1200 on the keyboard, typing into Termux ⟵ typing into a terminal runs commands", f.asker.asked.single().box!!.text)
        assertTrue(f.lines().single(), f.lines().single().contains("Tap at 327, 1200 on the keyboard, typing into Termux   Asked: allowed once"))
    }

    @Test fun whileABlankedAppOrTheAppItselfHasTheFocusTheKeyboardIsBlackToo() {
        val now = FakeClock().now
        val f = Fixture(Terms(screen = standing(now)), Settings(blanked = listOf("org.example.bank")))
        f.screen.wins = keyboardOver("org.example.bank")
        f.run(job(act = mapOf("do" to "screenshot")))
        assertEquals("its suggestions show what is typed into the bank", PixelRaster.BLACK, f.screen.lastRaster!!.at(500, 2000))
        val g = Fixture(Terms(screen = standing(now)))
        g.screen.wins = keyboardOver("org.example.notes")
        g.run(job(act = mapOf("do" to "screenshot")))
        assertEquals(PixelRaster.WHITE, g.screen.lastRaster!!.at(500, 2000))
        // screen_text leaves the keyboard's words out the same way.
        val t = Fixture(Terms(screen = standing(now)), Settings(blanked = listOf("org.example.bank")))
        t.screen.wins = keyboardOver("org.example.bank")
        t.screen.nodes = listOf(
            WindowNodes("org.example.bank", 1, Node("android.widget.EditText", "Transfer to", null, Rect(0, 100, 1080, 200), "org.example.bank"), focused = true),
            WindowNodes("com.example.keyboard", 5, Node("android.widget.TextView", "4,210.55", null, Rect(0, 1500, 1080, 1600), "com.example.keyboard"), ime = true),
        )
        t.run(batch(mapOf("do" to "screen_text")))
        val text = (t.steps().single() as Map<*, *>)["text"] as String
        assertFalse(text, text.contains("4,210.55") || text.contains("Transfer"))
    }

    @Test fun aScrollIsDecidedWhereItsFingerLandsAsWellAsAtItsPoint() {
        val now = FakeClock().now
        val f = Fixture(Terms(input = standing(now), screen = standing(now)), Settings(blanked = listOf("org.example.bank")))
        // Split screen: Notes above, the blanked bank below.
        f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 1200), 1, focused = true, id = 7), Window("org.example.bank", Rect(0, 1200, 1080, 2400), 1, id = 8))
        // Pixel (327, 600) is 539,989 in Notes; scrolling down, the finger lands 480 px lower, in the bank.
        f.run(batch(mapOf("do" to "scroll", "coordinate" to listOf(327L, 600L), "scroll_direction" to "down", "scroll_amount" to 1L)))
        assertEquals("the refusal names the blanked app", mapOf("status" to "refused", "reason" to "blanked", "text" to "Bank"), f.steps().single())
        assertTrue(f.screen.hands.calls.isEmpty())
    }

    @Test fun theFramesStripsAreBlackInThePictureAndNoTouchLandsOnThem() {
        val now = FakeClock().now
        val f = Fixture(Terms(input = standing(now), screen = standing(now)))
        // Should Android list the frame's four strips as windows of the app, a scroll near an edge still lands in the app.
        f.screen.wins = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, focused = true, id = 7),
            Window(own, Rect(0, 0, 1080, 4), 20, id = 90), Window(own, Rect(0, 2396, 1080, 2400), 20, id = 91),
            Window(own, Rect(0, 0, 4, 2400), 20, id = 92), Window(own, Rect(1076, 0, 1080, 2400), 20, id = 93))
        // Pixel (327, 1300) is 539,2143; a scroll down starts 480 px lower, past the bottom edge, and is kept 5 px inside it.
        f.run(batch(mapOf("do" to "scroll", "coordinate" to listOf(327L, 1300L), "scroll_direction" to "down", "scroll_amount" to 1L), tap(0, 0)))
        assertEquals(listOf("done", "done"), f.steps().map { (it as Map<*, *>)["status"] })
        assertEquals(listOf("gesture 539,2394-539,1663@0+300~150", "gesture 5,5@0+50"), f.screen.hands.calls)
        // The strips are black where they are drawn, whether Android lists them or not (it leaves out windows that take no touch).
        val g = Fixture(Terms(screen = standing(now)))
        g.run(job(act = mapOf("do" to "screenshot")))
        val r = g.screen.lastRaster!!
        for ((x, y) in listOf(500 to 0, 500 to 3, 500 to 2396, 500 to 2399, 0 to 1200, 3 to 1200, 1076 to 1200, 1079 to 1200)) assertEquals("$x,$y", PixelRaster.BLACK, r.at(x, y))
        for ((x, y) in listOf(500 to 4, 500 to 2395, 4 to 1200, 1075 to 1200)) assertEquals("$x,$y", PixelRaster.WHITE, r.at(x, y))
    }

    @Test fun aLongPressLastsPastThePhonesOwnTouchAndHoldDelay() {
        val now = FakeClock().now
        val f = Fixture(Terms(input = standing(now)))
        f.screen.longPress = 1500 // Settings › Accessibility › Touch & hold delay: Long
        f.run(batch(mapOf("do" to "right_click", "coordinate" to listOf(328L, 728L))))
        assertEquals(listOf("gesture ${at(328, 728)}@0+1800"), f.screen.hands.calls)
    }
}

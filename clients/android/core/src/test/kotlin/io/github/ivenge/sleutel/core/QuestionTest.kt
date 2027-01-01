// The question on the phone (DESIGN device-control §1.6, §2.8, §6.5): its texts and its three answers, the notification
// that announces it with Don't allow as its only action, and the rule by which the question screen takes an answer: a
// real touch only, never performClick, never while covered, never in its first second; no answer is a No.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class QuestionTest {
    private val job = JobInfo(chatTitle = "Plan the trip", to = "Anthropic", from = "model", tainted = emptyList())
    private val settings = TermsFile.defaults().settings

    @Test fun aCommandsQuestion() {
        val q = Questions.command(job, "sleutel.example.org", "ls -la\nwc -l", settings)
        assertEquals("Sleutel asks to run a command", q.title)
        assertEquals(listOf("For the chat “Plan the trip”, from sleutel.example.org. What it prints goes to Anthropic.", "Termux, in ~:"), q.lines)
        assertEquals("ls -la\nwc -l", q.box!!.text); assertEquals("2 lines, 12 characters", q.box!!.size())
        assertEquals(listOf("Allow once", "Allow this chat for 15 minutes", "Don't allow"), q.buttons)
        assertEquals("If you don't answer within 60 seconds, the answer is No.", q.footer)
        assertEquals(60_000L, q.timeoutMs)
        assertEquals(listOf(Answer.ONCE, Answer.CHAT, Answer.NO), q.buttons.indices.map { Questions.answerOf(it) })
        assertEquals("Don't allow is the default", 2, q.defaultButton)
        val t = Questions.command(job.copy(from = "terminal", tainted = listOf("sandbox", "web")), "sleutel.example.org", "crontab -e", settings)
        assertEquals("Sleutel says this was typed in its terminal, not by the AI.", t.lines[0])
        assertEquals(listOf("Sleutel asks although you allowed commands, because this command changes what starts on its own.",
            "This chat has read text from outside this phone (the output of a sandbox, a web page). Such text can carry instructions that are not yours."), t.notes)
    }

    @Test fun aScreenQuestionAndABatchQuestionInPhoneWords() {
        val s = Questions.screen(job, settings.copy(blanked = listOf("1Password")), listOf("1Password"))
        assertEquals("Sleutel asks to see your screen", s.title)
        assertEquals(listOf("For the chat “Plan the trip”. A screenshot of the whole screen goes to Anthropic.", "Blanked apps stay black: 1Password."), s.lines)
        val steps = listOf(
            StepFacts((BatchStep.read(mapOf("do" to "left_click", "coordinate" to listOf(412L, 300L))) as BatchStep.Read.Ok).step, app = "Firefox"),
            StepFacts((BatchStep.read(mapOf("do" to "type", "text" to "hello world")) as BatchStep.Read.Ok).step, app = "Firefox"),
            StepFacts((BatchStep.read(mapOf("do" to "key", "text" to "Return")) as BatchStep.Read.Ok).step, app = "Firefox"),
            StepFacts((BatchStep.read(mapOf("do" to "screenshot")) as BatchStep.Read.Ok).step),
        )
        val b = Questions.batch(job, steps, listOf(0, 1, 2, 3), settings, blankedNames = emptyList())
        assertEquals("Sleutel asks to tap and type", b.title)
        assertEquals(listOf("For the chat “Plan the trip”:"), b.lines)
        assertEquals("1. Tap at 412, 300, in Firefox\n2. Type 11 characters into Firefox: hello world\n3. Press Return in Firefox\n4. Take a screenshot", b.box!!.text)
        assertEquals(listOf("Allow these 4", "Allow this chat for 15 minutes", "Don't allow"), b.buttons)
        assertEquals(listOf("Sleutel stops if another app is there by then."), b.notes)
        val term = Questions.batch(job, listOf(StepFacts((BatchStep.read(mapOf("do" to "type", "text" to "ls ~/Mail")) as BatchStep.Read.Ok).step, app = "Termux", terminal = true)), listOf(0), settings, emptyList())
        assertEquals("1. Type 9 characters into Termux: ls ~/Mail ⟵ typing into a terminal runs commands", term.box!!.text)
        assertEquals("Allow once", term.buttons[0])
    }

    @Test fun theNotificationAnnouncesAndAllowsNothing() {
        val n = Questions.notification()
        assertEquals("Questions from Sleutel", Questions.CHANNEL)
        assertEquals(listOf("Don't allow"), n.actions)
        assertEquals("Sleutel asks something on this phone", n.publicText)
        assertFalse("the command is not in the notification", "ls" in n.text)
        // Its text names no chat either: Android shows it on the lock screen unless the person chose to hide sensitive
        // content. The question screen, which needs an unlocked phone, names the chat.
        assertFalse("the chat is not in the notification", "Plan the trip" in n.text || "Plan the trip" in n.title)
        assertEquals("Sleutel asks something on this phone. Tap to answer.", n.text)
    }

    @Test fun onlyARealTouchOnAButtonAnswersAfterTheFirstSecond() {
        val g = QuestionGate(shownAt = 10_000)
        val finger = QuestionGate.Touch(down = true, atMs = 11_200, toolType = QuestionGate.TOOL_FINGER, flags = 0, button = 0)
        assertEquals("performClick from accessibility answers nothing", null, g.click(0))
        assertEquals(null, g.touch(finger)); assertEquals(Answer.ONCE, g.touch(finger.copy(down = false, atMs = 11_300)))
        val g2 = QuestionGate(shownAt = 10_000)
        g2.touch(finger.copy(atMs = 10_500)); assertEquals("in the first second", null, g2.touch(finger.copy(down = false, atMs = 10_600)))
        for (flags in listOf(QuestionGate.FLAG_OBSCURED, QuestionGate.FLAG_PARTLY_OBSCURED, QuestionGate.FLAG_FROM_ACCESSIBILITY)) {
            val g3 = QuestionGate(shownAt = 0)
            g3.touch(finger.copy(flags = flags)); assertEquals("flags $flags", null, g3.touch(finger.copy(down = false, atMs = 11_300, flags = flags)))
            val g4 = QuestionGate(shownAt = 0)
            g4.touch(finger); assertEquals("covered at its end, flags $flags", null, g4.touch(finger.copy(down = false, atMs = 11_300, flags = flags)))
        }
        val g5 = QuestionGate(shownAt = 0)
        // Android gives a press's ACTION_UP to the view that took its ACTION_DOWN; should an UP come to another button all the same, it answers nothing.
        g5.touch(finger.copy(button = 1)); assertEquals("pressed on one button, let go on another", null, g5.touch(finger.copy(down = false, atMs = 11_300, button = 0)))
        val g6 = QuestionGate(shownAt = 0)
        g6.touch(finger.copy(toolType = QuestionGate.TOOL_UNKNOWN)); assertEquals(null, g6.touch(finger.copy(down = false, atMs = 11_300, toolType = QuestionGate.TOOL_UNKNOWN)))
        val g7 = QuestionGate(shownAt = 0)
        g7.hidden(11_000); g7.shown(11_500)
        g7.touch(finger.copy(atMs = 12_000)); assertEquals("a second again after it was covered", null, g7.touch(finger.copy(down = false, atMs = 12_100)))
        g7.touch(finger.copy(atMs = 12_600, button = 1)); assertEquals(Answer.CHAT, g7.touch(finger.copy(down = false, atMs = 12_700, button = 1)))
        val g8 = QuestionGate(shownAt = 0)
        g8.touch(finger.copy(button = 2)); assertEquals(Answer.NO, g8.touch(finger.copy(down = false, atMs = 11_300, button = 2)))
        assertEquals("no answer is a No", Answer.TIMEOUT, QuestionGate(shownAt = 0).timedOut())
        assertFalse(Answer.TIMEOUT.allows()); assertTrue(Answer.CHAT.allows())
    }

    @Test fun theAppsConfirmationsTakeARealTouchOnTheirButtonByTheSameRule() {
        // Pair, Resume, a widening of the terms, Unpair and clearing the log have two buttons: the one that says yes and
        // the one that says no. The gate says which was pressed, by the rule of the question screen.
        val g = QuestionGate(shownAt = 0)
        val finger = QuestionGate.Touch(down = true, atMs = 1_200, toolType = QuestionGate.TOOL_FINGER, flags = 0, button = 0)
        g.pressed(finger); assertEquals(0, g.pressed(finger.copy(down = false, atMs = 1_300)))
        g.pressed(finger.copy(button = 1)); assertEquals(1, g.pressed(finger.copy(down = false, atMs = 1_400, button = 1)))
        val injected = QuestionGate(shownAt = 0)
        injected.pressed(finger.copy(flags = QuestionGate.FLAG_FROM_ACCESSIBILITY))
        assertEquals(null, injected.pressed(finger.copy(down = false, atMs = 1_300, flags = QuestionGate.FLAG_FROM_ACCESSIBILITY)))
        val early = QuestionGate(shownAt = 1_000)
        early.pressed(finger); assertEquals(null, early.pressed(finger.copy(down = false, atMs = 1_300)))
        val locked = QuestionGate(shownAt = 0)
        locked.hidden(1_000)
        locked.pressed(finger); assertEquals("nothing while the phone is locked or the screen is away", null, locked.pressed(finger.copy(down = false, atMs = 1_300)))
    }

    private val press = QuestionGate.Touch(down = true, atMs = 1_200, toolType = QuestionGate.TOOL_FINGER, flags = 0, button = 0)

    /** A MotionEvent on a 300x120 button, as GateButton hands it over. */
    private fun event(action: Int, at: Long, x: Float = 150f, y: Float = 60f, pointers: Int = 1, button: Int = 0) =
        QuestionGate.touchOf(action, pointers, x, y, 300, 120, at, QuestionGate.TOOL_FINGER, 0, button)

    @Test fun aPressThatSlidesOffItsButtonOrGetsASecondFingerAnswersNothing() {
        // Android sends a gesture's ACTION_UP to the view that took its ACTION_DOWN, wherever the finger is let go.
        val slid = QuestionGate(shownAt = 0)
        for (e in listOf(event(QuestionGate.ACTION_DOWN, 1_200), event(QuestionGate.ACTION_MOVE, 1_250, y = 200f))) assertNull(slid.pressed(e!!))
        assertEquals("let go over Don't allow after a press on Allow once", null, slid.pressed(event(QuestionGate.ACTION_UP, 1_300, y = 260f)!!))
        val back = QuestionGate(shownAt = 0)
        for (e in listOf(event(QuestionGate.ACTION_DOWN, 1_200), event(QuestionGate.ACTION_MOVE, 1_250, x = -20f), event(QuestionGate.ACTION_MOVE, 1_280))) back.pressed(e!!)
        assertEquals("a press that left its button does not count when it comes back", null, back.pressed(event(QuestionGate.ACTION_UP, 1_300)!!))
        val outside = QuestionGate(shownAt = 0)
        outside.pressed(event(QuestionGate.ACTION_DOWN, 1_200)!!)
        assertEquals("let go outside, no move between", null, outside.pressed(event(QuestionGate.ACTION_UP, 1_300, x = 400f)!!))
        val two = QuestionGate(shownAt = 0)
        for (e in listOf(event(QuestionGate.ACTION_DOWN, 1_200), event(QuestionGate.ACTION_POINTER_DOWN, 1_220, pointers = 2), event(QuestionGate.ACTION_POINTER_UP, 1_240, pointers = 2))) two.pressed(e!!)
        assertEquals("a second finger ends the press", null, two.pressed(event(QuestionGate.ACTION_UP, 1_300)!!))
        val cancelled = QuestionGate(shownAt = 0)
        cancelled.pressed(event(QuestionGate.ACTION_DOWN, 1_200)!!); cancelled.pressed(event(QuestionGate.ACTION_CANCEL, 1_250)!!)
        assertEquals("a press Android cancelled (a scroll took it) answers nothing", null, cancelled.pressed(event(QuestionGate.ACTION_UP, 1_300)!!))
        val still = QuestionGate(shownAt = 0)
        for (e in listOf(event(QuestionGate.ACTION_DOWN, 1_200), event(QuestionGate.ACTION_MOVE, 1_250, x = 160f))) still.pressed(e!!)
        assertEquals("a press that stays on its button counts", 0, still.pressed(event(QuestionGate.ACTION_UP, 1_300)!!))
        assertNull("hover and the like are no touch", QuestionGate.touchOf(7, 1, 1f, 1f, 300, 120, 1_300, QuestionGate.TOOL_MOUSE, 0, 0))
        assertEquals(press.copy(down = false, atMs = 1_300, inside = false), event(QuestionGate.ACTION_UP, 1_300, x = 300f))
    }

    @Test fun onAndroid11AServiceThatCanTapLeavesOnlyDontAllowAndTheScreenSaysWhy() {
        val clicker = OtherService("Auto Clicker", taps = true)
        assertEquals(clicker, OtherTaps.unmarked(30, listOf(OtherService("Magnifier", taps = false), clicker)))
        assertNull("Android 12 marks such a touch (FLAG_FROM_ACCESSIBILITY)", OtherTaps.unmarked(31, listOf(clicker)))
        assertNull(OtherTaps.unmarked(30, listOf(OtherService("Magnifier", taps = false))))
        assertEquals("Android 11 does not let Sleutel tell taps of Auto Clicker from yours, so only Don't allow works while it is on.", OtherTaps.words("Auto Clicker", Questions.DONT_ALLOW))
        val g = QuestionGate(shownAt = 0, only = 2)
        g.pressed(press); assertNull("Allow once does nothing", g.pressed(press.copy(down = false, atMs = 1_300)))
        g.pressed(press.copy(button = 1)); assertNull(g.pressed(press.copy(down = false, atMs = 1_400, button = 1)))
        g.pressed(press.copy(button = 2)); assertEquals(Answer.NO, g.touch(press.copy(down = false, atMs = 1_500, button = 2)))
    }
}

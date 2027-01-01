// The setup checks of the app (DESIGN device-control §1.2, §2.7, §6.5): Termux, Allow restricted settings, the
// accessibility service, notifications and the battery, each with the design's words, whether it is done, and what its
// button opens; Android's own dialogs are asked by Android or set by the person, never worked round. Also the lines of
// the Terms screen that say what is missing, and the question screen's one question at a time.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class SetupTest {
    private val none = SetupFacts(sdk = 35, termux = false, runCommand = false, accessibility = false, notifications = false, battery = false)
    private val all = SetupFacts(sdk = 35, termux = true, runCommand = true, accessibility = true, notifications = true, battery = true)

    @Test fun eachCheckWithTheDesignsWordsAndWhatItsButtonOpens() {
        val rows = Setup.rows(none)
        assertEquals(listOf("termux", "restricted", "accessibility", "notifications", "battery"), rows.map { it.id })
        assertEquals(listOf("Run commands: Termux", "Allow restricted settings", "See the screen and Tap and type: accessibility", "Notifications", "Battery"), rows.map { it.title })
        assertEquals(listOf(Texts.TERMUX_SETUP, Texts.RESTRICTED_SETTINGS, Texts.ACCESSIBILITY_BEFORE, Texts.NOTIFICATIONS_NEEDED, Texts.BATTERY), rows.map { it.text })
        assertEquals(listOf(Setup.Opens.TERMUX, Setup.Opens.APP_INFO, Setup.Opens.ACCESSIBILITY, Setup.Opens.ASK_NOTIFICATIONS, Setup.Opens.BATTERY), rows.map { it.opens })
        assertTrue(rows.none { it.done })
        assertTrue(Setup.rows(all).filter { it.id != "restricted" }.all { it.done })
        assertEquals("Allow restricted settings is done once the service could be switched on", true, Setup.rows(all).first { it.id == "restricted" }.done)
        assertEquals("Termux with no permission for Sleutel client is not set up", false, Setup.rows(all.copy(runCommand = false)).first().done)
    }

    @Test fun whatAndroidAsksForItselfIsAskedByAndroid() {
        assertEquals("Android 13 and later ask for notifications in their own dialog", Setup.Opens.ASK_NOTIFICATIONS, Setup.rows(none.copy(sdk = 33)).first { it.id == "notifications" }.opens)
        assertEquals(Setup.Opens.NOTIFICATIONS, Setup.rows(none.copy(sdk = 32)).first { it.id == "notifications" }.opens)
        assertEquals("the RUN_COMMAND permission is Android's dialog once Termux is there", Setup.Opens.ASK_RUN_COMMAND, Setup.rows(none.copy(termux = true)).first().opens)
        assertEquals("before Android 13 there are no restricted settings", listOf("termux", "accessibility", "notifications", "battery"), Setup.rows(none.copy(sdk = 30)).map { it.id })
        assertEquals("Advanced Protection takes the accessibility service away", Texts.ADVANCED_PROTECTION, Setup.rows(none.copy(advancedProtection = true)).first { it.id == "accessibility" }.text)
    }

    @Test fun theTermsScreenSaysWhatIsMissing() {
        assertEquals(listOf(Texts.TERMUX_NOT_SET_UP, Texts.DOZE, Texts.NO_NOTIFICATIONS), Setup.termsLines(none))
        assertEquals(emptyList<String>(), Setup.termsLines(all))
        assertEquals(listOf(Texts.DOZE), Setup.termsLines(all.copy(battery = false)))
        assertEquals("a channel of the app turned off in Android's settings", listOf(Texts.NO_NOTIFICATIONS), Setup.termsLines(all.copy(notifies = false)))
    }

    @Test fun advancedProtectionIsSaidWhileItKeepsTheServiceOff() {
        assertEquals(Texts.ADVANCED_PROTECTION, Setup.rows(none.copy(sdk = 36, advancedProtection = true)).first { it.id == "accessibility" }.text)
        assertEquals("the service on all the same: nothing to say of it", Texts.ACCESSIBILITY_BEFORE, Setup.rows(all.copy(sdk = 36, advancedProtection = true)).first { it.id == "accessibility" }.text)
        assertEquals(Texts.ADVANCED_PROTECTION, Setup.serviceLine(none.copy(advancedProtection = true)))
        assertEquals("The Sleutel client accessibility service is not on.", Setup.serviceLine(none))
        assertNull(Setup.serviceLine(all))
    }

    @Test fun onAndroid11AnotherServiceThatCanTapIsNamedInSetupChecks() {
        val clicker = OtherService("Auto Clicker", taps = true)
        val row = Setup.rows(none.copy(sdk = 30, others = listOf(clicker))).single { it.id == "others" }
        assertEquals("Other accessibility services", row.title)
        assertEquals(OtherTaps.words("Auto Clicker", Questions.DONT_ALLOW), row.text)
        assertFalse(row.done); assertEquals(Setup.Opens.ACCESSIBILITY, row.opens)
        assertTrue(Setup.rows(none.copy(sdk = 31, others = listOf(clicker))).none { it.id == "others" })
        assertTrue(Setup.rows(none.copy(sdk = 30, others = listOf(OtherService("Magnifier", taps = false)))).none { it.id == "others" })
    }

    @Test fun theQuestionScreenHasOneQuestionAtATimeAndTakesAnAnswerForItOnly() {
        val box = QuestionBox<Answer>()
        assertNull(box.current())
        val got = arrayOfNulls<Answer>(1)
        val done = CountDownLatch(1)
        Thread { got[0] = box.ask("j-1", "the question", 5_000, Answer.TIMEOUT, Stop()); done.countDown() }.start()
        waitFor("the question to open") { box.current() != null }
        assertEquals("j-1", box.current()!!.id)
        assertEquals("the question", box.current()!!.what)
        assertFalse("an answer for another question does nothing", box.answer("j-2", Answer.ONCE))
        assertTrue(box.answer("j-1", Answer.CHAT))
        assertTrue(done.await(5, TimeUnit.SECONDS))
        assertEquals(Answer.CHAT, got[0])
        assertNull(box.current())
        assertFalse("an answer after the question closed does nothing", box.answer("j-1", Answer.ONCE))
        assertEquals("no answer in time is its own answer", Answer.TIMEOUT, box.ask("j-3", "q", 50, Answer.TIMEOUT, Stop()))
        val stop = Stop()
        stop.stop()
        assertNull("a stopped job's question closes at once", box.ask("j-4", "q", 5_000, Answer.TIMEOUT, stop))
        val seen = ArrayList<String?>()
        box.listen { seen += it?.id }
        assertEquals(Answer.TIMEOUT, box.ask("j-5", "q", 20, Answer.TIMEOUT, Stop()))
        assertEquals("the screen is told when a question opens and when it closes", listOf(null, "j-5", null), seen)
        assertTrue(box.pendingNow().not())
    }
}

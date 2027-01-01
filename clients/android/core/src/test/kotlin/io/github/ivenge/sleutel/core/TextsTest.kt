// The texts a person reads on the phone, word for word as the design writes them (§1.2, §1.6 to §1.9, §6.5), with the
// phone words of §1.9: plain English without exclamation marks, "phone" where a desktop says "computer".
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TextsTest {
    @Test fun whatThePersonAtThePhoneSees() {
        assertEquals("Sleutel client: connected to sleutel.example.org. Nothing is happening.", Texts.state(State.Idle, "sleutel.example.org"))
        assertEquals("Sleutel client: not connected; trying again.", Texts.state(State.NotConnected, "sleutel.example.org"))
        assertEquals("Sleutel client: asking you about the chat “Plan the trip”.", Texts.state(State.Asking("Plan the trip"), ""))
        assertEquals("Sleutel client: running a command for the chat “Plan the trip”.", Texts.state(State.Running("Plan the trip"), ""))
        assertEquals("Sleutel client: using the screen for the chat “Plan the trip”. Tap Stop Sleutel to stop.", Texts.state(State.Acting("Plan the trip"), ""))
        assertEquals("Sleutel client: paused. Nothing will happen until you resume.", Texts.state(State.Paused, ""))
        assertEquals("You closed Sleutel's notification, so it is paused. Open the app to resume.", Texts.SWIPED_AWAY)
        assertEquals(listOf("Stop", "Pause"), Texts.NOTIFICATION_ACTIONS)
        assertEquals("Stop Sleutel", Texts.STOP_BUTTON)
        assertEquals("Keeps the connection to the user's own Sleutel server, which asks to use this phone.", Texts.SERVICE_PURPOSE)
    }

    @Test fun aPhoneWhoseLockScreenCouldShowTheNotificationSeesNoChat() {
        // Android shows a notification's own text on the lock screen unless the person chose to hide sensitive content,
        // and that is not the default, so the persistent notification's line must itself leave the chat out there.
        val chat = "Plan the trip"
        assertEquals("Sleutel client: asking you about a chat.", LockScreen.line(State.Asking(chat), Texts.state(State.Asking(chat), "h")))
        assertEquals("Sleutel client: running a command for a chat.", LockScreen.line(State.Running(chat), Texts.state(State.Running(chat), "h")))
        assertEquals("Sleutel client: using the screen for a chat. Tap Stop Sleutel to stop.", LockScreen.line(State.Acting(chat), Texts.state(State.Acting(chat), "h")))
        for (s in listOf(State.Idle, State.NotConnected, State.Paused)) assertEquals("a line without a chat stays as it is", Texts.state(s, "sleutel.example.org"), LockScreen.line(s, Texts.state(s, "sleutel.example.org")))
        for (s in listOf(State.Asking(chat), State.Running(chat), State.Acting(chat))) assertFalse(LockScreen.line(s, Texts.state(s, "h")).contains(chat))
        assertTrue("the lock screen is up", LockScreen.hides(interactive = true, keyguardLocked = true))
        assertTrue("the screen is off: it may come on at the lock screen", LockScreen.hides(interactive = false, keyguardLocked = false))
        assertFalse("unlocked and on", LockScreen.hides(interactive = true, keyguardLocked = false))
    }

    @Test fun theTermsInPhoneWords() {
        assertEquals("What Sleutel may do on this phone", Texts.TERMS_TITLE)
        assertEquals("These terms live only on this phone. Sleutel's server and its pages cannot change them.", Texts.TERMS_INTRO)
        assertEquals(listOf("Run commands", "Tap and type", "Files", "See the screen"), Kind.all.map { Texts.kindName(it) })
        assertEquals("Commands run in Termux, which cannot see the screen or tap.", Texts.COMMANDS_LINE)
        assertEquals("Uses Termux. Not set up: open Termux setup.", Texts.TERMUX_NOT_SET_UP)
        assertEquals(listOf("Off", "Ask every time", "Allow without asking until…"), Scope.entries.map { Texts.scopeName(it) })
        assertEquals("Allow See the screen as well, or the AI cannot see where to tap.", Texts.INPUT_NEEDS_SCREEN)
        assertEquals("Stay connected to Sleutel", Texts.STAY_CONNECTED)
        assertEquals("Pause Sleutel on this phone", Texts.PAUSE)
        assertEquals("Unpair this phone…", Texts.UNPAIR)
    }

    @Test fun theSetupSteps() {
        assertEquals("Android will say that this service can see and control your screen. That is what it is for: the terms on this phone decide when Sleutel may use it, and it asks you first.", Texts.ACCESSIBILITY_BEFORE)
        assertEquals("Android stops apps that run in the background to save battery. Let Sleutel client run, or it disconnects while the phone sleeps.", Texts.BATTERY)
        assertEquals("Advanced Protection is on, so Android does not let this app see or use the screen. Commands still work.", Texts.ADVANCED_PROTECTION)
        assertEquals("Notifications must be allowed, because questions come as notifications.", Texts.NOTIFICATIONS_NEEDED)
        assertEquals(listOf("What this app is", "Pair", "Terms", "Setup checks", "What Sleutel did", "About"), Texts.SCREENS)
        assertEquals("Pair this phone with sleutel.example.org?", Texts.pairQuestion("sleutel.example.org").first)
        assertEquals("Sleutel there can then ask to use this phone. Everything stays off until you turn it on here.", Texts.pairQuestion("x").second)
        assertEquals("Waiting for you to confirm in Sleutel. Check code: 482 913", Texts.waiting("482913"))
    }

    @Test fun theStepsThatWereNotDoneSayWhyToTheModel() {
        assertEquals("that is a window of the Sleutel client itself, which Sleutel never taps or types in", Texts.stepWords("own"))
        assertEquals("Sleutel does not tap or type while it asks you something on this phone", Texts.stepWords("asking"))
    }

    @Test fun noTextShoutsAndNoneSaysComputer() {
        for (t in Texts.all() + Questions.all()) {
            assertFalse(t, '!' in t)
            assertFalse(t, Regex("\\bcomputer\\b").containsMatchIn(t))
            assertTrue(t, t.isNotBlank())
        }
    }
}

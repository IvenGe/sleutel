// What the accessibility service may send and where typed text goes (DESIGN device-control §2.8, §6.5): the field that
// has the keyboard takes it at its cursor with ACTION_SET_TEXT, a field that refuses or whose text is hidden (a
// password) takes it through the accessibility input method of Android 13 and later, and nothing is sent while a
// question is open, into the app itself, or on the lock screen. Also what the framework's gestures may hold.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HandsTest {
    private val own = FakeScreen.OWN
    private fun field(text: String? = "hello world", sel: Int = 5, editable: Boolean = true, password: Boolean = false, hint: Boolean = false) =
        Field("org.example.notes", editable, password, text, sel, sel, hint)

    @Test fun theFocusedEditableFieldTakesTheTextAtItsCursor() {
        assertEquals(TypeRoute.SetText("hello, you world", 10), Typing.route(field(), ", you", ime = false))
        assertEquals("the input method is not needed where the field takes it", TypeRoute.SetText("hello, you world", 10), Typing.route(field(), ", you", ime = true))
        assertEquals("a field that shows its hint holds nothing", TypeRoute.SetText("abc", 3), Typing.route(field("Search", 0, hint = true), "abc", ime = false))
        assertEquals("a field whose text Android does not give: at its start", TypeRoute.SetText("abc", 3), Typing.route(field(null, -1), "abc", ime = false))
    }

    @Test fun aPasswordOrAFieldThatCannotBeSetGoesThroughTheInputMethod() {
        assertEquals(TypeRoute.Commit("s3cret"), Typing.route(field("••••", 4, password = true), "s3cret", ime = true))
        assertEquals("never set over a password's dots", TypeRoute.Fails(Typing.PASSWORD), Typing.route(field("••••", 4, password = true), "s3cret", ime = false))
        assertEquals(TypeRoute.Commit("x"), Typing.route(field(editable = false), "x", ime = true))
        assertEquals(TypeRoute.Fails(Typing.NO_FIELD), Typing.route(field(editable = false), "x", ime = false))
        assertEquals(TypeRoute.Fails(Typing.NO_FIELD), Typing.route(null, "x", ime = false))
        assertEquals("a field the tree does not show but the input method has", TypeRoute.Commit("x"), Typing.route(null, "x", ime = true))
        assertEquals(TypeRoute.Commit("x"), Typing.refused("x", ime = true))
        assertEquals(TypeRoute.Fails(Typing.REFUSED), Typing.refused("x", ime = false))
        for (w in listOf(Typing.NO_FIELD, Typing.PASSWORD, Typing.REFUSED, Typing.NO_RETURN)) assertFalse(w, w.contains('!'))
    }

    @Test fun nothingIsSentWhileAQuestionIsOpenIntoTheAppItselfOrOnTheLockScreen() {
        val windows = listOf(
            Window("org.example.notes", Rect(0, 0, 1080, 2400), 1, focused = true),
            Window(own, Rect(1000, 0, 1080, 60), 9), // the frame's Stop Sleutel button
        )
        val tap = PhoneAction.Gesture(listOf(Stroke(listOf(500f to 500f), 0, 50)))
        val intoFrame = PhoneAction.Gesture(listOf(Stroke(listOf(1040f to 30f), 0, 50)))
        val swipeAcross = PhoneAction.Gesture(listOf(Stroke(listOf(500f to 500f, 1040f to 30f), 0, 600)))
        assertNull(Guard.check(tap, pending = false, locked = false, windows, own))
        assertNull(Guard.check(PhoneAction.Wait(500), pending = true, locked = true, windows, own))
        for (a in listOf(tap, PhoneAction.Insert("x"), PhoneAction.ImeEnter, PhoneAction.Global(PhoneAction.Global.HOME))) {
            assertEquals("$a", Refusal("own", Guard.ASKING), Guard.check(a, pending = true, locked = false, windows, own))
            assertEquals("$a", Refusal("locked"), Guard.check(a, pending = false, locked = true, windows, own))
        }
        assertEquals(Refusal("own"), Guard.check(intoFrame, pending = false, locked = false, windows, own))
        assertEquals("a swipe whose path crosses the app's own window", Refusal("own"), Guard.check(swipeAcross, pending = false, locked = false, windows, own))
        // The app itself has the keyboard (its Terms screen, a question): no key and no text.
        val ownFront = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1), Window(own, Rect(0, 0, 1080, 2400), 2, focused = true))
        for (a in listOf(PhoneAction.Insert("x"), PhoneAction.ImeEnter, PhoneAction.Global(PhoneAction.Global.BACK), PhoneAction.Global(PhoneAction.Global.HOME))) {
            assertEquals("$a", Refusal("own"), Guard.check(a, pending = false, locked = false, ownFront, own))
        }
        assertEquals(Refusal("own"), Guard.check(tap, pending = false, locked = false, ownFront, own))
        assertTrue(Guard.ASKING.isNotEmpty() && !Guard.ASKING.contains('!'))
    }

    @Test fun aGestureHoldsWhatAndroidTakes() {
        val screen = Rect(0, 0, 1080, 2400)
        fun s(vararg p: Pair<Float, Float>, start: Long = 0, ms: Long = 50) = Stroke(p.toList(), start, ms)
        assertTrue(Guard.sane(listOf(s(10f to 10f)), screen))
        assertTrue(Guard.sane(listOf(s(0f to 0f, 1079f to 2399f, ms = 600)), screen))
        assertFalse("no stroke", Guard.sane(emptyList(), screen))
        assertFalse("a point off the screen", Guard.sane(listOf(s(-1f to 10f)), screen))
        assertFalse("a point past its edge", Guard.sane(listOf(s(1080f to 10f)), screen))
        assertFalse("no time", Guard.sane(listOf(s(10f to 10f, ms = 0)), screen))
        assertFalse("an empty path", Guard.sane(listOf(Stroke(emptyList(), 0, 50)), screen))
        assertFalse("past 60 seconds", Guard.sane(listOf(s(10f to 10f, start = 59_990, ms = 20)), screen))
        assertTrue(Guard.sane(List(20) { s(10f to 10f, start = it * 150L) }, screen))
        assertFalse("21 strokes", Guard.sane(List(21) { s(10f to 10f, start = it * 150L) }, screen))
        // Every gesture Actions plans for a whole batch's worth of steps is one Android takes.
        val shot = Shot(screen, 655, 1456)
        for (m in listOf(mapOf("do" to "triple_click", "coordinate" to listOf(654L, 1455L)), mapOf("do" to "right_click", "coordinate" to listOf(0L, 0L)),
            mapOf("do" to "left_click_drag", "start_coordinate" to listOf(0L, 0L), "coordinate" to listOf(654L, 1455L)),
            mapOf("do" to "scroll", "scroll_direction" to "left", "scroll_amount" to 20L, "coordinate" to listOf(1L, 1L)))) {
            val p = Actions.plan((BatchStep.read(m) as BatchStep.Read.Ok).step, shot, screen) as Planned.Do
            for (a in p.actions) assertTrue("$m", Guard.sane((a as PhoneAction.Gesture).strokes, screen))
        }
    }

    @Test fun whileTheAppItselfHasTheFocusNoKeyOfTheSoftKeyboardIsTapped() {
        val keyboard = Window("com.example.keyboard", Rect(0, 1500, 1080, 2400), 5, ime = true)
        val key = PhoneAction.Gesture(listOf(Stroke(listOf(500f to 2000f), 0, 50)))
        assertEquals("it types into the app's own field", Refusal("own"), Guard.check(key, pending = false, locked = false, listOf(Window(own, Rect(0, 0, 1080, 1500), 1, focused = true), keyboard), own))
        assertNull(Guard.check(key, pending = false, locked = false, listOf(Window("org.example.notes", Rect(0, 0, 1080, 1500), 1, focused = true), keyboard), own))
        assertFalse("a hold counts in a gesture's 60 seconds", Guard.sane(listOf(Stroke(listOf(10f to 10f), 59_000, 900, holdMs = 200)), Rect(0, 0, 1080, 2400)))
        assertTrue(Guard.sane(listOf(Stroke(listOf(10f to 10f, 10f to 500f), 0, 300, holdMs = 150)), Rect(0, 0, 1080, 2400)))
    }
}

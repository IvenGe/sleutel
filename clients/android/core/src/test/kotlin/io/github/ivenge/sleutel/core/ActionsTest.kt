// The toolset's actions as the phone does them (DESIGN device-control §6.5), as plain data the accessibility service is
// handed: a tap, a long press for right_click, left_click_drag as a swipe, scroll as a swipe of 40 % of the screen per
// step, Back, Home, Recents and Notifications, text inserted at the cursor, Return as the IME action.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ActionsTest {
    private val screen = Rect(0, 0, 1080, 2400)
    private val shot = Shot(screen, 655, 1456)
    private fun step(vararg kv: Pair<String, Any?>) = BatchStep.read(mapOf(*kv))
    private fun plan(vararg kv: Pair<String, Any?>) = Actions.plan((step(*kv) as BatchStep.Read.Ok).step, shot, screen)

    @Test fun aTapIsAShortStrokeWhereTheShotSays() {
        val p = plan("do" to "left_click", "coordinate" to listOf(328L, 728L)) as Planned.Do
        val (x, y) = shot.point(328, 728)!!
        assertEquals(listOf(PhoneAction.Gesture(listOf(Stroke(listOf(x.toFloat() to y.toFloat()), 0, Actions.TAP_MS)))), p.actions)
        val dbl = plan("do" to "double_click", "coordinate" to listOf(10L, 10L)) as Planned.Do
        assertEquals(2, (dbl.actions.single() as PhoneAction.Gesture).strokes.size)
        assertTrue((dbl.actions.single() as PhoneAction.Gesture).strokes[1].startMs >= Actions.TAP_MS + Actions.TAP_GAP_MS)
        assertEquals(3, ((plan("do" to "triple_click", "coordinate" to listOf(10L, 10L)) as Planned.Do).actions.single() as PhoneAction.Gesture).strokes.size)
    }

    @Test fun aRightClickIsALongPressAndADragIsASwipe() {
        val lp = (plan("do" to "right_click", "coordinate" to listOf(10L, 10L)) as Planned.Do).actions.single() as PhoneAction.Gesture
        assertTrue(lp.strokes.single().durationMs >= Actions.LONG_PRESS_MS)
        val sw = (plan("do" to "left_click_drag", "start_coordinate" to listOf(10L, 10L), "coordinate" to listOf(300L, 900L)) as Planned.Do).actions.single() as PhoneAction.Gesture
        val (ax, ay) = shot.point(10, 10)!!; val (bx, by) = shot.point(300, 900)!!
        assertEquals(listOf(ax.toFloat() to ay.toFloat(), bx.toFloat() to by.toFloat()), sw.strokes.single().path)
        assertEquals(Actions.SWIPE_MS, sw.strokes.single().durationMs)
    }

    @Test fun aScrollIsASwipeOf40PercentOfTheScreenPerStepInsideTheScreen() {
        val p = plan("do" to "scroll", "scroll_direction" to "down", "scroll_amount" to 3L, "coordinate" to listOf(328L, 728L)) as Planned.Do
        assertEquals(3, p.actions.size)
        val (x, y) = shot.point(328, 728)!!
        for (a in p.actions) {
            val path = (a as PhoneAction.Gesture).strokes.single().path
            assertEquals("the content moves up: the finger goes up", (y + 480).coerceAtMost(2399).toFloat() to (y - 480).coerceAtLeast(0).toFloat(), path[0].second to path[1].second)
            assertEquals(x.toFloat(), path[0].first)
            assertTrue(path[0].second - path[1].second <= 0.4f * 2400 + 1)
        }
        val up = (plan("do" to "scroll", "scroll_direction" to "up", "scroll_amount" to 1L) as Planned.Do).actions.single() as PhoneAction.Gesture
        assertEquals("from the middle of the screen when no point is named", 540f to 720f, up.strokes.single().path[0])
        assertEquals(540f to 1680f, up.strokes.single().path[1])
        val right = (plan("do" to "scroll", "scroll_direction" to "right", "scroll_amount" to 1L) as Planned.Do).actions.single() as PhoneAction.Gesture
        assertEquals(1080f * 0.7f to 1200f, right.strokes.single().path[0])
        for (a in (plan("do" to "scroll", "scroll_direction" to "down", "scroll_amount" to 20L, "coordinate" to listOf(0L, 0L)) as Planned.Do).actions) {
            for ((px, py) in (a as PhoneAction.Gesture).strokes.single().path) assertTrue("inside the screen", px >= 0 && py >= 0 && px < 1080 && py < 2400)
        }
    }

    @Test fun theFourKeysOfAPhoneAndReturnAsTheImeAction() {
        assertEquals(listOf(PhoneAction.Global(PhoneAction.Global.BACK)), (plan("do" to "key", "text" to "Back") as Planned.Do).actions)
        assertEquals(listOf(PhoneAction.Global(PhoneAction.Global.HOME)), (plan("do" to "key", "text" to "home") as Planned.Do).actions)
        assertEquals(listOf(PhoneAction.Global(PhoneAction.Global.RECENTS)), (plan("do" to "key", "text" to "Recents") as Planned.Do).actions)
        assertEquals(listOf(PhoneAction.Global(PhoneAction.Global.NOTIFICATIONS)), (plan("do" to "key", "text" to "Notifications") as Planned.Do).actions)
        assertEquals(List(3) { PhoneAction.ImeEnter }, (plan("do" to "key", "text" to "Return", "repeat" to 3L) as Planned.Do).actions)
        assertEquals(listOf(PhoneAction.ImeEnter, PhoneAction.Global(PhoneAction.Global.BACK)), (plan("do" to "key", "text" to "Return Back") as Planned.Do).actions)
    }

    @Test fun whatAPhoneCannotDoIsRefusedWholeBeforeAnythingIsAsked() {
        for ((s, words) in listOf(
            mapOf("do" to "middle_click", "coordinate" to listOf(1L, 1L)) to "A phone has no middle button.",
            mapOf("do" to "mouse_move", "coordinate" to listOf(1L, 1L)) to "A phone has no pointer to move; tap or swipe instead.",
            mapOf("do" to "cursor_position") to "A phone has no pointer; take a screenshot instead.",
            mapOf("do" to "left_click") to "On a phone a tap needs coordinate: where to tap.",
            mapOf("do" to "left_click", "coordinate" to listOf(1L, 1L), "text" to "shift") to "A phone has no keys to hold while it taps.",
            mapOf("do" to "key", "text" to "ctrl+s") to "On a phone Sleutel presses only Back, Home, Recents, Notifications and Return.",
            mapOf("do" to "key", "text" to "Escape") to "On a phone Sleutel presses only Back, Home, Recents, Notifications and Return.",
            mapOf("do" to "fly") to "“fly” is no action Sleutel does on a screen.",
            mapOf("do" to "type", "text" to "") to "type needs text: what to type.",
            mapOf("do" to "type", "text" to "x".repeat(2001)) to "one type action types at most 2,000 characters.",
            mapOf("do" to "wait", "duration" to 11L) to "a wait lasts at most 10 seconds.",
            mapOf("do" to "zoom", "region" to listOf(5L, 5L, 5L, 9L)) to "zoom needs region: [x0, y0, x1, y1], the corners of the part to look at, left top first.",
            mapOf("do" to "scroll", "scroll_direction" to "sideways") to "scroll_direction is up, down, left or right.",
            mapOf("do" to "left_click", "coordinate" to listOf(1L)) to "coordinate is [x, y], two whole numbers of pixels of the last screenshot.",
        )) assertEquals("$s", BatchStep.Read.Bad("bad-job", words), BatchStep.read(s))
        assertEquals(BatchStep.Read.Bad("too-many-keys", "a key can be repeated at most 100 times in one action."), BatchStep.read(mapOf("do" to "key", "text" to "Back", "repeat" to 101L)))
        assertEquals(BatchStep.Read.Bad("too-many-keys", "a key can be repeated at most 100 times in one action."), BatchStep.read(mapOf("do" to "key", "text" to "Back Home", "repeat" to 51L)))
        assertEquals(BatchStep.Batch.Bad("bad-job", "Action 2: A phone has no middle button."),
            BatchStep.batch(listOf(mapOf("do" to "screenshot"), mapOf("do" to "middle_click", "coordinate" to listOf(1L, 1L)))))
        assertEquals(BatchStep.Batch.Bad("bad-job", "A batch holds 1 to 100 actions."), BatchStep.batch(emptyList()))
    }

    @Test fun aPointOutsideTheShotFailsThatStep() {
        assertEquals(Planned.Fails("Not done: 700, 10 is outside the last screenshot (655×1456)."), plan("do" to "left_click", "coordinate" to listOf(700L, 10L)))
    }

    @Test fun theKindOfEachStep() {
        assertEquals(Kind.SCREEN, (step("do" to "screenshot") as BatchStep.Read.Ok).step.kind)
        assertEquals(Kind.SCREEN, (step("do" to "screen_text") as BatchStep.Read.Ok).step.kind)
        assertEquals(Kind.INPUT, (step("do" to "type", "text" to "hi") as BatchStep.Read.Ok).step.kind)
        assertEquals(null, (step("do" to "wait", "duration" to 1.5) as BatchStep.Read.Ok).step.kind)
        assertEquals(listOf(PhoneAction.Wait(1500)), (plan("do" to "wait", "duration" to 1.5) as Planned.Do).actions)
        assertEquals(listOf(PhoneAction.Insert("hello")), (plan("do" to "type", "text" to "hello") as Planned.Do).actions)
    }

    @Test fun textIsInsertedAtTheCursorOrReplacesTheSelection() {
        assertEquals(TextEdit.Result("helloX world", 6), TextEdit.insert("hello world", 5, 5, "X", showingHint = false))
        assertEquals(TextEdit.Result("hi there", 8), TextEdit.insert("hi you", 3, 6, "there", showingHint = false))
        assertEquals("a field that shows its hint holds nothing", TextEdit.Result("abc", 3), TextEdit.insert("Search", 0, 0, "abc", showingHint = true))
        assertEquals("no cursor known: at the end", TextEdit.Result("ab cd", 5), TextEdit.insert("ab ", -1, -1, "cd", showingHint = false))
        assertEquals("a selection made backwards", TextEdit.Result("aXd", 2), TextEdit.insert("abcd", 3, 1, "X", showingHint = false))
        assertEquals("a cursor past the end", TextEdit.Result("abX", 3), TextEdit.insert("ab", 9, 9, "X", showingHint = false))
        assertEquals("a cursor inside a surrogate pair is moved before it", TextEdit.Result("aX\ud83d\ude00", 2), TextEdit.insert("a\ud83d\ude00", 2, 2, "X", showingHint = false))
    }

    @Test fun aLongPressLastsPastThePhonesOwnTouchAndHoldDelay() {
        val s = (step("do" to "right_click", "coordinate" to listOf(10L, 10L)) as BatchStep.Read.Ok).step
        fun ms(t: Long) = ((Actions.plan(s, shot, screen, longPressTimeoutMs = t) as Planned.Do).actions.single() as PhoneAction.Gesture).strokes.single().durationMs
        assertEquals("Android's default (400 ms)", Actions.LONG_PRESS_MS, ms(400))
        assertTrue("Touch & hold delay: Medium", ms(1000) >= 1300)
        assertTrue("Touch & hold delay: Long", ms(1500) >= 1800)
        assertTrue("within what a gesture may last", ms(120_000) <= Guard.MAX_GESTURE_MS)
    }

    @Test fun aScrollHoldsItsFingerStillBeforeLettingGoSoTheListDoesNotFlingOn() {
        val p = plan("do" to "scroll", "scroll_direction" to "down", "scroll_amount" to 2L) as Planned.Do
        for (a in p.actions) assertEquals(Actions.SCROLL_HOLD_MS, (a as PhoneAction.Gesture).strokes.single().holdMs)
        assertTrue(Actions.SCROLL_HOLD_MS >= 100)
        val tap = (plan("do" to "left_click", "coordinate" to listOf(10L, 10L)) as Planned.Do).actions.single() as PhoneAction.Gesture
        assertEquals("a tap lets go at once", 0L, tap.strokes.single().holdMs)
    }

    @Test fun noTouchLandsInTheOuterFivePixelsWhereTheFramesStripsAre() {
        for (m in listOf(
            mapOf("do" to "left_click", "coordinate" to listOf(0L, 0L)), mapOf("do" to "left_click", "coordinate" to listOf(654L, 1455L)),
            mapOf("do" to "right_click", "coordinate" to listOf(654L, 0L)),
            mapOf("do" to "left_click_drag", "start_coordinate" to listOf(0L, 1455L), "coordinate" to listOf(654L, 0L)),
            mapOf("do" to "scroll", "scroll_direction" to "down", "coordinate" to listOf(327L, 1455L)), mapOf("do" to "scroll", "scroll_direction" to "up", "coordinate" to listOf(0L, 0L)),
            mapOf("do" to "scroll", "scroll_direction" to "left", "coordinate" to listOf(0L, 700L)), mapOf("do" to "scroll", "scroll_direction" to "right", "coordinate" to listOf(654L, 700L)),
        )) for (a in ((Actions.plan((BatchStep.read(m) as BatchStep.Read.Ok).step, shot, screen)) as Planned.Do).actions) {
            for ((x, y) in (a as PhoneAction.Gesture).strokes.flatMap { it.path }) assertTrue("$m: $x, $y", x >= 5 && y >= 5 && x <= 1074 && y <= 2394)
        }
    }
}

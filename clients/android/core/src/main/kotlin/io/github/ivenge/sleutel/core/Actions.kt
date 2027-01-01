// The toolset's actions as the phone does them (DESIGN device-control §6.5), as plain data the accessibility service is
// handed: dispatchGesture strokes (a tap, a long press for right_click past the phone's own touch-and-hold delay,
// left_click_drag as a swipe, scroll as a swipe of 40 % of the screen per step that stops before it lets go, so the list
// does not fling on), performGlobalAction for Back, Home, Recents and Notifications, text inserted at the cursor with
// ACTION_SET_TEXT, and Return as the IME action of the focused field. Points are the screen's, mapped from the pixels of
// the last screenshot and kept 5 px inside its edges, off the frame's strips; one outside the shot fails its step.
package io.github.ivenge.sleutel.core

/**
 * One finger: its path in screen pixels, when it starts and how long it takes, in ms (GestureDescription.StrokeDescription),
 * and how long it then stays still at the path's end before it lets go (a continued stroke), 0 for none.
 */
data class Stroke(val path: List<Pair<Float, Float>>, val startMs: Long, val durationMs: Long, val holdMs: Long = 0)

sealed class PhoneAction {
    data class Gesture(val strokes: List<Stroke>) : PhoneAction()
    /** performGlobalAction, with AccessibilityService's numbers. */
    data class Global(val action: Int) : PhoneAction() {
        companion object { const val BACK = 1; const val HOME = 2; const val RECENTS = 3; const val NOTIFICATIONS = 4 }
    }
    /** ACTION_SET_TEXT on the focused editable field, with the text put in at its cursor (TextEdit). */
    data class Insert(val text: String) : PhoneAction()
    /** The IME action of the focused field: what Return does there. */
    object ImeEnter : PhoneAction()
    data class Wait(val ms: Long) : PhoneAction()
}

sealed class Planned {
    data class Do(val actions: List<PhoneAction>) : Planned()
    /** A screenshot, a zoom or screen_text: the screen's to do. */
    data class Screen(val step: BatchStep) : Planned()
    /** The step fails at its turn with these words (a point outside the last screenshot). */
    data class Fails(val words: String) : Planned()
}

object Actions {
    const val TAP_MS = 50L
    const val TAP_GAP_MS = 100L
    /** The shortest long press; it lasts 300 ms past the phone's touch-and-hold delay where that is longer (Medium 1000, Long 1500 ms). */
    const val LONG_PRESS_MS = 800L
    private const val PAST_DELAY_MS = 300L
    const val SWIPE_MS = 600L
    const val SCROLL_MS = 300L
    /** How long a scroll's finger stays still at its end: a finger let go while it moves is a fling, and the list would go on. */
    const val SCROLL_HOLD_MS = 150L
    /** Android's touch-and-hold delay unless the phone says another (ViewConfiguration.getLongPressTimeout). */
    const val LONG_PRESS_TIMEOUT_MS = 400L

    fun longPressMs(timeoutMs: Long) = maxOf(LONG_PRESS_MS, timeoutMs + PAST_DELAY_MS).coerceAtMost(Guard.MAX_GESTURE_MS)

    /** The phone's key for a key name of the toolset: Back, Home, Recents, Notifications, or Return as the IME action. */
    fun keyOf(name: String): PhoneAction? = when (name.lowercase()) {
        "back" -> PhoneAction.Global(PhoneAction.Global.BACK)
        "home" -> PhoneAction.Global(PhoneAction.Global.HOME)
        "recents" -> PhoneAction.Global(PhoneAction.Global.RECENTS)
        "notifications" -> PhoneAction.Global(PhoneAction.Global.NOTIFICATIONS)
        "return", "enter" -> PhoneAction.ImeEnter
        else -> null
    }

    private fun f(p: Pair<Int, Int>) = p.first.toFloat() to p.second.toFloat()

    private fun keep(v: Int, lo: Int, hi: Int) = if (lo > hi) v else v.coerceIn(lo, hi)

    /** A point of the screen kept FrameEdge.INSET inside its edges, where every touch of Sleutel's lands: the frame's strips are windows of the app itself. */
    fun inside(p: Pair<Int, Int>, screen: Rect): Pair<Int, Int> =
        keep(p.first, screen.left + FrameEdge.INSET, screen.right - 1 - FrameEdge.INSET) to keep(p.second, screen.top + FrameEdge.INSET, screen.bottom - 1 - FrameEdge.INSET)

    fun plan(s: BatchStep, shot: Shot, screen: Rect, longPressTimeoutMs: Long = LONG_PRESS_TIMEOUT_MS): Planned {
        fun cx(x: Int) = inside(x to screen.top, screen).first
        fun cy(y: Int) = inside(screen.left to y, screen).second
        fun at(c: Pair<Int, Int>): Pair<Int, Int>? = shot.point(c.first, c.second)?.let { inside(it, screen) }
        fun taps(n: Int, c: Pair<Int, Int>): Planned {
            val p = at(c) ?: return Planned.Fails(shot.outside(c.first, c.second))
            return Planned.Do(listOf(PhoneAction.Gesture(List(n) { Stroke(listOf(f(p)), it * (TAP_MS + TAP_GAP_MS), TAP_MS) })))
        }
        return when (s.action) {
            "left_click" -> taps(1, s.coordinate!!)
            "double_click" -> taps(2, s.coordinate!!)
            "triple_click" -> taps(3, s.coordinate!!)
            "right_click" -> {
                val p = at(s.coordinate!!) ?: return Planned.Fails(shot.outside(s.coordinate.first, s.coordinate.second))
                Planned.Do(listOf(PhoneAction.Gesture(listOf(Stroke(listOf(f(p)), 0, longPressMs(longPressTimeoutMs))))))
            }
            "left_click_drag" -> {
                val a = at(s.start!!) ?: return Planned.Fails(shot.outside(s.start.first, s.start.second))
                val b = at(s.coordinate!!) ?: return Planned.Fails(shot.outside(s.coordinate.first, s.coordinate.second))
                Planned.Do(listOf(PhoneAction.Gesture(listOf(Stroke(listOf(f(a), f(b)), 0, SWIPE_MS)))))
            }
            "scroll" -> {
                val c = s.coordinate
                val p = if (c == null) ((screen.left + screen.right) / 2 to (screen.top + screen.bottom) / 2) else at(c) ?: return Planned.Fails(shot.outside(c.first, c.second))
                // A scroll moves what is on the screen: down shows what is below, so the finger goes up. Each step a swipe of
                // 40 % of the screen, centred on the point and kept inside the screen; the finger then stays still before it
                // lets go, so the list moves by the swipe and no more.
                val hx = screen.width / 5
                val hy = screen.height / 5
                val (from, to) = when (s.direction) {
                    "down" -> (p.first to cy(p.second + hy)) to (p.first to cy(p.second - hy))
                    "up" -> (p.first to cy(p.second - hy)) to (p.first to cy(p.second + hy))
                    "right" -> (cx(p.first + hx) to p.second) to (cx(p.first - hx) to p.second)
                    else -> (cx(p.first - hx) to p.second) to (cx(p.first + hx) to p.second)
                }
                Planned.Do(List(maxOf(s.amount, 1)) { PhoneAction.Gesture(listOf(Stroke(listOf(f(from), f(to)), 0, SCROLL_MS, SCROLL_HOLD_MS))) })
            }
            "type" -> Planned.Do(listOf(PhoneAction.Insert(s.text)))
            "key" -> Planned.Do((1..maxOf(s.repeat, 1)).flatMap { s.keys.map { k -> keyOf(k)!! } })
            "wait" -> Planned.Do(listOf(PhoneAction.Wait(s.durationMs)))
            else -> Planned.Screen(s)
        }
    }
}

/** Text put in at the cursor of a field, as ACTION_SET_TEXT needs the whole new text and the cursor after it. */
object TextEdit {
    data class Result(val text: String, val cursor: Int)

    /** The field's text with typed put in at the cursor, or over the selection; a field that shows its hint holds nothing; no cursor known puts it at the end. */
    fun insert(current: String, selStart: Int, selEnd: Int, typed: String, showingHint: Boolean): Result {
        val base = if (showingHint) "" else current
        fun clamp(i: Int): Int {
            var k = i.coerceIn(0, base.length)
            if (k > 0 && k < base.length && base[k - 1].isHighSurrogate() && base[k].isLowSurrogate()) k-- // never inside a character
            return k
        }
        val (s, e) = if (selStart < 0 || selEnd < 0) base.length to base.length else clamp(minOf(selStart, selEnd)) to clamp(maxOf(selStart, selEnd))
        return Result(base.substring(0, s) + typed + base.substring(e), s + typed.length)
    }
}

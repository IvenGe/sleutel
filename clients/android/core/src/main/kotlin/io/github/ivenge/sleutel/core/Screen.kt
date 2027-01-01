// The phone's screen as the Sleutel client accessibility service gives it to the core (DESIGN device-control §5.4,
// §6.5), and the rules for what is done with it, kept here in plain Kotlin so that the JVM tests run them: the
// screenshot with Android's rate limit (wait 1 s and try once more), every window of a blanked app and of the app itself
// painted black before the picture is fitted and before a zoom crops it, which field takes typed text (ACTION_SET_TEXT
// at the cursor, else the accessibility input method of Android 13 and later), what the framework's gestures may hold,
// and the guard right before anything is sent: nothing while a question or a confirmation of the app is open, nothing
// into the app itself, nothing on the lock screen. The Android layer only does what these say.
package io.github.ivenge.sleutel.core

import java.util.Base64

/** A picture the Android layer holds (a Bitmap there, plain pixels in the tests): painted, cropped, scaled and encoded. */
interface Raster {
    val width: Int
    val height: Int
    /** Paints a part black; the part is in the raster's own pixels and lies inside it. */
    fun black(r: Rect)
    fun crop(r: Rect): Raster
    fun scaled(w: Int, h: Int): Raster
    fun encode(e: Encoding): ByteArray
    fun release() {}
}

/** What takeScreenshot gave: the picture, or AccessibilityService's error code. */
sealed class Taken {
    class Pic(val raster: Raster) : Taken()
    data class Error(val code: Int) : Taken()
}

/** The field that has the keyboard, as the accessibility tree says it (findFocus(FOCUS_INPUT)). */
data class Field(
    val pkg: String?, val editable: Boolean, val password: Boolean, val text: String?, val selStart: Int, val selEnd: Int,
    val showingHint: Boolean,
)

/** What the accessibility service does with its hands; each call waits until Android says it is done and says whether it was. */
interface Hands {
    /** dispatchGesture with these strokes, waited for until Android says it completed (false: cancelled or refused). */
    fun gesture(strokes: List<Stroke>): Boolean
    /** performGlobalAction. */
    fun global(action: Int): Boolean
    fun focused(): Field?
    /** ACTION_SET_TEXT on the focused field, then the cursor put at cursor (ACTION_SET_SELECTION). */
    fun setText(text: String, cursor: Int): Boolean
    /** Whether the accessibility input method (Android 13 and later) has a field bound now. */
    fun ime(): Boolean
    /** The input method's commitText: the text put in at the cursor, as a keyboard types it. */
    fun commit(text: String): Boolean
    /** ACTION_IME_ENTER on the focused field: what Return does there. */
    fun imeEnter(): Boolean
    /** Return sent as a key through the input method. */
    fun enterKey(): Boolean
}

/** The frame's red strips along the screen's edges (§1.8): Android lists no window that takes no touch, so the core knows them by their place. */
object FrameEdge {
    const val PX = 4
    /** How far inside the screen's edges every touch of Sleutel's stays: off the strips, which are windows of the app itself. */
    const val INSET = PX + 1

    fun strips(s: Rect): List<Rect> = listOf(
        Rect(s.left, s.top, s.right, s.top + PX), Rect(s.left, s.bottom - PX, s.right, s.bottom),
        Rect(s.left, s.top, s.left + PX, s.bottom), Rect(s.right - PX, s.top, s.right, s.bottom),
    )
}

/** The frame: a red border and the Stop Sleutel button, drawn by the service while Sleutel acts on the screen (§1.8). */
interface Frame {
    /** Shows it; false when Android did not let it be drawn. */
    fun show(): Boolean
    fun hide()
}

/** The phone's screen, hands and frame, while the Sleutel client accessibility service is on. */
interface PhoneScreen {
    fun bounds(): Rect
    /** getWindows(): every window on the screen with its app, bounds, layer and whether it has the input focus. */
    fun windows(): List<Window>
    /** takeScreenshot(DEFAULT_DISPLAY), waited for. */
    fun capture(): Taken
    /** The accessibility tree of every window, for screen_text. */
    fun tree(): List<WindowNodes>
    /** An app's name as the phone shows it; its package name where Android does not say. */
    fun label(pkg: String): String
    /** The phone's touch-and-hold delay (ViewConfiguration.getLongPressTimeout), a setting of the person's. */
    fun longPressTimeout(): Long
    val hands: Hands
    val frame: Frame
}

/** A picture as the model gets it. */
data class Picture(val type: String, val data: ByteArray, val w: Int, val h: Int) {
    fun base64(): String = Base64.getEncoder().encodeToString(data)
    fun words() = Fit.words(w, h, data.size)
    override fun equals(other: Any?) = other is Picture && type == other.type && w == other.w && h == other.h && data.contentEquals(other.data)
    override fun hashCode() = (type.hashCode() * 31 + w) * 31 + h
}

object Screenshots {
    // AccessibilityService's error codes of takeScreenshot (app/ConstantsTest pins them to the framework's).
    const val ERROR_INTERNAL = 1
    const val ERROR_NO_ACCESS = 2
    const val ERROR_INTERVAL_SHORT = 3
    const val ERROR_INVALID_DISPLAY = 4
    const val ERROR_SECURE_WINDOW = 6
    /** How long the client waits when Android says screenshots come too fast, before its one more try (§6.5). */
    const val RETRY_MS = 1000L
    /** The base64 of the pictures of one batch together: well within what the server takes in one body. */
    const val MAX_PICTURES = 24_000_000
    const val TOO_LARGE = "the screenshot does not fit in the size an answer may have"
    const val TOO_MANY = "the screenshots of these actions are too large together; take them in another turn"

    sealed class Got {
        class Pic(val raster: Raster) : Got()
        data class Failed(val words: String) : Got()
        object Stopped : Got()
    }

    /** Why Android took no screenshot, in the step's words. */
    fun words(code: Int): String = when (code) {
        ERROR_INTERVAL_SHORT -> "Android took no screenshot: it allows only a few a second. Try again in a moment."
        ERROR_NO_ACCESS -> "Android took no screenshot: the Sleutel client accessibility service may not take them. Turn it off and on again in Settings › Accessibility."
        ERROR_SECURE_WINDOW -> "Android took no screenshot: an app on the screen does not allow them."
        ERROR_INVALID_DISPLAY -> "Android took no screenshot: it found no screen to take."
        else -> "Android could not take the screenshot (error $code)."
    }

    /** takeScreenshot, with Android's rate limit: on ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT it waits 1 s and tries once more. wait says false when the job was stopped meanwhile. */
    fun take(capture: () -> Taken, wait: (Long) -> Boolean): Got {
        var t = capture()
        if (t is Taken.Error && t.code == ERROR_INTERVAL_SHORT) {
            if (!wait(RETRY_MS)) return Got.Stopped
            t = capture()
        }
        return when (t) {
            is Taken.Pic -> Got.Pic(t.raster)
            is Taken.Error -> Got.Failed(words(t.code))
        }
    }

    /**
     * The picture the model gets (§5.4): every window of a blanked app and of the app itself (with frame, the frame's
     * strips too) painted black first, then
     * the part a zoom asks for cropped (in the screen's pixels), then fitted as Fit says, in the format asked. Gives the
     * picture, or the words of why none fits.
     */
    fun make(r: Raster, windows: List<Window>, blanked: Set<String>, own: String, region: Rect?, fit: Fit, format: String, frame: Boolean = false): Pair<Picture?, String?> {
        val all = Rect(0, 0, r.width, r.height)
        // Black first, on the whole screen: a zoom crops what is already black, so no part of a blanked app is ever read.
        for (b in Blank.rects(windows, blanked, own).map { it.intersect(all) }.filter { !it.isEmpty }.distinct()) r.black(b)
        // The frame shows while Sleutel takes the picture; its strips are the app's own windows, black as the others are.
        if (frame) for (b in FrameEdge.strips(all).filter { !it.isEmpty }) r.black(b)
        val part = if (region == null) r else {
            val c = region.intersect(all)
            if (c.isEmpty) return null to "that part is outside the screen"
            r.crop(c)
        }
        var (w, h) = Fit.size(part.width, part.height, fit)
        if (w == 0) return null to "the screen has no size"
        while (true) {
            val img = part.scaled(w, h)
            val p = within(img, format)
            if (img !== part) img.release()
            if (p != null) { if (part !== r) part.release(); return p to null }
            if (w < 64 || h < 64) { if (part !== r) part.release(); return null to TOO_LARGE }
            w = w * 3 / 4; h = h * 3 / 4
        }
    }

    // The file of one size (fit.go within): the format asked first, else the smaller of JPEG 80 and PNG, then JPEGs of a
    // lower quality; null when none fits the answer.
    private fun within(img: Raster, format: String): Picture? {
        val tries = Fit.tries(format)
        var rest = tries
        if (format != "jpeg" && format != "png") {
            val j = Picture(tries[0].type, img.encode(tries[0]), img.width, img.height)
            val p = Picture(tries[1].type, img.encode(tries[1]), img.width, img.height)
            val smaller = if (p.data.size < j.data.size) p else j
            if (Fit.fits(smaller.data.size)) return smaller
            rest = tries.drop(2)
        }
        for (e in rest) {
            val p = Picture(e.type, img.encode(e), img.width, img.height)
            if (Fit.fits(p.data.size)) return p
        }
        return null
    }
}

/** How typed text goes into the field that has the keyboard. */
sealed class TypeRoute {
    /** ACTION_SET_TEXT with the field's whole new text, and the cursor after what was typed. */
    data class SetText(val text: String, val cursor: Int) : TypeRoute()
    /** The accessibility input method's commitText, where the node cannot be set or its text cannot be read. */
    data class Commit(val text: String) : TypeRoute()
    data class Fails(val words: String) : TypeRoute()
}

object Typing {
    const val NO_FIELD = "Not typed: no field on the phone has the keyboard. Tap the field first."
    const val PASSWORD = "Not typed: that is a password field, whose text Android does not show Sleutel, so setting it would replace what is in it. Android 13 and later let Sleutel type into it."
    const val REFUSED = "Not typed: the field did not take the text."
    const val NO_RETURN = "Not pressed: no field on the phone took Return."

    /** Which way the text goes: into the focused editable field at its cursor, else through the input method, else not at all. */
    fun route(f: Field?, typed: String, ime: Boolean): TypeRoute = when {
        // A field the tree does not show or does not call editable (a web page's, a game's): only a keyboard reaches it.
        f == null || !f.editable -> if (ime) TypeRoute.Commit(typed) else TypeRoute.Fails(NO_FIELD)
        // A password's text reads as dots, so setting the field would put the dots back around what is typed.
        f.password -> if (ime) TypeRoute.Commit(typed) else TypeRoute.Fails(PASSWORD)
        else -> TextEdit.insert(f.text ?: "", f.selStart, f.selEnd, typed, f.showingHint).let { TypeRoute.SetText(it.text, it.cursor) }
    }

    /** After ACTION_SET_TEXT said no: the input method where there is one, else the step fails. */
    fun refused(typed: String, ime: Boolean): TypeRoute = if (ime) TypeRoute.Commit(typed) else TypeRoute.Fails(REFUSED)
}

/** A step the phone does not do now, with its reason (PROTOCOL.md) and, where the reason alone does not say it, words. */
data class Refusal(val reason: String, val words: String? = null)

object Guard {
    /** GestureDescription's limits (getMaxStrokeCount, getMaxGestureDuration): at most 20 strokes, 60 seconds in all. */
    const val MAX_STROKES = 20
    const val MAX_GESTURE_MS = 60_000L
    const val ASKING = "Sleutel does not tap or type while it asks you something on this phone"

    /**
     * Why the service may not send an action now, or null (§2.8): nothing while a question or a confirmation of the app
     * is open, nothing on the lock screen, no touch whose path crosses a window of the app itself or a key of the soft
     * keyboard while that types into the app itself, and no key or text while the app itself has the input focus.
     */
    fun check(a: PhoneAction, pending: Boolean, locked: Boolean, windows: List<Window>, own: String): Refusal? {
        if (a is PhoneAction.Wait) return null
        if (pending) return Refusal("own", ASKING)
        if (locked) return Refusal("locked")
        val ownFocus = windows.firstOrNull { it.focused }?.pkg == own
        return when (a) {
            is PhoneAction.Gesture -> if (a.strokes.any { s -> s.path.any { (x, y) ->
                    Blank.windowAt(windows, x.toInt() to y.toInt()).let { w -> w?.pkg == own || (w?.ime == true && ownFocus) }
                } }) Refusal("own") else null
            // A key, Return and text go where the input focus is; Home, Recents and Notifications would also take the
            // app's own screen (a question, the Terms screen) away from the person.
            else -> if (ownFocus) Refusal("own") else null
        }
    }

    /** Whether strokes are a gesture Android takes: 1 to 20 strokes of at least 1 ms, 60 s in all with their holds, every point on the screen. */
    fun sane(strokes: List<Stroke>, screen: Rect): Boolean =
        strokes.size in 1..MAX_STROKES && strokes.all { s ->
            s.durationMs >= 1 && s.startMs >= 0 && s.holdMs >= 0 && s.startMs + s.durationMs + s.holdMs <= MAX_GESTURE_MS && s.path.isNotEmpty() &&
                s.path.all { (x, y) -> x >= screen.left && y >= screen.top && x < screen.right && y < screen.bottom }
        }
}

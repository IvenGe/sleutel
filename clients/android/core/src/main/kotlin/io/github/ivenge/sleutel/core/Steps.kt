// The steps of a batch as the phone takes them (PROTOCOL.md, A batch): each action of the computer toolset read and
// checked before anything is asked or done, as the Go client's batch does, with what a phone cannot do refused in its
// own words (a middle button, a pointer, keys held, keys a phone has none of), and screen_text, Android's own step.
package io.github.ivenge.sleutel.core

data class BatchStep(
    val action: String, val coordinate: Pair<Int, Int>? = null, val start: Pair<Int, Int>? = null, val text: String = "",
    val direction: String = "", val amount: Int = 0, val repeat: Int = 0, val region: List<Int>? = null, val durationMs: Long = 0,
    val keys: List<String> = emptyList(),
) {
    /** The kind of the terms the step is of (§2.2): seeing the screen, tapping and typing, or none (a wait). */
    val kind: Kind? get() = when (action) {
        "screenshot", "zoom", "cursor_position", "screen_text" -> Kind.SCREEN
        "wait" -> null
        else -> Kind.INPUT
    }

    sealed class Read {
        data class Ok(val step: BatchStep) : Read()
        data class Bad(val reason: String, val words: String) : Read()
        object Unreadable : Read()
    }

    sealed class Batch {
        data class Ok(val steps: List<BatchStep>) : Batch()
        data class Bad(val reason: String, val words: String) : Batch()
    }

    companion object {
        const val MAX_STEPS = 100
        const val MAX_REPEAT = 100
        const val MAX_TYPED = 2000
        const val MAX_WAIT_S = 10.0

        const val PHONE_KEYS = "On a phone Sleutel presses only Back, Home, Recents, Notifications and Return."
        private val TAPS = setOf("left_click", "right_click", "double_click", "triple_click")

        /** The batch's steps, or why it is refused whole before anything is asked or done. */
        fun batch(steps: List<Map<String, Any?>>): Batch {
            if (steps.isEmpty() || steps.size > MAX_STEPS) return Batch.Bad("bad-job", "A batch holds 1 to $MAX_STEPS actions.")
            val out = ArrayList<BatchStep>()
            for ((i, m) in steps.withIndex()) {
                when (val r = read(m)) {
                    is Read.Ok -> out += r.step
                    is Read.Bad -> return Batch.Bad(r.reason, "Action ${i + 1}: ${r.words}")
                    Read.Unreadable -> return Batch.Bad("bad-job", "Action ${i + 1} cannot be read.")
                }
            }
            return Batch.Ok(out)
        }

        private class Unreadable : Exception()

        private fun whole(v: Any?): Int? = when (v) {
            null -> null
            is Long -> if (v in Int.MIN_VALUE..Int.MAX_VALUE) v.toInt() else throw Unreadable()
            is Int -> v
            else -> throw Unreadable()
        }

        private fun ints(v: Any?): List<Int>? = when (v) {
            null -> null
            is List<*> -> v.map { whole(it) ?: throw Unreadable() }
            else -> throw Unreadable()
        }

        private fun text(v: Any?): String = when (v) { null -> ""; is String -> v; else -> throw Unreadable() }

        private fun point(v: List<Int>?) = v?.takeIf { it.size == 2 }?.let { it[0] to it[1] }

        /** Reads one step as the phone takes it, or says what is wrong with one it does not take. */
        fun read(m: Map<String, Any?>): Read = try { check(m) } catch (e: Unreadable) { Read.Unreadable }

        private fun bad(words: String) = Read.Bad("bad-job", words)

        private fun check(m: Map<String, Any?>): Read {
            val action = text(m["do"])
            val coordinate = ints(m["coordinate"])
            val start = ints(m["start_coordinate"])
            val t = text(m["text"])
            val direction = text(m["scroll_direction"])
            val amount = whole(m["scroll_amount"]) ?: 0
            val repeat = whole(m["repeat"]) ?: 0
            val region = ints(m["region"])
            val duration = when (val d = m["duration"]) { null -> 0.0; is Number -> d.toDouble(); else -> throw Unreadable() }
            if (coordinate != null && coordinate.size != 2) return bad("coordinate is [x, y], two whole numbers of pixels of the last screenshot.")
            var step = BatchStep(action, point(coordinate), point(start), t, direction, amount, repeat, region, Math.round(duration * 1000))
            when {
                action == "middle_click" -> return bad("A phone has no middle button.")
                action in TAPS -> {
                    if (t.isNotEmpty()) return bad("A phone has no keys to hold while it taps.")
                    if (coordinate == null) return bad("On a phone a tap needs coordinate: where to tap.")
                }
                action == "screenshot" || action == "screen_text" -> {}
                action == "cursor_position" -> return bad("A phone has no pointer; take a screenshot instead.")
                action == "mouse_move" -> return bad("A phone has no pointer to move; tap or swipe instead.")
                action == "zoom" -> if (region == null || region.size != 4 || region[0] >= region[2] || region[1] >= region[3]) {
                    return bad("zoom needs region: [x0, y0, x1, y1], the corners of the part to look at, left top first.")
                }
                action == "left_click_drag" -> {
                    if (point(start) == null) return bad("left_click_drag needs start_coordinate.")
                    if (coordinate == null) return bad("left_click_drag needs coordinate, where the drag ends.")
                    if (t.isNotEmpty()) return bad("A phone has no keys to hold while it taps.")
                }
                action == "scroll" -> {
                    if (direction !in setOf("up", "down", "left", "right")) return bad("scroll_direction is up, down, left or right.")
                    if (amount < 0 || amount > 20) return bad("scroll_amount is a whole number from 1 to 20.")
                    if (t.isNotEmpty()) return bad("A phone has no keys to hold while it taps.")
                }
                action == "type" -> {
                    if (t.isEmpty()) return bad("type needs text: what to type.")
                    if (t.codePointCount(0, t.length) > MAX_TYPED) return bad("one type action types at most 2,000 characters.")
                }
                action == "key" -> {
                    if (repeat > MAX_REPEAT) return Read.Bad("too-many-keys", "a key can be repeated at most 100 times in one action.")
                    if (repeat < 0) return bad("repeat is a whole number from 1 to 100.")
                    val keys = t.split(' ').filter { it.isNotEmpty() }
                    if (keys.isEmpty() || keys.any { Actions.keyOf(it) == null }) return bad(PHONE_KEYS)
                    if (keys.size * maxOf(repeat, 1) > MAX_REPEAT) return Read.Bad("too-many-keys", "a key can be repeated at most 100 times in one action.")
                    step = step.copy(keys = keys)
                }
                action == "wait" -> {
                    if (!(duration > 0)) return bad("wait needs duration: seconds, more than 0.")
                    if (duration > MAX_WAIT_S) return bad("a wait lasts at most 10 seconds.")
                }
                else -> return bad("“" + Show.oneLine(action) + "” is no action Sleutel does on a screen.")
            }
            return Read.Ok(step)
        }
    }
}

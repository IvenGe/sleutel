// screen_text: the phone's screen as text for the model (DESIGN device-control §4.4, §5.4), from the accessibility
// tree the service reads (getWindows, each window's root): one line per node with a role, its text and where it is in
// the pixels of the last screenshot, at most 16,000 characters. Nodes of blanked apps and of the app itself are left
// out, a window of theirs leaves one line that names nothing, and a password field is only named, never read. What the
// screenshot paints black is left out alike: a window Android names no app for while any app is blanked, and the soft
// keyboard while the app it types into is left out.
package io.github.ivenge.sleutel.core

/** A node of the accessibility tree as the core reads it: its class, its text or description, its bounds on the screen, its app. */
data class Node(
    val cls: String, val text: String?, val desc: String?, val bounds: Rect, val pkg: String?,
    val password: Boolean = false, val clickable: Boolean = false, val editable: Boolean = false, val children: List<Node> = emptyList(),
)

/** A window of the screen: its app, its layer (the topmost highest), the root of its tree, whether it has the input focus, and whether it is the soft keyboard. */
data class WindowNodes(val pkg: String?, val layer: Int, val root: Node?, val focused: Boolean = false, val ime: Boolean = false)

data class ScreenTextResult(val text: String, val hidden: Int)

object ScreenText {
    const val MAX = 16000
    const val LEFT_OUT = "[left out: a window Sleutel may not read]"
    private const val CUT_ROOM = 40

    fun of(windows: List<WindowNodes>, blanked: Set<String>, own: String, shot: Shot, hide: Boolean): ScreenTextResult {
        // The screenshot's rule (Blank.rects): what is black in the picture is not read either.
        fun out(pkg: String?) = Blank.hidden(pkg, blanked, own)
        val keysOut = windows.firstOrNull { it.focused }?.let { out(it.pkg) } == true
        val lines = ArrayList<String>()
        var hidden = 0
        for (w in windows.sortedByDescending { it.layer }) {
            if (out(w.pkg) || (w.ime && keysOut)) { lines += LEFT_OUT; continue }
            // Walked with a stack of its own: a tree may be deeper than the thread's stack.
            val stack = ArrayDeque<Node>()
            w.root?.let { stack.addLast(it) }
            while (stack.isNotEmpty()) {
                val n = stack.removeLast()
                if (out(n.pkg ?: w.pkg)) continue // a node Android names no app for is its window's
                for (c in n.children.asReversed()) stack.addLast(c)
                val line = lineOf(n, shot, hide) ?: continue
                hidden += line.second
                lines += line.first
            }
        }
        val b = StringBuilder()
        for ((i, l) in lines.withIndex()) {
            if (b.length + l.length + 1 > MAX - CUT_ROOM) {
                b.append("[cut: ${lines.size - i} more lines]")
                return ScreenTextResult(b.toString(), hidden)
            }
            b.append(l).append('\n')
        }
        return ScreenTextResult(b.toString().removeSuffix("\n"), hidden)
    }

    private fun lineOf(n: Node, shot: Shot, hide: Boolean): Pair<String, Int>? {
        if (n.bounds.isEmpty) return null
        val role = n.cls.substringAfterLast('.').ifEmpty { "View" }
        var hidden = 0
        val said = when {
            n.password -> " [password field]"
            !n.text.isNullOrEmpty() || !n.desc.isNullOrEmpty() -> {
                var t = if (!n.text.isNullOrEmpty()) n.text else n.desc!!
                if (hide) { val (h, k) = Redact.hide(t); t = h; hidden = k }
                " “" + Show.oneLine(t) + "”"
            }
            n.clickable || n.editable -> ""
            else -> return null
        }
        val c = shot.pixel((n.bounds.left + n.bounds.right) / 2 to (n.bounds.top + n.bounds.bottom) / 2)
        val a = shot.pixel(n.bounds.left to n.bounds.top)
        val z = shot.pixel(n.bounds.right to n.bounds.bottom)
        return "$role$said at ${c.first}, ${c.second} (${a.first}, ${a.second} to ${z.first}, ${z.second})" to hidden
    }
}

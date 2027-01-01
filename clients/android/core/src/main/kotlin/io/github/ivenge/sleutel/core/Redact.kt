// What the phone hides in output before it leaves (DESIGN device-control §5.4), with Hide what looks like private keys
// and tokens on: the patterns of clients/protocol/redact.json in their order, as the Go clients apply them. A help, not
// a guarantee: the Terms screen says so.
package io.github.ivenge.sleutel.core

object Redact {
    private class Rule(val re: Pattern, val marker: String, val keep: Int)

    private val rules: List<Rule> by lazy {
        val l = Shared.redact
        l.patterns.map { Rule(Pattern.compile(it.re, it.flags), l.marker.replace("{what}", it.what), it.keep) }
    }

    /** Every match of every pattern replaced by its marker (after the text of its group keep), and how many were. */
    fun hide(text: String): Pair<String, Int> {
        var t = text
        var hidden = 0
        for (r in rules) {
            t = r.re.replaceAll(t) { m ->
                hidden++
                val kept = if (r.keep > 0) m.groups[r.keep]?.value ?: "" else ""
                kept + r.marker
            }
        }
        return t to hidden
    }

    private val keyEnd = Pattern.compile("-----END [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----|Private-MAC:[ ]*[0-9a-fA-F]+", "")
    private val keyBegin = Pattern.compile("-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----|PuTTY-User-Key-File-[0-9]+:", "")

    /** As hide, in the end of an output whose start was cut off: the end of a key whose start went with it is hidden from the start. */
    fun hideTail(text: String): Pair<String, Int> {
        var t = text
        var n = 0
        val e = keyEnd.findAll(t).firstOrNull()
        if (e != null) {
            val b = keyBegin.findAll(t).firstOrNull()
            if (b == null || b.range.first > e.range.first) {
                t = Shared.redact.marker.replace("{what}", "private key") + t.substring(e.range.last + 1)
                n = 1
            }
        }
        val (h, m) = hide(t)
        return h to n + m
    }
}

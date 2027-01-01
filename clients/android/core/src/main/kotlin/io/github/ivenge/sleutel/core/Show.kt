// show(text): how the phone's question shows a command or typed text (DESIGN device-control §1.6, vectors/show.json):
// plain text, never markup, every character that is hard to see as a visible mark, long runs of empty lines and of
// spaces counted, the size as it came, and the warnings. Character classes are the platform's Unicode tables, as the
// Go client reads Go's: a phone with older tables shows a character added later as a mark, which only shows more.
package io.github.ivenge.sleutel.core

data class Shown(val text: String, val lines: Int, val chars: Int, val warnings: List<String>) {
    /** The line under the box: "1 line, 86 characters". */
    fun size(): String = Show.plural(lines, "line", "lines") + ", " + Show.plural(chars, "character", "characters")
}

object Show {
    const val RUN_MAX = 8

    fun plural(n: Int, one: String, many: String) = if (n == 1) "$n $one" else "$n $many"

    private fun hard(cp: Int): Boolean {
        if (cp == '\n'.code || cp == '\t'.code || cp == ' '.code) return false
        return when (Character.getType(cp).toByte()) {
            Character.CONTROL, Character.FORMAT, Character.PRIVATE_USE, Character.SURROGATE, Character.LINE_SEPARATOR,
            Character.PARAGRAPH_SEPARATOR, Character.SPACE_SEPARATOR, Character.UNASSIGNED -> true
            else -> cp == 0x034f || cp == 0x115f || cp == 0x1160 || cp in 0x180b..0x180f || cp == 0x3164 || cp in 0xfe00..0xfe0f || cp == 0xffa0 || cp in 0xe0100..0xe01ef
        }
    }

    private fun mark(cp: Int) = "⟦U+" + "%04X".format(cp) + "⟧"

    private fun blank(line: String) = line.trim(' ', '\t').isEmpty()

    private fun runs(line: String): Pair<String, Boolean> {
        val b = StringBuilder()
        var found = false
        var i = 0
        while (i < line.length) {
            if (line[i] != ' ' && line[i] != '\t') { b.append(line[i]); i++; continue }
            var j = i
            var spaces = 0
            while (j < line.length && (line[j] == ' ' || line[j] == '\t')) { if (line[j] == ' ') spaces++; j++ }
            val n = j - i
            when {
                n <= RUN_MAX -> b.append(line, i, j)
                spaces == n -> b.append("⟦$n spaces⟧")
                spaces == 0 -> b.append("⟦$n tabs⟧")
                else -> b.append("⟦$n spaces and tabs⟧")
            }
            found = found || n > RUN_MAX
            i = j
        }
        return b.toString() to found
    }

    private val scripts = listOf(
        "Latin" to Character.UnicodeScript.LATIN, "Cyrillic" to Character.UnicodeScript.CYRILLIC, "Greek" to Character.UnicodeScript.GREEK,
        "Armenian" to Character.UnicodeScript.ARMENIAN, "Georgian" to Character.UnicodeScript.GEORGIAN, "Cherokee" to Character.UnicodeScript.CHEROKEE,
        "Hebrew" to Character.UnicodeScript.HEBREW, "Arabic" to Character.UnicodeScript.ARABIC, "Han" to Character.UnicodeScript.HAN,
        "Hiragana" to Character.UnicodeScript.HIRAGANA, "Katakana" to Character.UnicodeScript.KATAKANA, "Hangul" to Character.UnicodeScript.HANGUL,
        "Thai" to Character.UnicodeScript.THAI, "Devanagari" to Character.UnicodeScript.DEVANAGARI,
    )

    private fun isMark(cp: Int) = Character.getType(cp).toByte().let { it == Character.NON_SPACING_MARK || it == Character.ENCLOSING_MARK || it == Character.COMBINING_SPACING_MARK }

    fun show(text: String): Shown {
        if (text.isEmpty()) return Shown("", 0, 0, emptyList())
        val cps = text.codePoints().toArray()
        val b = StringBuilder()
        var hardCount = 0
        for (cp in cps) if (hard(cp)) { hardCount++; b.append(mark(cp)) } else b.appendCodePoint(cp)
        var lines = b.toString().split("\n")
        if (lines.size > 1 && lines.last() == "") lines = lines.dropLast(1) // a final line break is no empty line
        var long = false
        lines = lines.map { l -> runs(l).also { long = long || it.second }.first }
        val out = ArrayList<String>()
        var blanks = 0
        var i = 0
        while (i < lines.size) {
            if (!blank(lines[i])) { out += lines[i]; i++; continue }
            var j = i
            while (j < lines.size && blank(lines[j])) j++
            val n = j - i
            if (i == 0 || j == lines.size || n > 2) { out += "⟦" + plural(n, "empty line", "empty lines") + "⟧"; blanks++ } else out.addAll(lines.subList(i, j))
            i = j
        }
        val warnings = ArrayList<String>()
        if (hardCount == 1) warnings += "This text holds 1 character that is hard to see; it is shown as ⟦U+…⟧."
        else if (hardCount > 1) warnings += "This text holds $hardCount characters that are hard to see; they are shown as ⟦U+…⟧."
        if (blanks > 0) warnings += "This text has empty lines at its start or end, or many in a row; they are shown as ⟦… empty lines⟧."
        if (long) warnings += "This text has long runs of spaces or tabs; they are shown as ⟦… spaces⟧ or ⟦… tabs⟧."
        val seen = HashSet<String>()
        for (word in words(cps)) {
            val wcps = word.codePoints().toArray()
            val mixed = scripts.filter { (_, s) -> wcps.any { Character.UnicodeScript.of(it) == s } }.map { it.first }
            if (mixed.size > 1 && word !in seen && seen.size < 3) {
                seen += word
                warnings += "The word “$word” mixes ${mixed.dropLast(1).joinToString(", ")} and ${mixed.last()} letters."
            }
        }
        return Shown(out.joinToString("\n"), lines.size, cps.size, warnings)
    }

    // A word: letters and their marks, none of them hard to see (those are marked already, and split words).
    private fun words(cps: IntArray): List<String> {
        val out = ArrayList<String>()
        val cur = StringBuilder()
        for (cp in cps) {
            if (!hard(cp) && (Character.isLetter(cp) || isMark(cp))) { cur.appendCodePoint(cp); continue }
            if (cur.isNotEmpty()) { out += cur.toString(); cur.setLength(0) }
        }
        if (cur.isNotEmpty()) out += cur.toString()
        return out
    }

    /** A text from the server (a chat's title, where output goes) as one line of the phone's own question: marks for what is hard to see and for line breaks, cut to 200 characters. */
    fun oneLine(s: String): String {
        val t = show(s).text.replace("\n", "⟦U+000A⟧")
        val cps = t.codePoints().toArray()
        return if (cps.size > 200) String(cps, 0, 200) + "…" else t
    }
}

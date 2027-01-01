// The shared lists' regular expressions, read as RE2 (the Go clients) reads them, on the JVM's engine and on Android's
// (which is ICU's) alike. The files use the dialect the three engines share, but the engines still differ: \b, \w and
// \d are Unicode-aware in ICU, \s holds the vertical tab in Java and Unicode spaces in ICU, the flag i folds otherwise,
// $ matches before a final newline in Java and . stops at \r there. So each pattern is written out before it is
// compiled: \b as a boundary of ASCII word characters, \w \d \s as RE2's classes, i as the letters' two cases (and the
// long s and the Kelvin sign, as RE2 folds them), ^ $ . as RE2 reads them, and [ & inside a class as plain characters.
// The compiled pattern takes no flags of the engine, so no engine default can change what it means.
package io.github.ivenge.sleutel.core

class Pattern private constructor(val source: String, val flags: String, private val re: Regex) {
    fun containsMatchIn(text: CharSequence): Boolean = re.containsMatchIn(text)
    fun findAll(text: CharSequence): Sequence<MatchResult> = re.findAll(text)
    fun replaceAll(text: CharSequence, f: (MatchResult) -> CharSequence): String = re.replace(text, f)

    companion object {
        private const val WORD = "A-Za-z0-9_"
        private const val BOUNDARY = "(?:(?<=[$WORD])(?![$WORD])|(?<![$WORD])(?=[$WORD]))"
        private const val NOT_BOUNDARY = "(?:(?<=[$WORD])(?=[$WORD])|(?<![$WORD])(?![$WORD]))"
        private const val SPACE_IN = "\\t\\n\\f\\r\\x20"
        private const val NOT_SPACE_IN = "\\x00-\\x08\\x0B\\x0E-\\x1F\\x21-\\x{10FFFF}"
        private const val NOT_DIGIT_IN = "\\x00-\\x2F\\x3A-\\x{10FFFF}"
        private const val NOT_WORD_IN = "\\x00-\\x2F\\x3A-\\x40\\x5B-\\x5E\\x60\\x7B-\\x{10FFFF}"

        fun compile(re: String, flags: String): Pattern = Pattern(re, flags, Regex(rewrite(re, 'i' in flags, 'm' in flags)))

        /** The pattern as the JVM and ICU read it with no flags, meaning what RE2 reads in re with the flags i and m. */
        fun rewrite(re: String, fold: Boolean, lines: Boolean): String {
            val out = StringBuilder()
            var i = 0
            while (i < re.length) {
                val c = re[i]
                when {
                    c == '\\' && i + 1 < re.length -> {
                        val e = re[i + 1]
                        i += 2
                        out.append(
                            when (e) {
                                'b' -> BOUNDARY; 'B' -> NOT_BOUNDARY
                                'w' -> "[$WORD]"; 'W' -> "[^$WORD]"
                                'd' -> "[0-9]"; 'D' -> "[^0-9]"
                                's' -> "[$SPACE_IN]"; 'S' -> "[^$SPACE_IN]"
                                'v' -> "\\x0B"
                                else -> "\\$e"
                            }
                        )
                    }
                    c == '[' -> i = klass(re, i, fold, out)
                    c == '.' -> { out.append("[^\\n]"); i++ }
                    c == '^' -> { out.append(if (lines) "(?:\\A|(?<=\\n))" else "\\A"); i++ }
                    c == '$' -> { out.append(if (lines) "(?=\\n|\\z)" else "\\z"); i++ }
                    c == '(' && re.startsWith("(?P<", i) -> { out.append("(?<"); i += 4 }
                    c == '{' -> {
                        // A repetition {m}, {m,} or {m,n} as it is; any other { is a plain character to RE2 but an error to Java.
                        val q = Regex("\\{[0-9]+(,[0-9]*)?\\}").matchAt(re, i)?.value
                        if (q != null) { out.append(q); i += q.length } else { out.append("\\{"); i++ }
                    }
                    fold && c.isAsciiLetter() -> { out.append('[').append(cases(c)).append(']'); i++ }
                    fold && Character.isLetter(c) -> { out.append("(?iu:").append(c).append(')'); i++ }
                    else -> { out.append(c); i++ }
                }
            }
            return out.toString()
        }

        private fun Char.isAsciiLetter() = this in 'a'..'z' || this in 'A'..'Z'

        private fun cases(c: Char): String {
            val l = c.lowercaseChar()
            return buildString {
                append(l).append(l.uppercaseChar())
                if (l == 's') append("\\u017F")
                if (l == 'k') append("\\u212A")
            }
        }

        // A class [...] from re[at]: its members as the engines read them, with RE2's meaning of every escape, of a
        // leading ], of [ and & inside it, of [:name:], and, under i, the other case of each letter it holds.
        private fun klass(re: String, at: Int, fold: Boolean, out: StringBuilder): Int {
            var i = at + 1
            val negated = i < re.length && re[i] == '^'
            if (negated) i++
            val members = StringBuilder()
            val ranges = ArrayList<Pair<Char, Char>>()
            var first = true
            while (i < re.length && (re[i] != ']' || first)) {
                first = false
                var lo: Char? = null
                if (re[i] == '[' && re.startsWith("[:", i)) {
                    val end = re.indexOf(":]", i)
                    if (end > 0) {
                        members.append(posix(re.substring(i + 2, end)))
                        i = end + 2
                        continue
                    }
                }
                if (re[i] == '\\' && i + 1 < re.length) {
                    val e = re[i + 1]
                    i += 2
                    when (e) {
                        's' -> { members.append(SPACE_IN); continue }
                        'S' -> { members.append(NOT_SPACE_IN); continue }
                        'd' -> { members.append("0-9"); continue }
                        'D' -> { members.append(NOT_DIGIT_IN); continue }
                        'w' -> { members.append(WORD); continue }
                        'W' -> { members.append(NOT_WORD_IN); continue }
                        'v' -> lo = '\u000b'
                        't' -> lo = '\t'; 'n' -> lo = '\n'; 'r' -> lo = '\r'; 'f' -> lo = '\u000c'
                        else -> lo = e
                    }
                } else {
                    lo = re[i]
                    i++
                }
                var hi = lo!!
                if (i + 1 < re.length && re[i] == '-' && re[i + 1] != ']') {
                    i++
                    if (re[i] == '\\' && i + 1 < re.length) {
                        hi = when (val e = re[i + 1]) { 't' -> '\t'; 'n' -> '\n'; 'r' -> '\r'; 'f' -> '\u000c'; 'v' -> '\u000b'; else -> e }
                        i += 2
                    } else {
                        hi = re[i]
                        i++
                    }
                }
                ranges += lo to hi
            }
            i++ // the closing ]
            if (fold) {
                for ((lo, hi) in ranges.toList()) {
                    for ((a, z, d) in listOf(Triple('a', 'z', -32), Triple('A', 'Z', 32))) {
                        val l = maxOf(lo, a); val h = minOf(hi, z)
                        if (l <= h) ranges += (l + d) to (h + d)
                    }
                    if ('s' in lo..hi || 'S' in lo..hi) ranges += '\u017F' to '\u017F'
                    if ('k' in lo..hi || 'K' in lo..hi) ranges += '\u212A' to '\u212A'
                }
            }
            out.append('[')
            if (negated) out.append('^')
            for ((lo, hi) in ranges) {
                out.append(lit(lo))
                if (hi != lo) out.append('-').append(lit(hi))
            }
            out.append(members)
            if (ranges.isEmpty() && members.isEmpty()) out.append(if (negated) "\\x{10FFFF}\\x00-\\x{10FFFE}" else "\\x{110000}")
            out.append(']')
            return i
        }

        // A member of a class written so that no engine reads it as syntax.
        private fun lit(c: Char): String = if (c.isLetterOrDigit() && c.code < 128) c.toString() else "\\x{" + Integer.toHexString(c.code) + "}"

        private fun posix(name: String): String = when (name) {
            "alpha" -> "A-Za-z"; "digit" -> "0-9"; "alnum" -> "A-Za-z0-9"; "upper" -> "A-Z"; "lower" -> "a-z"; "space" -> SPACE_IN + "\\x0B"
            "xdigit" -> "0-9A-Fa-f"; "word" -> WORD; "punct" -> "!-/:-@\\[-`{-~"; "blank" -> " \\t"; "cntrl" -> "\\x00-\\x1F\\x7F"
            "print" -> "\\x20-\\x7E"; "graph" -> "!-~"; "ascii" -> "\\x00-\\x7F"
            else -> throw IllegalArgumentException("[:$name:] is no class RE2 knows")
        }
    }
}

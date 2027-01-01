// A small JSON reader and writer for the core: the same code on the phone and in the JVM tests. Android's org.json is a
// stub that throws in JVM tests, and Maven's org.json reads numbers and keys otherwise than Android's, so neither would
// let a test run what the phone runs. Objects keep their keys' order; whole numbers are Long, others Double; a lone
// surrogate escape becomes U+FFFD, as Go's encoding/json reads it, so a text reads the same in every client.
package io.github.ivenge.sleutel.core

object Json {
    class Error(message: String) : IllegalArgumentException(message)

    private const val MAX_DEPTH = 512

    fun parse(text: String): Any? {
        val r = Reader(text)
        r.space()
        val v = r.value(0)
        r.space()
        if (r.i != text.length) throw Error("more after the value at ${r.i}")
        return v
    }

    private class Reader(val s: String) {
        var i = 0

        fun space() { while (i < s.length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++ }

        fun value(depth: Int): Any? {
            if (depth > MAX_DEPTH) throw Error("nested too deep")
            if (i >= s.length) throw Error("a value is missing at the end")
            return when (val c = s[i]) {
                '{' -> obj(depth)
                '[' -> arr(depth)
                '"' -> str()
                't' -> word("true", true)
                'f' -> word("false", false)
                'n' -> word("null", null)
                else -> if (c == '-' || c in '0'..'9') num() else throw Error("unexpected '$c' at $i")
            }
        }

        fun word(w: String, v: Any?): Any? {
            if (!s.startsWith(w, i)) throw Error("unexpected word at $i")
            i += w.length
            return v
        }

        fun obj(depth: Int): Map<String, Any?> {
            i++
            val m = LinkedHashMap<String, Any?>()
            space()
            if (i < s.length && s[i] == '}') { i++; return m }
            while (true) {
                space()
                if (i >= s.length || s[i] != '"') throw Error("a key is missing at $i")
                val k = str()
                space()
                if (i >= s.length || s[i] != ':') throw Error("':' is missing at $i")
                i++
                space()
                m[k] = value(depth + 1)
                space()
                if (i >= s.length) throw Error("the object does not end")
                when (s[i++]) { ',' -> continue; '}' -> return m; else -> throw Error("',' or '}' is missing at ${i - 1}") }
            }
        }

        fun arr(depth: Int): List<Any?> {
            i++
            val l = ArrayList<Any?>()
            space()
            if (i < s.length && s[i] == ']') { i++; return l }
            while (true) {
                space()
                l += value(depth + 1)
                space()
                if (i >= s.length) throw Error("the list does not end")
                when (s[i++]) { ',' -> continue; ']' -> return l; else -> throw Error("',' or ']' is missing at ${i - 1}") }
            }
        }

        fun hex4(): Int {
            if (i + 4 > s.length) throw Error("a short \\u escape at $i")
            val v = s.substring(i, i + 4).toIntOrNull(16) ?: throw Error("a bad \\u escape at $i")
            i += 4
            return v
        }

        fun str(): String {
            i++
            val b = StringBuilder()
            while (true) {
                if (i >= s.length) throw Error("the text does not end")
                val c = s[i++]
                when {
                    c == '"' -> return b.toString()
                    c == '\\' -> {
                        if (i >= s.length) throw Error("the text does not end")
                        when (val e = s[i++]) {
                            '"' -> b.append('"'); '\\' -> b.append('\\'); '/' -> b.append('/')
                            'b' -> b.append('\b'); 'f' -> b.append('\u000c'); 'n' -> b.append('\n'); 'r' -> b.append('\r'); 't' -> b.append('\t')
                            'u' -> {
                                val u = hex4()
                                when {
                                    u in 0xD800..0xDBFF && s.startsWith("\\u", i) && s.substring(i + 2, minOf(i + 6, s.length)).toIntOrNull(16)?.let { it in 0xDC00..0xDFFF } == true -> {
                                        i += 2
                                        b.append(u.toChar()).append(hex4().toChar())
                                    }
                                    u in 0xD800..0xDFFF -> b.append('\uFFFD')
                                    else -> b.append(u.toChar())
                                }
                            }
                            else -> throw Error("a bad escape \\$e at ${i - 1}")
                        }
                    }
                    c < ' ' -> throw Error("a control character in a text at ${i - 1}")
                    else -> b.append(c)
                }
            }
        }

        fun num(): Any {
            val start = i
            if (s[i] == '-') i++
            if (i >= s.length) throw Error("a number is cut off")
            if (s[i] == '0') i++ else if (s[i] in '1'..'9') { while (i < s.length && s[i].isAsciiDigit()) i++ } else throw Error("a bad number at $start")
            var whole = true
            if (i < s.length && s[i] == '.') {
                whole = false; i++
                if (i >= s.length || !s[i].isAsciiDigit()) throw Error("a bad number at $start")
                while (i < s.length && s[i].isAsciiDigit()) i++
            }
            if (i < s.length && (s[i] == 'e' || s[i] == 'E')) {
                whole = false; i++
                if (i < s.length && (s[i] == '+' || s[i] == '-')) i++
                if (i >= s.length || !s[i].isAsciiDigit()) throw Error("a bad number at $start")
                while (i < s.length && s[i].isAsciiDigit()) i++
            }
            val t = s.substring(start, i)
            return if (whole) t.toLongOrNull() ?: t.toDouble() else t.toDouble()
        }

        private fun Char.isAsciiDigit() = this in '0'..'9'
    }

    fun write(v: Any?): String = StringBuilder().also { put(it, v) }.toString()

    private fun put(b: StringBuilder, v: Any?) {
        when (v) {
            null -> b.append("null")
            is Boolean -> b.append(v)
            is Int, is Long, is Short, is Byte -> b.append(v)
            is Double -> if (v.isFinite()) { if (v == Math.floor(v) && Math.abs(v) < 1e15) b.append(v.toLong()) else b.append(v) } else b.append("null")
            is Float -> put(b, v.toDouble())
            is String -> quote(b, v)
            is Map<*, *> -> {
                b.append('{')
                var first = true
                for ((k, x) in v) { if (!first) b.append(','); first = false; quote(b, k.toString()); b.append(':'); put(b, x) }
                b.append('}')
            }
            is Iterable<*> -> { b.append('['); var first = true; for (x in v) { if (!first) b.append(','); first = false; put(b, x) }; b.append(']') }
            is Array<*> -> put(b, v.asList())
            else -> quote(b, v.toString())
        }
    }

    // Only what JSON must escape is escaped; the server reads every other character as it is.
    private fun quote(b: StringBuilder, s: String) {
        b.append('"')
        for (c in s) {
            when (c) {
                '"' -> b.append("\\\""); '\\' -> b.append("\\\\"); '\n' -> b.append("\\n"); '\r' -> b.append("\\r"); '\t' -> b.append("\\t")
                '\b' -> b.append("\\b"); '\u000c' -> b.append("\\f")
                else -> if (c < ' ') b.append("\\u").append(String.format("%04x", c.code)) else b.append(c)
            }
        }
        b.append('"')
    }
}

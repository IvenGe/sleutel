// show() of the question (vectors/show.json) and what the phone hides in output (vectors/redact.json), row for row as Go.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ShowRedactTest {
    @Test fun everyShowCaseOfTheVectors() {
        val cases = Vectors.cases("show.json", "cases")
        val wrong = cases.mapNotNull { c ->
            val got = Show.show(c.str("text"))
            val want = Shown(c.str("shown"), c.int("lines"), c.int("chars"), c.strings("warnings"))
            if (got != want) "${c.str("name")}:\n got $got\nwant $want" else null
        }
        assertEquals(emptyList<String>(), wrong)
        val names = cases.joinToString("\n") { it.str("name") }
        for (w in listOf("markup", "bidi", "zero-width", "escape", "500", "mixes", "long")) assertTrue("no case of $w", w in names)
    }

    @Test fun theSizeLineUnderTheBox() {
        for ((text, want) in mapOf("git status" to "1 line, 10 characters", "a\nb" to "2 lines, 3 characters", "x" to "1 line, 1 character", "" to "0 lines, 0 characters")) {
            assertEquals(text, want, Show.show(text).size())
        }
    }

    @Test fun oneLineOfTheServersWords() {
        assertEquals("Plan⟦U+000A⟧the trip", Show.oneLine("Plan\nthe trip"))
        assertEquals("a⟦U+202E⟧b", Show.oneLine("a\u202eb"))
        assertEquals(201, Show.oneLine("x".repeat(500)).length)
    }

    @Test fun everyRedactCaseOfTheVectors() {
        val cases = Vectors.cases("redact.json", "cases")
        assertTrue(cases.size >= 8)
        val wrong = cases.mapNotNull { c ->
            val (out, hidden) = Redact.hide(c.str("text"))
            if (out != c.str("out") || hidden != c.int("hidden")) "${c.str("name")}:\n got $out ($hidden)\nwant ${c.str("out")} (${c.int("hidden")})" else null
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun theEndOfAKeyWhoseStartWasCutOffIsHiddenToo() {
        val (out, n) = Redact.hideTail("AAAA\nBBBB\n-----END OPENSSH PRIVATE KEY-----\nafter")
        assertEquals("[hidden on the device: looks like a private key]\nafter", out)
        assertEquals(1, n)
        assertEquals(Pair("plain\n", 0), Redact.hideTail("plain\n"))
    }
}

// The shared patterns are written for RE2, Java and JavaScript alike, but the phone's java.util.regex is ICU's and the
// JVM's is the JDK's: \b, \w, \s, the flag i and $ differ between them. Pattern reads every pattern as RE2 does on both.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PatternTest {
    private fun m(re: String, flags: String, text: String) = Pattern.compile(re, flags).containsMatchIn(text)

    @Test fun aWordBoundaryIsOneOfAsciiLettersDigitsAndUnderscore() {
        assertTrue("é is no word letter to RE2", m("\\bcurl\\b", "", "écurl x"))
        assertFalse(m("\\bcurl\\b", "", "xcurl"))
        assertTrue(m("\\bcurl", "", "curl"))
        assertFalse(m("\\w", "", "é日"))
    }

    @Test fun spacesAreRe2sFive() {
        assertFalse("RE2's \\s has no vertical tab", m("a\\sb", "", "a\u000bb"))
        assertTrue(m("a\\sb", "", "a\tb"))
        assertFalse(m("a\\sb", "", "a\u00a0b"))
        assertTrue(m("a\\Sb", "", "a\u000bb"))
        assertTrue(m("x[\\s\\S]*y", "", "x\u000b\u2028\ny"))
        assertTrue(m("a[^\\s\"']+b", "", "a\u000bb"))
    }

    @Test fun theFlagIFoldsAsRe2Does() {
        assertTrue(m("secret", "i", "SeCrEt"))
        assertTrue("RE2 folds the long s into s", m("secret", "i", "ſecret"))
        assertTrue("and the Kelvin sign into k", m("token", "i", "to\u212aen"))
        assertFalse("but not the dotless i into i", m("api", "i", "apı"))
        assertFalse(m("api", "i", "apİ"))
        assertTrue(m("[a-z]+", "i", "ABC"))
        assertFalse(m("^secret$", "", "SECRET"))
    }

    @Test fun dollarIsTheEndOfTheTextAndDotIsAnythingButANewline() {
        assertFalse("RE2's $ without m is not before a final newline", m("a$", "", "a\n"))
        assertTrue(m("a$", "m", "a\nb"))
        assertTrue(m("^b", "m", "a\nb"))
        assertTrue("RE2's . takes a carriage return", m("a.b", "", "a\rb"))
        assertFalse(m("a.b", "", "a\nb"))
        assertTrue(m("a.b", "", "a\u2028b"))
    }

    @Test fun replacingKeepsGroupsAndEscapesAsWritten() {
        val p = Pattern.compile("(x=)([0-9]+)", "")
        assertEquals("x=# y x=#", p.replaceAll("x=12 y x=345") { it.groupValues[1] + "#" })
        assertTrue(m("\\(a\\)\\.\\$", "", "(a).$"))
        assertTrue(m("a{2,3}", "", "aa"))
        assertTrue(m("[\\]a]", "", "]"))
    }
}

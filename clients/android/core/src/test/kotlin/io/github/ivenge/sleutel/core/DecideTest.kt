// Every row of vectors/decide.json (plain, prefixes, decide) and vectors/batch.json, exactly as the Go clients pass them:
// nothing the server or the page sends can widen the terms, because the phone decides by these rules alone.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DecideTest {
    @Test fun everyPlainCaseOfTheVectors() {
        val cases = Vectors.cases("decide.json", "plain")
        assertTrue(cases.size >= 40)
        val wrong = cases.filter { c ->
            Plain.prefix(c.str("prefix"), c.str("shell")) == null || Plain.matches(c.str("prefix"), c.str("command"), c.str("shell")) != c.bool("match")
        }.map { "${it.str("shell")}: ${it.str("prefix")} / ${it.str("command")} (${it.str("why")})" }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun everyPrefixVerdictOfTheVectors() {
        val cases = Vectors.cases("decide.json", "prefixes")
        assertTrue(cases.size >= 600)
        val wrong = cases.mapNotNull { c ->
            val got = Plain.verdictOf(c.str("prefix"), c.str("shell"))
            if (got.verdict != c.str("verdict") || (c.str("text") != "" && got.text != c.str("text"))) "${c.str("shell")}: ${c.str("prefix")}: got $got, want ${c.str("verdict")} ${c.str("text")}" else null
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun everyDecideRowOfTheVectors() {
        val rows = Vectors.cases("decide.json", "decide")
        assertTrue(rows.size >= 40)
        val seen = mutableSetOf<String>()
        val wrong = rows.mapNotNull { r ->
            val got = Decide.decide(termsOf(r.map("terms")), grantsOf(r["grants"]), jobOf(r.map("job")), stepOf(r["step"]), r.long("now"))
            seen += got.result + ":" + (got.reason ?: "") + (got.via ?: "")
            val out = r.map("out")
            val want = Decision(out.str("result"), out["reason"] as String?, out["via"] as String?)
            if (got != want) "${r.str("name")}: got $got, want $want" else null
        }
        assertEquals(emptyList<String>(), wrong)
        for (w in listOf("refuse:paused", "refuse:cloned", "refuse:off", "refuse:terminal", "refuse:locked", "refuse:secure-desktop", "refuse:elevated",
            "refuse:blanked", "refuse:own", "refuse:not-in-apps", "refuse:changed", "allow:standing", "allow:chat", "ask:")) assertTrue("no row gives $w", w in seen)
    }

    @Test fun everyBatchCaseOfTheVectors() {
        val cases = Vectors.cases("batch.json", "cases")
        assertTrue(cases.size >= 6)
        for (c in cases) {
            @Suppress("UNCHECKED_CAST")
            val decisions = (c["decisions"] as List<Map<String, Any?>>).map { Decision(it.str("result"), it["reason"] as String?, it["via"] as String?) }
            val answer = (c["answer"] as String?)?.let { Answer.of(it) }
            val out = c.map("out")
            @Suppress("UNCHECKED_CAST")
            val want = BatchPlan((out["question"] as List<Number>).map { it.toInt() }, out.strings("steps"))
            assertEquals(c.str("name"), want, Batch.plan(decisions, answer))
        }
    }

    @Test fun aChatGrantChosenForATerminalLineHoldsForTerminalLinesOnly() {
        val t = Terms(commands = Grant(Scope.ASK))
        val model = Job(Kind.COMMANDS, "ls", "bash", chat = "c1")
        val grants = ChatGrants()
        grants.add(ChatGrants.chatOf("c1", from = "terminal"), Kind.COMMANDS, 1000, 15 * 60_000)
        assertEquals(Decision.ASK, Decide.decide(t, grants.forJob("c1", "model", 2000), model, Step(), 2000))
        assertEquals(Decision("allow", null, "chat"), Decide.decide(t, grants.forJob("c1", "terminal", 2000), model.copy(chat = ChatGrants.chatOf("c1", "terminal")), Step(), 2000))
        val g2 = ChatGrants()
        g2.add(ChatGrants.chatOf("c1", from = "model"), Kind.COMMANDS, 1000, 15 * 60_000)
        assertEquals("a grant chosen at the AI's question covers the chat's terminal lines too", Decision("allow", null, "chat"),
            Decide.decide(t, g2.forJob("c1", "terminal", 2000), model.copy(chat = ChatGrants.chatOf("c1", "terminal")), Step(), 2000))
    }

    @Test fun chatGrantsEndAtTheirTimeAndAtStopAndLastAnHourAtMost() {
        val g = ChatGrants()
        g.add("c1", Kind.COMMANDS, 1000, 15 * 60_000)
        assertEquals(listOf(ChatGrant("c1", Kind.COMMANDS, 1000 + 15 * 60_000)), g.list(2000))
        assertTrue(g.holds("c1", Kind.COMMANDS, 1000 + 14 * 60_000))
        assertTrue(!g.holds("c1", Kind.COMMANDS, 1000 + 15 * 60_000) && !g.holds("c2", Kind.COMMANDS, 2000) && !g.holds("c1", Kind.SCREEN, 2000))
        g.add("c1", Kind.SCREEN, 0, 10 * 3_600_000L)
        assertEquals(3_600_000L, g.list(0).single { it.kind == Kind.SCREEN }.until)
        g.add("", Kind.SCREEN, 0, 60_000)
        assertTrue("a job without a chat gets none", g.list(0).none { it.chat == "" })
        g.endAll()
        assertEquals(emptyList<ChatGrant>(), g.list(0))
    }

    @Test fun theTermsOfANewPairingAreAllOffAndAChangeNotMadeByTheAppTurnsEverythingOff() {
        val d = TermsFile.defaults()
        for (k in Kind.all) assertEquals(Scope.OFF, d.terms.of(k).scope)
        assertEquals(60, d.settings.questionSeconds); assertEquals(15, d.settings.chatMinutes); assertTrue(d.settings.hideSecrets); assertTrue(d.settings.stayConnected)
        val wide = d.copy(terms = d.terms.with(Kind.COMMANDS, Grant(Scope.ALLOW, set = 1, until = 2)))
        val off = wide.off()
        assertTrue(off.terms.paused)
        for (k in Kind.all) assertEquals(Scope.OFF, off.terms.of(k).scope)
    }

    companion object {
        @Suppress("UNCHECKED_CAST")
        fun grantOf(m: Map<String, Any?>): Grant = Grant(
            scope = Scope.of(m.str("scope")), set = m.long("set"), until = m.long("until"),
            prefixes = m["prefixes"] as List<String>?, apps = m["apps"] as List<String>?,
        )

        fun termsOf(m: Map<String, Any?>) = Terms(
            commands = grantOf(m.map("commands")), input = grantOf(m.map("input")), files = grantOf(m.map("files")), screen = grantOf(m.map("screen")),
            paused = m.bool("paused"), cloned = m.bool("cloned"),
        )

        @Suppress("UNCHECKED_CAST")
        fun grantsOf(v: Any?): List<ChatGrant> = (v as List<Map<String, Any?>>?).orEmpty().map { ChatGrant(it.str("chat"), Kind.of(it.str("kind")), it.long("until")) }

        fun jobOf(m: Map<String, Any?>) = Job(Kind.of(m.str("kind")), m.str("command"), m.str("shell"), m.str("chat"), m.strings("tainted"), m.bool("changeable"), m.bool("filesOpen"), m.long("filesWrote"))

        @Suppress("UNCHECKED_CAST")
        fun stepOf(v: Any?): Step {
            val m = v as Map<String, Any?>? ?: return Step()
            return Step(app = m["app"] as String?, terminal = m.bool("terminal"), typed = m.str("typed"), locked = m.bool("locked"),
                secureDesktop = m.bool("secureDesktop"), elevated = m.bool("elevated"), blanked = m.bool("blanked"), own = m.bool("own"), asked = m["asked"] as String?)
        }
    }

    @Test fun theVectorsUseOnlyKnownKeys() {
        // A key the Kotlin reader does not know would be passed over here and read in Go: every key of every row is one of these.
        val known = setOf("name", "terms", "grants", "job", "step", "now", "out")
        for (r in Vectors.cases("decide.json", "decide")) assertTrue(r.str("name"), known.containsAll(r.keys))
        // And every key of a job and a step: filesOpen was passed over before this reader read it, and its rows decided
        // here as if it were not there.
        val jobKeys = setOf("kind", "command", "shell", "chat", "tainted", "changeable", "filesOpen", "filesWrote")
        val stepKeys = setOf("app", "terminal", "typed", "locked", "secureDesktop", "elevated", "blanked", "own", "asked")
        for (r in Vectors.cases("decide.json", "decide")) {
            assertTrue(r.str("name"), jobKeys.containsAll(r.map("job").keys))
            @Suppress("UNCHECKED_CAST") (r["step"] as Map<String, Any?>?)?.let { assertTrue(r.str("name"), stepKeys.containsAll(it.keys)) }
        }
        assertNotNull(Vectors.read("decide.json")["about"])
    }
}

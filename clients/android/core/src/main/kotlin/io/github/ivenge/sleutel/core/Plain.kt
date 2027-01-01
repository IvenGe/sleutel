// The strict reader of a command's words and what the Terms screen says to a prefix of Run commands (PROTOCOL.md,
// Prefixes; vectors/decide.json plain and prefixes), a port of the Go clients' internal/terms/plain.go line for line, so
// that a prefix means the same on the phone as on every desktop. The closed rule reads a prefix's first word alone; the
// strict reader after it only writes the text of a refusal.
package io.github.ivenge.sleutel.core

data class Verdict(val verdict: String, val text: String = "")

object Plain {
    private val runs get() = Shared.runsAnything

    fun family(shell: String) = if (shell == "powershell" || shell == "cmd") shell else "posix"
    fun windows(shell: String) = shell == "powershell" || shell == "cmd"

    private val barePosix = Regex("[A-Za-z0-9_./:=@%+,-]+")
    private val bareWindows = Regex("[A-Za-z0-9_./:=+,-]+")
    // A quoted word is literal text, never syntax for the program that reads it: no ; | & < > ( ) { } $ \ or backtick.
    private val quoted = Regex("'[!\"#%*+,\\-./0-9:=?@A-Z\\[\\]^_a-z~]*'")
    private val version = Regex("[0-9]+(?:\\.[0-9]+)*\\z")
    private val windowsExt = Regex("\\.(exe|cmd|bat|com|ps1)\\z")
    private val number = Regex("[0-9]+(?:\\.[0-9]+)?[smhd]?")
    private val assignment = Regex("\\A[A-Za-z_][A-Za-z0-9_]*\\+?=")
    private val niceness = Regex("-[-+]?[0-9]+")

    /** The words of a command as its shell's strict reader takes them, or null when it is anything but plain words. */
    fun words(command: String, shell: String): List<String>? {
        if (command.contains('\r') || command.contains('\n')) return null
        val words = command.split(' ', '\t').filter { it.isNotEmpty() }
        if (words.isEmpty()) return null
        val bare = if (windows(shell)) bareWindows else barePosix
        for (w in words) {
            if (bare.matches(w)) {
                if (shell == "zsh" && w.startsWith("=")) return null
                continue
            }
            if ((shell == "bash" || shell == "sh" || shell == "zsh" || shell == "powershell") && quoted.matches(w)) continue
            return null
        }
        return words
    }

    /** The words of a prefix: plain words, and no quotes. */
    fun prefix(prefix: String, shell: String): List<String>? = words(prefix, shell)?.takeIf { w -> w.none { it.startsWith("'") } }

    /** Whether a command's first words are exactly the prefix's words, under the strict reader. */
    fun matches(prefix: String, command: String, shell: String): Boolean {
        val p = prefix(prefix, shell) ?: return false
        val c = words(command, shell) ?: return false
        return c.size >= p.size && c.subList(0, p.size) == p
    }

    private fun lower(w: String, shell: String) = if (windows(shell)) w.lowercase() else w

    internal fun programOf(word: String, shell: String): String {
        var p = word.substring(word.lastIndexOfAny(charArrayOf('/', '\\')) + 1)
        if (windows(shell)) p = windowsExt.replace(p.lowercase(), "")
        if (runsAny(p, shell)) return p
        val bare = version.replace(p, "")
        return if (bare.isNotEmpty()) bare else p
    }

    private fun assigns(word: String, shell: String) = family(shell) == "posix" && assignment.containsMatchIn(word)

    private val refusePatterns: Map<String, List<Pattern>> by lazy { runs.refusePatterns.mapValues { (_, l) -> l.map { Pattern.compile(it, "") } } }

    private fun runsAny(prog: String, shell: String): Boolean =
        runs.refuse[family(shell)].orEmpty().any { lower(it, shell) == prog } || refusePatterns[family(shell)].orEmpty().any { it.containsMatchIn(prog) }

    internal fun entryOf(prog: String, shell: String): Wrapper? =
        runs.wrappers.entries.firstOrNull { (k, _) -> k == prog || (windows(shell) && k.lowercase() == prog) }?.value

    private data class Reading(val at: Int, val rest: String = "")
    private data class State(val pos: Int, val need: Int, val ended: Boolean)

    private const val AMBIGUOUS = "ambiguous"

    private fun longOption(e: Wrapper, name: String): String {
        if (name.length <= 2 || !name.startsWith("--")) return ""
        val all = (e.runs + e.values + e.flags).filter { it.startsWith("--") }
        if (name in all) return name
        if (e.clusters != "getopt") return ""
        var found = ""
        for (x in all) {
            if (x.startsWith(name) && x != found) {
                if (found != "") return AMBIGUOUS
                found = x
            }
        }
        return found
    }

    // Where the program that words[from] runs can stand, by its entry: the place it has in each reading of the words, and
    // whether in some reading nothing stands there (PROTOCOL.md, The strict reader). It writes only the text of a refusal.
    private fun programsOf(words: List<String>, from: Int, shell: String, e: Wrapper, names: (String) -> Boolean): Pair<List<Reading>, Boolean> {
        fun has(list: List<String>, w: String) = list.any { lower(it, shell) == lower(w, shell) }
        fun option(w: String) = w.startsWith("-") || w.startsWith("+") || (windows(shell) && w.startsWith("/"))
        val seen = HashSet<State>()
        val found = LinkedHashSet<Reading>()
        var missing = false
        fun runsValue(pos: Int, value: String) {
            if (value != "" && names(value)) found += Reading(pos, value) else missing = true
        }
        lateinit var walk: (Int, Int, Boolean) -> Unit
        fun shortOptions(pos: Int, need: Int) {
            val w = words[pos]
            var lo = pos + 1
            var hi = pos + 1
            for (k in 1 until w.length) {
                val o = "-" + w[k]
                val rest = w.substring(k + 1)
                when {
                    has(e.runs, o) && rest != "" && e.clusters == "getopt" -> { runsValue(pos, rest); return }
                    has(e.runs, o) -> {
                        for (next in lo..hi) if (next < words.size && names(words[next])) found += Reading(next) else missing = true
                        return
                    }
                    has(e.values, o) && e.clusters == "getopt" -> {
                        if (rest == "") lo++
                        walk(lo, need, false)
                        return
                    }
                    has(e.values, o) -> { lo++; hi++ }
                    has(e.flags, o) -> {}
                    e.clusters == "getopt" -> { walk(lo, need, false); walk(lo + 1, need, false) }
                    else -> hi++
                }
            }
            for (next in lo..hi) walk(next, need, false)
        }
        walk = fun(pos: Int, need: Int, ended: Boolean) {
            if (!seen.add(State(pos, need, ended))) return
            if (pos >= words.size) { missing = true; return }
            val w = words[pos]
            var long = ""
            var eq = false
            var value = ""
            if (!ended && family(shell) == "posix" && w.startsWith("--") && need == e.operands) {
                val i = w.indexOf('=')
                val name = if (i >= 0) w.substring(0, i) else w
                if (i >= 0) { value = w.substring(i + 1); eq = true }
                long = longOption(e, name)
            }
            when {
                !ended && w == "--" && !e.permutes -> walk(pos + 1, need, true)
                !ended && option(w) -> when {
                    has(e.runs, w) -> if (pos + 1 < words.size && names(words[pos + 1])) found += Reading(pos + 1) else missing = true
                    has(e.values, w) -> walk(pos + 2, need, false)
                    long == AMBIGUOUS -> missing = true // getopt_long refuses an abbreviation that is not clear, and the program runs nothing
                    long != "" && has(e.runs, long) && eq -> runsValue(pos, value)
                    long != "" && has(e.runs, long) -> if (pos + 1 < words.size && names(words[pos + 1])) found += Reading(pos + 1) else missing = true
                    long != "" && has(e.values, long) && !eq -> walk(pos + 2, need, false)
                    long != "" || w.contains("=") || has(e.flags, w) || (e.numbers && niceness.matches(w)) -> walk(pos + 1, need, false)
                    e.clusters != "" && family(shell) == "posix" && w.length > 1 && w[1] != '-' && (w[0] == '-' || e.clusters == "shell") -> shortOptions(pos, need)
                    else -> { walk(pos + 1, need, false); walk(pos + 2, need, false) }
                }
                e.permutes -> walk(pos + 1, need, ended)
                need > 0 -> walk(pos + 1, need - 1, ended)
                w.contains("=") && (windows(shell) || e.assigns || (e.evaluates && assigns(w, shell))) -> walk(pos + 1, need, ended)
                w.contains("=") -> found += Reading(pos)
                !names(w) -> walk(pos + 1, need, ended)
                else -> found += Reading(pos)
            }
        }
        walk(from + 1, e.operands, false)
        return found.sortedWith(compareBy<Reading> { it.at }.thenBy { it.rest }) to missing
    }

    /** Whether a standing grant with this prefix may last 30 days: its verdict is ok. */
    fun longPrefix(prefix: String, shell: String) = verdictOf(prefix, shell).verdict == "ok"

    private fun undotted(p: String): String { val q = p.trimEnd('.'); return if (q != "") q else p }

    private fun nameCandidates(word: String, shell: String): List<String> {
        var w = word.trimEnd('/', '\\')
        if (w == "") w = word
        fun last(x: String, seps: String) = x.substring(x.lastIndexOfAny(seps.toCharArray()) + 1)
        val parts = when (shell) {
            "cmd" -> {
                var first = w
                val i = first.indexOfAny(charArrayOf('/', ','))
                if (i >= 0) first = first.substring(0, i)
                if (first.length >= 2 && first[1] == ':') first = first.substring(2)
                listOf(last(first, "\\"), last(w, "/\\:"))
            }
            "powershell" -> listOf(last(w, "/\\:"))
            else -> listOf(last(w, "/\\"))
        }
        val out = ArrayList<String>()
        for (p0 in parts) {
            if (p0.trim('.') == "" && p0 != word) continue
            val p = undotted(windowsExt.replace(undotted(p0.lowercase()), ""))
            if (p != "" && p !in out) out += p
        }
        return out
    }

    private const val ARCH = "(x86_64|amd64|i[3-7]86|aarch64|arm[a-z0-9]*|mips[a-z0-9]*|powerpc[a-z0-9]*|ppc[a-z0-9]*|riscv32|riscv64|s390x?|sparc[a-z0-9]*|loongarch32|loongarch64|alpha|hppa|ia64|m68k)"
    private const val OS = "(pc|unknown|linux|gnu[a-z0-9]*|musl[a-z0-9]*|none|eabi[a-z0-9]*|elf|w64|mingw32|apple|darwin[0-9.]*|android[a-z0-9]*|redhat|suse|alpine|freebsd[0-9.]*|netbsd[0-9.]*|openbsd[0-9.]*)"
    private val nameParts = listOf(
        Regex("\\A$ARCH(-$OS)+-"),
        Regex("-$ARCH(-$OS)*\\z"),
        Regex("(-static|\\.static|\\.bin|\\.real|-dbg)\\z"),
        Regex("[-.]?[0-9]+(\\.[0-9]+)*\\z"),
    )

    private fun bareNames(name: String): List<String> {
        val out = arrayListOf(name)
        var i = 0
        while (i < out.size) {
            for (re in nameParts) {
                val n = re.replace(out[i], "")
                if (n != "" && n !in out) out += n
            }
            i++
        }
        return out
    }

    private fun isStarter(name: String): Boolean {
        val names = bareNames(name)
        fun on(p: String) = p.lowercase() in names
        return runs.refuse.values.any { l -> l.any(::on) } || runs.wrappers.keys.any(::on) ||
            refusePatterns.values.any { l -> l.any { re -> names.any { re.containsMatchIn(it) } } }
    }

    private fun startsOthers(word: String, shell: String) = nameCandidates(word, shell).any(::isStarter)

    private fun closedRule(words: List<String>, shell: String) = when {
        words[0].contains("=") -> "assigns"
        startsOthers(words[0], shell) -> "starts"
        else -> ""
    }

    /** Whether the Terms screen takes a prefix, and so whether a standing grant with it allows anything. */
    fun grantable(prefix: String, shell: String): Boolean = prefix(prefix, shell)?.let { closedRule(it, shell) == "" } ?: false

    private fun warnOf(word: String, shell: String): String {
        for (n in nameCandidates(word, shell)) for (k0 in bareNames(n)) {
            val k = runs.aliases[k0] ?: k0
            if (k in runs.warn) return k
        }
        return ""
    }

    /** Whether a word names its program by a folder (./build.sh, /usr/bin/ls; in PowerShell and cmd also C:x). */
    fun hasFolder(word: String, shell: String) = if (windows(shell)) word.any { it == '/' || it == '\\' || it == ':' } else word.contains('/')

    private fun alone(word: String, shell: String) =
        !hasFolder(word, shell) && runs.alone[family(shell)].orEmpty().any { it == word || (windows(shell) && it.equals(word, ignoreCase = true)) }

    private fun ownName(word: String, shell: String): String {
        if (windows(shell) && word.any { it == '/' || it == '\\' || it == ':' || it == ',' }) return ""
        val names = nameCandidates(word, shell)
        if (names.isEmpty()) return ""
        for (n in bareNames(names[0])) if (runs.refuse[family(shell)].orEmpty().any { it.lowercase() == n }) return n
        return ""
    }

    private fun keyed(keys: Set<String>, name: String): String = keys.firstOrNull { it != "default" && name != "" && it.lowercase() == name } ?: ""

    private fun ownEntry(word: String, shell: String): Wrapper? = keyed(runs.wrappers.keys, ownName(word, shell)).takeIf { it != "" }?.let { runs.wrappers[it] }

    private data class Itself(val at: Int, val rest: String, val stuck: Int, val ok: Boolean)

    private fun itself(words: List<String>, shell: String): Itself {
        val names = { w: String -> !(w.startsWith("-") || (windows(shell) && w.startsWith("/")) || w.contains("=") || number.matches(w)) }
        var stuck = -1
        var at = 0
        while (at < words.size && words[at].contains("=")) at++
        while (at < words.size) {
            if (!startsOthers(words[at], shell)) return Itself(at, "", stuck, !words[at].contains("="))
            stuck = at
            val e = ownEntry(words[at], shell) ?: break
            val (readings, missing) = programsOf(words, at, shell, e, names)
            if (missing || readings.size != 1) break
            val r = readings[0]
            if (r.rest != "") {
                if (startsOthers(r.rest, shell)) break
                return Itself(r.at, r.rest, stuck, true)
            }
            if (e.subcommands && !startsOthers(words[r.at], shell) && warnOf(words[r.at], shell) == "") break
            at = r.at
        }
        return Itself(0, "", stuck, false)
    }

    private val script = Regex("\\.(sh|bash|zsh|ksh|csh|tcsh|fish|py|pyw|pl|pm|rb|js|mjs|cjs|ts|mts|php|lua|tcl|exp|r|jl|ps1|applescript|scpt)\\z", RegexOption.IGNORE_CASE)

    private fun instead(words: List<String>, at: Int, rest: String, shell: String): Pair<String, Boolean> {
        if (rest != "") return rest to false
        val what = words.subList(at, words.size).joinToString(" ")
        if (shell != "cmd" && !hasFolder(words[at], shell) && script.containsMatchIn(words[at])) return "./$what" to true
        return what to false
    }

    private fun exampleInstead(word: String, shell: String): String {
        for (ex in listOf(runs.examples[keyed(runs.examples.keys, ownName(word, shell))], runs.examples["default"])) {
            val w = prefix(ex ?: "", shell) ?: continue
            val it = itself(w, shell)
            if (it.ok) return instead(w, it.at, it.rest, shell).first
        }
        return runs.examples["default"] ?: ""
    }

    private fun runsAsAdministrator(prefix: String, shell: String) = Risk.of(prefix, shell).any { it.id == "admin" }

    // Fills the {names} of a text in one pass, as Go's strings.NewReplacer does: what is put in is never read again.
    private fun fill(text: String, vararg pairs: Pair<String, String>): String {
        val b = StringBuilder()
        var i = 0
        outer@ while (i < text.length) {
            for ((k, v) in pairs) if (text.startsWith(k, i)) { b.append(v); i += k.length; continue@outer }
            b.append(text[i]); i++
        }
        return b.toString()
    }

    /** What the Terms screen says to a prefix: bad, refuse (with what to list instead), ok (30 days) or warn (24 hours, and why). */
    fun verdictOf(prefix: String, shell: String): Verdict {
        val words = prefix(prefix, shell) ?: return Verdict("bad", "“$prefix” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes.")
        val rule = closedRule(words, shell)
        if (rule == "") {
            val first = words[0]
            fun program(text: String, vararg r: Pair<String, String>) = Verdict("warn", fill(text, "{prefix}" to prefix, *r))
            val k = warnOf(first, shell)
            return when {
                k != "" -> program(runs.warn.getValue(k))
                alone(first, shell) -> Verdict("ok")
                hasFolder(first, shell) -> {
                    val names = nameCandidates(first, shell)
                    if (names.isNotEmpty() && alone(names.last(), shell)) {
                        val name = names.last()
                        program(runs.texts["folder"] ?: "", "{program}" to name, "{instead}" to (listOf(name) + words.drop(1)).joinToString(" "))
                    } else program(runs.texts["file"] ?: "", "{word}" to first)
                }
                else -> program(runs.texts["other"] ?: "", "{program}" to first)
            }
        }
        if (runsAsAdministrator(prefix, shell)) return Verdict("refuse", fill(runs.texts["admin"] ?: "", "{prefix}" to prefix))
        if (rule == "starts" && ownEntry(words[0], shell) == null) return Verdict("refuse", fill(runs.texts["unknown"] ?: "", "{prefix}" to prefix))
        val it = itself(words, shell)
        if (it.ok) {
            val (what, asScript) = instead(words, it.at, it.rest, shell)
            val program = if (it.rest != "") it.rest.substringBefore(" ") else words[it.at]
            val text = if (asScript && rule == "starts") runs.texts["startsScript"] else runs.texts[rule]
            return Verdict("refuse", fill(text ?: "", "{prefix}" to prefix, "{instead}" to what, "{program}" to program, "{before}" to words.subList(0, it.at).joinToString(" ")))
        }
        var before = ""
        var word = ""
        if (it.stuck >= 0) {
            val first = words.indexOfFirst { w -> !w.contains("=") }
            before = words.subList(first, it.stuck + 1).joinToString(" ")
            word = words[it.stuck]
        }
        return Verdict("refuse", fill(runs.texts[rule + "Any"] ?: "", "{prefix}" to prefix, "{instead}" to exampleInstead(word, shell), "{before}" to before))
    }
}

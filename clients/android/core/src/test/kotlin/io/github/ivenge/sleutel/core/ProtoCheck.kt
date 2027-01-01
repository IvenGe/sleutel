// A small program on the core for test/client/android-proto.test.js, the phone's side of the protocol against a real
// Sleutel API: it pairs as a phone would (with a software key where the phone has the Keystore's), shows the check
// code, waits for the confirm, turns Run commands to Ask every time through the app's own confirmation (answered Allow
// here, as a person would), and then leaves every job to the real Agent: each question is answered Allow once and each
// command "runs" as the text "android: <command>" in place of Termux. It ends when the server says it was unpaired.
package io.github.ivenge.sleutel.core

import java.io.File
import kotlin.system.exitProcess

fun main(args: Array<String>) {
    if (args.size != 3 || args[0] != "run") { System.err.println("usage: ProtoCheck run <url> <code>"); exitProcess(2) }
    val (url, code) = args[1] to args[2]
    val http = JavaHttp()
    val key = SoftKey.generate()
    val p = try { Pairing.pair(http, url, code, "Phone", "Android 16", "0.0.0", listOf(Kind.COMMANDS.id), key) }
    catch (e: ClientError) { System.err.println(Answers.text(e, url)); exitProcess(1) }
    println(Json.write(linkedMapOf("id" to p.device, "check" to p.check, "now" to p.now)))
    val client = Client(p.origin, p.device, key, http, "0.0.0", base = url)
    Pairing.waitConfirm(client) { ms -> Thread.sleep(ms); true }
    println("paired")

    val dir = kotlin.io.path.createTempDirectory("sleutel-protocheck").toFile()
    val runner = object : CommandRunner {
        override fun run(job: String, command: String, limitMs: Long, hide: Boolean, stop: Stop) =
            Ran(RunOutput("android: $command", 0, 1, timedOut = false, clipped = false, hidden = 0, binary = false))
    }
    val asker = object : Asker {
        override fun ask(q: Question, job: ServerJob, stop: Stop) = Answer.ONCE
        override fun confirm(c: Confirmation) = true
    }
    val notify = object : Notify {
        override fun say(text: String) {}
        override fun status(state: State, line: String) {}
    }
    val agent = Agent(TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer()), runner, asker, notify, Logbook(File(dir, "log.jsonl")), FakePhone(), System::currentTimeMillis)
    agent.start()
    agent.setPairing(PairingInfo(p.origin, p.device, "Phone", System.currentTimeMillis()))
    val t = agent.state().terms
    agent.changeTerms(t.copy(terms = t.terms.with(Kind.COMMANDS, Grant(Scope.ASK))), Source.APP)?.let { System.err.println(it); exitProcess(1) }
    agent.server = client
    // A poll the server refuses is said on stderr, so that the test shows why instead of waiting in vain.
    try { client.call("poll", linkedMapOf("report" to agent.report(), "acked" to emptyList<String>())) }
    catch (e: ClientError) { System.err.println("poll: ${e.why} ${e.status} ${e.detail}") }
    val ended = java.util.concurrent.atomic.AtomicBoolean(false)
    Thread({ agent.work { ended.get() } }, "jobs").apply { isDaemon = true; start() }
    val why = Loop(client, agent, { ms -> Thread.sleep(ms); true }, { false }).run()
    ended.set(true)
    dir.deleteRecursively()
    if (why == Why.REVOKED) { println("revoked"); exitProcess(0) }
    System.err.println("the loop ended: $why")
    exitProcess(1)
}

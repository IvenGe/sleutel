// Termux's RUN_COMMAND intent as Android sends it (DESIGN device-control §6.5, research-platforms §1.1): the core's
// call (extras, the wrapper, the kill) goes to Termux's RunCommandService with a PendingIntent for the result, which
// Termux sends back to TermuxResultReceiver with stdout, stderr (up to 100 KB together) and the exit code. No Termux, or
// no permission to send it commands, is no-termux with the design's words. Each call's PendingIntent is its own, named
// by the call and by this start of the app: a result Termux sends for a call of an earlier start (the app's process
// ended meanwhile) reaches no job of this one.
package io.github.ivenge.sleutel

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import io.github.ivenge.sleutel.core.Termux
import io.github.ivenge.sleutel.core.TermuxCall
import io.github.ivenge.sleutel.core.TermuxPort
import io.github.ivenge.sleutel.core.Protocol
import io.github.ivenge.sleutel.core.TermuxResult
import java.util.concurrent.ConcurrentHashMap

class AndroidTermux(private val c: Context) : TermuxPort {
    companion object {
        private val waiting = ConcurrentHashMap<String, (TermuxResult) -> Unit>()
        /** This start of the app: a PendingIntent outlives the process that made it, so each start names its own. */
        private val start = Protocol.nonce()

        /** The PendingIntent's identifier of a call: part of what makes it the same PendingIntent (Intent.filterEquals). */
        fun key(id: String) = "termux:$start:$id"

        /** A result came back from Termux for the call named key; one for no call of this start is dropped. */
        fun deliver(key: String, r: TermuxResult) { waiting.remove(key)?.invoke(r) }

        /** Termux's result bundle as the core reads it (the keys of Termux's ResultSender). */
        fun resultOf(b: Bundle?): TermuxResult {
            if (b == null) return TermuxResult(err = 1, errmsg = "Termux sent no result")
            fun length(k: String) = b.getString(k)?.toIntOrNull() ?: b.getInt(k, -1)
            return TermuxResult(
                stdout = b.getString("stdout") ?: "", stderr = b.getString("stderr") ?: "",
                exitCode = if (b.containsKey("exitCode")) b.getInt("exitCode") else null,
                err = b.getInt("err", Termux.ERR_NONE), errmsg = b.getString("errmsg") ?: "",
                stdoutOriginalLength = length("stdout_original_length"), stderrOriginalLength = length("stderr_original_length"),
            )
        }
    }

    override fun send(call: TermuxCall, id: String, onResult: (TermuxResult) -> Unit): Termux.Refusal? {
        if (!PhoneFacts.termux(c) || !PhoneFacts.runCommand(c)) return Termux.Refusal("no-termux", Termux.NO_TERMUX)
        val i = Intent(call.action).setClassName(call.pkg, call.service)
        for ((k, v) in call.extras) when (v) {
            is String -> i.putExtra(k, v)
            is Boolean -> i.putExtra(k, v)
            is Array<*> -> i.putExtra(k, v.map { it.toString() }.toTypedArray())
        }
        // Termux puts its result into the PendingIntent's extras, so it is mutable; it names this app's own receiver, never an
        // implicit target. The identifier makes it a PendingIntent of this call alone, and Termux cannot change it (no
        // FILL_IN_IDENTIFIER); one shot, and no extra of another call's is ever replaced.
        val key = key(id)
        val back = Intent(c, TermuxResultReceiver::class.java).setIdentifier(key)
        val pi = PendingIntent.getBroadcast(c, 0, back, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_ONE_SHOT)
        i.putExtra(Termux.EXTRA_PENDING_INTENT, pi)
        waiting[key] = onResult
        return try {
            c.startForegroundService(i)
            null
        } catch (e: SecurityException) {
            waiting.remove(key)
            Termux.Refusal("no-termux", Termux.NO_TERMUX)
        } catch (e: IllegalStateException) {
            // Android did not let the app start Termux from where it is (the first-hour probe of P10 checks this on real phones).
            waiting.remove(key)
            Termux.Refusal("failed", "Android did not let Sleutel client start Termux: " + (e.message ?: e.javaClass.simpleName))
        }
    }
}

/** Where Termux's result comes back: only through the PendingIntent this app made, so the receiver is not exported. */
class TermuxResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val key = intent.identifier ?: return
        AndroidTermux.deliver(key, AndroidTermux.resultOf(intent.getBundleExtra(Termux.RESULT_BUNDLE)))
    }
}

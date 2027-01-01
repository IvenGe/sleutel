// Termux's RUN_COMMAND intent as Android sends it (DESIGN device-control §6.5, research-platforms §1.1): the core's
// call (extras, the wrapper, the kill) goes to Termux's RunCommandService with a PendingIntent for the result, which
// Termux sends back to TermuxResultReceiver with stdout, stderr (up to 100 KB together) and the exit code. No Termux, or
// no permission to send it commands, is no-termux with the design's words.
package io.github.ivenge.sleutel

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import io.github.ivenge.sleutel.core.Termux
import io.github.ivenge.sleutel.core.TermuxCall
import io.github.ivenge.sleutel.core.TermuxPort
import io.github.ivenge.sleutel.core.TermuxResult
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

class AndroidTermux(private val c: Context) : TermuxPort {
    companion object {
        const val EXTRA_CALL = "io.github.ivenge.sleutel.TERMUX_CALL"
        private val waiting = ConcurrentHashMap<String, (TermuxResult) -> Unit>()
        private val codes = AtomicInteger(1)

        /** A result came back from Termux for the call named id. */
        fun deliver(id: String, r: TermuxResult) { waiting.remove(id)?.invoke(r) }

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
        // Termux puts its result into the PendingIntent's extras, so it is mutable; it names this app's own receiver, never an implicit target.
        val back = Intent(c, TermuxResultReceiver::class.java).putExtra(EXTRA_CALL, id)
        val pi = PendingIntent.getBroadcast(c, codes.getAndIncrement(), back, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        i.putExtra(Termux.EXTRA_PENDING_INTENT, pi)
        waiting[id] = onResult
        return try {
            c.startForegroundService(i)
            null
        } catch (e: SecurityException) {
            waiting.remove(id)
            Termux.Refusal("no-termux", Termux.NO_TERMUX)
        } catch (e: IllegalStateException) {
            // Android did not let the app start Termux from where it is (the first-hour probe of P10 checks this on real phones).
            waiting.remove(id)
            Termux.Refusal("failed", "Android did not let Sleutel client start Termux: " + (e.message ?: e.javaClass.simpleName))
        }
    }
}

/** Where Termux's result comes back: only through the PendingIntent this app made, so the receiver is not exported. */
class TermuxResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(AndroidTermux.EXTRA_CALL) ?: return
        AndroidTermux.deliver(id, AndroidTermux.resultOf(intent.getBundleExtra(Termux.RESULT_BUNDLE)))
    }
}

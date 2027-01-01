// The connection to the person's own Sleutel server (DESIGN device-control §6.5): a foreground service of type
// specialUse whose persistent notification is the app's indicator. It runs the long-poll with HttpURLConnection and the
// signed headers of PROTOCOL.md, and the agent's worker that does the jobs one after another. It ends when the phone is
// unpaired; Stay connected starts it again at boot (BootReceiver).
package io.github.ivenge.sleutel

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import io.github.ivenge.sleutel.core.Client
import io.github.ivenge.sleutel.core.JavaHttp
import io.github.ivenge.sleutel.core.Loop
import io.github.ivenge.sleutel.core.Why
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class ConnectionService : Service() {
    companion object {
        @Volatile var running = false
            private set
    }

    @Volatile private var ended = false
    private var poll: Thread? = null
    private var worker: Thread? = null
    private val http = JavaHttp()
    private val lock = Any()
    private val end = CountDownLatch(1)

    private val core get() = (application as SleutelApp).core

    override fun onCreate() {
        super.onCreate()
        running = true
        foreground()
    }

    // Every start asks for the foreground again: Android wants it after each startForegroundService, and the
    // notification is then the indicator from the first moment.
    private fun foreground() {
        val n = Notices.connection(this, core.notify.line.ifEmpty { core.agent.status().second })
        if (Build.VERSION.SDK_INT >= 34) startForeground(Notices.CONNECTION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(Notices.CONNECTION_ID, n)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        foreground()
        synchronized(lock) { if (poll == null) start() }
        return START_STICKY
    }

    // Waits between polls; false once the service ends.
    private fun sleep(ms: Long): Boolean = try { !end.await(ms, TimeUnit.MILLISECONDS) } catch (e: InterruptedException) { false }

    private fun start() {
        val pairing = core.agent.state().pairing
        val key = DeviceKeys.load()
        if (pairing == null || key == null) { stopSelf(); return }
        val client = Client(pairing.origin, pairing.device, key, http, core.version())
        core.agent.server = client
        worker = Thread({ core.agent.work { ended } }, "sleutel-jobs").apply { isDaemon = true; start() }
        poll = Thread({
            val why = Loop(client, core.agent, ::sleep, { ended }).run()
            if (why == Why.REVOKED) stopSelf()
        }, "sleutel-poll").apply { isDaemon = true; start() }
    }

    override fun onDestroy() {
        ended = true
        end.countDown()
        http.abort()
        core.agent.connected(false)
        running = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}

/** Stay connected to Sleutel: after a reboot the connection starts again, as specialUse, which may start from boot (research-platforms §1.5). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val core = (context.applicationContext as SleutelApp).core
        if (core.agent.state().terms.settings.stayConnected) core.connect()
    }
}

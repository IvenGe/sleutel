// The app's notifications (DESIGN device-control §1.8, §6.5): the persistent one of the connection, which is the
// indicator (its line says what the app does; its actions are Stop and Pause; closing it pauses), the heads-up
// notification that announces a question on the channel "Questions from Sleutel" (its only action is Don't allow, its
// text says only that Sleutel asks, and tapping it opens the question screen), and the notices of what happened. Allow
// is never a notification action: any accessibility service can press one. A locked phone shows no command and no chat
// in any of them (§6.5). Android shows a notification's own text on the lock screen unless the person chose to hide
// sensitive content, which is not its default, and it resets the lock-screen setting an app gives a channel it makes; so
// the notices are secret there (shown in full once unlocked), the question names neither, and the persistent
// notification says its line without the chat's title while the lock screen could show it. The update notice (P12) has
// a quiet channel of its own and names only a version.
package io.github.ivenge.sleutel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import io.github.ivenge.sleutel.core.LockScreen
import io.github.ivenge.sleutel.core.Notice
import io.github.ivenge.sleutel.core.Notify
import io.github.ivenge.sleutel.core.Questions
import io.github.ivenge.sleutel.core.Source
import io.github.ivenge.sleutel.core.State
import io.github.ivenge.sleutel.core.Texts
import io.github.ivenge.sleutel.core.Update
import java.util.concurrent.atomic.AtomicInteger

object Notices {
    const val CONNECTION = "connection"
    const val QUESTIONS = "questions"
    const val NOTICES = "notices"
    const val UPDATES = "updates"
    const val CONNECTION_ID = 1
    const val QUESTION_ID = 2
    const val UPDATE_ID = 3
    private val ids = AtomicInteger(100)

    const val ACTION_STOP = "io.github.ivenge.sleutel.STOP"
    const val ACTION_PAUSE = "io.github.ivenge.sleutel.PAUSE"
    const val ACTION_CLOSED = "io.github.ivenge.sleutel.CLOSED"
    const val ACTION_DONT_ALLOW = "io.github.ivenge.sleutel.DONT_ALLOW"
    const val EXTRA_JOB = "io.github.ivenge.sleutel.JOB"

    private fun nm(c: Context) = c.getSystemService(NotificationManager::class.java)

    /**
     * The channels: the connection (quiet), the questions (heads-up), what happened, and updates (quiet: a newer version
     * can wait until the person looks). No lock-screen setting is given here:
     * Android resets the lockscreenVisibility of a channel an app makes, so what keeps a command and a chat off a locked
     * phone is what each notification says and its own visibility.
     */
    fun channels(c: Context) {
        val nm = nm(c)
        nm.createNotificationChannel(NotificationChannel(CONNECTION, Texts.CHANNEL_CONNECTION, NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(QUESTIONS, Questions.CHANNEL, NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(NOTICES, Texts.CHANNEL_NOTICES, NotificationManager.IMPORTANCE_DEFAULT))
        nm.createNotificationChannel(NotificationChannel(UPDATES, Texts.CHANNEL_UPDATES, NotificationManager.IMPORTANCE_LOW))
    }

    // The version a person who chose to hide sensitive content on the lock screen sees there; it names no command and no chat.
    private fun publicOf(c: Context, channel: String, title: String, text: String? = null) =
        Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_notice).setContentTitle(title).apply { text?.let { setContentText(it) } }.build()

    private fun broadcast(c: Context, action: String, code: Int, job: String? = null): PendingIntent {
        val i = Intent(c, NoticeReceiver::class.java).setAction(action)
        job?.let { i.putExtra(EXTRA_JOB, it) }
        return PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun open(c: Context, cls: Class<*>, code: Int): PendingIntent =
        PendingIntent.getActivity(c, code, Intent(c, cls).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun action(label: String, pi: PendingIntent) = Notification.Action.Builder(null as Icon?, label, pi).build()

    /**
     * The persistent notification: what the app does now, Stop and Pause, and a pause when the person closes it (Android 14
     * and later let them). While the lock screen could show it, its line leaves the chat out; ConnectionService writes it
     * anew when the screen goes off or on and when the person unlocks.
     */
    fun connection(c: Context, state: State, line: String): Notification {
        val safe = LockScreen.line(state, line)
        val shown = if (LockScreen.hides(PhoneFacts.interactive(c), PhoneFacts.locked(c))) safe else line
        return Notification.Builder(c, CONNECTION)
            .setSmallIcon(R.drawable.ic_notice)
            .setContentTitle(Texts.FIRST_RUN_TITLE)
            .setContentText(shown)
            .setStyle(Notification.BigTextStyle().bigText(shown))
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(publicOf(c, CONNECTION, Texts.FIRST_RUN_TITLE, safe))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(open(c, MainActivity::class.java, 10))
            .setDeleteIntent(broadcast(c, ACTION_CLOSED, 11))
            .addAction(action(Texts.NOTIFICATION_ACTIONS[0], broadcast(c, ACTION_STOP, 12)))
            .addAction(action(Texts.NOTIFICATION_ACTIONS[1], broadcast(c, ACTION_PAUSE, 13)))
            .build()
    }

    /** The question's heads-up notification: tapping it opens the question screen; its one action is Don't allow. */
    fun question(c: Context, job: String, n: Notice, timeoutMs: Long) {
        val locked = publicOf(c, QUESTIONS, n.publicText)
        val b = Notification.Builder(c, QUESTIONS)
            .setSmallIcon(R.drawable.ic_notice)
            .setContentTitle(n.title)
            .setContentText(n.text)
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(locked)
            .setContentIntent(open(c, QuestionActivity::class.java, 20))
            .setTimeoutAfter(timeoutMs)
            .setAutoCancel(true)
        for (label in n.actions) if (label == Questions.DONT_ALLOW) b.addAction(action(label, broadcast(c, ACTION_DONT_ALLOW, 21, job)))
        nm(c).notify(QUESTION_ID, b.build())
    }

    fun closeQuestion(c: Context) = nm(c).cancel(QUESTION_ID)

    /**
     * A notice of what happened (a command that ran under a grant, a pause, an unpairing). Secret: a locked phone does not
     * show it at all, whatever the person's lock-screen setting, and it shows in full once the phone is unlocked.
     */
    fun say(c: Context, text: String) {
        nm(c).notify(ids.getAndIncrement(), Notification.Builder(c, NOTICES).setSmallIcon(R.drawable.ic_notice).setContentTitle(Texts.FIRST_RUN_TITLE)
            .setContentText(text).setStyle(Notification.BigTextStyle().bigText(text)).setVisibility(Notification.VISIBILITY_SECRET)
            .setContentIntent(open(c, MainActivity::class.java, 30)).setAutoCancel(true).build())
    }

    /**
     * The update notice while the app is not open (P12): "Sleutel client 0.5.0 is available.", quiet, naming nothing but
     * the version, so it may show on the lock screen. Tapping it opens the Terms screen, where Open the release page and
     * Not now are; it has no button of its own.
     */
    fun update(c: Context, version: String) {
        nm(c).notify(UPDATE_ID, Notification.Builder(c, UPDATES).setSmallIcon(R.drawable.ic_notice).setContentTitle(Texts.FIRST_RUN_TITLE)
            .setContentText(Update.text(version)).setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true)
            .setContentIntent(open(c, MainActivity::class.java, 40)).setAutoCancel(true).build())
    }

    fun closeUpdate(c: Context) = nm(c).cancel(UPDATE_ID)
}

/** The app's Notify: notices, and the persistent notification's line while the connection runs. */
class AndroidNotify(private val c: Context) : Notify {
    /**
     * The state and the line of the persistent notification, as one value: a repost when the screen goes off or on
     * (the main thread) during a status change (the agent's thread) never pairs the new state with the old line, which
     * may hold a chat's title. status() and repost() hold the same lock, so the last notification carries the newest pair.
     */
    @Volatile var now: Pair<State, String> = State.NotConnected to ""
        private set
    /** Told each time the line changes, for the app's screens. */
    @Volatile var onChange: () -> Unit = {}

    override fun say(text: String) = Notices.say(c, text)

    @Synchronized
    override fun status(state: State, line: String) {
        now = state to line
        repost()
        onChange()
    }

    /** Writes the persistent notification anew, as the lock screen now needs it (ConnectionService calls it when the screen goes off or on, and at unlock). */
    @Synchronized
    fun repost() {
        val (state, line) = now
        if (line.isEmpty()) return // nothing said yet: ConnectionService's own first notification stands
        if (ConnectionService.running) c.getSystemService(NotificationManager::class.java).notify(Notices.CONNECTION_ID, Notices.connection(c, state, line))
    }
}

/**
 * The notifications' actions: Stop, Pause, the persistent notification closed, and a question's Don't allow. Each only
 * narrows what Sleutel may do (a pause, a No), so it does not matter which program pressed it; Resume and every
 * widening are asked in the app's own screen.
 */
class NoticeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val core = (context.applicationContext as SleutelApp).core
        val result = goAsync()
        Thread {
            try {
                when (intent.action) {
                    Notices.ACTION_STOP -> core.agent.stopNow()
                    Notices.ACTION_PAUSE -> core.agent.pause(Source.NOTIFICATION)
                    Notices.ACTION_CLOSED -> if (ConnectionService.running) core.agent.swipedAway()
                    Notices.ACTION_DONT_ALLOW -> intent.getStringExtra(Notices.EXTRA_JOB)?.let { core.questions.answer(it, io.github.ivenge.sleutel.core.Answer.NO) }
                }
            } finally { result.finish() }
        }.start()
    }
}

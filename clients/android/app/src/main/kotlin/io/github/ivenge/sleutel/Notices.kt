// The app's notifications (DESIGN device-control §1.8, §6.5): the persistent one of the connection, which is the
// indicator (its line says what the app does; its actions are Stop and Pause; closing it pauses), the heads-up
// notification that announces a question on the channel "Questions from Sleutel" (its only action is Don't allow, its
// lock-screen version says only that Sleutel asks, and tapping it opens the question screen), and the notices of what
// happened. Allow is never a notification action: any accessibility service can press one. On a locked phone every one
// of them shows its public version only, which names no command and no chat (§6.5).
package io.github.ivenge.sleutel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import io.github.ivenge.sleutel.core.Notice
import io.github.ivenge.sleutel.core.Notify
import io.github.ivenge.sleutel.core.Questions
import io.github.ivenge.sleutel.core.Source
import io.github.ivenge.sleutel.core.State
import io.github.ivenge.sleutel.core.Texts
import java.util.concurrent.atomic.AtomicInteger

object Notices {
    const val CONNECTION = "connection"
    const val QUESTIONS = "questions"
    const val NOTICES = "notices"
    const val CONNECTION_ID = 1
    const val QUESTION_ID = 2
    private val ids = AtomicInteger(100)

    const val ACTION_STOP = "io.github.ivenge.sleutel.STOP"
    const val ACTION_PAUSE = "io.github.ivenge.sleutel.PAUSE"
    const val ACTION_CLOSED = "io.github.ivenge.sleutel.CLOSED"
    const val ACTION_DONT_ALLOW = "io.github.ivenge.sleutel.DONT_ALLOW"
    const val EXTRA_JOB = "io.github.ivenge.sleutel.JOB"

    private fun nm(c: Context) = c.getSystemService(NotificationManager::class.java)

    /**
     * The channels: the connection (quiet), the questions (heads-up), what happened. On the lock screen each shows only its
     * public version; a channel keeps what it had when it was first made, so this is set at its making.
     */
    fun channels(c: Context) {
        val nm = nm(c)
        nm.createNotificationChannel(NotificationChannel(CONNECTION, Texts.CHANNEL_CONNECTION, NotificationManager.IMPORTANCE_LOW).apply {
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        })
        nm.createNotificationChannel(NotificationChannel(QUESTIONS, Questions.CHANNEL, NotificationManager.IMPORTANCE_HIGH).apply {
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        })
        nm.createNotificationChannel(NotificationChannel(NOTICES, Texts.CHANNEL_NOTICES, NotificationManager.IMPORTANCE_DEFAULT).apply {
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        })
    }

    // What a locked phone shows of a notice or of the connection: the app's name, nothing of a command or a chat.
    private fun titleOnly(c: Context, channel: String) = Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_notice).setContentTitle(Texts.FIRST_RUN_TITLE).build()

    private fun broadcast(c: Context, action: String, code: Int, job: String? = null): PendingIntent {
        val i = Intent(c, NoticeReceiver::class.java).setAction(action)
        job?.let { i.putExtra(EXTRA_JOB, it) }
        return PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun open(c: Context, cls: Class<*>, code: Int): PendingIntent =
        PendingIntent.getActivity(c, code, Intent(c, cls).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun action(label: String, pi: PendingIntent) = Notification.Action.Builder(null as Icon?, label, pi).build()

    /** The persistent notification: what the app does now, Stop and Pause, and a pause when the person closes it (Android 14 and later let them). */
    fun connection(c: Context, line: String): Notification =
        Notification.Builder(c, CONNECTION)
            .setSmallIcon(R.drawable.ic_notice)
            .setContentTitle(Texts.FIRST_RUN_TITLE)
            .setContentText(line)
            .setStyle(Notification.BigTextStyle().bigText(line))
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(titleOnly(c, CONNECTION))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(open(c, MainActivity::class.java, 10))
            .setDeleteIntent(broadcast(c, ACTION_CLOSED, 11))
            .addAction(action(Texts.NOTIFICATION_ACTIONS[0], broadcast(c, ACTION_STOP, 12)))
            .addAction(action(Texts.NOTIFICATION_ACTIONS[1], broadcast(c, ACTION_PAUSE, 13)))
            .build()

    /** The question's heads-up notification: tapping it opens the question screen; its one action is Don't allow. */
    fun question(c: Context, job: String, n: Notice, timeoutMs: Long) {
        val locked = Notification.Builder(c, QUESTIONS).setSmallIcon(R.drawable.ic_notice).setContentTitle(n.publicText).build()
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

    /** A notice of what happened (a command that ran under a grant, a pause, an unpairing); on a locked phone only the app's name. */
    fun say(c: Context, text: String) {
        nm(c).notify(ids.getAndIncrement(), Notification.Builder(c, NOTICES).setSmallIcon(R.drawable.ic_notice).setContentTitle(Texts.FIRST_RUN_TITLE)
            .setContentText(text).setStyle(Notification.BigTextStyle().bigText(text)).setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(titleOnly(c, NOTICES))
            .setContentIntent(open(c, MainActivity::class.java, 30)).setAutoCancel(true).build())
    }
}

/** The app's Notify: notices, and the persistent notification's line while the connection runs. */
class AndroidNotify(private val c: Context) : Notify {
    @Volatile var line: String = ""
        private set
    @Volatile var state: State = State.NotConnected
        private set
    /** Told each time the line changes, for the app's screens. */
    @Volatile var onChange: () -> Unit = {}

    override fun say(text: String) = Notices.say(c, text)

    override fun status(state: State, line: String) {
        this.state = state
        this.line = line
        if (ConnectionService.running) c.getSystemService(NotificationManager::class.java).notify(Notices.CONNECTION_ID, Notices.connection(c, line))
        onChange()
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

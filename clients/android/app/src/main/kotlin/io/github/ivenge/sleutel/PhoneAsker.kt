// How the agent asks the person at the phone (DESIGN device-control §1.6, §2.8, §6.5): a question is announced by its
// heads-up notification, whose only action is Don't allow, and answered in the question screen, which takes only a real
// touch; no answer within the question's time is a No. A widening of the terms, a pairing, Resume, Unpair and clearing
// the log are confirmed in the app's own confirmation screen by the same rule.
package io.github.ivenge.sleutel

import android.content.Context
import android.content.Intent
import io.github.ivenge.sleutel.core.Answer
import io.github.ivenge.sleutel.core.Asker
import io.github.ivenge.sleutel.core.Confirmation
import io.github.ivenge.sleutel.core.JobInfo
import io.github.ivenge.sleutel.core.Question
import io.github.ivenge.sleutel.core.QuestionBox
import io.github.ivenge.sleutel.core.Questions
import io.github.ivenge.sleutel.core.ServerJob
import io.github.ivenge.sleutel.core.Stop
import java.util.UUID

class PhoneAsker(private val c: Context, private val questions: QuestionBox<Answer>, private val confirms: QuestionBox<Boolean>) : Asker {
    override fun ask(q: Question, job: ServerJob, stop: Stop): Answer? {
        Notices.question(c, job.id, Questions.notification(JobInfo(job.chatTitle, job.to, job.from, job.tainted)), q.timeoutMs)
        try {
            return questions.ask(job.id, q, q.timeoutMs, Answer.TIMEOUT, stop)
        } finally {
            Notices.closeQuestion(c)
        }
    }

    /** The app's confirmation: it opens over the app's own screen, which asked for it; five minutes without an answer is a No. */
    override fun confirm(c: Confirmation): Boolean {
        this.c.startActivity(Intent(this.c, ConfirmActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return confirms.ask(UUID.randomUUID().toString(), c, 5 * 60_000L, false, Stop()) ?: false
    }
}

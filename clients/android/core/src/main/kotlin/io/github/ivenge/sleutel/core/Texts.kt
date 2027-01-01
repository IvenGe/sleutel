// The texts a person reads on the phone (DESIGN device-control §1.2, §1.3, §1.8, §1.9, §6.5), in one place so that the
// screens and notifications of the Android layer say exactly these: the design's words with its phone words ("phone"
// for "computer", "Tap and type" for the mouse and keyboard, the app for the client's window). Where the design gives no
// Android wording (the first-run screen, the Terms warning, the acting state, the lines for a locked phone), the desktop
// text is said of Termux and the phone, and clients/README.md lists those lines for the owner.
package io.github.ivenge.sleutel.core

/** What the app is doing, as its persistent notification says it (§1.8). */
sealed class State {
    object Idle : State()
    object NotConnected : State()
    data class Asking(val chat: String) : State()
    data class Running(val chat: String) : State()
    data class Acting(val chat: String) : State()
    object Paused : State()
}

/**
 * What a phone whose lock screen could show the app's notifications may read there: nothing of a command or a chat.
 * Android shows a notification's own text on the lock screen unless the person chose to hide sensitive content, and
 * that is not its default, so the persistent notification (the indicator, which has to stay visible) says its line
 * without the chat's title then. The design gives no words for these lines; clients/README.md lists them.
 */
object LockScreen {
    /** The lock screen is up, or the screen is off and may come on at the lock screen (or show the always-on display). */
    fun hides(interactive: Boolean, keyguardLocked: Boolean) = !interactive || keyguardLocked

    /** The persistent notification's line for such a phone: the state without the chat's title. */
    fun line(s: State, line: String): String = when (s) {
        is State.Asking -> "Sleutel client: asking you about a chat."
        is State.Running -> "Sleutel client: running a command for a chat."
        is State.Acting -> "Sleutel client: using the screen for a chat. Tap Stop Sleutel to stop."
        else -> line
    }
}

object Texts {
    fun state(s: State, host: String): String = when (s) {
        State.Idle -> "Sleutel client: connected to ${Show.oneLine(host)}. Nothing is happening."
        State.NotConnected -> "Sleutel client: not connected; trying again."
        is State.Asking -> "Sleutel client: asking you about the chat “${Show.oneLine(s.chat)}”."
        is State.Running -> "Sleutel client: running a command for the chat “${Show.oneLine(s.chat)}”."
        is State.Acting -> "Sleutel client: using the screen for the chat “${Show.oneLine(s.chat)}”. Tap Stop Sleutel to stop."
        State.Paused -> "Sleutel client: paused. Nothing will happen until you resume."
    }

    const val SWIPED_AWAY = "You closed Sleutel's notification, so it is paused. Open the app to resume."
    val NOTIFICATION_ACTIONS = listOf("Stop", "Pause")
    const val STOP_BUTTON = "Stop Sleutel"
    const val STOPPED = "Sleutel stopped and is paused on this phone. Resume it in the app."
    const val SERVICE_PURPOSE = "Keeps the connection to the user's own Sleutel server, which asks to use this phone."
    const val RESUME_QUESTION = "Resume Sleutel on this phone?"
    val RESUME_BUTTONS = listOf("Resume", "Stay paused")

    val SCREENS = listOf("What this app is", "Pair", "Terms", "Setup checks", "What Sleutel did", "About")

    const val TERMS_TITLE = "What Sleutel may do on this phone"
    const val TERMS_INTRO = "These terms live only on this phone. Sleutel's server and its pages cannot change them."
    const val TERMS_WARNING = "A command that Sleutel runs can do anything Termux can do, and leave programs running in Termux after it ends. Allow commands only where you would let someone type in Termux on this phone."
    const val COMMANDS_LINE = "Commands run in Termux, which cannot see the screen or tap."
    const val TERMUX_NOT_SET_UP = "Uses Termux. Not set up: open Termux setup."
    const val INPUT_LINE = "By tapping and typing Sleutel can do what you can do with your fingers. It never types into a terminal unless Run commands allows that command too, and never into this app or the apps you blank below."
    const val SCREEN_LINE = "Screenshots go to the AI service of the chat."
    // Files (§1.9): the line of the design, the folders chosen with Android's own folder picker.
    const val FILES_LINE = "Only in the folders you choose. Sleutel never writes files that run on their own (start-up folders, settings files that start with a dot, SSH keys, Git hooks, programs)."
    const val ADD_FOLDER = "+ Add folder"
    const val NO_FOLDERS = "No folders yet: Files can do nothing here."
    const val FOLDER_GONE = "Android no longer lets this app use this folder. Remove it and add it again."
    const val NO_PICKER = "This phone has no folder picker, so no folder can be added here."
    const val CONFIRM = "Confirm"
    const val CANCEL = "Cancel"
    fun removeFolder(name: String) = "Remove “${Show.oneLine(name)}”"
    const val INPUT_NEEDS_SCREEN = "Allow See the screen as well, or the AI cannot see where to tap."
    const val STANDING_NOTE = "For when nobody is at this phone. Then Sleutel can act here without asking you, and so can anyone who can use your Sleutel account, whoever runs your Sleutel server, and anyone who can change its code. What is on the screen, in a file or in a web page can steer the AI. Anthropic advises giving an AI a separate computer for this. Everything is still in the log, and the frame shows while the screen is used."
    const val ANY_COMMAND = "Any command means anything: Sleutel could also change these terms. At most 24 hours."
    const val PRIVATE_SCREEN_TITLE = "Private screen"
    const val PRIVATE_SCREEN = "Blank these apps in screenshots, and never tap or type in them:"
    const val ADD_APP = "+ Add app"
    const val NO_APPS_SEEN = "Open the app once while the Sleutel client accessibility service is on, then add it here."
    const val HIDE_SECRETS = "Hide what looks like private keys and tokens in command output"
    const val SECRETS_NOTE = "A command can read everything Termux can read. These filters catch common key formats, not everything. Keep “Ask every time” on for commands if Termux holds secrets."
    const val STAY_CONNECTED = "Stay connected to Sleutel"
    const val PAUSE = "Pause Sleutel on this phone"
    const val UNPAIR = "Unpair this phone…"
    const val DOZE = "Android may end Sleutel's connection while the phone sleeps, because Sleutel client is not left out of battery optimisation. Allow it in Setup checks."

    fun kindName(k: Kind) = when (k) { Kind.COMMANDS -> "Run commands"; Kind.INPUT -> "Tap and type"; Kind.FILES -> "Files"; Kind.SCREEN -> "See the screen" }
    fun scopeName(s: Scope) = when (s) { Scope.OFF -> "Off"; Scope.ASK -> "Ask every time"; Scope.ALLOW -> "Allow without asking until…" }
    fun questionTime(seconds: Int) = "When nobody answers a question within $seconds seconds, the answer is No."
    fun chatTime(minutes: Int) = "“Allow this chat” lasts $minutes minutes."

    // The first-run screen (§1.2), with the phone's words.
    const val FIRST_RUN_TITLE = "Sleutel client"
    val FIRST_RUN = listOf(
        "This app lets your own Sleutel use this phone, but only as you allow here:",
        "  · run commands in Termux, see the screen, or tap and type;",
        "  · each of these is off until you turn it on, and you can choose to be asked every time;",
        "  · a frame shows while Sleutel uses the screen, and its Stop Sleutel button stops it at once;",
        "  · everything it does is written in a log that stays on this phone.",
        "A command that Sleutel runs can do anything Termux can do. Allow commands only where you would let someone type in Termux on this phone.",
    )
    val FIRST_RUN_BUTTONS = listOf("Go on", "Quit")

    // The setup steps (§1.2, §2.7).
    const val TERMUX_SETUP = "Run commands needs the Termux app (from F-Droid or GitHub), with two switches you set: allow-external-apps=true in Termux's settings, and App info › Permissions › Additional permissions › Run commands in Termux environment for Sleutel client."
    const val RESTRICTED_SETTINGS = "An app from an APK file must first get App info › ⋮ › Allow restricted settings. Then Settings › Accessibility › Sleutel client is switched on."
    const val ACCESSIBILITY_BEFORE = "Android will say that this service can see and control your screen. That is what it is for: the terms on this phone decide when Sleutel may use it, and it asks you first."
    const val NOTIFICATIONS_NEEDED = "Notifications must be allowed, because questions come as notifications."
    const val BATTERY = "Android stops apps that run in the background to save battery. Let Sleutel client run, or it disconnects while the phone sleeps."
    /** The service's description in Settings › Accessibility. */
    const val SERVICE_DESCRIPTION = "Lets your own Sleutel see the screen of this phone and tap and type on it, only as the terms in the Sleutel client app allow. A red frame with Stop Sleutel shows while it does."
    const val NO_NOTIFICATIONS = "Android shows no notifications of Sleutel client, so its questions cannot reach you and Sleutel runs no command here without asking. Allow notifications in Setup checks."
    const val ADVANCED_PROTECTION = "Advanced Protection is on, so Android does not let this app see or use the screen. Commands still work."

    // Pairing (§1.3).
    fun pairQuestion(host: String) = "Pair this phone with ${Show.oneLine(host)}?" to "Sleutel there can then ask to use this phone. Everything stays off until you turn it on here."
    val PAIR_BUTTONS = listOf("Pair", "Cancel")
    fun waiting(check: String) = "Waiting for you to confirm in Sleutel. Check code: ${Protocol.showCheck(check)}"
    fun paired(host: String) = "Paired with ${Show.oneLine(host)}. Everything is off until you turn it on here, in Terms."
    const val PAIR_CANCELLED = "Pairing was cancelled in Sleutel."
    const val NOT_REACHED = "Sleutel could not be reached at this address. Check it, and that this phone is online."
    const val NOT_SLEUTEL = "This address answered, but not as Sleutel. Check the address."
    const val ACCESS = "Sleutel refused the pairing. Ask whoever runs your Sleutel to allow paired devices (a Cloudflare Access Bypass for /api/client/, see the README)."
    const val CHALLENGE = "Cloudflare asked this phone to prove it is a person, which a program cannot do. Ask whoever runs your Sleutel to let /api/client/ through (see the README: Paired devices, Cloudflare)."
    const val RESTARTED = "Sleutel client ended while a command was running, so it started paused. Resume it if that was you."
    const val CHANGED_BY_OTHER = "The Sleutel client's terms were changed by another program, so everything is off and Sleutel is paused. Set the terms again if that was you."
    const val UNPAIRED = "This phone was unpaired from Sleutel. Pair it again to use it."

    // The app's own screens where the design gives the desktop's words: the same said of the phone (clients/README.md lists them).
    const val PAIR_TITLE = "Pair this phone with your Sleutel"
    val PAIR_LABELS = listOf("Address of your Sleutel", "Pairing code", "Name of this phone")
    const val PAIR_HINT = "In Sleutel: Settings › Computer › Paired devices › Pair a device…"
    const val PAIR_LINK = "Or paste the pairing link as the address."
    const val NOT_PAIRED = "This phone is not paired with a Sleutel."
    const val HTTPS_ONLY = "Android lets this app reach Sleutel only over https. Use the https address of your Sleutel."
    fun unpairQuestion(host: String) = "Unpair this phone from ${Show.oneLine(host)}?"
    val UNPAIR_BUTTONS = listOf("Unpair", "Cancel")
    const val CLEAR_LOG = "Clear the log"
    const val CLEAR_LOG_QUESTION = "Clear the log of what Sleutel did on this phone?"
    val CLEAR_LOG_BUTTONS = listOf("Clear", "Cancel")
    const val LEAVE_TYPED_OUT = "Leave typed text out of this log"
    const val LOG_EMPTY = "Nothing yet."
    const val SET_UP = "Set up"
    const val DONE = "Done"
    const val NOT_SET_UP = "Not set up"
    const val CHANNEL_CONNECTION = "Connection to Sleutel"
    const val CHANNEL_NOTICES = "What Sleutel did"
    const val CHANNEL_UPDATES = "Updates"
    /** Open the release page on a phone with no app that opens web pages: the address to open elsewhere. */
    fun noBrowser(url: String) = "No app on this phone opens web pages. The release page is $url"
    fun untilLine(whenText: String) = "Allow without asking until $whenText"
    fun version(v: String) = "Version $v"
    fun pairedWith(host: String, name: String) = "Paired with ${Show.oneLine(host)} as “${Show.oneLine(name)}”."

    // Why a step was not done, in the log and in the step's words (the page says the model's own text).
    private val stepWords = mapOf(
        "changed" to "another app was there than the question named",
        "own" to "that is a window of the Sleutel client itself, which Sleutel never taps or types in",
        "blanked" to "that app is blanked",
        "terminal" to "that is a terminal, and running commands is off",
        "batch-time" to "it ran longer than 60 seconds",
        "server-lost" to "Sleutel's server could not be reached for 30 seconds",
        "takeover" to "you stopped Sleutel on this phone",
        "locked" to "the screen is locked",
        "not-in-apps" to "that app is not among the allowed ones",
        "asking" to "Sleutel does not tap or type while it asks you something on this phone",
        "no-accessibility" to "the Sleutel client accessibility service is not on",
        "no-termux" to "Termux is not set up for Sleutel client",
    )

    fun stepWords(reason: String): String = stepWords[reason] ?: reason

    /** Every text, for the test that none shouts and none says computer where a phone is meant. */
    fun all(): List<String> = listOf(State.Idle, State.NotConnected, State.Asking("a"), State.Running("a"), State.Acting("a"), State.Paused).flatMap { listOf(state(it, "h"), LockScreen.line(it, state(it, "h"))) } +
        listOf(SWIPED_AWAY, STOP_BUTTON, STOPPED, SERVICE_PURPOSE, RESUME_QUESTION, TERMS_TITLE, TERMS_INTRO, TERMS_WARNING, COMMANDS_LINE, TERMUX_NOT_SET_UP,
            INPUT_LINE, SCREEN_LINE, FILES_LINE, ADD_FOLDER, NO_FOLDERS, FOLDER_GONE, NO_PICKER, CONFIRM, CANCEL, removeFolder("Documents"), Files.HOME_WARNING, Files.OWN_WORDS, Files.ANSWER_FULL_WORDS, FileDisk.GONE_WORDS, INPUT_NEEDS_SCREEN, ANY_COMMAND, PRIVATE_SCREEN_TITLE, PRIVATE_SCREEN, ADD_APP, NO_APPS_SEEN, HIDE_SECRETS, SECRETS_NOTE, STAY_CONNECTED, PAUSE, UNPAIR, DOZE,
            FIRST_RUN_TITLE, TERMUX_SETUP, RESTRICTED_SETTINGS, ACCESSIBILITY_BEFORE, NOTIFICATIONS_NEEDED, NO_NOTIFICATIONS, BATTERY, ADVANCED_PROTECTION, SERVICE_DESCRIPTION, waiting("482913"),
            paired("h"), PAIR_CANCELLED, NOT_REACHED, NOT_SLEUTEL, ACCESS, CHALLENGE, RESTARTED, CHANGED_BY_OTHER, UNPAIRED, questionTime(60), chatTime(15),
            pairQuestion("h").first, pairQuestion("h").second, Termux.NO_TERMUX, Termux.MAY_STILL_RUN,
            TermsChange.BUSY, TermsChange.WIDEN_IN_APP, Agent.NOT_CHANGED, PAIR_TITLE, PAIR_HINT, PAIR_LINK, NOT_PAIRED, HTTPS_ONLY, unpairQuestion("h"), CLEAR_LOG,
            CLEAR_LOG_QUESTION, LEAVE_TYPED_OUT, LOG_EMPTY, SET_UP, DONE, NOT_SET_UP, CHANNEL_CONNECTION, CHANNEL_NOTICES, CHANNEL_UPDATES, Update.text("0.5.0"), Update.OPEN, Update.NOT_NOW, noBrowser(Update.page("0.5.0")), untilLine("Fri 18:00"), version("0.1.0"),
            pairedWith("h", "Phone")) + PAIR_LABELS + UNPAIR_BUTTONS + CLEAR_LOG_BUTTONS +
        NOTIFICATION_ACTIONS + RESUME_BUTTONS + SCREENS + FIRST_RUN + FIRST_RUN_BUTTONS + PAIR_BUTTONS + stepWords.values +
        Kind.all.map(::kindName) + Scope.entries.map(::scopeName)
}

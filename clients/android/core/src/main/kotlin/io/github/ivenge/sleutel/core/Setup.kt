// The setup checks of the app (DESIGN device-control §1.2, §2.7, §6.5): what the phone needs for each kind and whether
// it is done, from what the Android layer finds (Termux installed, its RUN_COMMAND permission, the accessibility
// service, Advanced Protection, notifications, the battery exemption, and on Android 11 another accessibility service
// that can tap), and what each row's button opens. Android's own dialogs and settings
// are asked by Android or set by the person there; the app only says which is missing and opens the right screen.
package io.github.ivenge.sleutel.core

/**
 * What the phone has now. sdk is Android's API level; notifications whether Android lets the app post them, notifies
 * whether it shows them too (no channel of the connection or of what Sleutel did turned off); others the other
 * accessibility services that are on.
 */
data class SetupFacts(
    val sdk: Int, val termux: Boolean, val runCommand: Boolean, val accessibility: Boolean, val notifications: Boolean, val battery: Boolean,
    val advancedProtection: Boolean = false, val notifies: Boolean = notifications, val others: List<OtherService> = emptyList(),
)

data class SetupRow(val id: String, val title: String, val text: String, val done: Boolean, val opens: Setup.Opens)

object Setup {
    /**
     * What a row's button does: open Termux (or where to get it), ask Android for the RUN_COMMAND permission in its own
     * dialog, open the app's App info (Allow restricted settings), Accessibility settings, the app's notification
     * settings or Android's own notification dialog (13 and later), or Android's question about battery optimisation.
     */
    enum class Opens { TERMUX, ASK_RUN_COMMAND, APP_INFO, ACCESSIBILITY, NOTIFICATIONS, ASK_NOTIFICATIONS, BATTERY }

    /** Android 13 brought restricted settings for an app from an APK file, and the notification permission. */
    const val TIRAMISU = 33

    fun rows(f: SetupFacts): List<SetupRow> {
        val rows = ArrayList<SetupRow>()
        rows += SetupRow("termux", "Run commands: Termux", Texts.TERMUX_SETUP, f.termux && f.runCommand, if (f.termux && !f.runCommand) Opens.ASK_RUN_COMMAND else Opens.TERMUX)
        // Android says nothing of whether restricted settings were allowed; the accessibility service being on says they were.
        if (f.sdk >= TIRAMISU) rows += SetupRow("restricted", "Allow restricted settings", Texts.RESTRICTED_SETTINGS, f.accessibility, Opens.APP_INFO)
        rows += SetupRow("accessibility", "See the screen and Tap and type: accessibility", if (f.advancedProtection && !f.accessibility) Texts.ADVANCED_PROTECTION else Texts.ACCESSIBILITY_BEFORE, f.accessibility, Opens.ACCESSIBILITY)
        // Android 11 does not mark another service's taps, so the app's questions take only Don't allow while one is on.
        OtherTaps.unmarked(f.sdk, f.others)?.let { rows += SetupRow("others", "Other accessibility services", OtherTaps.words(it.name, Questions.DONT_ALLOW), false, Opens.ACCESSIBILITY) }
        rows += SetupRow("notifications", "Notifications", Texts.NOTIFICATIONS_NEEDED, f.notifications, if (f.sdk >= TIRAMISU && !f.notifications) Opens.ASK_NOTIFICATIONS else Opens.NOTIFICATIONS)
        rows += SetupRow("battery", "Battery", Texts.BATTERY, f.battery, Opens.BATTERY)
        return rows
    }

    /** What the Terms screen says under See the screen and Tap and type while the service is off: that Advanced Protection keeps it off, or that it is off. */
    fun serviceLine(f: SetupFacts): String? = when {
        f.accessibility -> null
        f.advancedProtection -> Texts.ADVANCED_PROTECTION
        else -> Texts.stepWords("no-accessibility").replaceFirstChar { it.uppercase() } + "."
    }

    /**
     * The lines of the Terms screen that say what is missing: Termux for commands (§1.9), the battery exemption (§6.5),
     * and notifications, without which nothing runs under a standing grant (its notice is the only sign, §1.8).
     */
    fun termsLines(f: SetupFacts): List<String> = listOfNotNull(
        Texts.TERMUX_NOT_SET_UP.takeIf { !(f.termux && f.runCommand) },
        Texts.DOZE.takeIf { !f.battery },
        Texts.NO_NOTIFICATIONS.takeIf { !f.notifies },
    )
}

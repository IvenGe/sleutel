// The setup checks of the app (DESIGN device-control §1.2, §2.7, §6.5): what the phone needs for each kind and whether
// it is done, from what the Android layer finds (Termux installed, its RUN_COMMAND permission, the accessibility
// service, notifications, the battery exemption), and what each row's button opens. Android's own dialogs and settings
// are asked by Android or set by the person there; the app only says which is missing and opens the right screen.
package io.github.ivenge.sleutel.core

/** What the phone has now. sdk is Android's API level. */
data class SetupFacts(
    val sdk: Int, val termux: Boolean, val runCommand: Boolean, val accessibility: Boolean, val notifications: Boolean, val battery: Boolean,
    val advancedProtection: Boolean = false,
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
        rows += SetupRow("accessibility", "See the screen and Tap and type: accessibility", if (f.advancedProtection) Texts.ADVANCED_PROTECTION else Texts.ACCESSIBILITY_BEFORE, f.accessibility, Opens.ACCESSIBILITY)
        rows += SetupRow("notifications", "Notifications", Texts.NOTIFICATIONS_NEEDED, f.notifications, if (f.sdk >= TIRAMISU && !f.notifications) Opens.ASK_NOTIFICATIONS else Opens.NOTIFICATIONS)
        rows += SetupRow("battery", "Battery", Texts.BATTERY, f.battery, Opens.BATTERY)
        return rows
    }

    /** The lines of the Terms screen that say what is missing: Termux for commands (§1.9), the battery exemption (§6.5). */
    fun termsLines(f: SetupFacts): List<String> = listOfNotNull(
        Texts.TERMUX_NOT_SET_UP.takeIf { !(f.termux && f.runCommand) },
        Texts.DOZE.takeIf { !f.battery },
    )
}

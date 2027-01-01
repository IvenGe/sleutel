// Setup checks (DESIGN device-control §1.2, §2.7, §6.5): Termux, Allow restricted settings, the accessibility service,
// notifications and the battery, each with whether it is done and a button to the right place. What Android asks for
// itself (the RUN_COMMAND permission, notifications on Android 13 and later, the battery exemption) is asked in
// Android's own dialog; the rest is set by the person in Android's settings. The app only says what is missing.
package io.github.ivenge.sleutel

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.github.ivenge.sleutel.core.Setup
import io.github.ivenge.sleutel.core.Termux
import io.github.ivenge.sleutel.core.Texts

class SetupActivity : SecureActivity() {
    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render(): Unit = page(Texts.SCREENS[3]) {
        for (r in Setup.rows(PhoneFacts.setup(this@SetupActivity))) {
            heading(r.title, 17f)
            text(if (r.done) Texts.DONE else Texts.NOT_SET_UP, 14f, if (r.done) null else AMBER)
            text(r.text, 15f)
            button(Texts.SET_UP) { open(r.opens) }
            gap()
        }
    }

    private fun appInfo() = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))

    private fun go(i: Intent) = try { startActivity(i) } catch (e: ActivityNotFoundException) { startActivity(appInfo()) }

    @Suppress("BatteryLife") // the design asks Android to leave the app out of battery optimisation (§1.2); the app is not on Google Play
    private fun open(o: Setup.Opens) {
        when (o) {
            Setup.Opens.TERMUX -> packageManager.getLaunchIntentForPackage(Termux.PACKAGE)?.let { go(it) }
                ?: go(Intent(Intent.ACTION_VIEW, Uri.parse("https://f-droid.org/packages/com.termux/")))
            Setup.Opens.ASK_RUN_COMMAND -> requestPermissions(arrayOf(Termux.PERMISSION), ASK_RUN)
            Setup.Opens.APP_INFO -> go(appInfo())
            Setup.Opens.ACCESSIBILITY -> go(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            Setup.Opens.NOTIFICATIONS -> go(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            // Android 13 and later ask for notifications in their own dialog; before that they are on unless turned off in settings.
            Setup.Opens.ASK_NOTIFICATIONS -> if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), ASK_NOTIFY)
                else go(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            Setup.Opens.BATTERY -> go(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }
    }

    // A permission Android no longer asks for (the person said no twice) is set in App info, where Android shows it.
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val refused = grantResults.isEmpty() || grantResults.any { it != android.content.pm.PackageManager.PERMISSION_GRANTED }
        if (refused && permissions.none { shouldShowRequestPermissionRationale(it) }) {
            go(if (requestCode == ASK_NOTIFY) Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName) else appInfo())
        }
        render()
    }

    companion object {
        private const val ASK_RUN = 1
        private const val ASK_NOTIFY = 2
    }
}

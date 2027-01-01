// What the phone says of itself for the setup checks and the agent (DESIGN device-control §1.2, §6.5): whether Termux is
// installed and Sleutel client may send it commands, whether the Sleutel accessibility service is on, whether
// notifications are allowed, whether the app is left out of battery optimisation, and whether the screen is locked. It
// only reads what Android says; it changes nothing.
package io.github.ivenge.sleutel

import android.Manifest
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import io.github.ivenge.sleutel.core.Phone
import io.github.ivenge.sleutel.core.SetupFacts
import io.github.ivenge.sleutel.core.Termux

object PhoneFacts {
    fun termux(c: Context): Boolean = try {
        if (Build.VERSION.SDK_INT >= 33) c.packageManager.getPackageInfo(Termux.PACKAGE, PackageManager.PackageInfoFlags.of(0))
        else @Suppress("DEPRECATION") c.packageManager.getPackageInfo(Termux.PACKAGE, 0)
        true
    } catch (e: PackageManager.NameNotFoundException) { false }

    fun runCommand(c: Context) = c.checkSelfPermission(Termux.PERMISSION) == PackageManager.PERMISSION_GRANTED

    /** Whether Settings › Accessibility › Sleutel client is on (the service comes with the next step of the app). */
    fun accessibility(c: Context): Boolean =
        Settings.Secure.getString(c.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)?.split(':')?.any { it.startsWith(c.packageName + "/") } == true

    fun notifications(c: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        return c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
    }

    fun battery(c: Context) = c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)

    fun locked(c: Context) = c.getSystemService(KeyguardManager::class.java).isKeyguardLocked

    fun setup(c: Context) = SetupFacts(Build.VERSION.SDK_INT, termux(c), runCommand(c), accessibility(c), notifications(c), battery(c))
}

class AndroidPhone(private val c: Context) : Phone {
    override fun locked() = PhoneFacts.locked(c)
    override fun accessibility() = PhoneFacts.accessibility(c)
}

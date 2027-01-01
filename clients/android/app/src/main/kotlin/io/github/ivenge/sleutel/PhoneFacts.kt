// What the phone says of itself for the setup checks and the agent (DESIGN device-control §1.2, §2.7, §6.5): whether
// Termux is installed and Sleutel client may send it commands, whether the Sleutel accessibility service is on, whether
// Advanced Protection keeps it off, whether notifications are allowed and shown, whether the app is left out of battery
// optimisation, which other accessibility services are on and may tap, and whether the screen is locked. It only reads
// what Android says; it changes nothing.
package io.github.ivenge.sleutel

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.security.advancedprotection.AdvancedProtectionManager
import android.view.accessibility.AccessibilityManager
import io.github.ivenge.sleutel.core.OtherService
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

    /** Whether Android shows the app's notifications of the connection and of what Sleutel did: allowed, and neither channel turned off. */
    fun notifies(c: Context): Boolean {
        if (!notifications(c)) return false
        val nm = c.getSystemService(NotificationManager::class.java)
        return listOf(Notices.CONNECTION, Notices.NOTICES).all { (nm.getNotificationChannel(it)?.importance ?: NotificationManager.IMPORTANCE_DEFAULT) != NotificationManager.IMPORTANCE_NONE }
    }

    /** Advanced Protection (Android 16 and later) keeps a service that is no accessibility tool off (§2.7). */
    fun advancedProtection(c: Context): Boolean = Build.VERSION.SDK_INT >= 36 && try {
        c.getSystemService(AdvancedProtectionManager::class.java)?.isAdvancedProtectionEnabled == true
    } catch (e: SecurityException) { false }

    /** The other accessibility services that are on, with whether each may tap (perform gestures). */
    fun otherServices(c: Context): List<OtherService> =
        c.getSystemService(AccessibilityManager::class.java).getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
            .filter { it.resolveInfo?.serviceInfo?.packageName != c.packageName }
            .map { OtherService(it.resolveInfo?.loadLabel(c.packageManager)?.toString() ?: it.id, it.capabilities and AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES != 0) }

    fun battery(c: Context) = c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)

    fun locked(c: Context) = c.getSystemService(KeyguardManager::class.java).isKeyguardLocked

    /** Whether the screen is on (false while it is off or shows only the always-on display). */
    fun interactive(c: Context) = c.getSystemService(PowerManager::class.java).isInteractive

    fun setup(c: Context) = SetupFacts(Build.VERSION.SDK_INT, termux(c), runCommand(c), accessibility(c), notifications(c), battery(c),
        advancedProtection(c), notifies(c), otherServices(c))
}

class AndroidPhone(private val c: Context) : Phone {
    override fun locked() = PhoneFacts.locked(c)
    override fun accessibility() = PhoneFacts.accessibility(c)
    override fun notifies() = PhoneFacts.notifies(c)
}

// The core decides with Android's own numbers without holding any android.* class (DESIGN device-control §8): the
// screenshot's error codes, the global actions of Back, Home, Recents and Notifications, the MotionEvent flags and tool
// types the question screen reads, and the capabilities and flags of the accessibility service. The framework's
// constants are compiled into this test from android.jar, so a number the core holds wrongly fails here.
package io.github.ivenge.sleutel

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.view.MotionEvent
import io.github.ivenge.sleutel.core.PhoneAction
import io.github.ivenge.sleutel.core.QuestionGate
import io.github.ivenge.sleutel.core.Screenshots
import org.junit.Assert.assertEquals
import org.junit.Test

class ConstantsTest {
    @Test fun theScreenshotsErrorsAreAndroids() {
        assertEquals(AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERNAL_ERROR, Screenshots.ERROR_INTERNAL)
        assertEquals(AccessibilityService.ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS, Screenshots.ERROR_NO_ACCESS)
        assertEquals(AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT, Screenshots.ERROR_INTERVAL_SHORT)
        assertEquals(AccessibilityService.ERROR_TAKE_SCREENSHOT_INVALID_DISPLAY, Screenshots.ERROR_INVALID_DISPLAY)
        assertEquals(AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW, Screenshots.ERROR_SECURE_WINDOW)
    }

    @Test fun theFourKeysAreAndroidsGlobalActions() {
        assertEquals(AccessibilityService.GLOBAL_ACTION_BACK, PhoneAction.Global.BACK)
        assertEquals(AccessibilityService.GLOBAL_ACTION_HOME, PhoneAction.Global.HOME)
        assertEquals(AccessibilityService.GLOBAL_ACTION_RECENTS, PhoneAction.Global.RECENTS)
        assertEquals(AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS, PhoneAction.Global.NOTIFICATIONS)
    }

    @Test fun theQuestionScreenReadsAndroidsTouchFlags() {
        assertEquals(MotionEvent.FLAG_WINDOW_IS_OBSCURED, QuestionGate.FLAG_OBSCURED)
        assertEquals(MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED, QuestionGate.FLAG_PARTLY_OBSCURED)
        assertEquals(MotionEvent.TOOL_TYPE_UNKNOWN, QuestionGate.TOOL_UNKNOWN)
        assertEquals(MotionEvent.TOOL_TYPE_FINGER, QuestionGate.TOOL_FINGER)
        assertEquals(MotionEvent.TOOL_TYPE_STYLUS, QuestionGate.TOOL_STYLUS)
        assertEquals(MotionEvent.TOOL_TYPE_MOUSE, QuestionGate.TOOL_MOUSE)
    }

    @Test fun theServiceAsksForWhatItUses() {
        assertEquals(AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT, SleutelAccessibility.NEEDS and AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT)
        assertEquals(AccessibilityServiceInfo.CAPABILITY_CAN_RETRIEVE_WINDOW_CONTENT or AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES or
            AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT, SleutelAccessibility.NEEDS)
    }
}

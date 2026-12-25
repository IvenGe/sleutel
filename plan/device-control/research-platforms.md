# Device control: what each platform allows (Android, Windows, macOS, Linux X11, Linux Wayland)

The request: an Android app and clients for Linux, Windows and Mac. With them Sleutel can control the person's own device,
on the command line and with mouse and keyboard, **with permission**. Nothing may run, be seen or be typed on a device
unless the person at that device consented, on terms they set there.

This note covers the platforms only: what each OS lets a normal app do, what the OS itself asks and shows, and what needs the
person's own action in the OS settings. The design of the Sleutel side comes later. The date is 25 December 2026.

How sure each point is:

- **[doc]**: from the vendor's own documentation, read for this note.
- **[report]**: from release notes, forum threads, press or project READMEs. Check these on a real machine before
  building on them.
- **[probe]**: built here. The probes are in `probes/` next to this file. They were cross-compiled only and never run.

Links are collected per section and again at the end.

---

## 0. In one paragraph

Every desktop OS lets an ordinary per-user app run commands as that user. The OSes differ in screen and input.

- **Windows** asks nothing for either. Only UIPI (elevated windows) and the secure desktop (UAC) are walled off.
- **macOS** asks the person once, in System Settings, for each of two permissions: Screen Recording, and Accessibility
  (since macOS 27.3 "System & App Protection Override"). It shows indicators the app cannot hide, and it asks again
  every month for Screen Recording.
- **Linux on X11** asks nothing. Any X client can read the screen and type.
- **Linux on Wayland** allows this only through the xdg-desktop-portal ScreenCast and RemoteDesktop dialogs, which
  GNOME and KDE provide. wlroots compositors (Sway, Hyprland) have no RemoteDesktop portal.
- **Android** is the most closed:
  - No shell for apps, beyond the app's own sandbox.
  - Seeing the screen takes either a consent tap for every MediaProjection session or an enabled AccessibilityService.
  - Input is possible only through an AccessibilityService. The person enables it by hand in Settings. A sideloaded app
    must first pass "Allow restricted settings".
  - Google Play's policy prohibits accessibility use that lets an app "autonomously initiate, plan, and execute actions",
    which describes an AI agent. So the Android app has to be sideloaded.
  - From 30 September 2026 a sideloaded app needs a verified developer in the first countries. Everywhere else this
    comes in 2027.

**Recommendation (details in §10):**

- One **Go** code base for Linux, Windows and macOS, built with `CGO_ENABLED=0`, cross-compiled from Linux. Signing and
  notarization run on GitHub Actions; the macOS and Windows tests run there too.
- A separate **Kotlin** Android app.
- On every platform the client keeps its own consent layer: terms set at the device, an approval prompt at the device,
  a visible "Sleutel is in control" mark, and a stop. The OS prompts are not enough: on Windows and X11 there are none.

---

## 1. Android

### 1.1 Running commands

- **A normal app has no shell for the person.** `Runtime.exec` runs only the toybox tools, as the app's own Linux user,
  inside the app's sandbox. It cannot reach other apps' data or system settings.
- Since Android 10, apps that target API 29 or higher may not execute files they wrote into their own data directory.
  Termux's wiki calls this a W^X rule. This is why Termux's main build still targets SDK 28. The Play build of Termux
  (re-published in 2024 with a current targetSdk) runs binaries through the system linker instead **[report]**.
- **Termux RUN_COMMAND intent** **[doc, Termux wiki]**:
  - Another app can ask Termux to run a command. The caller declares `com.termux.permission.RUN_COMMAND`, and the
    person grants it by hand under App info › Permissions › Additional permissions.
  - The person also sets `allow-external-apps=true` in `~/.termux/termux.properties`.
  - A PendingIntent returns the results: stdout and stderr (truncated to 100 KB together) and the exit code.
  - Starting a command from the background can be blocked by Android's background-start rules. Commands meant for a
    terminal session wait for a tap on Termux's notification, unless Termux holds "Display over other apps".
  - This is the **only no-root way to give a real shell** (bash, pkg, git, python) to a third-party app. The person
    installs Termux themselves (F-Droid, GitHub or Play) and sets two switches. That fits "permission on terms set at
    the device": Termux's own switch is a second lock.
- **adb / wireless debugging (shell uid)** **[doc]**:
  - With Developer options › Wireless debugging (Android 11+), a pairing code gives adb access with no computer.
    Shizuku uses this.
  - The `shell` user may do far more than an app: `input tap/text/keyevent`, `screencap`, `am`, `pm`, `settings`.
    scrcpy builds on this (§7).
  - Limit: wireless-debugging startup **does not survive a reboot**. Shizuku's guide says: "the startup steps need to be
    performed again after each reboot". It also needs Wi-Fi and Developer options.
- **Root**: not assumed.
- **Google Play policy**:
  - "Device and Network Abuse" prohibits apps that download executable code (dex, JAR, .so) from anywhere but Play. It
    makes an exception for code in a VM or interpreter with only indirect access to Android APIs, such as JavaScript in
    a WebView.
  - An app that runs shell commands sent by a server sits badly with this. Together with the accessibility rule (1.3),
    it points to distribution outside Play.

### 1.2 Seeing the screen

**MediaProjection** **[doc]**:

- `MediaProjectionManager.createScreenCaptureIntent()` shows the system consent dialog. Since Android 14 the dialog
  offers "a single app" or "entire screen".
- "Your app must request user consent before each media projection session. A session is a single call to
  `createVirtualDisplay()`." On Android 14+ a second use of the consent Intent, or a second `createVirtualDisplay()`,
  throws `SecurityException`.
- The app must run a foreground service of type `mediaProjection`, with permission `FOREGROUND_SERVICE_MEDIA_PROJECTION`.
  The consent comes **before** `startForeground()`.
- Android 15 forbids starting that service from `BOOT_COMPLETED`.
- **Android 15 QPR1+**: a large status-bar chip shows the projection, and a tap on it stops it. The projection
  **stops automatically when the screen locks**. The app gets `MediaProjection.Callback.onStop()`.
- Consequence: after every screen lock, or after the projection stops, someone at the phone taps consent again.

**AccessibilityService screenshots** **[doc]**:

- `takeScreenshot(displayId, …)` exists since API 30, and `takeScreenshotOfWindow` since API 34. They need
  `android:canTakeScreenshot="true"` in the service's meta-data.
- The Android reference says they "can be used for machine learning-based visual screen
  understanding".
- There is no per-session dialog, but the service must be enabled (1.3).
- They are rate-limited: `ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT`, with no number published.
- Windows with `FLAG_SECURE` fail with `ERROR_TAKE_SCREENSHOT_SECURE_WINDOW`. This is the same black-out MediaProjection
  gives.
- On Android 16, views marked `accessibilityDataSensitive` are hidden from services that are not accessibility tools.

The accessibility tree itself (`AccessibilityNodeInfo`) gives text, roles and bounds without any picture. It is often
better input for a model than pixels.

### 1.3 Touch, mouse and keyboard

**AccessibilityService** is the only no-root route **[doc]**:

- `dispatchGesture(GestureDescription, …)` (API 24, needs `canPerformGestures`): taps, swipes, multi-stroke gestures,
  "as if it were performed directly on the screen by a user".
- `performGlobalAction`: BACK, HOME, RECENTS, NOTIFICATIONS, QUICK_SETTINGS, LOCK_SCREEN, TAKE_SCREENSHOT, …
- `AccessibilityNodeInfo.performAction(ACTION_CLICK, ACTION_SET_TEXT, ACTION_SCROLL_…)`.
- Typing: since API 33 an accessibility service can act as an input method. It sets `FLAG_INPUT_METHOD_EDITOR`,
  overrides `onCreateInputMethod()` and uses `AccessibilityInputConnection.commitText()`. A real keyboard (IME) would be
  another route, but the person would have to switch to it.

The person must turn it on **[doc + report]**:

- They go to Settings › Accessibility › the app's service. The system shows a warning that the service gets **full
  control**: it can "view and control screen" and "view and perform actions".
- Android 12+ reminds the person later (reported at about 24 h) that the service is still on.
- **Restricted settings (Android 13+)**: for an app installed from an APK file, the switch is greyed out until the
  person opens App info › ⋮ › **Allow restricted settings**. Android 15 tightens this to an allowlist of installers
  ("enhanced confirmation").
- **Android 17 Advanced Protection Mode** (opt-in): non-accessibility-tool apps lose this permission, and new grants are
  blocked while the mode is on.
- **Lock screen**: an accessibility service cannot type the PIN on the secure lock screen. Remote unlock is impossible,
  and that is right for a consent design.

**Google Play policy on the Accessibility API** **[doc]**:

- Only tools whose primary purpose is helping people with disabilities may set `isAccessibilityTool`. "Automation
  tools, assistants" are named as not qualifying.
- Other apps need an in-app prominent disclosure with affirmative consent, a declaration in Play Console, and a video
  of the flow.
- "Any use of the Accessibility API that enables an app to autonomously initiate, plan, and execute actions or
  decisions is strictly prohibited". Deterministic, rule-based automation is still allowed.
- **A model choosing taps is exactly what this prohibits.** The Android app therefore cannot be on Play in this form.
- Google is building its own agent UI-automation framework (announced February 2026, early access with a few
  partners). Nothing public exists for a third-party agent yet.

**adb shell route** (1.1): `input tap x y`, `input text`, `input keyevent` work as the `shell` user, without accessibility,
but only while wireless debugging is up (until reboot).

### 1.4 What the person sees

**Shown by the OS:**

| What | Shown by the OS |
|---|---|
| MediaProjection | the consent dialog every session; the status-bar chip (15 QPR1+), which can stop it |
| Accessibility service | the "full control" warning when enabled; a later reminder (Android 12+); no permanent icon |
| Foreground service | a notification; it must exist |
| Wireless debugging | a persistent "Wireless debugging connected" notification |

**What policy requires of the app:** Play requires a prominent disclosure before accessibility use, and the
foreground-service notification is mandatory. Outside Play no policy applies, but Sleutel's own rule should be stricter
anyway:

- a persistent notification with a Stop action;
- an overlay frame or badge while the model acts.

The overlay needs `SYSTEM_ALERT_WINDOW`, which the person grants in Settings, or a `TYPE_ACCESSIBILITY_OVERLAY` window
drawn by the accessibility service itself.

### 1.5 Running in the background

- **Doze and App Standby** stop network and alarms when the phone is idle. A long-lived connection to the Sleutel server
  needs a foreground service. Android 14+ requires a declared type:
  - `specialUse` (free-form reason, reviewed by Play);
  - `remoteMessaging`, `connectedDevice` or `dataSync` (6 h per 24 h limit on Android 15);
  - or high-priority FCM pushes, which tie the app to Google services.
- Since Android 12, apps may not start foreground services from the background, with exceptions. Android 15 narrows
  the `SYSTEM_ALERT_WINDOW` exception: the overlay must be visible.
- `BOOT_COMPLETED` may not start `mediaProjection`, `dataSync`, `camera`, `microphone`, `mediaPlayback` or `phoneCall`
  services (Android 15). A Sleutel service could start at boot as `specialUse`, but screen capture after a reboot
  needs the person again anyway.
- An enabled accessibility service is bound by the system and stays alive without a foreground service. Some vendor
  builds (HyperOS, ColorOS) still kill it **[report]**.

### 1.6 Packaging, signing, distribution

- **Building**:
  - APK or AAB with Gradle and the Android SDK (from dl.google.com). Everything builds on Linux.
  - `apksigner` signs with the developer's own key (v2/v3 signature).
  - Play requires AAB. Sideloading uses an APK.
- **Sideloading**: the person allows "Install unknown apps" for the browser or file manager that opens the APK.
- **Android developer verification** **[doc]**:
  - From **30 September 2026** in Indonesia, Singapore and Thailand (Brazil also named in Google's March 2026 post),
    and **globally in 2027**, certified Android devices install only apps from developers who verified their identity
    and registered the app. This covers sideloaded apps too.
  - Exceptions and paths:
    - installs through **adb** stay possible for developers and power users;
    - a **limited distribution account** (no fee, no ID) may distribute to up to 50 devices according to Google's
      support page (the March post said 20);
    - an **advanced flow** lets a person install unverified apps after a one-time setup: developer mode, a waiting
      period of about a day, then confirmation by PIN or biometrics, for 7 days or indefinitely.
  - For a self-hosted open-source project the clean route is to register as a developer and register the app's package
    name and signing key. F-Droid builds are signed by F-Droid, so verification of those builds is F-Droid's matter.

### 1.7 Hard limits on Android

1. No command line beyond the app's sandbox. A real shell needs Termux (two switches by the person) or adb shell
   through wireless debugging (re-started after every reboot).
2. Each screen-viewing session through MediaProjection needs a tap at the phone, and it ends at screen lock. Viewing
   without that dialog needs the accessibility service.
3. Input needs the accessibility service. The person enables it in Settings, and a sideloaded APK first needs "Allow
   restricted settings". With Advanced Protection on (Android 17), it is impossible.
4. No lock-screen PIN entry. `FLAG_SECURE` screens (banking apps, DRM video) are black.
5. Not distributable on Google Play as an agent. Sideloading needs developer verification (2026/2027) or adb or the
   advanced flow.

---

## 2. Windows

### 2.1 Running commands

- A per-user app can start any process as the logged-in user, with `CreateProcess`: `cmd.exe /c`, `powershell.exe
  -NoProfile -Command`, or `pwsh` if installed. PowerShell's execution policy blocks `.ps1` *files* by default on client
  editions, but not `-Command` strings.
- **Elevation**:
  - Anything that needs admin rights triggers a UAC prompt. By default it appears on the **secure desktop**, which a
    user-session app can neither see nor click (2.3).
  - With **Administrator protection** (Windows 11; off by default on home PCs according to reports) the prompt is a
    Windows Hello check.
  - Either way, the person at the device approves each elevation. That suits the consent rule. A Sleutel client should
    never run elevated by default.

### 2.2 Seeing the screen

- **GDI** `BitBlt` from the screen DC is the simplest way to take a still image. It works from any desktop app, with no
  prompt and no indicator.
- **DXGI Desktop Duplication** (`IDXGIOutputDuplication::AcquireNextFrame`) gives frame updates with dirty and move
  rectangles for streaming. It returns `DXGI_ERROR_ACCESS_LOST` when the desktop switches, for example to UAC's secure
  desktop or the lock screen. It needs a process on the active input desktop.
- **Windows.Graphics.Capture (WGC)**:
  - The system picker (`GraphicsCapturePicker`) is the consent path. Desktop apps can also capture a monitor
    programmatically through `IGraphicsCaptureItemInterop::CreateForMonitor`.
  - A **yellow border** is drawn around what is being captured. Removing it needs `GraphicsCaptureAccess.RequestAccessAsync(Borderless)` with the
    `graphicsCaptureWithoutBorder` capability (Windows 11), and another app's border request still wins.
  - Windows 11 has a privacy page, "Screenshots and screen recording", for apps that use WGC programmatically. It
    governs packaged apps by package family name **[report]**. Whether it touches unpackaged Win32 apps is not
    documented.
- None of these capture the secure desktop (UAC, Ctrl+Alt+Del, lock screen) from a user-session process.

### 2.3 Mouse and keyboard

- **`SendInput`** **[doc]**:
  - It synthesizes keystrokes, mouse motion and clicks into the input stream of the desktop the thread is on.
  - "This function is subject to UIPI. Applications are permitted to inject input only into applications that are at an
    equal or lesser integrity level." Blocking by UIPI is **silent**: "neither GetLastError nor the return value will
    indicate the failure was caused by UIPI blocking". So a normal client cannot type into an elevated window, for
    example an admin PowerShell or Task Manager running elevated.
  - Injected events carry the `LLMHF_INJECTED` flag, which low-level hooks can see.
- **uiAccess=true**: the manifest flag that lets accessibility tools drive higher-integrity windows. It requires an
  Authenticode-signed binary installed in a secure location (Program Files), and an admin install. Not recommended:
  it widens the reach beyond what the person sees.
- **Secure desktop**: UAC consent, Ctrl+Alt+Del and the logon screen run on the Winlogon desktop. Only SYSTEM can
  switch to it. Remote-support tools reach it with a SYSTEM service that starts a helper on that desktop. For Sleutel
  this should stay **impossible by design**: the person at the device clicks UAC themselves.
- **No prompt and no indicator**: Windows has no OS-level consent for input injection or GDI/DXGI capture. The Sleutel
  client must provide all of it.

### 2.4 What the person sees

- The OS shows nothing for SendInput, GDI or DXGI, and the yellow border for WGC.
- Microsoft's taskbar privacy icons cover the microphone, camera and location, not screen capture.
- No policy requires anything of a non-Store app.

The client must therefore show its own permanent mark: a tray icon, and an always-on-top frame or banner while the
model acts. The stop must be reachable by keyboard, for example a global hotkey such as Ctrl+Alt+Pause. A hotkey
registered with `RegisterHotKey` keeps working while the model types.

### 2.5 Running in the background, at login

- A **Windows service** runs in session 0. Since Vista, session 0 is isolated: a service cannot see or send input to the
  user's desktop. Input and capture must come from a process **in the interactive session**.
- Remote-support tools use a SYSTEM service plus `WTSQueryUserToken` / `CreateProcessAsUser` to start a helper in the
  user session. That needs an admin install, and the helper still has to stay off the secure desktop.
- For Sleutel the simplest consent-friendly model is **a per-user app started at login**, through HKCU `…\Run`, the
  Startup folder, or a Task Scheduler "At log on" task. It runs only while the person is signed in, as that person. No
  admin is needed to install it.

### 2.6 Packaging and signing

- **Build from Linux**: Go with `CGO_ENABLED=0 GOOS=windows` gives a self-contained `.exe`. **[probe]**
  `probes/win/main.go` calls `user32!SendInput` through the standard `syscall` package and builds on Linux to a
  1.1 MB PE32+ file.
- **Signing**:
  - **Authenticode** (`signtool` on Windows; `osslsigncode` or `jsign` from Linux).
  - Certificate options:
    - **Azure Artifact Signing** (formerly Trusted Signing): individuals only in the USA and Canada; organizations
      also in the EU and UK.
    - An OV certificate from a CA, about USD 150–300 a year.
  - Neither gives instant SmartScreen trust. Reputation builds with downloads.
- **Unsigned or new**:
  - SmartScreen shows "Windows protected your PC" › More info › Run anyway.
  - **Smart App Control** (Windows 11, on clean installs) blocks unsigned apps the cloud does not know, with **no
    per-app exception**. The person would have to turn Smart App Control off, and it cannot easily be turned back on.
  - So signing is close to necessary for Windows 11.
- **MSIX** needs a trusted signature too (or developer mode). It adds packaging work, and its value is
  identity-based features this client does not need. A signed plain `.exe` with a per-user install is simpler.
  winget can list it later.
- **Testing**: the GitHub Actions `windows-latest` runner, an interactive desktop session, can run SendInput/GDI tests
  against a test window.

### 2.7 Hard limits on Windows

1. No input into elevated windows (UIPI), and it fails silently. UAC, Administrator-protection, Ctrl+Alt+Del and
   lock-screen prompts are out of reach. That is good: the person approves elevation themselves.
2. No control from a service in session 0. The client runs only while the person is signed in.
3. Unsigned builds meet SmartScreen, and Smart App Control blocks them outright. A certificate costs money, and
   Microsoft's cheapest route excludes individuals outside the US and Canada.
4. The OS gives no consent prompt and no indicator, so the consent layer is entirely Sleutel's.

---

## 3. macOS

### 3.1 Running commands

- An app distributed **outside the Mac App Store** with Developer ID, not sandboxed, can run `/bin/zsh -lc …` as the
  person, through `Process` / `posix_spawn`.
- **The App Store is ruled out**:
  - The App Sandbox would confine it.
  - App Review guideline 2.4.5 rejects apps that post events to other apps. A developer forum thread reports such a
    rejection for `CGEvent.post` **[report]**.
- **TCC still guards folders**:
  - A command run by the client that touches Desktop, Documents, Downloads, iCloud Drive, removable volumes, Mail and
    so on triggers a TCC prompt *attributed to the client* ("… would like to access files in your Documents folder").
  - Some places need **Full Disk Access**. Since macOS 27.3 the person can limit it to chosen folders ("Choose
    Folder").
  - Those prompts are a second, OS-level consent the person sees at the Mac.

### 3.2 Seeing the screen

- **ScreenCaptureKit** (macOS 12.3+; `SCScreenshotManager` for stills since 14, `SCStream` for video). Legacy
  `CGDisplayStream`/`CGWindowListCreateImage` paths cause extra consent alerts since Sonoma and are being retired.
- **Screen Recording permission (TCC)**:
  - The person turns the app on in System Settings › Privacy & Security › Screen & System Audio Recording, after a
    prompt.
  - `CGPreflightScreenCaptureAccess` / `CGRequestScreenCaptureAccess` check and request it. Reports say preflight only
    checks and does not add the app to the list.
- **Monthly re-confirmation (macOS 15 Sequoia and later)**: macOS asks again, with "Allow For One Month". Apps that use
  their own capture, bypassing the system picker, see "… is requesting to bypass the system private window picker and
  directly access your screen". There is no permanent grant for ordinary apps **[report, several sources]**.
- **Persistent Content Capture entitlement** (`com.apple.developer.persistent-content-capture`): "enables VNC apps to
  view and record the screen" without the recurring prompt. It is **granted by Apple on request** (a form). Whether
  Apple would grant it to an AI-control client is unknown.
- **SCContentSharingPicker** (macOS 14+): the system picker. The person picks a display or window each time, and the
  app may need no Screen Recording grant for that pick. This is the "consent per session" route, like Android's
  MediaProjection **[report, test it]**.
- A simple route for still images: running the built-in `/usr/sbin/screencapture` from the client. TCC attributes it to
  the responsible app, so the client still needs the grant **[report]**.
- **Bundles**: since macOS 26.1, plain executables reportedly do not appear in the Screen Recording list. Ship an `.app`
  bundle **[report]**.

### 3.3 Mouse and keyboard

- **`CGEventCreateMouseEvent` / `CGEventCreateKeyboardEvent` + `CGEventPost`**:
  - Posting needs user approval in Privacy & Security. Apple DTS describes two TCC services, **Accessibility** and
    **PostEvent** (`CGPreflightPostEventAccess` / `CGRequestPostEventAccess`, macOS 10.15+).
  - The first post shows the system alert.
  - Reports say preflight returns the state at process launch, so the client must be relaunched after the grant.
- **AX API** (`AXUIElement…`): reading and pressing UI elements of other apps. It needs Accessibility (the same pane).
- **macOS 27.3 (Apple's developer note of 16 November 2026)** **[doc + report]**:
  - "Device Control and Data Access" splits into **System & App Protection Override** and **Accessibility**.
  - The person grants by picking the app from a list, and can **limit it to chosen apps** ("Choose Apps").
  - They can set **"Ask First"** (ask every time).
  - There is a **transparency indicator** when an app controls another app: a Live Activity in the menu bar (Dynamic
    Island on new MacBook Pros). Reports say it cannot be hidden, and switching it off per app needs an admin password.
  - Apple's support page: such an app "can fully control your Mac and apps".
  - Earlier grants stay. New installs see the new, longer flow (reported as about nine clicks, with scary wording).
  - **This is the most relevant consent change of the year for this project.** "Choose Apps" and "Ask First" are
    OS-level versions of exactly the terms the owner asks for.
- **Secure Event Input** (password fields): blocks other apps from *reading* keystrokes. Whether posted events are
  accepted into a secure field was not verified.

### 3.4 What the person sees

**The OS shows:**

- a TCC prompt for each permission;
- the purple screen-recording dot in Control Center (macOS 15.1+), naming the app;
- the monthly Screen Recording re-prompt;
- on 27.3+, the System & App Protection Override Live Activity while the app controls other apps;
- "Background Items Added" when a login item or launch agent is registered (13+);
- TCC folder prompts for commands.

Outside the App Store, Apple's policy asks only notarization of the app. The rest is Sleutel's own UI, as on the other
platforms.

### 3.5 Background and login

- **`SMAppService`** (macOS 13+) registers a login item or a LaunchAgent inside the app bundle. The person sees a
  notification and can switch it off in System Settings › General › Login Items.
- A LaunchAgent runs in the person's GUI session and can capture and post events (after the grants).
- A LaunchDaemon (root, no GUI session) cannot, and should not be used.
- The login window and FileVault unlock are out of reach for a user agent. That is right.

### 3.6 Packaging and signing

- **Build from Linux**:
  - Go `CGO_ENABLED=0 GOOS=darwin` works when the macOS frameworks are called through **purego**, which needs no cgo.
  - **[probe]** `probes/mac/main.go` loads CoreGraphics at run time and binds `CGPreflightPostEventAccess` and
    `CGPreflightScreenCaptureAccess`. It builds on Linux to a 1.8 MB arm64 Mach-O, and Go's linker gave it an ad-hoc
    signature (`LC_CODE_SIGNATURE` present).
  - Apple silicon refuses unsigned arm64 code, so this ad-hoc signature is what lets a local build run at all.
- **Developer ID + hardened runtime + notarization**:
  - It needs the Apple Developer Program (USD 99 a year).
  - `codesign` and `notarytool` run on macOS. `rcodesign` (the apple-codesign crate) signs, notarizes and staples from
    Linux with an App Store Connect API key.
- **Unsigned or ad-hoc downloads**:
  - A browser sets the quarantine flag. Gatekeeper blocks the first launch.
  - Since **Sequoia the Control-click › Open bypass is gone**. The person must go to System Settings › Privacy &
    Security › **Open Anyway** and confirm.
- **TCC grants follow the code signature**:
  - With an ad-hoc signature the identity is the code hash. **Every update looks like a new app**, and the person must
    grant Accessibility and Screen Recording again. A developer forum thread reports exactly this and solved it by
    switching to a stable signing identity.
  - A Developer ID signature keeps the grants across updates. In practice, **a Developer ID is required** for a usable
    Mac client.
- **The `.app` bundle** (Info.plist, bundle id) can be laid out on Linux. Building a DMG, and running real tests, is
  easier on a **GitHub Actions macOS runner**. The runner also matters for testing: TCC grants cannot be scripted on a
  stock runner without MDM (PPPC profile). Input and capture tests on CI need a pre-approved runner image or stay manual.

### 3.7 Hard limits on macOS

1. The person must grant Screen Recording and Accessibility (on 27.3+ "System & App Protection Override", possibly per
   app) in System Settings. No API can grant them.
2. Screen Recording is re-confirmed monthly, unless Apple grants the Persistent Content Capture entitlement.
3. The indicators cannot be hidden: the purple dot, and the control Live Activity on 27.3.
4. There is no App Store route. A Developer ID (paid) is needed, or Gatekeeper's "Open Anyway" plus re-granting after
   every update.
5. The login window, FileVault and other users' sessions are out of reach.

---

## 4. Linux on X11

- **Commands**: `os/exec` with `$SHELL -lc`. Nothing special.
- **Screen**: `XGetImage`, or `XShmGetImage` with the MIT-SHM extension for speed, on the root window.
- **Input**: the **XTest** extension (`XTestFakeMotionEvent`, `XTestFakeButtonEvent`, `XTestFakeKeyEvent`). xdotool and
  robotgo's default backend use it.
- **Consent**:
  - **None.** Any client with access to the display (`DISPLAY` + Xauthority) can read the whole screen and type into
    any window.
  - There is no indicator. KDE Plasma on X11 may show nothing at all.
  - The client is the only consent layer.
- **Background**: a systemd `--user` unit, or an XDG autostart `.desktop` file, started with the graphical session.
- **Future**:
  - GNOME 50 (March 2026) **removed the X11 session**.
  - KDE Plasma 6.8 is Wayland-only (announced for late 2026 or early 2027).
  - X11 remains on Xfce, MATE, Cinnamon, older LTS distributions and in Xvfb.
  - X11 is the easiest target to build and **test here** (Xvfb + xvfb-run are installed), but not the future of the
    Linux desktop.

## 5. Linux on Wayland

- **The rule**: Wayland gives ordinary clients **no global screen reading and no input into other clients**. Desktop
  environments expose these only through **xdg-desktop-portal**, with a system dialog, or through private or
  compositor-specific protocols.
- **ScreenCast portal** **[doc]**:
  - `CreateSession` → `SelectSources` (monitor, window or virtual; cursor mode) → `Start`. `Start` shows the dialog and
    returns PipeWire streams. The app reads the frames through `OpenPipeWireRemote` with libpipewire.
  - Persistence (version 4+): `persist_mode` 2 = "until explicitly revoked". A single-use `restore_token` is returned
    on each Start.
- **RemoteDesktop portal** **[doc]**:
  - Version 2: `SelectDevices` (keyboard, pointer, touchscreen) and an optional ScreenCast source → `Start` (dialog).
  - Input then comes either:
    - through D-Bus methods: `NotifyPointerMotion`, `NotifyPointerMotionAbsolute` (needs a stream id from the same
      session), `NotifyPointerButton`, `NotifyKeyboardKeycode`/`Keysym`;
    - or through **`ConnectToEIS`**, a libei file descriptor ("recommended"). After it, only EIS may be used.
  - Persistence via `persist_mode`/`restore_token` (v2). Clipboard via the Clipboard portal.
  - Note for a cgo-free client: the D-Bus Notify methods need **no libei and no PipeWire**. A stream id is enough for
    absolute pointer positions, and the session can deliver it without reading the stream. Proven only on paper; probe
    it on GNOME and KDE.
- **Screenshot portal**: `Screenshot(interactive=false)` returns a file URI. GNOME stores a permission after one "Allow"
  **[not verified here]**. It gives still images over plain D-Bus, again with no PipeWire.
- **Per desktop**:
  - **GNOME (Mutter)**: ScreenCast and RemoteDesktop with EIS (merged in xdg-desktop-portal-gnome and Mutter).
    Persistent sessions work. It shows a "Screen is Being Shared" item in the top bar, which can stop the session.
    Mutter also has private D-Bus APIs (`org.gnome.Mutter.RemoteDesktop/ScreenCast`), used by gnome-remote-desktop and
    by xcap. They are not meant for third parties.
  - **KDE Plasma (KWin)**:
    - ScreenCast and RemoteDesktop through xdg-desktop-portal-kde.
    - Persistence across reboots was fixed. A request for a permanent permission was resolved.
    - Plasma 6.3+ can **pre-authorize** apps (`kde-authorized` table in the permission store).
    - Libei/ConnectToEIS support in the KDE portal was still open in the trackers seen.
    - It shows a tray indicator while a session runs.
  - **wlroots (Sway, Hyprland, Wayfire)**:
    - xdg-desktop-portal-wlr offers ScreenCast and Screenshot, **not RemoteDesktop**. A pull request exists, merge
      status unknown.
    - Input only through the wlroots protocols `zwlr_virtual_pointer_v1` / `zwp_virtual_keyboard_v1` (wtype, wayvnc,
      robotgo's wayland tag).
    - Those protocols **show no consent dialog at all**, so the client is again the only lock.
- **uinput (kernel)**:
  - `/dev/uinput` (root:root 0660 by default) lets a process create a virtual keyboard and mouse that every compositor,
    and even the console, accepts. ydotool and dotool use it.
  - It needs root, or a udev rule that gives a group write access.
  - It bypasses the compositor's consent, has no idea of screen coordinates (relative motion), and any process in that
    group can then type. Not consent-friendly: use it only if the person sets it up on purpose.
- **Locked or headless sessions**: the portals need an active, unlocked graphical session. A locked screen cannot be
  controlled. That is right.

### 5.1 Hard limits on Linux

1. On Wayland, control and capture need a portal dialog the person answers at the device, at least once. After that a
   restore token keeps the session. Without GNOME or KDE (wlroots), there is no portal for input.
2. On X11 the OS gives no consent at all.
3. Video streaming on Wayland needs libpipewire (C). Stills (Screenshot portal) and input (D-Bus Notify methods) do not.
4. uinput needs root or a udev rule the person installs, and it is not compatible with "consent at the device".

### 5.2 Linux packaging

- The simplest package is a **static Go binary** (`CGO_ENABLED=0`): it runs on any glibc or musl distribution.
- Pack it as a `.tar.gz`, with `.deb`/`.rpm` made by a tool such as nfpm, and a systemd `--user` unit or an XDG
  autostart file.
- AppImage adds little for a single static binary, and needs FUSE.
- Flatpak would put the client in a sandbox. The portals are made for that, but commands would run inside the sandbox
  (`flatpak-spawn --host` needs a special permission). Not a good fit for "run commands as the person".
- No signing system applies. A checksum plus a signature (minisign/GPG) published with the release is the norm.

---

## 6. (Shared) What none of the OSes give

- No OS lets the person set *terms*: which apps, which hours, which commands, read-only or not. Only macOS 27.3 comes
  close, with "Choose Apps" and "Ask First".
- On Windows and X11 the OS asks nothing. On Android, macOS and Wayland it asks once, or once per session.
- **So the consent rule of the request must live in the Sleutel client**:
  - terms stored on the device and changed only at the device;
  - an approval prompt shown at the device;
  - a visible mark while in control;
  - a stop the person can always reach.
- The server and the PWA may *ask*. They cannot *grant*.

---

## 7. Open-source tools: how they solve it (approach only, no code taken)

- **RustDesk** (Rust; [Android notes](https://rustdesk.com/docs/en/manual/control-mobile),
  [blog](https://rustdesk.com/blog/rustdesk-remote-control-android-ios)):
  - **Desktop**: a capture layer per OS (DXGI or GDI on Windows; CoreGraphics or ScreenCaptureKit on macOS; X11 or the
    Wayland portal with PipeWire on Linux) and an input layer per OS.
  - **On Windows**: a SYSTEM service plus a helper in the user session, so it can also reach UAC and the logon screen.
    Sleutel should deliberately *not* copy this part.
  - **On Android**: a MediaProjection foreground service ("Start Service" → consent dialog) and an AccessibilityService
    ("RustDesk Input") for gestures. Both permissions are asked again at every start. A sideloaded install hits
    "restricted settings". It cannot unlock the lock screen.
- **scrcpy** ([develop.md](https://github.com/Genymobile/scrcpy/blob/master/doc/develop.md)):
  - It controls an Android device from a computer **over adb**: it pushes a small server to `/data/local/tmp` and runs
    it with `app_process` as the `shell` user. "Capturing the screen requires some privileges, which are granted to
    `shell`."
  - It encodes the display surface with MediaCodec and injects input through the hidden
    `InputManager.injectInputEvent()`. The clipboard works both ways.
  - No app install and no accessibility, but USB or wireless debugging is needed.
  - The idea for Sleutel: an "adb mode" for people who enable debugging; impractical as the main route.
- **xdotool**: X11 through XTest (and EWMH for windows). No Wayland. The usual tool in AI computer-use reference
  setups, on Xvfb.
- **ydotool / dotool**: uinput (5.1 item 4). They work on any compositor. Root or a udev rule is needed.
- **wtype, wayvnc**: the wlroots virtual-keyboard, virtual-pointer and screencopy protocols.
- **KDE Connect / Deskflow / Input Leap**:
  - On Wayland they use the RemoteDesktop portal (and libei/InputCapture).
  - KDE Connect's Android remote input uses an accessibility service.
  - Their bug trackers show the gaps: no portal on wlroots, and KDE dialogs without "remember".
- **nut.js** ([install](https://nutjs.dev/docs/installation)): Node plus a native addon (libnut, a fork of robotjs).
  **Prebuilt packages need a paid subscription** to a private registry (about USD 20 a month). The source is still
  open, but you build the native parts yourself. Linux support is X11 only. macOS needs the Accessibility and Screen
  Recording grants.
- **robotgo** ([README](https://github.com/go-vgo/robotgo)):
  - Go. The default build uses cgo (GCC and libXtst on Linux; MinGW on Windows; Xcode CLT on macOS).
  - The current README (Go 1.26+) also documents **pure-Go backends behind build tags**: `win`, `mac`, `x11`,
    `wayland` (wlroots protocols only) and `libei` (for GNOME and KDE), cross-compiled with `CGO_ENABLED=0`.
  - That is new and should be verified before relying on it. It is still a useful map of which API fits where.
- **enigo** ([README](https://github.com/enigo-rs/enigo)): Rust input. Windows, macOS and X11 by default. **Wayland and
  libei backends are "Experimental" behind feature flags.** It needs libxkbcommon on Linux.
- **xcap** ([docs.rs](https://docs.rs/xcap)):
  - Rust capture. Wayland is "not fully supported".
  - On GNOME it uses Mutter's private ScreenCast D-Bus API, with no picker. On KDE 6 it uses KWin's own protocol. Other
    desktops fall back to the portal (picker).
  - It needs PipeWire, D-Bus, xcb and Wayland development libraries.
  - Lesson: using the private compositor APIs *skips* the consent dialog. Sleutel should use the portal on purpose.
- **gnome-remote-desktop**: Mutter's private RemoteDesktop and ScreenCast APIs. Only for the desktop's own service.

## 8. One desktop code base: options and their costs

| Option | Input | Screen | Wayland | cgo or C toolchain | Size | Builds from Linux | Signing / packaging cost |
|---|---|---|---|---|---|---|---|
| **Go, CGO_ENABLED=0, own thin platform layer** | Win: `SendInput` via syscall; mac: `CGEventPost` via purego; X11: XTest over the X protocol (pure-Go X11 client); Wayland: RemoteDesktop portal over pure-Go D-Bus | Win: GDI BitBlt (stills) or DXGI via COM; mac: `screencapture` or ScreenCaptureKit via purego's objc runtime (hardest part); X11: XGetImage; Wayland: Screenshot portal (stills) | GNOME and KDE via portal; wlroots: virtual-pointer protocol (no dialog) | none | probes 1.1–1.8 MB; a real client maybe 5–10 MB, static | **yes, all three** (probes) | Windows Authenticode via jsign/osslsigncode; macOS rcodesign or a macOS runner; Linux none |
| Go + robotgo (cgo build) | ready-made | ready-made (bitmap) | wlroots only (or the newer pure-Go tags) | GCC, libXtst, MinGW, Xcode CLT; cross-compiling cgo is painful | 5–15 MB | Linux only, realistically | as above, plus CI per OS |
| Rust + enigo + xcap/scrap + ashpd (portal crate) | ready-made (Wayland experimental) | ready-made; xcap needs PipeWire libs | via portal (ashpd is pure Rust over zbus) | Rust only; Linux needs libxkbcommon and PipeWire dev | 3–10 MB | Windows (gnu target) yes; macOS needs an Apple SDK, so use a macOS runner | the same signing work |
| Tauri 2 (Rust + system webview) | as Rust | as Rust; UI in HTML | as Rust | Rust; WebKitGTK on Linux (not static) | 3–10 MB plus the system webview | Windows NSIS cross-build "experimental, last resort"; MSI and macOS only on their own OS | signing required on most platforms; good if a real settings window is wanted |
| Electron | needs a native addon (nut.js/libnut) | `desktopCapturer` (OS pickers on macOS and Wayland) | capture via portal; input via addon (X11 only) | C++ toolchain per OS for the addon; Node ABI rebuilds | 80–150 MB | partly | heavy; auto-update infrastructure |
| Node + nut.js as a script | nut.js | nut.js | X11 only | prebuilds are paid; otherwise build libnut | Node runtime 40–90 MB (single executable) | no | as Electron |

Costs that are the same everywhere:

- signing money: Apple USD 99 a year, a Windows certificate USD 150–300 a year (Azure Artifact Signing is cheaper but
  only for organizations or for individuals in the US/CA);
- macOS TCC testing that cannot be fully automated;
- a small native dialog per OS for the device-side approval prompt:
  - Windows `MessageBoxW` or a tiny window via syscalls;
  - macOS `NSAlert` via purego's objc runtime, or `osascript … display dialog` as a first step;
  - Linux zenity/kdialog, or a GTK-free fallback in the terminal.

---

## 9. Comparison table

Legend: **OS asks** = an OS-level consent the person gives at the device; **person's action** = a step only the
person can do in the OS settings.

| | Commands | Screen: API / OS asks | Input: API / OS asks | OS indicator | Background / login | Package and signing | Person's one-time actions |
|---|---|---|---|---|---|---|---|
| **Android 14–17** | app sandbox only; real shell via Termux RUN_COMMAND or adb shell (wireless debugging) | MediaProjection: dialog **every session**, ends at lock; or AccessibilityService.takeScreenshot (API 30+) | AccessibilityService gestures, global actions, IME commitText; or `input` via adb shell | status-bar chip (15 QPR1+), FGS notification, accessibility reminder | foreground service with a type; Doze; no MediaProjection from boot | APK signed with own key; sideload; **developer verification from 2026/2027**; not on Play | install unknown apps; Allow restricted settings; enable the service ("full control"); Termux switches; tap screen consent each session |
| **Windows 10/11** | cmd, PowerShell as the person; elevation = UAC prompt at the device | GDI/DXGI: **no prompt**; WGC: picker or yellow border | SendInput: **no prompt**; UIPI blocks elevated windows silently; no secure desktop | none (WGC border only) | per-user app at logon; no input from a service | exe built from Linux; Authenticode needed against SmartScreen and Smart App Control | none from the OS (SmartScreen "Run anyway" if unsigned) |
| **macOS 14–27** | zsh as the person; TCC folder prompts attributed to the client | ScreenCaptureKit: **Screen Recording grant, re-confirmed monthly**; or picker per session | CGEventPost / AX: **Accessibility** (27.3+: System & App Protection Override, "Choose Apps", "Ask First") | purple dot (15.1+); 27.3 control Live Activity | SMAppService login item / LaunchAgent (notification) | Developer ID + notarization (rcodesign from Linux, or a macOS runner); no App Store | grant Screen Recording and Accessibility in System Settings; Open Anyway if not notarized; monthly re-confirm |
| **Linux X11** | shell as the person | XGetImage/XShm: **no prompt** | XTest: **no prompt** | none | systemd --user / autostart | static binary, tar/deb/rpm; no OS signing | none |
| **Wayland GNOME** | shell | ScreenCast portal + PipeWire, or Screenshot portal: dialog, restore token | RemoteDesktop portal (D-Bus Notify or EIS): dialog, restore token | "Screen is Being Shared" in the top bar | systemd --user; needs an unlocked session | as X11 | answer the portal dialog once ("remember") |
| **Wayland KDE** | shell | ScreenCast portal: dialog, restore token, pre-authorize (6.3+) | RemoteDesktop portal (EIS support open) | tray icon | as GNOME | as X11 | answer the dialog once, or pre-authorize |
| **Wayland wlroots** | shell | ScreenCast/Screenshot portal (wlr) | **no portal**; virtual-pointer/keyboard protocols with **no prompt**; or uinput (root/udev) | none | as GNOME | as X11 | for uinput: install a udev rule |

---

## 10. Recommendation, with reasons

### 10.1 Desktop: one Go code base, cgo-free, Linux first

Use **Go with `CGO_ENABLED=0`**, a thin platform layer per OS, and no third-party input or capture library at first.
Keep robotgo's pure-Go tags and enigo/xcap as references for which call fits where.

**Reasons:**

1. **All three desktop builds come from this Linux container.** It was shown by two probes: a Windows SendInput call
   through `syscall`, and a macOS CoreGraphics call through purego, built to 1.1 and 1.8 MB with an ad-hoc signature on
   the Mach-O. There is no C toolchain, no osxcross and no Apple SDK. The runner and the API are already Node, but a
   single static binary is easier to install and update than a Node runtime, and Go keeps the client small and
   auditable.
2. **The client mostly needs stills, not video.** The model works from screenshots and short command output, and the
   existing `run_command` tool returns text. Stills avoid the hard parts:
   - GDI BitBlt on Windows instead of DXGI/WGC;
   - `screencapture` or ScreenCaptureKit stills on macOS;
   - XGetImage on X11;
   - the Screenshot portal on Wayland instead of PipeWire.

   Video can come later, behind cgo or a helper, if it is ever needed.
3. **Input is a few calls per OS:**
   - `SendInput`;
   - `CGEventPost`;
   - XTest over the X protocol;
   - RemoteDesktop `Notify*` over D-Bus on GNOME and KDE.

   wlroots gets the virtual-pointer protocol, with the client's own prompt, as a later, clearly marked extra. uinput
   comes only when the person installs the udev rule on purpose.
4. **Order of work, by what can be tested where:**
   1. Linux X11 under **Xvfb here**: commands, screenshot and XTest, end to end with the API.
   2. Windows on the GitHub Actions `windows-latest` runner (interactive session: SendInput into a test window).
   3. macOS on a macOS runner (build, sign, notarize). The TCC parts are tested by hand on a real Mac.
   4. The Wayland portal on a GNOME and a KDE machine or VM.
   5. Android.
5. **Signing**:
   - The Windows `.exe` is signed from Linux with jsign/osslsigncode, or on the Windows runner.
   - The macOS build is signed with Developer ID and notarized with rcodesign or `notarytool` on the macOS runner.
     Without a Developer ID, every macOS update loses the person's grants.
   - Budget the Apple program and a Windows certificate. Check Azure Artifact Signing eligibility for the owner's
     country and type of entity before buying a CA certificate.

### 10.2 Android: a separate Kotlin app, sideloaded, accessibility-based, honest about limits

- Build it with Gradle on Linux (SDK from dl.google.com) and sign it with the project's own key. Distribute the APK
  from the Sleutel server or GitHub releases, plus F-Droid later if wanted.
- **Not on Google Play**. Play forbids accessibility use that "autonomously initiate[s], plan[s], and execute[s]
  actions", and a server-driven shell sits badly with its executable-code rules.
- **Register as an Android developer** (or use a limited-distribution account) before the 2027 global verification
  deadline. Otherwise people need adb install or the advanced flow.
- **Screen and input**:
  - An AccessibilityService for the accessibility tree, `takeScreenshot` (no per-session dialog, API 30+), gestures,
    global actions and text.
  - MediaProjection only as the alternative for people who do not want to enable accessibility. That route means a tap
    on the phone each session.
- **Commands**: offer them only through **Termux RUN_COMMAND**, which the person installs and unlocks. Present it as
  "Commands on this phone need the Termux app". An adb/Shizuku mode is optional, for people who enable wireless
  debugging; it ends at every reboot.
- **Being visible**:
  - a foreground service with a persistent notification that has a Stop action;
  - an accessibility overlay frame while the model acts;
  - an in-app disclosure screen before the person enables the service (as Play would demand; here because it is
    honest).

### 10.3 What every client should share (fits the multi-computer page)

- A device appears as **one more computer** in + › Computer, with per-computer approval questions.
- **The reach question applies with full force**: a person's own device reaches more than any sandbox. Output that
  comes from a sandbox and moves to a device should ask first. (This is the mc-page reach rule, a device being the
  "widest reach" computer.)
- **The connection is outbound only** from the device to sleutel_api (WebSocket over TLS), so no ports open on the
  device. Pairing works like this:
  - a one-time code is shown in the PWA and typed or confirmed **at the device**;
  - the device keeps a key pair;
  - the server keeps only the public key.
- **The terms live on the device**:
  - what is allowed: commands yes or no; screen yes or no; input yes or no;
  - which approval mode: ask every time, ask once per reply, or allowed for N minutes;
  - optional app or folder lists.

  The server can never widen them, and they must **not** be a synced setting. In sync-rules terms, they are
  device-local, not a merged field. At most the PWA shows a read-only copy that the device reports.
- **The approval prompt is shown at the device** (native dialog). The PWA's approval question comes on top of it; it
  does not replace it.
- **A permanent mark and a stop**:
  - a tray or menu-bar icon (Android: a notification);
  - a frame while acting;
  - a global stop hotkey;
  - the stop works even when the server is unreachable.
- **A local log on the device** of every command, screenshot and input batch, readable by the person there.

## 11. Hard limits: the short list

1. **Android**:
   - there is no shell without Termux or adb;
   - screen viewing needs a tap per session (MediaProjection) or the accessibility service;
   - input needs the accessibility service, which the person enables by hand ("Allow restricted settings" first for
     sideloaded apps), and which Android 17 Advanced Protection takes away;
   - no lock-screen input; secure screens are black;
   - not on Google Play; developer verification for sideloading from 2026/2027.
2. **Windows**:
   - no input into elevated windows (UIPI, silent);
   - UAC, Administrator protection, Ctrl+Alt+Del and the lock screen are out of reach without a SYSTEM service, which
     we should not build;
   - nothing works while nobody is signed in;
   - unsigned builds are blocked by Smart App Control and warned by SmartScreen;
   - the OS gives no consent prompt and no indicator, so the consent layer is all ours.
3. **macOS**:
   - the person must grant Screen Recording and Accessibility (27.3+: System & App Protection Override, maybe per app)
     in System Settings;
   - Screen Recording comes back monthly (unless Apple grants the VNC entitlement);
   - the indicators cannot be hidden;
   - no App Store; a paid Developer ID is needed, or every update loses the grants and needs "Open Anyway".
4. **Linux Wayland**:
   - a portal dialog at the device, at least once;
   - no input portal on wlroots;
   - video needs libpipewire;
   - nothing works on a locked session.
5. **Linux X11**: no OS consent at all, and the platform is being retired by GNOME and KDE.
6. **Everywhere**: the OS cannot express the person's *terms* (macOS 27.3's "Choose Apps" and "Ask First" come
   closest). The client must hold and enforce them at the device.

## 12. Probes made here

Both probes are cross-compiled only and never run. They are under
`/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/ux/build/device-control/probes/`:

- `win/main.go` → `probe-win.exe`:
  - built with `CGO_ENABLED=0 GOOS=windows GOARCH=amd64`, Go 1.24.7, stdlib `syscall` only;
  - result: a PE32+ x86-64 file of 1,093,632 bytes.
- `mac/main.go` → `probe-mac`:
  - built with `CGO_ENABLED=0 GOOS=darwin GOARCH=arm64`, purego v0.11.3 (the build fetched the Go 1.25.0 toolchain
    that purego's go.mod asks for);
  - result: a Mach-O arm64 file of 1,842,930 bytes with an ad-hoc `LC_CODE_SIGNATURE`, checked with a short Mach-O
    reader.

## 13. Sources

**Android**

- Media projection: https://developer.android.com/media/grow/media-projection
- Foreground service types: https://developer.android.com/develop/background-work/services/fgs/service-types
- Android 15 behavior changes (boot, overlay): https://developer.android.com/about/versions/15/behavior-changes-15
- AccessibilityService reference (dispatchGesture API 24, takeScreenshot API 30, takeScreenshotOfWindow API 34):
  https://developer.android.com/reference/android/accessibilityservice/AccessibilityService
- Accessibility InputMethod (API 33): https://developer.android.com/reference/android/accessibilityservice/InputMethod
- Play policy, Accessibility API: https://support.google.com/googleplay/android-developer/answer/10964491
- Play policy, Device and Network Abuse: https://support.google.com/googleplay/android-developer/answer/9888379
- Restricted settings (help): https://support.google.com/android/answer/12623953
- Android 17 Advanced Protection blocks non-accessibility apps:
  https://thehackernews.com/2026/03/android-17-blocks-non-accessibility.html
- Android developer verification: https://support.google.com/android-developer-console/answer/16561738 and
  https://android-developers.googleblog.com/2026/03/android-developer-verification.html
- Agent APIs (AppFunctions, UI automation, February 2026):
  https://android-developers.googleblog.com/2026/02/the-intelligent-os-making-ai-agents.html
- Termux RUN_COMMAND: https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent
- Termux and Android 10: https://github.com/termux/termux-packages/wiki/Termux-and-Android-10
- adb: https://developer.android.com/tools/adb
- scrcpy design: https://github.com/Genymobile/scrcpy/blob/master/doc/develop.md
- RustDesk on Android: https://rustdesk.com/docs/en/manual/control-mobile

**Windows**

- SendInput (UIPI): https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput
- Desktop Duplication: https://learn.microsoft.com/en-us/windows/win32/direct3ddxgi/desktop-dup-api
- Screen capture (WGC, yellow border): https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture
- IsBorderRequired: https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession.isborderrequired
- Interactive services and session 0: https://msdn.microsoft.com/en-us/library/ms683502 and
  https://learn.microsoft.com/en-us/archive/blogs/winsdk/launching-an-interactive-process-from-windows-service-in-windows-vista-and-later
- UIAccess in secure locations: https://technet.microsoft.com/en-us/library/jj852244.aspx
- How UAC works: https://learn.microsoft.com/windows/security/identity-protection/user-account-control/how-user-account-control-works
- Administrator protection: https://learn.microsoft.com/en-us/windows/security/application-security/application-control/administrator-protection
- Code-signing options and Artifact Signing eligibility: https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options
- Smart App Control: https://learn.microsoft.com/en-ie/windows/apps/develop/smart-app-control/overview and
  https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003

**macOS**

- Apple developer news, macOS 27.3 permissions (16 November 2026): https://developer.apple.com/news?id=oqng0zjk
- Apple support, Full Disk Access and System & App Protection Override: https://support.apple.com/en-au/149699
- 27.3 control Live Activity (report): https://daringfireball.net/2026/12/macos_27-3_live_activity_protection_override
- 27.3 warnings for AI apps (report): https://macrumors.com/2026/11/16/macos-27-3-full-desk-access
- Sequoia runtime protection (Gatekeeper Control-click removed): https://developer.apple.com/news/?id=saqachfa
- Safely open apps (Open Anyway): https://support.apple.com/en-euro/102445
- Monthly screen-recording prompt (report): https://www.macrumors.com/2024/08/15/macos-sequoia-screen-recording-app-permissions/
- Persistent Content Capture entitlement:
  https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.persistent-content-capture
  and the forum thread https://developer.apple.com/forums/thread/761641
- CGPreflight/RequestPostEventAccess (Apple DTS answers): https://developer.apple.com/forums/thread/720840
- Plain executables not in the Screen Recording list (26.1, report): https://developer.apple.com/forums/thread/807898
- Grants lost after every build, fixed by a stable identity (report): https://developer.apple.com/forums/thread/819406
- Purple screen-recording indicator (15.1, report): https://developer.apple.com/forums/thread/769968
- ScreenCaptureKit: https://developer.apple.com/documentation/screencapturekit
- SCContentSharingPicker: https://developer.apple.com/documentation/screencapturekit/sccontentsharingpicker
- SMAppService: https://developer.apple.com/documentation/servicemanagement/smappservice
- apple-codesign / rcodesign (signing and notarizing from Linux): https://docs.rs/crate/apple-codesign/latest
- Apple silicon requires signed code: https://developer.apple.com/forums/thread/698167

**Linux**

- RemoteDesktop portal: https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html
- ScreenCast portal: https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html
- Screenshot portal: https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Screenshot.html
- libei portal tracking: https://gitlab.freedesktop.org/libinput/libei/-/issues/1
- KDE portal pre-authorization: https://develop.kde.org/docs/administration/portal-permissions/
- KDE persistence fix: https://bugs.kde.org/show_bug.cgi?id=480235
- wlroots compositors lack the RemoteDesktop portal (KDE bug discussion): https://bugs.kde.org/show_bug.cgi?id=448604
- GNOME status-area design (screen sharing item): https://wiki.gnome.org/Design/OS/SystemStatus
- uinput permissions (snap interface doc): https://snapcraft.io/docs/the-uinput-interface
- GNOME 50 removes the X11 session: https://linuxiac.com/gnome-50-ends-the-x11-era-after-decades/
- KDE Plasma Wayland-only: https://blogs.kde.org/2025/11/26/going-all-in-on-a-wayland-future/
- X Test extension: https://www.x.org/releases/current/doc/libXtst/xtestlib.html

**Libraries and tools**

- purego: https://github.com/ebitengine/purego
- robotgo: https://github.com/go-vgo/robotgo
- enigo: https://github.com/enigo-rs/enigo
- xcap: https://docs.rs/xcap
- nut.js installation and pricing: https://nutjs.dev/docs/installation and https://nutjs.dev/pricing/core
- Tauri distribution: https://v2.tauri.app/distribute/ and https://v2.tauri.app/distribute/windows-installer/

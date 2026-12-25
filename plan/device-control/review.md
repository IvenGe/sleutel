# Review of the device-control design (adversarial)

Reviewed: `DESIGN.md` (all 1891 lines), `research-fit.md`, `research-platforms.md`, the probes. I checked the seams the
design names against the code on `pkg-mc-page` (686da91) and `pkg-sync-page` (1a058cd), read only:
`web/app/core/computers.js`, `web/app/sandbox/tool.js`, `sandbox/hint.js`, `sandbox/risk.js`, `sandbox/envs.js`,
`sandbox/terminal.js`, `chat/send.js`, `chat/formats/{anthropic,responses}.js`, `ui/steps.js`, `core/sync-rules.js`,
`api/lib/app.js`, `api/lib/tasks.js`, `update.sh`, and the page policy in `index.html`. The Claude computer toolset
claims were checked against the claude-api skill and the live computer-use doc. Nothing was run. No worktree was
touched.

## Verdict

The design is sound in its main choices, and they should stay:
- the device holds the terms, and the page can only add a question;
- the connection is outbound long-poll, with no nginx change;
- a device is one more computer on the multi-computer seams;
- connectors are off in a reply that offers a device;
- the OS's own consent is respected;
- the Claude toolset is used, and its details are right for the models that take it.

It is **not ready to build as written**. Six problems break the core promise: nothing runs, is seen or is typed on a
device without consent given on the person's terms there. The worst is that **the model can give itself more from the
device it controls**:
- it can click the client's own questions and Terms page;
- it can run `sleutel-client terms`;
- it can edit the terms file;
- it can leave a background auto-clicker running.

The server and the page cannot raise a grant, but the model on the device can. Fold the six musts into the design
before P3 and P4. P1 can start once M4 (the prefix rule) is fixed in `vectors/decide.json`.

Counts: 6 must, 14 should, a group of nits.

---

## Lens 1: permission and safety

### M1 (must). The model can raise its own grants from the device it controls
- **What.** Several paths need no server and no page:
  1. **Synthetic input on the client's own consent windows.** With "Use the mouse and keyboard" allowed (a chat
     grant, a standing grant, or an approved batch), the model can click the client's own consent windows:
     - the Terms window (the localhost page in the default browser);
     - the tray menu (Resume);
     - on Android, the app's Terms screen and the notification shade's **Allow**. `Notifications` is even one of the
       offered keys.

     The design waits other jobs while a question is open. It does not block input into the client's own windows.
  2. **The localhost token leaks.** The Terms page's token sits in the URL opened in the default browser. That URL is
     kept in browser history (and synced by Chrome or Firefox sync). Typing `localhost` in the address bar and taking
     the autocomplete opens a working Terms page.
  3. **A command can change the terms.**
     - `sleutel-client terms` (P4 uses it to set terms in tests) is a terms-changing interface that any command
       Sleutel runs can call.
     - The terms file on Linux and Windows is ordinary user data, which any command can rewrite.
     - After `pkill sleutel-client`, autostart brings the client back with the new terms.
  4. **A background process outlives the job.** One allowed command can leave a process behind that presses Alt+A
     (Allow) or Enter on every later question, or that drives the localhost page.
  5. **A command can keep access past the grant.** A command under a 15-minute chat grant can install persistence
     (cron, autostart, `authorized_keys`).
- **Why.** "These terms live only on this computer. Sleutel's server and its pages cannot change them" is true. "The
  device decides" is not: the model, acting through the device, decides. This is exactly the prompt-injection path the
  design calls the biggest threat.
- **Fix.**
  - **Own windows are always blocked.** Treat every client surface as a blanked app that input never reaches:
    - the question windows, the Terms window, the tray menu, the frame;
    - on Android, the app's own package and the notification shade while a question is up.

    Refuse a click whose point is in one, and typing while one has focus.
  - **Injected input is dropped while a consent surface is up.** This also covers other processes and commands:
    - Windows: a `WH_MOUSE_LL`/`WH_KEYBOARD_LL` hook returns 1 for `LLMHF_INJECTED`/`LLKHF_INJECTED` events.
    - macOS: an active event tap drops events whose source pid is not the HID system.
    - X11: draw the question window with xgb yourself instead of zenity, and ignore XInput2 events whose source is
      the XTEST device.
    - Android 14+: `accessibilityDataSensitive` on the consent views (verify that it filters injected gestures);
      before 14, own-window refusal only.
    - Accept a click only 1 s after the window appeared.
  - **Widening only through the GUI.** Widening means Off→Ask→Allow, a standing grant, or a longer chat grant. It
    happens only in the client's own window and needs a confirmation that injected input cannot give (as above).
    It is refused while a Sleutel job runs and for 30 s after one.
  - **The CLI can only narrow.** `terms` may turn things off and pause, never widen, outside the
    `sleutel_testhooks` build.
  - **The localhost page.** Either drop it for Terms, or make its token one-use: exchanged at once for an HttpOnly
    SameSite=Strict cookie, with the token then dead. Also send `frame-ancestors 'none'`.
  - **Terms integrity.**
    - Keep the terms where commands cannot write them unseen: the macOS Keychain with an ACL bound to the client's
      signature, and Android's app-private storage (Termux has another uid, so it is already safe there).
    - On Windows and Linux, keep a MAC with the key in the OS secret store, and watch the state folder while the
      client runs.
    - Any write the client did not make sets everything Off and pauses, with a notification.
  - **Say it on the Terms page**: `A command that Sleutel runs can do anything you can, also change these terms and
    leave programs running after it ends. Allow commands only where you would let someone type at this computer.`
  - **Tests (P4, P6, P10):**
    - `a command cannot widen the terms` (CLI, file edit, and localhost with an old token);
    - `injected input does not answer a question`;
    - `a click on the client's own window is refused`.

### M2 (must). The four kinds are not independent, and the Terms page says nothing about it
- **What.** Each kind reaches another:
  - **Run commands reaches the screen and input.** On every desktop OS a command can take screenshots and send input
    with no question at all: `import -window root` or `xdotool` on X11, `[Windows.Forms.SendKeys]` and
    `CopyFromScreen` in PowerShell, `screencapture` or `osascript` on macOS. On macOS this is worse: TCC attributes a
    child process to the responsible app, so commands **inherit the client's Screen Recording and Accessibility
    grants**. "See the screen: Off" does not stop a command from capturing. Such pictures also skip blanking and the
    mask's picture question (as base64 text).
  - **Mouse and keyboard reach commands.** The model can open a terminal or Win+R and type a command, so commands run
    while "Run commands" is Off.
  - **Files (write) reaches commands.** A write into a folder that holds `.bashrc`, `.profile`,
    `~/.config/autostart`, the Startup folder, `~/Library/LaunchAgents`, `.git/hooks` or `.ssh/authorized_keys`
    means code runs at the next sign-in, with no question and no command in the log.
- **Why.** The person chooses per kind and reads each choice as a wall. The terms they set are not the terms enforced.
- **Fix.**
  - **Texts.** The Terms page orders the kinds by power and says the overlaps in plain words:
    - `Run commands can also take screenshots and type, as any program can.`
    - `Mouse and keyboard can open a terminal and type commands.`
  - **Enforce where it is cheap:**
    - while Run commands is Off, input into terminal programs and the Run dialog is refused (a list per OS, like
      blanked apps);
    - Files never writes dotfiles, autostart and startup folders, `.git/hooks` or `.ssh`, and refuses a chosen
      folder that is the home folder unless the person confirms a warning;
    - on macOS, commands run under a helper with its own bundle id and no screen or input grant (spawned with
      responsibility disclaimed, or through `open` of a helper app), so a command that captures gets macOS's own
      question.
  - **Test:** `with Run commands Off, typing into a terminal is refused`.

### M3 (must). Untrusted content reaches a device outside the reach rule (web search, and earlier replies)
- **What.** `send.js` offers `web_search` when web search or research mode is on. The design keeps it ("its queries
  go only to the search service"). Two things are wrong with that:
  - **Data out.** OpenAI's Responses `web_search` also opens pages by URL (`responses.js:43` already reads
    `action.url`). A URL the model builds from device data reaches a server an attacker reads.
  - **Instructions in.** Search results carry text that steers the model, on both services, inside the same turn and
    before the device call. This is the connector argument the design itself makes: it runs at the service, where no
    question can stop it.

  With a standing grant and `pageAsks: never` (both allowed), an injected result runs a command on the device with no
  question anywhere. Also, `REACH` is per reply (a WeakMap by message). Device data the model wrote into its answer
  in reply N can go out through an open sandbox in reply N+1 without the carries-out question. Sandbox text in reply
  N can drive the device in N+1 in the same way.
- **Fix.**
  - **No web search with a device.** A reply that offers a device offers no web search, as with connectors. The
    route step says so; research mode says the same. If web search must stay, count a web search in the reply as
    having read an `open` computer, both ways.
  - **Taint flag.** The job carries `tainted: true` when the reply has read any untrusted source: a web search, a
    sandbox's output, an attached file or page, or an earlier reply of this chat that read a device or a sandbox.
    `decide()` then ignores standing grants for tainted jobs and asks. A lying server can unset the flag, but that
    is within the accepted server exposure; prompt injection is the threat it stops.
  - **Keep reach across replies.** Keep the reach "seen" set per chat for the reply after a device was read, or at
    least ask the carries-out question once in the next reply.
  - **Tests:**
    - `a reply with a device sends no web_search`;
    - `after a sandbox read, a device job is tainted and a standing grant asks`.

### M4 (must). The command-prefix rule does not stop chaining
- **What.** §2.3 refuses only `;`, `&&`, `||`, `|` and newline. These still pass:
  - in bash: `git status $(rm -rf ~)`, `` git status `curl …` ``, `git status & evil`, `git status > ~/.bashrc`,
    `<(…)`, `${IFS}`;
  - in PowerShell: `$(…)`, `&`, `@(…)`, backtick escapes;
  - in cmd: `&`, `^`, `%VAR%`.

  Many prefixes also mean "anything": `git` (`-c core.pager=`, aliases with `!`), `find` (`-exec`), `env`, `xargs`,
  `python`, `npm`/`npx`, `make`, `sh`, `powershell`.
- **Why.** The threat table presents prefixes as a narrowing ("command prefixes without chaining") for exactly the
  unattended standing grant.
- **Fix.**
  - A prefix matches only an argv that passes a strict tokenizer per shell: plain words of `[A-Za-z0-9_./:=@%+,-]`,
    or single-quoted strings in bash. Refuse any `$`, backtick, `\`, `>`, `<`, `&`, `|`, `;`, `(`, `)`, `{`, `}`, `*`,
    `?`, `!` or a newline.
  - The Terms page refuses a "runs anything" program as a whole prefix and warns on options that run code
    (`git -c`, `find -exec`).
  - The vectors in `decide.json` carry these cases for Go and Kotlin alike.

### M5 (must). The question may not show what will happen
- **What.**
  - **Markup.** `zenity --question --text` takes Pango markup, and kdialog guesses rich text. A command can hide part
    of itself (`<span size="1">`, colour, `<s>`).
  - **Invisible characters.** Bidi overrides (U+202E), zero-width characters, ANSI escapes and 500 leading newlines
    can disguise a command or push its real part out of view. A TaskDialog also cuts long text.
  - **The target can change after approval.** A batch shows "Click at 412, 300, in Firefox", worked out at question
    time. After step 1 a new window can be in front: a dialog under the point, or a terminal that took the focus.
    The approved "Type 11 characters" then lands in an app the person never saw. The design re-checks only blanked
    apps per step.
- **Fix.**
  - **Literal rendering.** The question shows commands and typed text literally:
    - `--no-markup` for zenity, plain-text mode for kdialog (or the client's own window, M1);
    - control, bidi and zero-width characters shown as visible escapes;
    - the full text in a scrolling monospace box, with `N lines, M characters`;
    - a separate note when the text holds characters that are hard to see.
  - **Bind steps to windows.** Each approved step is bound to the window or app it names. The client checks this
    before each step. If the app at the point, or the app in front when typing, differs from the question, the batch
    stops as `changed`, and the model is told to take a new screenshot.
  - **Name the typing target.** Say `Type … into the app in front then (Firefox)`, and refuse when that is not the
    app.
  - **Tests (vectors):** a bidi command, markup in a command, and a window change between steps.

### M6 (must). Under the privacy mask, a device command can send real values to the service
- **What.** §5.2 puts the real values back into device commands (`unmaskText`). It says: "the model's service never
  sees a real value in an output". That is false. `commandOf` (tool.js) runs sandbox commands with placeholders for
  exactly this reason: whatever a command prints, in whatever form (base64, rev, a hash), then holds no private value
  the service did not get as a placeholder. On a device the service can write `echo PLACEHOLDER | base64` and read the
  real value back encoded. `maskText` cannot find it.
- **Why.** The mask is an existing function that this design must keep working. This is a regression of its core
  promise, and a prompt-injected model can use it on purpose.
- **Fix.** Under the mask, when a device command had placeholders replaced, its output is held in the page like a
  screenshot (§5.3):
  - the question is `This command used private values; what it printed may hold them in a form the privacy mask cannot
    find. Send the output?`, with **Send**, **Don't send** and **Send all of this reply**;
  - `type` with put-back values goes the same way;
  - correct the claim in §5.2;
  - **test:** `a device command with a placeholder holds its output under the mask`.

### S1 (should). The "always visible" indicator is not always visible
- **What.**
  - Windows 11 puts new tray icons in the hidden overflow by default.
  - GNOME on Wayland has no tray without the extension, and its Screenshot portal shows no OS mark for stills.
    Ordinary notifications leave the screen after a few seconds.
  - On Android 14 and later, people can swipe away a foreground-service notification; the service keeps running.
  - macOS can hide menu-bar items.
- **Fix.**
  - **Windows:** the first run says how to show the icon; the frame and grant notifications cover the rest.
  - **GNOME Wayland:** use resident, critical-urgency notifications while acting, plus a small normal window
    `Sleutel is using this computer`.
  - **Android:** the notification's deleteIntent posts it again, or pauses the client (`You closed Sleutel's
    notification, so it is paused`).
  - **Standing grants need a visible indicator.** Where the client cannot show one, it refuses standing grants for
    screen and input.

### S2 (should). Stop does not reliably stop
- **What.**
  - A process that calls `setsid`/`nohup`, or double-forks, leaves the process group on Linux and macOS.
    Termux cannot kill by intent.
  - A batch goes on when the server is gone, so the page's Stop cannot arrive.
  - The P4 test `Stop kills sleep 30` does not catch any of this.
- **Fix.**
  - **Linux:** run each command in its own cgroup (`systemd-run --user --scope` or a cgroup v2 subtree) and kill
    that.
  - **macOS:** follow descendants by session and pgid, and report what survives: `2 programs from Sleutel commands
    are still running` with [End them].
  - **Batches:** a time limit per batch (60 s), and a stop when no poll has reached the server for 30 s.
  - **Test:** `setsid sleep 30 & is ended by Stop`.

### S3 (should). Unpairing, key theft and rotation
- **What.**
  - Revocation deletes the key and terms, but the design does not say it stops a running command or batch.
  - A copied desktop key (a backup of `~/.config`, or macOS key.pem with the Keychain left for later) lets someone
    else poll as the device. "A new poll ends the old one" lets the two fight silently, and the copy gets commands
    and typed text with the real values.
  - A lost answer to `rotate` leaves the client unsure which key holds.
- **Fix.**
  - `revoked` acts like the stop key.
  - Each run of the client sends a random session id. When two session ids alternate on one device, the server marks
    it `two clients answer as “Laptop”`, refuses its jobs and tells the page.
  - Use the Keychain on macOS from P8 and Secret Service on Linux when present.
  - Keep both keys until a request signed by the new one succeeds.

### S4 (should). The client must refuse to run elevated or as root
- **What.** "Never elevates" is not "never runs elevated". `Run as administrator` or `sudo ./sleutel-client` gives
  commands admin rights with no UAC, and lifts UIPI.
- **Fix.** Check the token's elevation on Windows and euid 0 on Unix at start, and refuse with a text. Add a test.
  Note that GitHub's Windows runner runs elevated, so the `wintest` integrity tests need the test hook to allow it.

### S5 (should). "Before risky commands" is wrong for devices
- **What.** `riskOf(command, e)` with no environment reads Default's internet setting (`envNet(null)`, envs.js:51).
  "Sends data" is then flagged on a device only if the default sandbox has internet. "Deletes a home folder" counts
  only for shared environments, so `rm -rf ~` on the person's own computer is not risky. There are no PowerShell or
  cmd forms (`Remove-Item -Recurse`, `rd /s /q`).
- **Fix.** A device risk table:
  - `out` always counts;
  - `kept` always counts;
  - add device risks: sudo, a pipe into a shell, crontab and autostart, `authorized_keys`, `reg`, `shutdown`,
    `Set-ExecutionPolicy`, `chmod -R`, `format`, `diskpart`;
  - add PowerShell and cmd forms;
  - unit-test it.

### S6 (should). The texts about standing grants do not say who can use them
- **Fix.** The note next to **Allow without asking until…** says it plainly:
  `Anyone who can use your Sleutel account, whoever runs your Sleutel server, and anyone who can change its code can
  then use this computer without asking you. What is on the screen or in a web page can steer the AI. Anthropic's own
  advice is to give the AI a separate computer.`
- Shorter limits for screen and input standing grants (24 h rather than 30 days), and optionally "only in these
  apps", mirroring macOS Choose Apps.

### S7 (should). Supply chain: hourly auto-update with VERIFY=0, plus standing grants
- **What.** `update.sh` follows the public repository's main branch hourly, with `VERIFY=0` by default. Taking over
  that branch serves new page code to every such server within the hour. That page can use every standing grant on
  every paired device. The client release key does not help: the jobs are the payload, not the client.
- **Fix.**
  - Once `paired.json` has a paired device, update.sh behaves as `VERIFY=1` (or refuses to update and says why).
  - Settings › Paired devices shows the state: `This server installs updates without checking their signature.`

---

## Lens 2: feasibility per platform

What holds: the Android Play rule, Termux `RUN_COMMAND`, restricted settings, Advanced Protection; Windows UIPI and the
secure desktop, SmartScreen and Smart App Control; macOS TCC, the monthly prompt and notarization; Wayland portals
(GNOME and KDE yes, wlroots no input). These match the research and the vendors.

### S8 (should). Wayland: a host app needs an app id
- **What.** Permission-store entries, restore tokens and GlobalShortcuts for an unsandboxed client depend on its app
  id. Without one it is empty and nothing persists ("answer the dialog once" fails).
- **Fix.**
  - Register with `org.freedesktop.host.portal.Registry` before the first portal call, under an id that matches an
    installed `.desktop` file, or run in a systemd scope named `app-<id>-….scope`.
  - The upstream API reference says the host registry may be deprecated later.
  - The fake-portal test checks the registration.

### S9 (should). macOS details that decide whether P8 works
- **The bundle.** The bundle built on Linux must be signed ad hoc as a whole with `rcodesign`, with the bundle id as
  identifier and Info.plist bound. A Go-linker ad-hoc Mach-O inside an unsealed bundle tends to get "is damaged"
  instead of "Open Anyway", and TCC may not match it. Test `codesign --verify --deep --strict` and `spctl` on
  `macos-latest`.
- **The take-over tap.** A listen-only keyboard tap maps to **Input Monitoring**, a grant §1.2 does not list.
  Alternatively, use an active tap under Accessibility. Forum reports also say that revoking Accessibility while a
  tap is active can hang system input. So create the tap only while acting, and re-enable it on
  `kCGEventTapDisabledByTimeout`.
- **27.3.** Settle which 27.3 pane governs `CGEventPost` in P8's first hour.
- **The frame.** `NSWindowSharingNone` is reported to be ignored by ScreenCaptureKit on recent macOS. Hide the frame
  for the capture as on X11.

### S10 (should). Android details
- **Notification actions.** `setAuthenticationRequired` needs API 31, and minSdk is 30. On 11, lock-screen actions
  could allow. Use no actions on the lock screen there (`VISIBILITY_SECRET` plus a full-screen question that needs
  unlocking).
- **Termux from the background.** Probe in P10's first hour whether `RUN_COMMAND` started from a background
  `specialUse` service works on 14, 15 and 16, with both the F-Droid and the Play Termux.
- **Doze.** Add the battery-optimisation exemption (`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) to the setup
  screens.
- **`screen_text`.** It must skip the nodes of blanked apps and password fields. `zoom` must go through blanking too.

### S11 (should). Windows details
- **Defender.** It often flags an unsigned Go binary that copies itself, adds a Run key, captures the screen, injects
  input and runs commands from a server. That is a RAT pattern. Plan Microsoft's false-positive submission, put it on
  the owner's checklist and in the README, and do not self-install from Downloads silently: ask first.
- **Refusal checks:**
  - refuse when `OpenInputDesktop` *fails*, not only when its name is not `Default`;
  - check the window *under the point* (`WindowFromPoint`), not only the foreground window, against UIPI;
  - an elevated window's token cannot be opened, so count that as `elevated`;
  - `TASKDIALOGCONFIG` is `pack(1)`.

### S12 (should). Cloudflare can block the client even with the Access Bypass
- **What.** Bot Fight Mode, Browser Integrity Check and managed WAF rules can challenge a non-browser client. The
  Access Bypass does not skip them.
- **Fix.**
  - The README's P1 step adds a WAF skip rule for `/api/client/`.
  - The client sends a plain user agent, detects a challenge page (as it detects the Access sign-in page) and says
    what to do.

### What can really be built and tested here
- Linux X11 under Xvfb, the API, the fake device and the pure parts of Go and Kotlin: yes.
- Windows input and capture on `windows-latest` once the owner copies the workflow: plausible.
- macOS TCC and Android behaviour: only by hand, as §9 says.

---

## Lens 3: fit with Sleutel

### S13 (should). The several-computers text and the reach code read a device as the Default sandbox
- **The text.**
  - `manyHint`'s head says `on N isolated Linux sandbox computers`, `normal user without sudo on each`, and
    `/workspace/data … /workspace/out on each`. All three are wrong with a device; the design changes only the heading
    and the `cannot see` line.
  - Attached files go to sandboxes (`runFiles`) and not to devices; the model must be told.
  - **Fix:** count only sandboxes in those lines, and add `Files the user attached are not on the devices`.
- **The reach code.** `askReach`'s `envAt(k)` returns null for a key that is no environment. `net(k)` is then
  `{ net: envNet(null) }`: Default's network. A device key would rank as Default (open or none), not as `device`, and
  the sandbox→device question would not come.
  - **Fix:** a device-key branch in `askReach` and `NET_TEXT.device`, pinned by a test: `a device key never reads as
    the Default sandbox in askReach or riskOf`.

### S14 (should). The Claude toolset is offered to models that do not take it, and the request settings disagree
- **Which models.** The live doc lists `computer_toolset_20260801` as available on Fable 5.x, Mythos, Opus 5.x, Opus
  4.8, Sonnet 5.x and Haiku 5.5. Opus 4.7, 4.6 and 4.5, Sonnet 4.6 and Haiku 4.5 take only the earlier beta tools.
  The design's regex includes `opus-4-[5-7]`, `sonnet-4-6` and `haiku-4-5`, so the first screen request to each of
  those models fails with a 400. `S.toolsetOk` is local to each browser, so every browser learns it again.
  - **Fix:** `/^claude-(fable|mythos|opus-5|sonnet-5|haiku-5|opus-4-8)/`.
- **Headers and clearing.**
  - §4.4 says the headers stay as they are, while §4.3 adds the beta `context-management-2025-06-27` for
    `clear_tool_uses_20250919`. State it once.
  - Put `run_command` in `exclude_tools`, so that command output is not cleared with the screenshots.
  - Set a `trigger` that fits about 1,500 tokens per picture.
  - The toolset adds about 4,500 input tokens per request: put that in the cost note.
- **`repeat`.** The doc allows `repeat` up to 100 on `key`. Clamp it or refuse with a text.
- **What holds.** The rest is right: echo `toolset_name`, the halt text, results only text or image, resize first,
  and context editing rather than client-side clearing. Client-side clearing is an edit that invalidates later
  thinking blocks.

### What fits well
- The key kind in `core/computers.js`, `offerOf`'s separate device count and `carriesOut` as a pure rule.
- `pageAsks` instead of `S.sandbox.approve`.
- `paired.json` outside sync.
- Old pages are safe:
  - an unknown key reads as "environment gone" and is refused;
  - an unknown step kind is drawn as a tool (`kindOf` falls back to `TOOL`);
  - `envId` becoming `pd-…` makes an older page refuse.
- Scheduled tasks run on the server without tools, so they cannot reach a device. Compare and the council offer no
  tools either.
- The page policy (`img-src 'self' data: blob:`) already stops a reply from leaking device data through a remote
  image.
- For the new settings:
  - `S.toolsetOk` needs `['toolsetOk', 'device']` in `SETTINGS_ROWS`, next to `effortOk`; P5's cure does not name
    it;
  - the switch "This model can see pictures" falls under `services#*`;
  - name the row of any "seen once" flag for the first-use toast too.

---

## Lens 4: build plan

### S15 (should). The steps are not all small or shippable on their own
- **P3 is too large.** It covers the menu, pills, hint, run, approval, reach both ways, connectors, terminal and Stop.
  Split it:
  - **P3a:** commands on a device (offer, hint, run, steps, Stop);
  - **P3b:** reach both ways, connectors and web search off, the taint flag;
  - **P3c:** the terminal.
- **P2 ships a dead end.** **Pair a device…** appears with no client to download. Keep Paired devices hidden until a
  client release exists (`clients/VERSION` names a published release), or ship P2–P4 to people together.
- **The update notice comes too late.** It is in P12, but P4 already publishes remote-control software. Its first
  release must be able to tell people about a fix. Move the update notice (no auto-install) into P4.
- **Missing tests:**
  - P4: uninstall removes the key, terms, log and autostart, and sends `bye`;
  - revocation stops a running command;
  - client-side rotation with a lost answer;
  - the M1 tampering tests and the M5 rendering tests;
  - a private chat sends `A private chat` as its title, and the device log keeps no title for it.
- **Missing docs:** a first-run screen on the desktop client that says what it is and what it can do. Android has
  one; the desktop goes straight to the Terms page.

### Nits
- **Check code.** 2^20 does not fit 6 digits; use sha256 mod 10^6.
- **"5 wrong tries per code".** A wrong code names no code, so the count cannot be kept as written. Give a code a
  public part and a secret part, or drop it and keep the per-address and server limits.
- **Per-address limits.** They use `callerOf`, whose own comment says no rule depends on it, because a caller can make
  the header up. Name the server-wide caps as the real guard.
- **Canonical text.** Put the device id and the server origin into it.
- **Paths in the report.** `report.workdir` sends `C:\Users\<name>\Sleutel` to the server and the model. Report
  `%USERPROFILE%\Sleutel` or `~/Sleutel` instead.
- **Words.** "A device setting" for `S.toolsetOk` breaks the design's own word rule; say "this browser's".
- **Step kind side effect.** `stop: true` on the screen kind also adds `is-discussion` to the head (`headEl`). Check
  that this is wanted.
- **Developer verification.** It is already in force in the first countries (from 30 September 2026); say "since",
  not "from".
- **Updates.** Sign a manifest that carries the version, and refuse a downgrade. On Windows, replace a running exe by
  renaming it first.
- **The `from: terminal` label.** It is the server's word. Write `Sleutel says this was typed in its terminal`.
- **Typed text in stored steps.** Keep only its length, as the server log does.
- **X11.** Take-over by keyboard is not seen by `QueryPointer`: use XInput2 raw events. When the lock state cannot be
  read, refuse standing input grants.

---

## Sources checked
- Anthropic computer-use doc (live):
  [computer-use-tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool.md). It covers
  the toolset models, `toolset_name`, the halt text, no downscaling, the injection classifiers, `repeat` up to 100,
  token overhead and the sandbox recommendation.
- claude-api skill: context editing (`clear_tool_uses_20250919`, beta `context-management-2025-06-27`), and that
  client-side edits of earlier tool results invalidate later thinking blocks while server-side editing does not.
- Host portal registry:
  [doc-org.freedesktop.host.portal.Registry](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.host.portal.Registry.html),
  [KDE portal permissions](https://develop.kde.org/docs/administration/portal-permissions/),
  [Using Portals with unsandboxed apps](https://blogs.gnome.org/ignapk/?p=69).
- macOS event taps (forum reports, not Apple docs):
  [thread 122492](https://developer.apple.com/forums/thread/122492),
  [thread 828052](https://developer.apple.com/forums/thread/828052),
  [thread 844416](https://developer.apple.com/forums/thread/844416?answerId=903834022).

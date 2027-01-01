# The Sleutel client

The Sleutel client is the program you install on your own computer so that your own Sleutel can use it: run
commands there, and later see the screen and use the mouse and keyboard. **Only as you allow it on that computer.**
What it may do (its *terms*) lives on the computer itself. Sleutel's server and its pages cannot change the terms, and
cannot answer the client's questions. Everything is off until you turn it on.

This folder holds:

| Folder | What |
|---|---|
| `VERSION` | the client version this checkout of Sleutel goes with, or `none` before the first release. Sleutel's page shows nothing of paired devices while it says `none`. |
| `protocol/` | how a client talks to the server (`PROTOCOL.md`) and the rules every client shares, with their test cases |
| `desktop/` | the client for Linux, Windows and macOS, in Go: `go test ./...` there |
| `android/` | the Android app "Sleutel client", in Kotlin: `./gradlew test lint assembleRelease` there (see Android below) |
| `sign/` | `sleutel-sign`, which signs the manifest of a release with the release key |
| `build.sh` | every build of the desktop client, the same bytes each time |
| `ci/` | the GitHub workflows of the Windows and macOS tests and of a release (`client-release.yml`), kept here until the owner copies them into `.github/workflows/` |
| `check-release.sh` | refuses a binary that holds the test hook, and an APK that is not signed or not the release's; `build.sh` runs it on every binary |

The design, with every text the client shows, is DESIGN device-control. Linux is the first system; this version runs
**commands** and, on an X11 session (Xfce, MATE, Cinnamon, an X11 KDE, any desktop that runs on an X server), **sees the
screen and uses the mouse and keyboard**. On a Wayland desktop it **sees the screen through the desktop's own
portal**: GNOME and KDE Plasma ask you in a dialog of their own the first time, and Sway and Hyprland take the
screenshot through xdg-desktop-portal-wlr (see Wayland below). On GNOME and KDE Wayland it also **uses the mouse and
keyboard** through the desktop's RemoteDesktop portal, after a dialog of the desktop's own, a session for each batch.
Every other Wayland desktop runs commands only, as before. The client's own windows ask through XWayland there.

## What you see of the client

- **Its own window asks.** Before a command runs (unless your terms allow it without asking), the client opens a
  window of its own: what will run, exactly, in a box (hard-to-see characters as marks such as `⟦U+202E⟧`), where it
  runs, for which chat, where its output goes, and **Allow once**, **Allow this chat for 15 minutes** and **Don't
  allow**. Don't allow is the default: Enter, Escape, and space on Don't allow say No. **To allow, click**, or, with
  the keyboard, Tab to the button, type the word of 5 letters that the window shows (a new one in every window), then
  press space. A key alone never allows, because another program can give the window the keyboard focus or change
  what the keys mean without typing anything, but typing meant for another program does not make a word it never saw,
  and the window shows a new word after every change of the keyboard map, so a map that another program made for the
  word on the screen does not fit the word that comes after it. A wrong letter, another key or Tab starts the word
  again, and for a second after another program changed the keyboard map only No counts. The buttons take nothing for
  the first second, nor while another window covers the question, nor for a second after the window was moved, and a
  click or a key counts only
  from your own mouse or keyboard: input that a program sent (through XTEST, or straight to the window) does nothing,
  and so does a click on Allow, or the word and space, while the window does not show what the client drew there
  (another program drew on it). On a desktop that composites its windows,
  a program could still lay a picture of its own over the window; X11 does not tell the client. A question nobody
  answers within 60 seconds is a No. The window is drawn by the client itself on any desktop with an X server
  (XWayland too, on GNOME and KDE). Where there is none, `zenity` asks (without markup, Don't allow the default), and
  where there is no zenity either, the terminal the client runs in asks: type `allow` or `chat`; anything else is No.
- **Seeing the screen** is its own kind in the terms, See the screen, Off until you turn it on. With **Ask every
  time**, the client's own window asks before each screenshot: `Sleutel asks to see your screen`, for which chat, where
  the picture goes (`A screenshot of the whole screen goes to Anthropic.`) and which apps stay black. A screenshot shows
  the whole screen with the apps you blank (**Blank these apps**, by their app name) and every window of the client's
  own painted black, its frame hidden for the moment, made 1456 pixels wide at most (1920×1080 gives 1456×819), as a
  JPEG or a PNG of a few hundred kilobytes; nothing else is sent, and the log says `Screenshot 1456×819, 212 KB`. While
  Sleutel takes it, a red frame of 4 pixels runs around the screen with `Sleutel is using this computer ·
  Ctrl+Alt+Shift+Esc stops it` in the top right corner, kept above every window that comes to the front meanwhile, and
  stays a moment after. For the moment of the capture the X server is held, so a blanked app that you move about or
  that comes to the front then is black too, and an app you add to **Blank these apps** while the question is open is
  black in that screenshot already. A locked screen is never seen: before
  each screenshot the client asks logind whether your session is locked (`LockedHint`, over the system bus) and the
  screen saver whether it runs (`org.freedesktop.ScreenSaver`, over the session bus), and refuses while either says
  so. **Allow without asking** is offered only where one of them answers; where neither does, the client cannot tell
  whether the screen is locked, and the Terms page offers Off and Ask every time and says why. The client takes the
  picture from the X server itself; it starts no program for it.
- **Using the mouse and keyboard** is its own kind too, Use the mouse and keyboard, Off until you turn it on, with Allow
  without asking only where the client can tell whether the screen is locked (as above) and See the screen is not Off.
  The AI's clicks, typing and keys of one turn come as one batch, and the client's own
  window asks once for all of them that need asking: `Sleutel asks to use the mouse and keyboard`, for which chat, and
  each step with the app it goes to (`1. Click at 412, 300, in Firefox`, `2. Type 11 characters into Firefox: hello
  world`, typed text in full), then `Sleutel stops if another app is there by then.` with **Allow these 4**, **Allow
  this chat for 15 minutes** and **Don't allow**. Each step is decided again at its turn: a click or typing into a
  blanked app or into a window of the client's own is refused, typing into a terminal (xterm, GNOME Terminal, Konsole
  and the others of `protocol/terminals.json`) is refused while Run commands is Off and asked as a command while it is
  Ask every time (`⟵ typing into a terminal runs commands`), and a step whose window is no longer the one the question
  named stops the batch (`changed`). Typing or keys after a click of the same batch are named for the app the click
  goes to (`1. Click at 1138, 152, in Mail`, `2. Type 2 characters into Mail: hi`), as a desktop that gives the
  keyboard to the window clicked sends them there; when another window has the keyboard by their turn, they stop as
  `changed` and nothing is typed. A click goes where the X server sends it: through an overlay that takes no click (a
  notification bubble, a dimmer) to the window below, which is then what decides the step. Typed text and keys go only
  to the window that had the keyboard when the step was decided: before every key the client holds the X server, looks
  where the keyboard is and lets go again, so a window that takes the keyboard in the middle (a terminal that opens)
  gets no key, and the batch stops there as `changed`. A batch that only looks at the screen (a zoom) asks as
  `Sleutel asks to see your screen` does; one that takes a screenshot among its clicks names the blanked apps too. A
  key action makes 100 presses at most, its keys pressed in turn included. The AI's coordinates are pixels of its last
  screenshot, mapped to the screen here, as large as the screen is now (a monitor plugged in or out counts at once).
  A batch runs 60 seconds at most, not counting the time you take to answer, and stops when the client has not reached
  the server for 30 seconds, also when the network is gone in the middle of a request. While its question is open,
  the page hears that the device asks. Pausing on the Terms page or with `sleutel-client pause`, or turning See the
  screen or Use the mouse and keyboard Off, stops a batch that acts at once, also while its question is open: Sleutel
  hears that the device is paused (`paused`), or that the kind of the action it stopped at is Off (`off`; a wait
  counts as one of the mouse and keyboard), and a plain stop for an action of the other kind (typing, when See the
  screen was turned Off); the log says what happened here either way (`Stopped at action 1 of 2: Sleutel was paused on
  this computer`). The client sends the events through XTEST, as any program can on X11, in the layout you are in (the
  second of two, too) and with Caps Lock as you left it (turned off while Sleutel types a text, as
  `xdotool --clearmodifiers` does, and back on after, also when the batch is stopped; through the X server's keyboard
  extension, with no key, so a Caps Lock key that switches your layout switches nothing); a character the keyboard map
  lacks is put on a free key for the moment and taken off again, a text in another script in parts. The log says
  `Click at 412, 300 in Firefox; type 11 characters into Firefox · typed: hello world` (the typed text left out when
  you choose that).
- **You can always take over.** When you move the mouse, click or press a key yourself while Sleutel acts, the batch
  stops at once (`you took over the mouse or keyboard`, in the log), every key and button is let go, and for 10
  seconds Sleutel asks nothing and does not use the mouse and keyboard. The client tells your own mouse and keyboard
  from the input programs send through XTEST (Sleutel's own, or any other program's) by the raw events of XInput2: only
  a device that is not an XTEST device is you. Ctrl+Alt+Shift+Esc, which the frame names, stops the batch the same way
  and pauses the client. On a locked screen, and where the client cannot tell whether the screen is locked, it does
  not use the mouse and keyboard at all (`the client cannot tell whether the screen is locked, so it does not use the
  mouse and keyboard`).
- **The first start** shows what the client is for, before anything else: **Go on** or **Quit**.
- **The Terms page** opens in your browser (`sleutel-client` opens it at its first start; a second start, or the tray
  menu, opens it again). It is served by the client on `127.0.0.1` only; the address it opens works once, and the browser gets it from a
  page of your own (in your runtime folder, removed a minute later), so it never stands in a program's arguments,
  which other users of the computer can read. There you
  narrow the terms at once, and ask for wider ones, which the client's own window then asks you to confirm. It also
  shows what Sleutel did here, pairs, unpairs, and makes a new key.
- **The tray icon** (KDE, or GNOME with the AppIndicator extension) says what the client does, and its menu has
  **Stop and pause** (or **Resume…**), **What Sleutel did**, **Terms…**, **Unpair…**, **Unpair and remove…**, **Quit**,
  and **End them** while programs that Sleutel commands started still run. Where the desktop shows no tray icons, the
  client says so on its Terms page and shows a notification when it connects.
- **Notifications** say when a command ran under a grant (`Sleutel ran “git status” for “Plan the trip” (allowed until
  Fri 18:00).`), when the stop key was pressed, and when something changed the client's terms.
- **The stop key**, Ctrl+Alt+Shift+Esc (on an X server), pauses the client first, then ends every program that Sleutel
  commands started, closes an open question as a No and ends every chat grant, also when the server cannot be reached.
  Resume it in the client's own window (tray › Resume…, or the Terms page).
- **Signing out** ends the X server of the session, and the client with it, as Quit does: the client of your next
  session (its autostart) starts afresh on the new screen.

## What the client cannot stop

A command that Sleutel runs, runs as you. It can do anything you can do: read your files, start programs that keep
running, change what starts when you sign in, and change or replace the Sleutel client itself. The client makes the
easy ways fail and the others visible (see below), but the real line is what you allow:

- **Ask every time** shows exactly what will run, and nothing runs until you say so on this computer.
- **Allow without asking** for any command is as wide as letting someone sit at this computer, so it lasts at most
  24 hours. Commands that start with listed words ("only commands that start with `ls`") may last 30 days only when
  the first word is a program the client knows to start no other program and to write nothing but what it prints
  (`ls`, `cat`, `grep`, `du`, `df`, `wc`, `head`, `tail` …: `alone` in `clients/protocol/runs-anything.json`), by its
  name without a folder. With any other first word they last 24 hours at most: `git`, `make`, `find`, `npm`, `rg`,
  `sort` or `gcc` can run other programs through their options or files another command can change, and of a program
  the client does not know it cannot tell. The Terms page says why (`“rg TODO” can run other programs through its
  options (--pre). At most 24 hours.`). The first word must be the program itself. The Terms page refuses, for any
  length of time, a listed command that starts with a program that starts what it is given (`env`, `nice`, `flock`,
  `timeout`, `sudo`, `xargs`, `bash`, `python`, `java`, `npx`, `xterm`, `tmux`, `setarch` and its links such as
  `linux64`, the dynamic loader, `capsh`, `busybox`, `debconf`, `logsave`, `lldb` …, by its name in any folder, in any
  case, with `.exe`, with a version or a build in its name such as `lldb-18`, `bash-static` or
  `x86_64-linux-gnu-gdb`), whatever it names after it, and one that starts with a word that sets a variable (`LANG=C
  make`: a variable such as `PATH` or `LD_PRELOAD` can make a program run anything). It says what to list instead:
  `List the program itself, as “make”, not what starts it.` for `nice make`, and `as “./manage.py check”, if it can
  run on its own` for `python manage.py check`. A command that runs as administrator (`sudo apt update`) is asked about
  every time, whatever the terms say. A grant saved with a refused prefix allows nothing without asking. A quoted word of a command never carries `; | & < > ( ) { } $ \` or a
  backtick into a listed command.
- No grant covers a command that the device's risk list flags (`sudo`, `crontab`, `rm -r ~`, a pipe into `sh`, …):
  those are always asked. No standing grant covers a job whose chat read text from outside this computer.
- Hide what looks like private keys and tokens catches common key formats in what a command prints, not everything.

What the client does about the rest:

- **Its terms only widen in its own window.** `sleutel-client terms` and `sleutel-client pause` can only narrow; a
  widening from the command line is refused (`Widen the terms in the client's window.`). The window does not widen
  while Sleutel runs anything here, within 30 seconds after it did, or while programs a command started still run.
- **The terms file is kept under a MAC** whose key is in your desktop's keyring (the Secret Service) when there is one.
  A change the client did not make (another program's write, a MAC that does not match, the file gone) turns every
  kind Off and pauses the client: `The Sleutel client's terms were changed by another program, so everything is off
  and Sleutel is paused. Set the terms again if that was you.` A program you allowed can still read the keyring.
- **A client that ends during a command starts paused** (a crash, a reboot, `pkill`): it leaves a mark while a command
  runs, and the server tells it when its last run ended during a job.
- **Commands run in a shell that reads none of your start-up files** (`bash --noprofile --norc -c`, `zsh -f -c`, `fish
  --no-config -c`, `sh -c`, without `BASH_ENV` and `ENV`), with the PATH the client started with, that of your desktop
  session. So a command that writes `~/.profile`, `~/.bashrc` or `~/.zshenv` does not change what the commands after it
  run. A change to the PATH in `~/.profile` reaches Sleutel's commands when you sign in again and the client starts
  anew.
- **A program another command could have put there is asked about.** A grant of listed commands holds only when the
  program the command's first word runs, as the shell finds it in the PATH (the first file of that name you may run),
  is a file no command can change: outside your home folder and the working folder, and not yours to write. `ls` found
  as `~/.local/bin/ls` is asked about under a grant of `ls`, and the question says so: `Sleutel asks although you
  allowed commands that start with “ls”, because “ls” is ~/.local/bin/ls here, a file that other commands can change.`
  The same holds for programs you installed in your home folder (pipx, cargo, npm): list them by their folder
  (`~/.local/bin/black` written out as `/home/you/.local/bin/black`) for a grant of 24 hours at most, or answer the
  question. A folder of the PATH written with a `~` (`export PATH="~/.local/bin:$PATH"` in `~/.profile`, which bash
  takes as the folder in your home and sh as a folder named `~`) is read both ways.
- **Every program a command starts is followed.** Each command runs in a session of its own (no program of it shares
  the terminal the client may ask in), under a small *sentinel*: the client's own program, started again for that
  command, which is the subreaper of everything the command starts. So the time limit, Stop and the stop key end every
  program a command started, also one that left its group or session, forked twice, cleared its environment or made
  its memory unreadable; a program that keeps starting others is stopped first, then ended. With a systemd user
  manager each command also runs in a scope of its own. Programs a command leaves running are counted in the tray and
  in the result, and can be ended (End them).
- **A later run knows what an earlier one left running.** A client that ended between two jobs (a crash, or a `pkill`
  by such a program) finds the sentinels of the commands of its last run when it starts: it counts their programs,
  starts paused (`Programs that Sleutel commands started before the client last ended still run (…), so it started
  paused.`), widens nothing while they run, and its stop key ends them. A program that ends its own command's
  sentinel pauses the client too.
- **A result that does not reach the server is sent again** (no network, a proxy that answers 502), for 10 minutes,
  and again when the page stops a job that already ended here.
- **Keys are hidden before the output is cut**, so a key whose first line falls in the part left out does not leave in
  the part that is sent.
- It refuses to start as root, with root's group, or with a capability kept: `Sleutel client does not run as
  administrator (or root), because every command it runs would then have those rights. Start it as yourself.`
- A command or the command line cannot set a number out of its range (a question waits 30 to 300 seconds, “Allow this
  chat” lasts 5, 15 or 60 minutes), and a new pairing, a widening, waits until Sleutel is done here.

## Install and pair (Linux)

1. Download `sleutel-client-linux-amd64.tar.gz` (or `-arm64`) from the release that **Settings › Computer › Paired
   devices › Get the Sleutel client** names, and unpack it: `tar xf sleutel-client-linux-amd64.tar.gz`.
2. Start it as yourself (it refuses root): `./sleutel-client-linux-amd64/sleutel-client`. Its first-run screen comes
   first, then its Terms page in your browser.
3. In Sleutel: **Settings › Computer › Paired devices › Pair a device…** shows an address, a code and a pairing link.
4. On this computer, in the Terms page: the address, the code and a name for this computer, then **Pair**. Or in a
   terminal: `sleutel-client pair '<the pairing link>' --name Laptop`, or with the address and the code: `sleutel-client
   pair https://sleutel.example.org K7Q4-M2XD --name Laptop`. The client asks you in its own window first (`Pair this
   computer with sleutel.example.org?`). It then shows a check code: `Waiting for you to confirm in Sleutel. Check code:
   482 913`.
5. In Sleutel, check that the page shows the same code, and press **Pair “Laptop”**. The client says `Paired with
   sleutel.example.org. Everything is off until you turn it on here, in Terms.`
6. Turn on what you want in the Terms page: for commands, **Ask every time** is the place to start. The client's own
   window asks you to confirm.

Pairing again (with the same or another Sleutel) unpairs the old one first, and the new terms start with everything Off.
The client writes `~/.local/share/applications/io.github.ivenge.sleutel.desktop` and, with **Start the client when I
sign in** (on by default), `~/.config/autostart/sleutel-client.desktop`.

If pairing fails, the client says why: the code expired or was used, the address cannot be reached or is not Sleutel,
or Cloudflare stands in the way (see the main README: Paired devices, Cloudflare).

## Wayland (GNOME, KDE, Sway, Hyprland and the other wlroots desktops)

On a Wayland desktop no program sees the screen of another or types into it unless the desktop lets it, through its
portal (xdg-desktop-portal), after a dialog of its own. The client uses only that portal, never a private way of the
compositor, and never answers or hides the desktop's dialogs: they are your answer.

| Desktop | Commands | See the screen | Mouse and keyboard |
|---|---|---|---|
| GNOME on Wayland | yes | through the Screenshot portal, after GNOME's dialog the first time | through the RemoteDesktop portal, after GNOME's dialog; each click and key decided as a command too |
| KDE Plasma on Wayland | yes | through the Screenshot portal, after KDE's dialog the first time | through the RemoteDesktop portal, after KDE's dialog; each click and key decided as a command too |
| Sway, river, Wayfire, labwc and other wlroots desktops (xdg-desktop-portal-wlr); Hyprland (xdg-desktop-portal-hyprland) | yes | through the Screenshot portal | no: `This desktop has no way for an app to use the mouse and keyboard with your consent, so this is not available here yet.` |
| any other Wayland desktop, or one without a portal | yes | no | no |

- **The app id first.** Before it asks the portal anything, the client writes its `.desktop` file,
  `~/.local/share/applications/io.github.ivenge.sleutel.desktop` (the tarball's first start writes it; there is no
  `.deb` yet), and registers its app id, `io.github.ivenge.sleutel`, with the portal's host app registry
  (`org.freedesktop.host.portal.Registry`, xdg-desktop-portal 1.19 and later), on a connection of its own. Without an
  app id the desktop keeps no choice of yours. With an older portal, which has no registry, the client starts itself in
  a systemd user scope named `app-io.github.ivenge.sleutel-<n>.scope`, which such a portal reads the app id from; where
  that fails, the Terms page says that your desktop may ask again each time. The `.desktop` file also names the
  client's own windows (`StartupWMClass=sleutel-client`), so that GNOME and KDE show them as Sleutel client's.
- **The first screenshot.** The client's own question comes first, as everywhere (`Sleutel asks to see your screen`).
  Then GNOME or KDE asks in its own dialog whether Sleutel client may take screenshots; the Terms page says `On this
  desktop, your system asks you itself the first time (a dialog of GNOME or KDE). Sleutel keeps that choice until you
  take it back there.` The desktop answers with a picture file; the client reads it and removes it at once, so that no
  picture of your screen stays on the disk (only a plain file of yours, written for that request, is read or removed).
- **A no.** If you say no in the desktop's dialog, or close it, or said no there earlier, Sleutel is told `refused by
  your desktop: it did not let Sleutel client take a screenshot (you said no in its dialog, now or earlier, or closed
  it). To allow it, turn on screenshots for Sleutel client in your desktop's privacy settings.`, the screenshot or the
  rest of the batch is not done, and the desktop is asked nothing more in that batch. A desktop that does not answer
  within 60 seconds has its request closed, and its dialog with it. Stop in Sleutel, the stop key, Off or a pause on
  this computer while the desktop still takes the picture closes that request too: no picture is sent.
- **A portal that restarts.** When the desktop's portal ends and starts again (an update, a crash), whatever waited
  for the old one ends at once (`your desktop's portal was restarted while Sleutel waited for it, ...`), and the
  client registers its app id with the new portal before it asks it anything, and binds its stop key there again.
- **Taking the choice back.** In your desktop's privacy settings (GNOME: Settings › Apps › Sleutel client; KDE Plasma:
  System Settings › Application Permissions), or for every desktop at once in a terminal: `gdbus call --session --dest
  org.freedesktop.impl.portal.PermissionStore --object-path /org/freedesktop/impl/portal/PermissionStore --method
  org.freedesktop.impl.portal.PermissionStore.DeletePermission screenshot screenshot io.github.ivenge.sleutel`.
- **No blanked apps.** A Wayland desktop tells no app where other windows are, so the client cannot paint chosen apps
  black: the Terms page says `Your desktop does not tell apps where other windows are, so Sleutel cannot blank chosen
  apps here. Use “Ask every time” for the screen instead.`, and while any app is on the blanked list (from an X11
  session, say) no screenshot is taken there. The client's own windows (XWayland) are taken away for the moment of
  each capture instead of painted black, and take no answer in their first second when they show again.
- **No standing grant for the screen or the mouse and keyboard yet.** The client draws no frame over a Wayland
  desktop, and the desktop shows no mark for a screenshot, so the screen and the mouse and keyboard are **Off** or **Ask
  every time** there until the lasting notification and the small window come (next version). The lock of the session
  is read from logind as on X11: a batch stops when the screen locks.
- **The mouse and keyboard (GNOME, KDE).** Through the RemoteDesktop portal (version 2 and later; a KDE whose portal is
  older gets `Your desktop's portal has no RemoteDesktop that keeps your choice, so Sleutel does not use the mouse and
  keyboard here.`). The client's own question comes first, as everywhere; once you allow the batch, it opens a session
  with the desktop, asks for the keyboard and the pointer and for every monitor, and the desktop shows its own dialog
  (the first time, and again whenever it has no choice of yours to keep). The session lasts only while that batch
  acts: GNOME shows its sharing mark in the top bar meanwhile, and the client closes the session when the batch ends,
  whichever way it ends (done, a step not allowed, no answer, Stop, the stop key, the screen locked, a step that
  failed, the client quitting). No session is ever open between batches.
  - **"Remember".** The client asks the desktop to keep your choice until you take it back (`persist_mode` 2), and
    keeps the restore token the desktop gives with the terms, under their seal, sending it with the next session so
    that the desktop does not ask again (also after a restart). Turning the screen or the mouse and keyboard **Off**
    on this computer makes the client forget that token, so the desktop asks again the next time; a terms file that
    does not pass its check is read without it.
  - **A no.** A no, a closed dialog, or a desktop that shares the screen but not the mouse and keyboard ends that batch
    with `refused by your desktop: it did not let Sleutel client use the mouse and keyboard. If that was not your
    choice, allow Sleutel client again in your desktop's privacy settings.` (or the words for the other two); the
    desktop is not asked again in that batch.
  - **Every click and every key counts as a command.** A Wayland desktop tells no app which app is under the pointer or
    has the keyboard, so the client cannot see a terminal there: each step is decided as one typed into a terminal,
    that is by **Run commands** as well, and the question says `Your desktop does not tell Sleutel which app is under
    the pointer or has the keyboard, so these are asked as commands too: what Sleutel types could go into a terminal.`
    While any app is on the blanked list it does not use them there; before each move, click, key and scroll the
    client looks whether a window of its own is open (through XWayland), and if one is, it sends nothing more and the
    batch ends as `own`.
  - **Where it clicks.** The picture's pixels are turned into the desktop's own (logical) coordinates of the monitor
    the point is on, so that a click lands right at a fractional scale (125 %, 150 %) and with several monitors; a
    point between monitors, or a picture that does not match them, is refused rather than guessed. If the desktop
    shares fewer monitors than it has (the client counts them through XWayland), or shares ones that do not start at
    the top left corner of the desktop, the batch is refused with `your desktop shares other screens with Sleutel than
    its screenshot shows; choose every screen in its dialog`: the screenshot shows every monitor, so a click would
    land on the wrong one.
  - **Typing.** Characters go as keysyms: a character with a keysym of its own (é, €, α) as that one, every other one
    as its Unicode keysym. GNOME and KDE type a keysym only if the keyboard layout you are in now has a key for it,
    and drop any other without a word, so before the first key of a type step the client reads that layout through
    XWayland (the keyboard map and its active group) and types the text only if every character is on it; otherwise
    it types nothing of it and says `Your keyboard layout has no key for ü, €, and your desktop types only what the
    layout has, so Sleutel typed nothing.` Where it cannot read the layout (no XWayland), it types only plain letters,
    digits and signs (ASCII) and says so for anything else; on a layout without Latin letters (Russian, Greek) the
    desktop may still drop those letters without a word there, so switch to a Latin layout before Sleutel types. In a
    third or fourth layout (us,de,ru with ru on), which the X core keyboard map that the client reads through XWayland
    does not hold, the client cannot tell which keys the layout has, not even for plain letters, so it types nothing
    and presses no key, and the step says
    `Sleutel cannot read the third or fourth keyboard layout you are in, and your desktop types only what that layout
    has, so Sleutel typed nothing. Switch to your first or second layout and ask again.` (for a key step: `... presses
    only keys that layout has, so Sleutel pressed nothing of this step. ...`). With Caps Lock on, the desktop would
    turn the case of each letter, so the client sends the other case of such a letter and it comes out as asked; a
    letter whose case Caps Lock would turn in a way the client cannot tell (one on the third level, AltGr) is not
    typed, and the step says `Caps Lock is on, ...`. Keys and chords (Ctrl+A) go as their keysyms, modifiers let go
    at the end, also when a batch stops half way; a key step the layout has no key for (Ctrl+A while a Russian layout
    is on) is pressed not at all and names the key. XWayland hears which layout is on and whether Caps Lock is on from
    the desktop while one of its windows has the keyboard, so after you switch the layout in another app it may still
    say the one before; the owner's checklist covers that.
  - **Taking the choice back.** Turn the mouse and keyboard Off in the Terms page: the client forgets the restore
    token, so the desktop asks again the next time. Or take it back in your desktop's privacy settings where it lists
    remote interaction, or end the sharing in GNOME's top-bar mark while Sleutel acts. The desktop keeps a remembered
    choice under the restore token, not under the app id, so to remove every one of Sleutel client's in a terminal, go
    over the portal's table:
    `for t in $(gdbus call --session --dest org.freedesktop.impl.portal.PermissionStore --object-path /org/freedesktop/impl/portal/PermissionStore --method org.freedesktop.impl.portal.PermissionStore.List remote-desktop | grep -o "'[^']*'" | tr -d "'"); do gdbus call --session --dest org.freedesktop.impl.portal.PermissionStore --object-path /org/freedesktop/impl/portal/PermissionStore --method org.freedesktop.impl.portal.PermissionStore.DeletePermission remote-desktop "$t" io.github.ivenge.sleutel; done`
- **Taking over.** A Wayland desktop does not tell an app when you use the mouse or keyboard yourself, so moving them
  does **not** stop Sleutel there, unlike on X11, Windows and the Mac. The Terms page says so (`Your desktop does not
  tell Sleutel when you use the mouse or keyboard yourself, so moving them does not stop it here: press the stop key
  your desktop set (Ctrl+Alt+Shift+Escape), or end the sharing that your desktop shows while Sleutel acts.`, with the
  key the desktop named, or `stop it in the tray menu` where it bound none). What the client does hear is
  the desktop ending its session: ending the sharing in the desktop's mark counts as taking over, and the batch stops
  as it does when you take over elsewhere (with the pause of the terms after a take-over).
- **The stop key.** Where the desktop has the GlobalShortcuts portal (KDE Plasma 6 and recent GNOME), the client
  asks it at its start to bind Ctrl+Alt+Shift+Esc as `Stop Sleutel and pause it on this computer`; the desktop shows
  its own dialog for that the first time, and may let you pick another key. The Terms page and the tray line name the
  key the desktop says it bound (its `trigger_description`, such as `Ctrl+Alt+Shift+Escape` or the one you picked),
  and follow it when you change it in the desktop's settings; the key stops and pauses Sleutel wherever you are, as
  on X11. A desktop that binds it to no key, or takes it back, counts as one that did not bind it: there, and where
  there is no such portal, Ctrl+Alt+Shift+Esc reaches the client only while one of its own windows has the keyboard
  (an X key grab through XWayland), so the tray line says `Stop it in the tray menu.` while Sleutel uses the screen,
  and the Terms page says so.
- **Sway, Hyprland and the other wlroots desktops.** No mouse and keyboard: xdg-desktop-portal-wlr and -hyprland have
  no RemoteDesktop with a dialog, so the Terms page says `This desktop has no way for an app to use the mouse and keyboard with your consent,
  so this is not available here yet.` and a batch there is refused with those words.

**The owner's checklist** on GNOME 50 and KDE Plasma 6.x: the dialogs, "remember", the GNOME top-bar mark, the restore
token after a restart, absolute clicks landing right at scale 125 %, the client's own window through XWayland.

For this version of that list, on GNOME 50 and on KDE Plasma 6.x, each signed in on Wayland:
1. The dialogs: the first screenshot shows the desktop's own dialog after the client's question; Allow gives the
   picture, Deny gives `refused by your desktop` with the way to allow it again in the page, and a dialog left alone
   for 60 seconds goes away; with the dialog open, Stop in Sleutel (or the stop key, or Off) closes it and no picture
   is sent.
2. "Remember": after Allow, a second screenshot (and one after the client restarts) shows no dialog; the choice shows
   in the desktop's privacy settings under Sleutel client, and taking it back there (or with the `gdbus` line above)
   makes the dialog come again.
3. The app id: `busctl --user` or `gdbus` shows the portal knows the client as `io.github.ivenge.sleutel` (the dialog
   names "Sleutel client"); with the `.desktop` file removed, the Terms page says the portal did not accept Sleutel
   client.
4. The client's own window through XWayland: a question shows and answers with a click; a screenshot taken while a
   confirmation window of the client is open does not show that window; a click on Allow in its first second after it
   came back does nothing.
5. The picture file: no screenshot of the desktop's stays in `~/Pictures`, `~/Pictures/Screenshots` or `/tmp` after a
   screenshot of Sleutel's.
6. Sway (xdg-desktop-portal-wlr) and Hyprland (xdg-desktop-portal-hyprland): a screenshot works and the Terms page shows
   the line on the mouse and keyboard; on a desktop such as COSMIC the client runs commands only.
7. The mouse and keyboard's dialogs: a first batch shows the client's question, then the desktop's own dialog for
   remote interaction with its way to remember the choice (whatever GNOME or KDE calls it there); Allow lets the batch
   act, Deny and closing the dialog end it with `refused by your desktop`, and the desktop is not asked
   again in that batch.
8. The GNOME top-bar mark: it shows only while a batch acts and is gone when the batch ends, also after Stop, the stop
   key, a locked screen, a step not allowed and a quit in the middle; ending the sharing there stops the batch as a
   take-over.
9. The restore token after a restart: with "remember" chosen, a second batch shows no dialog of the desktop's, and
   neither does one after the client (or the session) restarts; after the mouse and keyboard are turned Off and on
   again in the Terms page, the dialog comes again; after the `gdbus` loop above (with the client quit, and started
   again), the dialog comes again as well.
10. Absolute clicks landing right at scale 125 %: with the display at 125 % (and at 150 %, and with a second monitor
    at another scale, left of the first), a click on a button seen in the picture lands on that button; with four
    monitors in a 2×2 grid and only one chosen in the desktop's dialog, a batch is refused as sharing other screens;
    typing `é €` in a text editor with a layout that has both (German, say) types them, and with a US layout types
    nothing and names them; typing `Ab` with Caps Lock on types `Ab`; with a second layout (us,ru) switched to the
    second while a Wayland app (GNOME Text Editor, Kate) has the keyboard, typing `ф` should type it (nothing at all,
    or `a`, means XWayland still said the first layout: write down which); with Caps Lock turned on while such an app
    has the keyboard, typing `Ab` should type `Ab` (`aB` means XWayland did not hear Caps Lock: write it down);
    pressing Ctrl+A does what it says, and with the Russian layout on is refused and names `a`; with three layouts
    (us,de,ru) and ru on, typing `ls -la` and pressing Ctrl+A are both refused with `Sleutel cannot read the third or
    fourth keyboard layout you are in, ...` and nothing comes out.
11. The stop key: the desktop's dialog for the shortcut shows at the client's start; once bound, the key stops and
    pauses Sleutel while another app has the keyboard, and the Terms page and the tray line name the key the desktop
    shows (also after you change it in the desktop's settings) and no longer say to use the tray.
12. A portal restart: with the client running, `systemctl --user restart xdg-desktop-portal`; the next screenshot and
    the next batch work, the portal knows the client as `io.github.ivenge.sleutel` again (as in item 3), and the stop
    key still stops Sleutel.
13. The screen locking while a batch types a long text: the typing stops within a fraction of a second and the batch
    ends as `locked`; the GNOME top-bar mark goes away.

## Windows

The Windows client runs on Windows 10 (1803 and later) and Windows 11, for amd64 and arm64.

**Download and start.** Download `sleutel-client-windows-amd64.zip` (or `-arm64.zip` for an ARM computer) from the
release that Settings › Computer › Paired devices › **Get the Sleutel client** opens, check its sum against
`manifest.json`, unzip it and run `sleutel-client.exe`.

- **Windows protected your PC** (SmartScreen) shows for a build that is not signed, or new: choose **More info** ›
  **Run anyway**.
- If Smart App Control is on, Windows refuses unsigned builds. Use a signed release.
- **If Microsoft Defender quarantines the client**: a new unsigned program that installs itself, starts at sign-in,
  takes screenshots, sends input and runs commands from a server looks like remote-control software to Defender.
  Restore it in Windows Security › Virus & threat protection › Protection history only if you downloaded it from
  Sleutel's own releases and its sum matches `manifest.json`; each release is sent to Microsoft's false-positive form
  before it is announced.

**The first start** shows the client's own first-run window (the same text as on Linux) with **Go on** and **Quit**.
Then it asks before it installs itself: `Install Sleutel client for you (no administrator needed)? It will start when
you sign in.` with **Install** and **Run once without installing**.

- **Install** copies the program to `%LOCALAPPDATA%\Programs\Sleutel client\sleutel-client.exe`, names it in your own
  Run key (`HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run`, value `Sleutel client`), starts the
  installed copy and ends. Windows lists it in Settings › Apps › Startup, where you can switch it off. No service and
  nothing that needs an administrator. The downloaded file can then be deleted.
- **Run once without installing** runs it from where it is; it asks again at its next start. Such a copy never starts
  at sign-in: **Start the client when I sign in** works once the client is installed.
- Windows 11 puts a new tray icon in the hidden part of the tray, so the first run of the installed client says:
  `Windows may hide the Sleutel icon. To see it always: Settings › Personalization › Taskbar › Other system tray icons
  › Sleutel client.` with a button that opens that page.
- When it is not paired, it opens its Terms page in your browser, which pairs too.

**What you see of it** is what the Linux client shows: the tray icon (grey when paused or not connected, blue when
idle, amber while asking or while programs are left running, red while acting) with the client's line as its tooltip
and the same menu (**Stop and pause** or **Resume…**, **What Sleutel did**, **Terms…**, **Unpair…**, **Unpair and
remove…**, **Quit**, and **End them** while programs are left running); notifications as Windows notifications; the
question and confirmation windows; the frame and the stop key. A left click on the icon, or Enter on it, opens the
Terms page once. A second start opens the Terms page of the client that runs, and ends.

- **The start check**: `sleutel-client.exe` refuses to start with an elevated token, or with a token it cannot read
  whole, with the text `Sleutel client does not run as administrator (or root), because every command it runs would
  then have those rights. Start it as yourself.` It also refuses a token above medium integrity and LocalSystem's.
  It runs once per user (a named mutex).
- **The program** is one of the Windows desktop: it opens no console window at sign-in. Its manifest (written by
  `tools/winres` when `clients/build.sh` builds it) asks for no administrator (`asInvoker`) and makes it
  per-monitor-v2 DPI aware, so that every coordinate is a physical pixel; its version information names it `Sleutel
  client`, as Windows' lists show it. The client also sets its DPI awareness at its start, for a build without the
  manifest.
- **Commands**: in PowerShell (`powershell.exe -NoLogo -NoProfile -NonInteractive -Command`, with
  `[Console]::OutputEncoding=[Text.Encoding]::UTF8;` in front, never `-ExecutionPolicy Bypass`), or `pwsh`, or
  `cmd /d /s /c`, each from its own place under Windows' folders. Each command runs in a job object that ends every
  program in it when it is closed and lets none leave it; the command starts suspended and runs only once it is in
  its job. The limit, Stop and the stop key close the job. Programs a command leaves running are counted (`left`),
  shown, and ended by **End them**, by the stop key, or when the client ends. A program started through Explorer,
  the Task Scheduler, WMI, COM, or a `shell:` or `ms-*:` address (Start-Process, Invoke-Item, Process.Start,
  rundll32, WScript.Shell) is outside the job; the risk list asks first for those usual ways, also when the program
  is named by its path or with `.exe`, but not for an address of another scheme (`calculator:`) nor for what a
  variable holds (it asks about Process.Start of a variable). The question says
  `PowerShell, in C:\Users\you\Sleutel:` and `If this command needs administrator rights, Windows asks you on this
  computer.`
- **What it keeps**: the terms and the keys in `%APPDATA%\Sleutel client\` (the keys protected with DPAPI for you
  alone; the folder watched while the client runs, and held so that no other program can rename or remove it then; a
  watch that stops hearing turns everything off and pauses, as a change of the terms does), the log, the marks and the socket of the command line in
  `%LOCALAPPDATA%\Sleutel client\`, and the program in `%LOCALAPPDATA%\Programs\Sleutel client\`.
- **The screen and the mouse and keyboard**: screenshots of the whole virtual screen (every monitor, also one left of
  or above the main one) with GDI, fitted as on Linux, with the blanked apps and every window of the client's own
  black. The mouse and keyboard with `SendInput`, as any program of yours can: text is typed as the characters it is,
  whatever the keyboard's layout, and keys go as their keys. Before each click it looks at the window under the point,
  and before each key at the window in front, and refuses:
  - while Windows shows its secure desktop (a UAC prompt, Ctrl+Alt+Del, the sign-in screen): `secure-desktop`;
  - a window that runs as administrator, or whose process the client cannot read (Task Manager, an installer):
    `elevated`. Windows itself drops such input without a word; the client says so instead;
  - a window of the client's own, or one whose title starts with `Sleutel client:`: `own`;
  - a console window, Windows Terminal, the Run dialog, Task Manager's Create new task, the Start menu, Windows Search,
    PowerToys Run, ConEmu (and Cmder) and Tabby are terminals: a click or typing there is decided as a command too.
    File Explorer runs what is typed into its address bar: typing and keys there are decided as a command, a click
    there is a click.
  - and where Windows does not let the client hear the mouse and keyboard (its low-level hooks), it does not use them:
    `no-input`, with `the client cannot hear when you use the mouse or keyboard yourself, so it does not use them`.
- **The client's own windows**: the first-run window, the question before it installs itself, the questions and the
  confirmations, drawn by the client itself as on Linux, on the monitor the pointer is on, at the whole multiple of
  their size nearest to that monitor's scale and your text size (Settings › Accessibility › Text size). They have no
  button that another program could press with a message: a button acts only on your own press and release over it,
  seen by the client's low-level hooks without the injected flag, on the window that is on top at that point (one
  press never answers two of the client's windows), not in the window's first second, and not while another window
  covers it (one of the client's own as well, as its tray hint). Where a window of another program that lets every
  click through lies over it (the overlays of graphics drivers, game bars and recorders), a click can only say No and
  the window says `Another program's window lies over this one, so a click here can only say No.`: Tab, the word and
  space still allow. A button other than the default counts only while the window shows what the client drew there,
  read back at the press; the window is painted anew every 200 ms. Enter and Escape say No. They are kept out of
  screenshots and screen sharing (`SetWindowDisplayAffinity`, from Windows 10 2004; before, they and the frame are
  black in captures, and the frame is hidden for the moment of each screenshot), and black in Sleutel's own anyway.
- **While Sleutel acts**: a red frame round every monitor with the label `Sleutel is using this computer ·
  Ctrl+Alt+Shift+Esc stops it`, kept out of captures and letting every click through; the stop key
  Ctrl+Alt+Shift+Esc; and the take-over: a move, a click or a key of yours that no program sent stops the batch.
  A locked screen refuses, as on Linux.

**Uninstall**: the tray menu's **Unpair and remove…**, or `sleutel-client uninstall` in a terminal. It unpairs (and
tells Sleutel), removes the keys, the terms, the log and the Run value, and removes its program folder a moment after
it has ended (a program that runs cannot be removed on Windows; a hidden `cmd` waits two seconds, and five more where
the folder is still there). A copy run once from elsewhere is yours to delete;
it says so.

**In a terminal**: the program writes to the terminal it was started from, but `cmd` does not wait for a program of
the Windows desktop: use `start /wait sleutel-client terms` in `cmd`, or `sleutel-client terms | Out-Host` in
PowerShell.

**The tests that need Windows** run on GitHub's `windows-latest` from `clients/ci/windows-tests.yml` (tag `wintest`):
copy it once with `mkdir -p .github/workflows && cp clients/ci/windows-tests.yml .github/workflows/`. Here, the pure
parts are tested with `go test ./...` (the layout of the client's windows over a given DPI and text size, the tray's
texts, pictures and menu, the start's plan, the resources read back), the Windows files are checked with `GOOS=windows
go vet ./...` and `GOOS=windows go vet -tags wintest ./...`, and `test/client/windows-release.test.js` reads the zips
`clients/build.sh` makes. The runner has nobody at its keyboard: that your own press answers a question, and that your
own move stops a batch, are tested over given hook events only (`internal/ui/win/gate_test.go`), and that one press
answers one window, that an overlay leaves the mouse only No and that a drawing over a question is seen, over given
windows and pixels (`internal/ui/win/cover_test.go`), and on a real PC by the checklist below.

**The owner's checklist on a real PC** (§8 P7):
- SmartScreen and Smart App Control with an unsigned and a signed build; Defender with a fresh unsigned build, and the
  false-positive submission.
- The first start: the first-run window, **Install**, the copy in `%LOCALAPPDATA%\Programs\Sleutel client`, the entry
  in Settings › Apps › Startup named Sleutel client, the installed copy started; a sign-out and sign-in starting it;
  **Run once without installing** asked again at the next start.
- The tray hint, its button opening the taskbar settings, and the icon listed there as Sleutel client; the icon's
  colours, its tooltip, its menu, a left click opening the Terms page; a notification; Explorer restarted (the icon
  comes back).
- Pairing from the Terms page; the Terms page saying `As you, in PowerShell, starting in C:\Users\…\Sleutel.`
- An elevated start refused with the text; a command that starts a program, ended by Stop; a UAC prompt from a
  command, answered at the PC; a click on Task Manager (run as administrator) refused as `elevated`; nothing typed
  while a UAC prompt shows.
- The question window answered with the mouse, and with Tab, the word and space, and not by Enter; at 100, 150 and 200
  percent and with a larger text size, on a second monitor with another scale.
- With the first-run tray hint open over a question, a click on the hint's button answers nothing in the question.
  With an overlay on (the NVIDIA, AMD or Xbox Game Bar overlay, or a recorder's), the question says a click can only
  say No, Allow once by the mouse does nothing, and Tab, the word and space allow.
- Typing into File Explorer's address bar refused as `terminal` while Run commands is Off, and a click on a file in it
  asked about as a click.
- On Windows 10 1809 (LTSC 2019) or 1909, if one is at hand: the frame black in a capture by another program and not
  in Sleutel's screenshots.
- The frame on every monitor and not in a screenshot; the stop key during a batch; a move of the mouse during a batch
  stopping it (take-over); a click at the edges of a second monitor left of or above the main one landing where the
  screenshot shows.
- `sleutel-client terms` in PowerShell and in cmd; **Unpair and remove…**, and the program folder gone after it.
- Files (P11): a folder added on the Terms page, and the client's window naming it and its path; a read and a write in
  it; a junction inside it that leads out (`mklink /J`) refused as `not-in-folders`, and one that leads to another part
  of it followed; a folder of OneDrive with files only online (their placeholders read, and one being downloaded);
  `.lnk`, `.url` and `desktop.ini` never written; a name written as `REPORT.EXE` refused; a path longer than 260
  characters read; a folder on a mapped network drive chosen, and its real path kept as `\\server\share\…`.

## Mac

The Mac client runs on macOS 14 and later, on Apple silicon and Intel: one app, `Sleutel client.app`, whose program
holds both. It runs **commands**, sees the **screen** and uses the **mouse and keyboard** after you allow them in
macOS, asks in **windows of its own**, shows an **icon in the menu bar**, and has the frame and the stop key.

**Download and start.** Download `sleutel-client-macos.zip` from the release that Settings › Computer › Paired devices
› **Get the Sleutel client** opens, check its sum against `manifest.json`, unzip it, move `Sleutel client.app` to
Applications, then open it.

- If the build is not notarized, macOS refuses the first start. Go to System Settings › Privacy & Security and press
  **Open Anyway**. A build signed ad hoc, or not signed at all (`clients/build.sh` without `rcodesign`), needs this;
  a notarized one opens at once.
- After an update of a build that is not notarized, macOS asks once whether Sleutel client may use its Keychain items,
  and the grants of Screen Recording and Accessibility must be given again: to macOS it is a new program.
- The first start shows the client's **first-run screen** in its own window (the same text as on Linux and Windows,
  with Control+Option+Shift+Esc as the stop key): **Go on** or **Quit**.
- When it is not paired, it opens its Terms page in your browser, which pairs too.
- The bundle id is `io.github.ivenge.sleutel` (`AppID` in `clients/desktop/internal/app/app.go`). It is the owner's
  choice (open question 3 of the design) and must not change after the first release: macOS keys your grants, the
  Keychain items and Login Items on it.

**The client's own windows.** Questions, the confirmation before a term widens, Resume, pairing and the first-run
screen are the client's own macOS alerts, titled `Sleutel client: question` or `Sleutel client: confirmation` (black
in Sleutel's screenshots, and never clicked or typed in by Sleutel):

- The text is in a scrolling box in Menlo, as plain text: `<b>` or `&amp;` shows as typed, every character that is
  hard to see shows as a mark such as `⟦U+202E⟧`, and a command has line numbers and `N lines, M characters` under
  it. The amber line under the box says why it asks again, and the last lines count down the time.
- **Don't allow** (or Cancel, Stay paused, Quit) is on the right and is the default: Return says No.
- **Only your own click answers**: a button acts only when the click that pressed it came from your mouse or trackpad
  (macOS gives such an event no program as its source), went down and was let go on that button, at least a second
  after the window showed or came to the front, and while no other program's window lies over the button. The
  window records each press it receives, so a press on Don't allow (or in the text) that you drag onto Allow and let
  go there answers nothing, and neither does a press made in the window's first second. A press through the
  Accessibility interface (VoiceOver, AXPress, a script), a click another program posts, and the keyboard do nothing;
  the keyboard only says No: `Allow with the mouse: the keyboard only says No.`
- The window stays above other apps' windows, also when another app is in front; it is on every Space.

**The menu-bar icon** shows that the client runs: a key, in the menu bar's own colour while all is quiet, grey while
paused or not connected, amber while it asks or while programs from Sleutel commands are still running, red while
Sleutel acts. Its menu starts with the client's line (`Sleutel client: connected to sleutel.example.org. Nothing is
happening.`), then **Stop and pause** (or **Resume…**), **What Sleutel did**, **Terms…**, **Unpair…**, **Unpair and
remove…**, **Quit**, and while there are any, **2 programs from Sleutel commands are still running › End them**.
Resume… and Unpair… open the client's own window first, because any program can click a menu.
- macOS can hide menu-bar items (too many, or a notch). The Terms page says: `If you do not see the Sleutel icon in the
  menu bar, macOS has hidden it: System Settings › Menu Bar.`

**Notifications** are macOS's own: macOS asks once whether Sleutel client may show them. If you say no, the Terms page
says `macOS does not show the Sleutel client's notifications. To see them: System Settings › Notifications › Sleutel
client.` Without them you still see the line in the menu bar and the frame while Sleutel acts.

**In Terminal.** The subcommands (`sleutel-client terms`, `pause`, `log`, `unpair`, `uninstall`) run in Terminal as on
Linux: `"/Applications/Sleutel client.app/Contents/MacOS/sleutel-client" pause`. Started with `run` or `pair` from
Terminal, the client opens its own windows and its menu-bar icon as when it is opened from Finder.

**Commands** run as you, in zsh (`/bin/zsh`, or the shell the terms name), starting in `~/Sleutel`:

- without your start-up files (`~/.zshenv`, `~/.zprofile`, `~/.zshrc`), as on Linux, so that a file one command writes
  in your home folder is not read by the commands after it. The PATH is the one Terminal's login shells get from
  `/etc/paths` and `/etc/paths.d`. A folder you add in `~/.zprofile` (Homebrew's `/opt/homebrew/bin`) is not on it:
  name programs there by their whole path, or list the folder in a file of `/etc/paths.d`.
- with their responsibility disclaimed: `Commands that Sleutel runs do not get the screen and keyboard rights you give
  Sleutel client. When a command wants them, macOS asks you.` A command that wants your Documents folder, the screen
  or the keyboard gets macOS's own question, naming the command. The client does not take this on trust: it asks
  macOS which program answers for each command it starts (and for a short program at its own start). Where this Mac
  cannot start a command that way, or macOS shows that a command does not answer for itself, the Terms page says
  instead: `On this Mac, commands can use the screen and keyboard rights you gave Sleutel client.`, and the log says
  why.
- in a process group of their own. **Stopping commands**: Stop, the time limit and the stop key end that group, every
  program the client saw under the command, and every program of yours that started after the command and carries
  the command's marks (`SLEUTEL_JOB`, `SLEUTEL_OWNER`) in its environment, so that a program that double-forks out of
  the group (with `setsid` or `setpgrp`) is still found. The client reads the process table every second while a
  command runs, and at once when a program it follows forks. What still runs when the command ends is counted and
  listed, and **End them** ends it. A program that clears its environment and leaves the group within a moment can
  still escape; the risk list asks first for the usual ways (`nohup`, `setsid`, `disown`, a line ending in `&`, zsh's
  `&!` and `&|`, `launchctl`, `LaunchAgents`, `open` with something to open, also after `if`, `!`, `env`, `nice`, a
  variable set before it, `xargs`, find's `-exec` or `sh -c`, and in quotes, `osascript` telling an app what to do or
  running a script file, `brew services start`, and code that calls `setsid` or `setpgrp` or starts a detached child).
  As a Mac's disk does not tell capital letters from small ones, `OPEN`, `Osascript` or `/usr/bin/NOHUP` count too.
  So that a long command is read at once, it reads at most eight command words, options or option values in a row
  (`xargs -n 1` is two), and a variable's value with no more than three `(`, `{` or `` ` `` after its first.

**What macOS asks for**, and where you give it (Run commands alone needs none of them):

- **Screen & System Audio Recording**, for See the screen: System Settings › Privacy & Security › Screen & System Audio
  Recording, turn on Sleutel client, then quit the client and open it again. macOS asks again every month.
- **Accessibility**, for Use the mouse and keyboard: System Settings › Privacy & Security › Accessibility (on macOS
  27.3 and later the pane may be named System & App Protection Override, and macOS may offer **Choose Apps** or **Ask
  First**; the client respects both as they are), then quit the client and open it again.
- The mouse and keyboard need **Screen & System Audio Recording** too: without it macOS hides the names of other
  programs' windows, and the client must see where its own Terms page is before it clicks or types.
- `macOS asks you itself, once for each. Sleutel cannot grant these for you. macOS asks again about screen recording
  every month.`
- The Terms page says for each whether macOS allows it, as macOS answered when the client started, and for each one
  that is missing has a button that asks macOS to show its own question (macOS shows it once) and opens its pane of
  System Settings. Nothing is granted there: macOS asks you. After you allow one, quit Sleutel client and open it
  again: macOS tells a program about a new permission only when it starts.
- Where one is missing, Sleutel is told `Refused by macOS` with what is missing, before anything is asked or done; the
  terms on this Mac still decide first.

**The screen and the mouse and keyboard.** They are used only after the terms on this Mac allow it, as on Linux and
Windows, and only while the client runs from its app (opened from Finder or started in Terminal), whose main thread
runs macOS's event loop for the frame and the stop key:

- A screenshot is `/usr/sbin/screencapture -x -t png -D n` of each display, into a folder of the client's own that is
  removed at once, put together where the displays stand (a display left of or above the main one, Retina and others
  side by side, at the largest scale), then fitted as on Linux. The client's own windows, its Terms page in the browser
  (by its title) and the apps you blanked are black; the frame is hidden for the moment of the capture.
- Clicks, typing and keys are CoreGraphics events posted as any program you allowed under Accessibility can. Text is
  typed as the characters themselves, whatever the keyboard's layout; keys are pressed by their key on the layout you
  chose. Each key goes only to the window it was decided for: when another window has the keyboard, nothing more is
  sent. What is held down is let go of at the end, also when a step stops half way.
- While Sleutel acts, a red frame of 4 points runs round every display, with `Sleutel is using this computer · ⌃⌥⇧⎋
  stops it` in the top right corner of the main one. The frame takes no click.
- **The stop key** is Control+Option+Shift+Esc; it works wherever you are, also when Sleutel's server cannot be reached.
- **Taking over**: while Sleutel acts, the client listens for your own mouse, keyboard, trackpad and pen (an event tap
  that exists only for the seconds of a batch, under the Accessibility grant input needs anyway); when you move the
  mouse, type, pinch, swipe or rotate on the trackpad, or bring a tablet's pen near, Sleutel stops. Where macOS gives no tap, the client does not use the mouse and keyboard.
- On a locked screen, or while another user's session has the screen, nothing is seen or done.

**Keys and terms.** The device key, the key that seals the terms, and the terms themselves are items of your login
keychain, named `Sleutel client: device-key`, `Sleutel client: terms-mac` and `Sleutel client: terms` in Keychain
Access. Their access list names the client's program, so another program that asks for them makes macOS ask you. A
change of the terms that the client did not make turns everything off and pauses the client, as on Linux. Where macOS
gives the client no Keychain to use, it keeps them in files and says so.

**Start at sign-in.** While **Start the client when I sign in** is on (it is, by default), the app registers itself
with macOS (`SMAppService`), which shows **Background Items Added**; switch it off there or in System Settings ›
General › Login Items & Extensions. Only the app in a bundle starts at sign-in: run from anywhere else, the Terms page
says so.

**Uninstall**: `sleutel-client uninstall` in Terminal (or **Unpair and remove…** on the Terms page) unpairs, removes
the Keychain items, the log, the folders below and the start at sign-in, and resets what macOS allowed Sleutel client
(`tccutil reset All` for its bundle id). Then check System Settings › Privacy & Security, and move the app to the
Trash.

**What the Mac client keeps:**

| Where | What |
|---|---|
| your login keychain, service `Sleutel client` | the device key, the MAC key of the terms, and the terms, the settings and which Sleutel it is paired with, under the MAC |
| `~/Library/Application Support/Sleutel client/` | the lock that keeps the client to one run per user, the mark of a running command, its socket; without a Keychain also the keys and `terms.json` |
| `~/Library/Logs/Sleutel client/log.jsonl` | the local log |
| `~/Sleutel` | the folder commands start in (they can reach everything you can, not only that folder) |

**The tests that need a Mac** run on GitHub's `macos-latest` from `clients/ci/macos-tests.yml` (tag `mactest`): copy
it once with `mkdir -p .github/workflows && cp clients/ci/macos-tests.yml .github/workflows/`. It vets every file,
runs the pure tests and the `mactest` tests (the Keychain item of the terms, a command spawned with its
responsibility disclaimed answering to macOS for itself and getting no screen picture without its own grant, Stop
ending a command's children and a program that double-forked out of its group, a
release build refusing to start as root; screencapture showing a test window and blacking the client's own, the
window list and the focus, CGEventPost clicking and typing into a test window, the frame and the client's own windows
kept out of the shot, the take-over tap hearing another program and not the client, the stop key, the lock, the
grants and the keyboard's layout; the client's own window, which a press through performClick: (what AXPress does),
a click this program posts and a press dragged onto Allow do not answer, a question that ends as No when its time is up, the menu-bar item's
line, no notifications outside an app, and the test hook's answer; a test that needs a grant the runner lacks skips
and says which), shows the first hour's probes (also NSApplication, NSStatusItem and NSAlert with an accessory view
through purego), shows the first-run screen in the client's own window with the test hook, lays out the bundle as `clients/build.sh` does, signs it ad hoc with `codesign --force --deep --sign -`,
checks it with `codesign --verify --deep --strict`, and starts and ends it. Here, every decision is tested with `go
test ./...` (the start check, the places, the Keychain's items over a stand-in, the command line and its environment,
the programs of a command in a given process table, the same follower of a command's programs on real Linux
processes; the displays' space and the point Quartz clicks for every pixel, the screenshot put together from each
display's, the window list, the focus and the lock from given dictionaries, typed text as UTF-16 chunks, every key
name as a virtual key code or none, the chords, the take-over decision over given tap events, the frame's places and
the grant texts; the texts of the client's windows and of its menu, the size of each window's box for a text size,
which press of a button is the person's, the menu-bar icon of each state, and whether another window covers a
button), the Mac files are checked with `GOOS=darwin go vet ./...` and `GOOS=darwin go build ./...` for arm64
and amd64, and `test/client/macos-release.test.js` reads the zip `clients/build.sh` makes.

**The owner's checklist on a real Mac** (macOS 14, 15 and 27.3; §8 P8):
- The Gatekeeper path of an ad-hoc and of a notarized build: Open Anyway for the first, none for the second.
- A start as root refused with the text; a second start ending at once; the first-run screen in the client's own
  window, with Go on and Quit.
- The client's own windows: a click on Allow answers; a click within the first second, a click while another app's
  window (or a notification banner) lies over the button, Return on Allow after Tab (with Full Keyboard Access on),
  VoiceOver's press (Control+Option+Space) on Allow, a press on Don't allow (or in the text) dragged onto Allow and
  let go there, then VoiceOver's press on Allow within half a second, and `osascript -e 'tell application "System
  Events" to click button "Allow once" of window 1 of process "Sleutel client"'` do not; Return says No; a long command scrolls; the
  window stays in front of Safari and on another Space; the countdown runs.
- The menu-bar icon: light and dark menu bar; grey, amber and red; the menu's line and items; Resume… asking in the
  client's own window; End them; hidden behind the notch, and the Terms page's line about it.
- Notifications: macOS's question at the first start; a notification for a command run under a grant; switched off in
  System Settings › Notifications, and the Terms page's line about it.
- Pairing from the Terms page; the Terms page saying `As you, in zsh, starting in ~/Sleutel.` and `When a command
  wants the screen or the keyboard, macOS asks you.`
- A command that lists `~/Documents`, getting macOS's own question naming the command (not Sleutel client), and
  `screencapture` from a command getting no picture until the command is allowed in Screen Recording.
- A command that starts `sleep 600 &`, counted as left and ended by End them; a command stopped from the page, with
  its children gone (`ps -ax`); `perl -e 'use POSIX; exit if fork; setsid(); exit if fork; sleep 600'` (asked about
  first, then allowed) counted as left and ended by End them and by the stop key.
- The Keychain: the three items in Keychain Access; the question after an update of an ad-hoc build; a terms item
  changed with `security add-generic-password -U` turning everything off.
- Start the client when I sign in: Background Items Added, the entry in Login Items & Extensions, a sign-out and
  sign-in starting it; off again removing it.
- `sleutel-client uninstall`: the items gone from Keychain Access, the entries gone from Privacy & Security.
- Each grant, and the client's texts before and after it: the Terms page's lines and buttons, macOS's own question
  from the button (once), `Refused by macOS` in the page while one is missing, and the client working after it was
  quit and opened again.
- The monthly Screen Recording question; 27.3's Choose Apps and Ask First (`Refused by macOS` when they refuse), and
  which pane governs CGEventPost there (the probe in the workflow's log says what macOS answered).
- The purple dot and the Live Activity while a screenshot is taken.
- Screenshots on two and three displays, one of them left of or above the main one, Retina and not: clicks land where
  the model pointed; the client's own windows, its Terms page and the blanked apps black; no frame in the shot.
- Typing into Terminal refused while Run commands is off; typing é, 😀 and a tab into TextEdit; cmd+a and ctrl+a on
  a US and an AZERTY layout; the wheel up, down, left and right (that left and right scroll the way they say).
- The frame on every display and Space, the label's place under the menu bar (a MacBook with a notch too).
- The stop key, also with the server unreachable, and its notification naming the menu in the menu bar; the
  take-over (your own mouse, a pinch or a swipe on the trackpad stops Sleutel at once); the lock
  (nothing seen or done on a locked screen or with another user's session in front).
- Files (P11): a folder in Documents, Desktop and Downloads added, and macOS's own question naming Sleutel client (the
  bundle has no folder texts of its own yet, so macOS asks in its own words); a folder on an external disk and on a
  network volume; iCloud Drive (`~/Library/Mobile Documents`) chosen and read while the rest of `~/Library` is refused;
  an alias inside a folder read as the small file it is, never followed; `Report.App` and `x.command` never written; a
  write on APFS with a name in NFD and in NFC.

## Android

The Android app, **Sleutel client** (`io.github.ivenge.sleutel`, the same name as the Linux app id), is the design's step
P10 (DESIGN device-control §6.5): **Run commands** through Termux, which Stop can end; **See the screen** and **Tap and
type** through the app's accessibility service; questions announced by a notification whose only action is Don't allow
and answered in the app's question screen; the persistent notification with Stop and Pause (closing it pauses), and the
frame with its **Stop Sleutel** button while Sleutel acts on the screen; the setup screens with the battery step, What
Sleutel did, and Unpair. None of the app has run on a phone yet (there is none here, and no emulator): every decision it
takes is in the core and tested on the JVM, and what only a phone shows is in the owner's checklist below. Until the
owner has run the checklist's first item, the Termux probe, Run commands ships as the design writes it.

What the app does now (`android/app`, package `io.github.ivenge.sleutel`):

- **Its screens**, each with `FLAG_SECURE` (black in any screenshot, Sleutel's own included): What this app is (the first
  start; Go on or Quit), Pair, Terms, Setup checks, What Sleutel did, About, the question screen and the app's own
  confirmation. They are plain Android views made in code; the app carries no library.
- **Pairing** in the app's own screen first: the address and code from **Settings › Computer › Paired devices › Pair a
  device…**, or the pairing link as the address. The app asks in its own confirmation, makes a new key in the Android
  Keystore (EC P-256; it signs there and never leaves it), posts the pairing with its proof, shows the check code of that
  key to compare with the page, and waits for the confirm there. A new pairing starts with everything off.
- **The connection**: a foreground service of type `specialUse` (its property says `Keeps the connection to the user's
  own Sleutel server, which asks to use this phone.`), holding the long-poll of PROTOCOL.md with HttpURLConnection and
  signed headers. Its persistent notification is the indicator: its line says what Sleutel does here, its actions are
  **Stop** (ends what runs, pauses) and **Pause**, and closing it (Android 14 and later let you) pauses and says
  so in the design's words. **Stay connected to Sleutel** starts it again after a restart. A locked phone shows no
  command and no chat's name in any notification of the app, whatever **Sensitive notifications** is set to on the lock
  screen (Android shows them there by default, and it ignores the lock-screen setting an app gives its channels): the
  notices of what Sleutel did are secret there (they show in full once the phone is unlocked), the question's
  notification names neither, and while the screen is off or the lock screen is up the persistent notification's line
  leaves the chat out (`Sleutel client: running a command for a chat.`); the app writes it anew when the screen goes
  off or on and when the phone is unlocked.
- **The Terms screen** with the phone words of §1.9. A narrowing works at once, also from a notification; a widening
  (Resume included) only in the app's own confirmation, by a real touch, never while Sleutel works here or within 30
  seconds after. **Allow without asking until…** is offered for Run commands (at most 24 hours), and for See the screen
  and Tap and type while the accessibility service is on, as it draws the frame that shows when Sleutel acts. **Private
  screen** lists the apps to blank: **+ Add app** offers the apps the service saw in front (Android 11 and later show an
  app no list of other apps), adding one works at once, and taking one off (`Bank ×`) is a widening the app's
  confirmation asks first. The terms live in the app's private storage with an HMAC whose key the Keystore holds; a
  file changed by another program, or one the key no longer opens, leaves everything off and paused, and the app says
  so.
- **Questions**: a heads-up notification on the channel **Questions from Sleutel**, whose only action is **Don't allow**
  and which says only `Sleutel asks something on this phone. Tap to answer.`, locked or not. Tapping it opens the question screen,
  which needs an unlocked phone and holds the whole question (§1.6) with **Allow once**, **Allow this chat for 15
  minutes** and **Don't allow**. Its buttons act only on a real touch they saw themselves (never `performClick`, never
  while covered, never in their first second; hidden from other accessibility services on Android 14 and later), with
  one finger that stays on the button: a finger that slides off it (onto Don't allow, say) before it is let go, a second
  finger, or a press Android cancels answers nothing. Android 11 does not mark a touch another accessibility service
  sent, so there, while another service that can tap is on, the question screen and the app's confirmations take only
  their No and say why (`Android 11 does not let Sleutel tell taps of … from yours, so only Don't allow works while it
  is on.`). No answer in time is a No; the page's Stop closes the question.
- **Commands** through Termux's RUN_COMMAND intent with the core's extras and wrapper; the result comes back through a
  PendingIntent to the app's own receiver (stdout and stderr up to Termux's 100 KB, the exit code), then the output limits
  of the desktop client. Each call's PendingIntent is its own, named by the call and by this start of the app, so a
  result Termux sends for a command of an earlier start (the app's process ended meanwhile) is taken for no other job.
  The time limit and Stop send the second intent that ends the command's group; a Stop, a Pause, Run commands turned Off
  or an unpairing while the command is about to start (its state on its way to the server, or Termux making the app's
  folder before the first command after each start of the app, which can take seconds) sends nothing of the command to
  Termux: the app decides the job once more after both, right before it goes. No Termux, or no permission to send it
  commands, refuses the job with `no-termux` and the design's words; an error of Termux that is no refusal fails the
  job with Termux's own words. A command under a standing grant shows only in its notice (`Sleutel ran …`), so while
  Android shows none of the app's notifications (the permission refused, or the channel of the connection or of what
  Sleutel did turned off) it is asked instead, and the Terms screen says `Android shows no notifications of Sleutel
  client, so its questions cannot reach you and Sleutel runs no command here without asking. Allow notifications in
  Setup checks.`
- **Files**: its row on the Terms screen between Tap and type and See the screen (Off, Ask every time, or Allow without
  asking until a time at most 30 days ahead), with the folders by name and place, **Remove** for each (at once), and
  **+ Add folder**, which opens Android's own folder picker. The tree picked is kept with the access Android persists
  for it (reading and writing, no more), named as every client names a folder (`Documents`, `Documents (2)`, `Home` for
  the root of the phone's storage, after `This is your whole home folder. Sleutel could then read everything in it.
  Choose a folder inside it instead, or confirm.`), and added only after the app's own confirmation; the access goes
  back when the folder is removed, the pairing ends, or the tree never made it into the terms. A files job is decided,
  asked and answered as on a computer, in the same words; the app lists, reads and writes only through
  `DocumentsContract` and `ContentResolver` (no storage permission, no file path: `ManifestTest` holds it to that), makes
  a write whole under a new name before it takes the file's name, never writes a name that starts with a dot or an app
  package (`.apk` and the rest of `files-deny.json`'s phone rule), and leaves out of a listing a document only its own
  app can open. A folder whose access Android took back says so on the Terms screen, and a job there is refused.
- **The update notice** (P12): while the connection runs, ten minutes after it starts and then each hour whether a day
  has gone by, the app asks its server (`GET /api/client/version`) and GitHub's list of releases, as the desktop clients
  do and by the same rules (`protocol/vectors/update.json`, which the Go and the Kotlin tests both read). A newer version
  shows `Sleutel client 0.5.0 is available.` at the top of the Terms screen with **Open the release page** (GitHub's page
  of that release, in the browser) and **Not now** (that version only, also after the app starts again). While the
  Terms screen is not open it comes as a quiet notification of its own channel **Updates**, which opens the Terms screen.
  The app installs nothing itself and asks for no permission to install apps: you download `sleutel-client-android.apk`
  from the release page and install it, and Android installs it over the app only when the same key signed both. The
  check sends nothing of the phone's. The app also holds the release key's public half, read when it is built from
  `desktop/internal/proto/releasekey.go`, so every client has the same string; it checks nothing with it itself.
- **What Sleutel did**: the log on this phone only, newest first, with **Leave typed text out of this log** and **Clear
  the log** (asked first). **Unpair this phone…** (asked first) tells the server, deletes the Keystore key, and says to
  unpair it in Sleutel too when the server could not be reached.
- **Setup checks**: Termux and its permission, **Allow restricted settings** (Android 13 and later), the accessibility
  service (with Advanced Protection on, Android 16 and later, `Advanced Protection is on, so Android does not let this
  app see or use the screen. Commands still work.`), notifications and the battery, and on Android 11 another
  accessibility service that can tap, each done or not with a button to the right place. What Android asks itself
  (the Termux permission, notifications on Android 13 and later, the battery) is asked in Android's own dialog; the app
  never goes around it.
- **The accessibility service** (**Settings › Accessibility › Sleutel client**, which the person turns on after
  Android's own warning; its description there is `Lets your own Sleutel see the screen of this phone and tap and type
  on it, only as the terms in the Sleutel client app allow. A red frame with Stop Sleutel shows while it does.`). It
  asks Android for three things only: screenshots (`takeScreenshot`, Android 11), the windows and their accessibility
  trees, and gestures; on Android 13 and later it is also an input method, for fields that cannot be set. No key
  filtering, no touch exploration, and it is no accessibility tool. Only Android can bind it
  (`BIND_ACCESSIBILITY_SERVICE`). While it is off, the phone refuses the screen and tapping with `the Sleutel client
  accessibility service is not on`, after its terms decided.
- **See the screen**: `takeScreenshot(DEFAULT_DISPLAY)`, waited for. When Android says screenshots come too fast
  (`ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT`) the phone waits one second and tries once more; any other error is the
  step's words (`Android took no screenshot: an app on the screen does not allow them.` and the others of
  `Screenshots.words`). Before the picture is fitted, every window of a blanked app and of this app (its screens, its
  Stop Sleutel button) is painted black, so is a border of 4 px along the edges where the frame's red strips are
  (Android lists no window that takes no touch, so the core knows them by their place), while any app is blanked also
  a window whose app Android does not name, and the soft keyboard while the app it types into is black (its suggestions
  show what is typed there); a `zoom` paints the whole screen black first and only then crops its part. Then it is fitted as on every computer (1456 pixels and
  1568 tokens unless the job names others; JPEG 80 or PNG, the smaller, within 4 MB of base64), and the pictures of one
  batch stay within 24 MB together. **screen_text** is the screen as text from every window's tree, without the nodes of
  blanked apps and of this app and without what the picture paints black, a password field only named, at most 4,000
  nodes and 200 deep per window.
- **Tap and type**, each step decided by the terms at its own turn with what is on the screen then, as the Go client's
  batch: the window at the point (both ends of a swipe, and where a scroll's swipe starts) or the one with the input
  focus, a blanked app (`blanked`, named), this app (`own`, its name never said), Termux (decided as Run commands too,
  `terminal`). A touch on the soft keyboard (Android's input method window) is typing into the app that has the input
  focus, and is decided as that too: with Run commands Off no key that types into Termux is tapped, none that types into
  a blanked app or into this app (its Pair fields), and the question says `Tap at 327, 1200 on the keyboard, typing into
  Termux ⟵ typing into a terminal runs commands`. At the first step that asks, one question covers it and every later
  step that asks; a step it named is bound to the window it named, and another one there by its turn (of the same app
  too) is `changed`. A tap is a 50 ms touch, a double or triple tap two or three, `right_click` a long press 300 ms past
  the phone's own Touch & hold delay and at least 800 ms, `left_click_drag` a 600 ms swipe, `scroll` a 300 ms swipe of
  40 % of the screen per step whose finger then stays still 150 ms before it lets go, so the list does not fling on;
  every touch lands at least 5 px inside the screen's edges, off the frame's strips. The keys are Back, Home, Recents and
  Notifications (Android's global actions) and Return (the focused
  field's IME action, else Enter through the input method). Typed text goes into the field that has the keyboard, at its
  cursor or over its selection, with `ACTION_SET_TEXT`; a password field (whose text Android shows as dots), a field
  that refuses, or one the tree does not show takes it through the accessibility input method on Android 13 and later,
  and on Android 11 and 12 such a step fails with its words instead of replacing what is in the field.
- **What is never sent**: right before each touch, key and text, the core's guard checks again: nothing while a question
  or a confirmation of the app is open (the step is refused, `own`, with `Sleutel does not tap or type while it asks you
  something on this phone`), no touch whose path crosses a window of this app or a key of the soft keyboard while this
  app has the input focus, no key or text while this app has the input focus, nothing on the lock screen
  (`KeyguardManager.isKeyguardLocked`). A phone that locks while a step acts ends
  the batch at once as `locked`.
- **The frame**: four red strips of 4 px along the edges and the **Stop Sleutel** button below the status bar, drawn by
  the service as its own windows (`TYPE_ACCESSIBILITY_OVERLAY`, no `SYSTEM_ALERT_WINDOW`). It shows while Sleutel acts on
  the screen and goes 2 seconds after; as windows of this app they are black in Sleutel's screenshots (the strips by
  their place, as Android does not list them) and never tapped by it. **Stop Sleutel** and the notification's **Stop** end what runs, close an open question as a No, end every chat
  grant and pause; a batch they end says `takeover`. Android does not tell an app when the person touches the screen, so
  a touch of yours does not stop a batch by itself: Stop Sleutel, Stop in the notification and locking the phone do.
- **A batch's limits**, as on every computer: 60 seconds (the question's time not counted), 30 seconds without the
  server, its state every 10 seconds; a pause or See the screen or Tap and type turned Off on the phone ends it with its
  reason (`paused`, `off`). The persistent notification says `Sleutel client: using the screen for the chat “…”. Tap Stop
  Sleutel to stop.` while it acts.
- **The manifest asks for no more than the design names**: `INTERNET`, `FOREGROUND_SERVICE`,
  `FOREGROUND_SERVICE_SPECIAL_USE`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`,
  `com.termux.permission.RUN_COMMAND`, and `QUERY_ADVANCED_PROTECTION_MODE` (a normal permission, granted at install,
  that lets Setup checks say Advanced Protection keeps the service off, §2.7), and it may see one package, Termux. Only the launcher screen and the
  accessibility service (for Android alone) are open; no screen shows over the lock screen. `ManifestTest` checks all of
  this, that no notification can say Allow, and that gestures and keys are sent in one place; `check-release.sh` checks
  the permissions and the service's binding in the built APK again.

Not yet on the phone: **Make a new key** and the rotation every 90 days (§3.4), so the key lasts until the phone is
unpaired; and a Sleutel reached over `http://`: Android lets an app reach only `https://` servers unless it asks for
more, which this app does not, so Pair says `Android lets this app reach Sleutel only over https. Use the https address
of your Sleutel.`

What the core holds (`android/core`, package `io.github.ivenge.sleutel.core`):

- **The protocol**: the texts a device signs, the headers of a signed request, pairing codes as typed, check codes,
  origins and pairing links, exactly as `protocol/vectors/canonical.json`; ECDSA P-256 over SHA-256 in DER, checked
  against the signatures Node made. On the phone the key lives in the Android Keystore and cannot leave it.
- **The terms and every decision**: `decide()` row for row as `vectors/decide.json`, the strict prefix reader and what
  the Terms screen says to a prefix (all 630 rows), the batch rules (`vectors/batch.json`), the chat grants.
- **show()** of the question (`vectors/show.json`), **the risk list** read from `protocol/risk.json` itself, **what
  the phone hides** in output (`vectors/redact.json`). The shared lists are the core's resources as they are in
  `protocol/`, not copies, and `check-release.sh` checks that the APK holds them byte for byte.
- **The regular expressions read as RE2 reads them.** Android's `java.util.regex` is ICU's, and neither it nor the
  JVM's reads `\b`, `\w`, `\s`, the flag `i` or `$` as RE2 does, so the core writes each shared pattern out before it
  compiles it (`Pattern.kt`); `PatternTest` shows where a plain compile differs.
- **The actions as the phone does them**, as data the accessibility service is handed: a tap, a long press for
  `right_click` past the phone's Touch & hold delay, `left_click_drag` as a swipe, `scroll` as a swipe of 40 % of the
  screen per step that holds still before it lets go, every point 5 px inside the edges, the keys Back, Home,
  Recents and Notifications, text inserted at the cursor, Return as the IME action; which field takes typed text and
  how (`Typing`), what a gesture may hold (20 strokes, 60 seconds, every point on the screen), and the guard before each
  action (`Guard`). What a phone cannot do (a middle button, a pointer, keys held, other keys) refuses the batch before
  anything is asked, in its own words.
- **The screenshot and the batch jobs** (`ScreenJobs`): the screenshot with Android's rate limit, the blanking before
  the fitting and the zoom, the facts of each step, the one question, the limits, the frame, and the answers and log
  lines as the Go client's agent gives them. The Android layer (`SleutelAccessibility`) only hands it what Android says
  and does what it decided.
- **Termux's RUN_COMMAND intent** (the extras, the wrapper of §6.5, the pid file `~/.sleutel/<job>.pid`, the second
  intent that ends the command's group with TERM and then KILL after 2 seconds, and `the command may still be running
  in Termux`), the time limit (1 to 90 seconds) and the output limits of the desktop client (16,000 characters, keys
  hidden before the cut).
- **screen_text**: the screen as text from the accessibility tree, without the nodes of blanked apps and of the app
  itself, password fields only named; **the question**: its texts, its three answers, the notification whose only action
  is Don't allow, and the rule by which the question screen takes an answer (a real touch, never `performClick`, never
  while covered, never in its first second); and **the texts** of §1.6 to §1.9 with the phone words (`Tap and type`).

Things a person on Android should know, from the core already:

- **A standing grant with prefixes does not hold on a phone for a program found through the PATH.** Every program in
  Termux is a file that other commands run in Termux can change, and the app cannot look into Termux's files, so a
  prefix never vouches for the program it names by its name alone (PROTOCOL.md, Deciding, `changeable`). Such a
  command is asked about, and the question says why. A prefix that names the program by its folder
  (`/data/data/com.termux/files/usr/bin/make build`) holds as on a computer, with the same rules of Files; a chat grant
  and a standing grant for any command (24 hours at most) still hold.
- **Termux runs what Sleutel asks with `bash -lc`**, as §6.5 writes it: a login shell that reads Termux's
  `~/.profile`. The desktop clients start their shells without start-up files; whether the phone should too is for the
  owner to decide once Termux runs here.
- Where the design gives no Android words, the app says the desktop's of Termux and the phone: the first-run screen,
  the warning on the Terms screen (`A command that Sleutel runs can do anything Termux can do, and leave programs running
  in Termux after it ends. Allow commands only where you would let someone type in Termux on this phone.`), the acting
  state (`… Tap Stop Sleutel to stop.`), the question's notification (`Sleutel asks something on this phone. Tap to
  answer.`) and the persistent notification's lines while the lock screen could show it (`Sleutel client: asking you
  about a chat.`, `Sleutel client: running a command for a chat.`, `Sleutel client: using the screen for a chat. Tap
  Stop Sleutel to stop.`). They are in `android/core/.../Texts.kt` and `Questions.kt`, to be changed in one place.

### Setting the phone up

The design's steps (§1.2): install the APK (Android asks to allow **Install unknown apps** for the browser); for **Run
commands**, install Termux (F-Droid or GitHub), set `allow-external-apps=true` in `~/.termux/termux.properties` and
allow **App info › Permissions › Additional permissions › Run commands in Termux environment** for Sleutel client; for
**See the screen** and **Tap and type**, first **App info › ⋮ › Allow restricted settings** (Android 13 and later), then
**Settings › Accessibility › Sleutel client**, where Android warns that the service can see and control the screen;
allow notifications; and leave the app out of battery optimisation. **Setup checks** in the app shows which of these are done and opens the right place for each. Then
**Pair** with the address and code from Sleutel, compare the check code, confirm in Sleutel, and turn on in **Terms**
what Sleutel may do.

### Building

`cd clients/android && ./gradlew --max-workers=2 test lint assembleRelease` with `ANDROID_HOME` naming the Android SDK
(platform 36, build-tools 36.1 or later). `SLEUTEL_APK=1 ANDROID_HOME=… clients/build.sh` also makes
`sleutel-client-android.apk` and `sleutel-client-android.apk.sha256` in the release folder: built anew from the commit,
aligned, signed with APK Signature Scheme v3 and checked by `check-release.sh` (its signature, no debug build, no test
hook, the design's permissions and no more, its accessibility service bound by Android alone, the shared lists). Without a key of yours it is signed with **a key made for that build and thrown away**: it
installs, but no later APK can update it, as Android updates an app only with the key that signed it. For a release,
make your release key once (`keytool -genkeypair -keystore ~/sleutel-android.p12 -storetype PKCS12 -alias sleutel
-keyalg EC -groupname secp256r1`), keep it off GitHub and out of every repository, and build with
`SLEUTEL_ANDROID_KEYSTORE=~/sleutel-android.p12 SLEUTEL_ANDROID_KEY_ALIAS=sleutel SLEUTEL_ANDROID_KS_PASS=<the name of
a variable that holds its password>`. Two builds of one commit hold the same entries byte for byte; only the signature
differs when the key is made per build.

`node --test test/client/android-proto.test.js` (with `ANDROID_HOME`) pairs a phone built from the core with a real
API, as `proto.test.js` does for the Go client: the check code, the confirm, two jobs through the phone's own agent
(asked and allowed once), results signed over the bytes the core wrote, and the unpairing that stops it.

Its dependencies, all named here with their versions: the build's Gradle 8.14.3 (the wrapper, pinned with its
sha256), the Android Gradle Plugin 8.13.2 (`com.android.application`, and `com.android.lint` for the core), Kotlin
2.4.21 (`org.jetbrains.kotlin.android`, `org.jetbrains.kotlin.jvm`, and its standard library in the app), and for the
tests JUnit 4.13.2. Nothing else, in the app as in the core: no Google services, no AndroidX library, no JSON library (the core reads and
writes JSON itself, so the tests run exactly the phone's code; Android's `org.json` is a stub in JVM tests). Files added
none: its folder picker and its documents are Android's own.

### The owner's checklist (P10)

The checklist of the design's step P10, word for word; none of it can run here (no phone, no emulator):

- **First hour**: the Termux probe of §6.5 (Android 14, 15, 16; F-Droid and Play Termux), from a background
  `specialUse` service. If it fails, P10 ships the screen and input only, and Run commands says why.
- **The owner's checklist** on a real phone (Android 11, 13, 15 and 16):
  - install unknown apps;
  - Allow restricted settings and the accessibility warning;
  - the Termux setup, a command, and Stop ending it;
  - a question on a locked phone shows no command and needs unlocking to allow;
  - a banking app is black;
  - Stop in the notification and on the overlay; swiping the notification away pauses;
  - the connection survives Doze for an hour with the battery exemption;
  - a reboot with Stay connected.

What else only a phone shows, for the same run:

- the update notice (P12): the **Updates** notification on a real phone (quiet, shown on the lock screen, opening the
  Terms screen), Open the release page opening the browser at the release, Not now still hiding it after the app
  starts again, the release's APK installing over the app with the pairing and the terms kept, and Android refusing an
  APK signed with another key;
- the names of Termux's extras and result keys as Termux reads them (`Termux.kt`); that the folder `~/.sleutel`, which
  the app makes before the first command of each start, is there; that Termux keeps the end of an output past 100 KB;
- that Android lets the connection start Termux's service from the background, and what the app says when it does not
  (`Android did not let Sleutel client start Termux: …`);
- that the question screen drops a touch another accessibility service sent (`QuestionGate`, MotionEvent flag 0x800)
  and one through a window over it, and does nothing on a key or an accessibility click;
- that every screen is black in a screenshot and in the list of recent apps;
- the accessibility service: that Android's warning and Allow restricted settings come as Setup checks says; that a
  screenshot is the screen with a blanked app's windows and the frame black (and `FLAG_SECURE` apps black by Android);
  that two screenshots at once meet Android's rate limit and the second comes a second later; that a tap lands where the
  screenshot shows it at each screen size and turn of the phone; that a long press, a swipe and a scroll do what the
  app under them expects; that typing goes in at the cursor of a notes app, of a browser's address bar and (Android 13
  and later, through the input method) of a password field, and that on Android 11 and 12 a password field is left as
  it is; that Return sends a search or a message; that Back, Home, Recents and Notifications work; that nothing is
  tapped while the question screen or a confirmation is open, nor in the app itself; that locking the phone in the
  middle of a batch ends it; that the frame's four strips and Stop Sleutel show while Sleutel acts and go two seconds
  after, and that Stop Sleutel stops and pauses; that `screen_text` of a banking app or the app itself names nothing;
- the question's heads-up notification and its lock-screen text, Don't allow from the notification, and that no answer
  in time is a No;
- with **Sensitive notifications** on the lock screen left as Android sets it (shown), that a command run under a grant
  shows no command and no chat on the locked phone and its notice shows in full once unlocked, that the persistent
  notification's line names no chat while the phone is locked (and while the screen is off, on the always-on display)
  and names it again once unlocked, and that the question's notification names no chat;
- that with Run commands Off, a batch that taps the keyboard over Termux is refused, and one that taps it over a blanked
  app or over the app's own Pair screen too; that the keyboard is black in a screenshot while a blanked app has the focus;
- that pressing Allow once, sliding off it (onto Don't allow) and letting go allows nothing and the question waits for a
  new touch, and that a second finger does the same;
- on Android 11, that with another accessibility service that can tap turned on (an auto clicker, say), the question
  screen and the confirmations take only Don't allow (Cancel) and name that service;
- that with Touch & hold delay set to Long (Settings › Accessibility), a long press still opens what a long press opens;
  that a scroll of 1 moves a list by about 40 % of the screen and does not fling on;
- that with the app's notifications turned off, a command under a standing grant does not run (its question times out)
  and the Terms screen says why;
- on Android 16 and later with Advanced Protection on, that Setup checks says so;
- that after Android ends the app's process during a command, the next command's result is its own, not the old one's;
- that the key is made in the Keystore (and in its secure hardware where the phone has it), that pairing shows its check
  code as the page does, and that Unpair deletes it;
- that the terms file changed by hand (`adb` on a debug build) leaves everything off and paused;
- that after a reboot with Stay connected off the connection stays off;
- Files (P11): that **+ Add folder** opens the system's folder picker and that the folder picked is named as the app
  says (`Documents`, a folder of a memory card, of Downloads, of a cloud drive); that Android 11 and later refuse the
  root of the internal storage and Download in the picker, and that where a phone lets the root through, the home-folder
  warning comes first; that the folder's access is kept after a reboot and given back when it is removed and at Unpair
  (Settings › Apps › Sleutel client shows no folder then); that a read, a listing and a write in it work, a write into
  `Sleutel out` is listed under the reply and downloads; that a write that replaces a file leaves no `.sleutel-` file
  behind, also when the phone's storage is full; that `App.apk` and `.nomedia` are never written; that a name in other
  letters (`NOTES.md`) finds `notes.md` on the phone's storage; that a Google Drive folder's Google Docs are left out of a
  listing; that revoking the folder's access in Settings makes a job say so.

The texts the app says where the design gives no words of its own, in `android/core/.../Texts.kt`, `TermsChange.kt`,
`Agent.kt` and `Client.kt`, for the owner to change in one place: the channels **Connection to Sleutel** and **What
Sleutel did**; `Pair this phone with your Sleutel`, its labels (`Address of your Sleutel`, `Pairing code`, `Name of
this phone`), `Or paste the pairing link as the address.` and `In Sleutel: Settings › Computer › Paired devices › Pair a
device…`; `This phone is not paired with a Sleutel.`; the https sentence above; `Change what Sleutel may do on this phone?` with **Allow** and
**Cancel**; `The terms were not changed.`; `Widen the terms in the app.`; `Wait until Sleutel is done here (or stop it
in its notification), then change this.`; `Sleutel cannot show here when it acts, so it does not see the screen without
asking.` (and `… tap and type …`); `Sleutel ran “…” for “…” (allowed until …).`; `Unpair this phone from …?`; `Clear the
log of what Sleutel did on this phone?`; `Leave typed text out of this log`; `Nothing yet.`; the Setup words **Done**,
**Not set up** and **Set up**; `Android did not let Sleutel client start Termux: …`; and the desktop's error texts said
of the phone (`Sleutel at … refused this phone's request. If this goes on, unpair it and pair it again.` and the others
of `Answers.text`). Of the screen and tapping (`Texts.kt`, `Screen.kt`, `ScreenJobs.kt`): the service's description
above; `Open the app once while the Sleutel client accessibility service is on, then add it here.`; the screenshot's
errors (`Android took no screenshot: it allows only a few a second. Try again in a moment.`, `… the Sleutel client
accessibility service may not take them. Turn it off and on again in Settings › Accessibility.`, `… an app on the screen
does not allow them.`, `… it found no screen to take.`, `Android could not take the screenshot (error N).`); the typing
words (`Not typed: no field on the phone has the keyboard. Tap the field first.`, `Not typed: that is a password field,
whose text Android does not show Sleutel, so setting it would replace what is in it. Android 13 and later let Sleutel
type into it.`, `Not typed: the field did not take the text.`, `Not pressed: no field on the phone took Return.`); the
touch's (`Not done: Android cancelled the touch, as it does when the screen changes under it.`, `Not done: Android does
not take a touch there.`, `Not pressed: Android did not take the key.`); and in the log `you stopped Sleutel on this
phone` for a batch that Stop Sleutel or the notification's Stop ended. Of the keyboard, the notifications and Android
11 (`Questions.kt`, `Texts.kt`, `Setup.kt`): `… on the keyboard, typing into …` in a question; `Android shows no
notifications of Sleutel client, so its questions cannot reach you and Sleutel runs no command here without asking.
Allow notifications in Setup checks.`; the Setup row **Other accessibility services** with `Android 11 does not let
Sleutel tell taps of … from yours, so only Don't allow works while it is on.` (Cancel in a confirmation); and
`Sleutel client` as the title of the connection's notification, with its line for a locked phone as its version for
a lock screen that hides sensitive content. Of Files (`Texts.kt`, `FileDisk.kt`, `Agent.kt`, and the phone's rule in
`clients/protocol/files-deny.json`): **+ Add folder** and `No folders yet: Files can do nothing here.` (as the desktop's
Terms page), **Remove “…”**, **Confirm** and **Cancel** after the home-folder warning, `Android no longer lets this app
use this folder. Remove it and add it again.` on the Terms screen and `Android no longer lets this app use that folder.
Choose it again on the Terms screen of the Sleutel client app.` in a refusal, `This phone has no folder picker, so no
folder can be added here.`, the failures `the app that keeps this folder refused it` and `the app that keeps this folder
would have given the file another name`, and the phone rule's `Android installs a file of this kind as an app when it is
opened, or an app loads it as code.`

## Files

**Read and write files** is its own kind in the terms, Off until you turn it on, and it works only in the folders you
choose for it on the Terms page: **Add folder** takes a folder's path (as `~/Documents`), and the client's own window
names the folder and shows its path before it is added; **Remove** takes one away at once. A folder is kept by its real
path (every link on the way followed) and named by its last part, as `Documents` (a second one of that name is
`Documents (2)`); Sleutel's server and the AI only ever see that name, never the path. When you add your whole home
folder, the page first says `This is your whole home folder. Sleutel could then read everything in it. Choose a folder
inside it instead, or confirm.`, and the client's window says it again; a folder that holds the client's own files
(its terms, its key and its log) is refused, and in a home folder you chose those files are refused one by one. The
home folder and those files are known by their real paths too, so a home folder reached through a link, or `~/.config`
kept in a dotfiles folder, changes none of this. **Add folder** takes a path as you paste it: in quotes, as Explorer's
Copy as path gives it, or as a `file://` address, as a folder dropped from a file manager gives it. Each folder's
**Remove** says which folder it takes away, for a screen reader (`Remove “Documents”`).

With **Ask every time** the client's own window asks before each job, with what literally happens: `Sleutel wants to
read “notes.md” in Documents.`, `Sleutel wants to write “report.md” (12 KB) in Documents › Sleutel out.` with the text
in a box, `Sleutel wants to list the folder Documents › Projects.`, or, for several files at once, each as a numbered
line. A file that is there already says `It replaces the file “report.md” that is there now (9 bytes).` **Allow without
asking** lasts at most 30 days and never covers a chat that has read text from outside this computer (the web, the
sandbox, another computer). While Files may write without asking (with a folder chosen), a grant of **Only commands
that start with** asks again, whatever the command names, also a program named by its folder (`/usr/bin/make build`):
Files could change what such a command reads (a Makefile, conftest.py, the script it runs), and the question says so.
It keeps asking once Files asks again, if Files wrote a file without a question after the grant was given (in a chat
you allowed for 15 minutes, or while Files was allowed without asking): that file is still there. The client keeps,
with its terms, when Files last did so (never earlier than when the grant was given, so a clock set back does not let
it hold); give the grant a new end time in Terms, and it holds again, as a grant given after that write does. A write
you allowed at its question does not count, and with Files never allowed without asking nothing changes. A phone does
all of this as a computer does, for a program named by its folder (one found through the PATH is asked about there
anyway).

What the client never does, whatever the terms say: follow a path out of the folder (`..`, a whole path, a symlink, a
junction or an alias that leads elsewhere: the real path is checked after every link, and the file is then opened part
by part so that a link put in its way meanwhile fails); write through a symlink, or anything but a regular file (a
pipe, a socket or a device is never opened); replace a file that is read-only (`This file is read-only on this
computer, so Sleutel does not replace it.`); write a name that starts with a dot, a start-up folder (`autostart`,
Windows' Startup, `LaunchAgents`, `LaunchDaemons`), a shell or PowerShell profile, a file in a bare Git repository
(`app.git`), or a file that runs on its own (`.exe .bat .cmd .ps1 .py .lnk .scr .reg` and more on Windows, `.app
.command .pkg .dmg .jar .py` and more on a Mac, `.desktop .jar .exe .msi` on Linux; `clients/protocol/files-deny.json`
has the whole list and why), upper and lower case alike. The names of Windows and of a Mac are refused on every
computer, as a disk of one is often written from another (a Windows partition, WSL's `/mnt/c`, a share), and on a disk
of Windows seen from Linux or a Mac (NTFS, FAT, exFAT, a share) Windows' endings are refused too. A write goes through
a new file in the same folder, renamed in place, without the executable bit, so a `.sh` it writes does not run until
you make it run; a file it replaces keeps its mode without the executable bit (a private file stays private). A listing gives 500 entries at most (and how many more), never deeper than the folder asked
for, and a name no path can name (a line break in it) is left out and counted; a read brings 2 MB at most and says how
much is left; text in UTF-16 with its byte-order mark (what Windows PowerShell and Notepad write) is read as text; a
file that is not text goes only as a download, listed under the reply, never to the AI as text; a download brings only
what is in `Sleutel out` and files that are not text (`Sleutel sends to your browser only the files in “Sleutel out”
and files that are not text.`); a write takes 2 MB of text or one attached file; a job takes 20 files; and one answer brings 16 MB at
most, so a read past that says `Together the files of this job come to more than 16 MB. Read this one in a job of its
own.` With **Hide what looks like private keys and tokens** on, a text that is read is hidden as command output is.

`sleutel-client terms files remove Documents` takes a folder away from the command line; adding one is for the
client's own window only.

What Files does on each platform:

- **Linux**: as above, on the disk itself; tested end to end here with the real client (`test/client/linux-files.test.js`).
- **Windows**: the same rules with Windows' own (junctions and other reparse points followed and checked, names compared
  in any case, a name that ends in a dot or a space or is a device name refused, no `.exe .bat .cmd .ps1 .lnk …`
  written); built and vetted here, not yet run on a Windows PC.
- **Mac**: the same rules with the Mac's (aliases never followed, LaunchAgents and `~/Library` never written but iCloud
  Drive, names in any case); macOS itself asks before the client may read Documents, Desktop or Downloads; built and
  vetted here, not yet run on a Mac.
- **Android**: the folders are chosen on the app's Terms screen with Android's own folder picker, and read and written
  only through it (the app asks for no storage permission and opens no file path); the root of the phone's storage is
  warned of as the home folder is; an app package or code an app loads (`.apk .apks .apkm .xapk .dex .jar .so`) is never
  written. Its core decides every case of `vectors/files.json` as the Go clients do, tested on the JVM; not yet run on a
  phone (see **Android**, below).

### The owner's checklist (P11)

What only the owner can show, on the machines this repository cannot run (the fuller lists are with each platform):

- a real folder on Windows with a junction;
- a real Mac folder under TCC's Documents prompt;
- a real phone's folder picker;
- on Windows, a file that only you may read (its own access list, as Properties › Security shows it) that Sleutel
  replaces keeps that list, without the right to run it; a read-only file (Properties › Read-only) is refused with
  `This file is read-only on this computer, so Sleutel does not replace it.`;
- on a Mac, a write to a FAT or exFAT stick, or to a share of a Windows PC, refused for `run.bat` and `app.js` and
  done for `notes.md` (the client reads those disks as Windows' kind);
- on Linux, the same on a real NTFS partition mounted with ntfs3 and with ntfs-3g (fuseblk), and on WSL's `/mnt/c`.

## The command line

| Command | Does |
|---|---|
| `sleutel-client` | runs the client. A second start opens the first one's Terms page and ends. |
| `sleutel-client pair <link> [--name N]` | pairs (above) |
| `sleutel-client terms` | shows the terms |
| `sleutel-client terms commands off` (or `ask`, for a kind that allows without asking) | narrows a kind: `commands`, `input`, `files`, `screen` |
| `sleutel-client terms commands until 17:30` / `until now` | an earlier end of a standing grant |
| `sleutel-client terms commands remove git push` | takes a prefix off the list |
| `sleutel-client terms files remove Documents` | takes a folder away from Files, by the name the client gave it |
| `sleutel-client terms question 30` / `terms chat 5` / `terms hide on` | a shorter question time or chat grant; hide keys again |
| `sleutel-client pause` | pauses the client; it stays paused until you resume it in its window |
| `sleutel-client log` | what Sleutel asked and did here (kept 30 days, never sent anywhere) |
| `sleutel-client unpair` | unpairs: stops everything, tells Sleutel, deletes the key and the terms |
| `sleutel-client uninstall` | unpairs (and tells Sleutel), and removes the key (also from the keyring), the terms, the log, the start-at-sign-in file, the `.desktop` file, and the program itself when it is in your home folder; it lists what it could not remove |
| `sleutel-client version` | the version |

Every widening (Off to Ask, Ask to Allow, a later end, a new prefix, Resume, a longer question time) is refused on the
command line: `Widen the terms in the client's window.` The tray menu's **Unpair and remove…** does what `uninstall`
does, after the client's own window asked.

## What the client keeps

| Where | What |
|---|---|
| the Secret Service (GNOME Keyring, KWallet) | the device key and the MAC key of the terms; without a keyring, `~/.config/sleutel-client/key.pem` and `terms-mac.secret` (mode 0600), and the client says `Your desktop has no keyring, so the key is a file. A backup of your home folder holds it.` |
| `~/.config/sleutel-client/terms.json` | the terms, the settings (the folders of Files among them, by name and path) and which Sleutel it is paired with, under the MAC |
| `~/.local/state/sleutel-client/log.jsonl` | the local log |
| `~/.local/state/sleutel-client/` | the lock that keeps the client to one run per user, the mark of a running command |
| `~/Sleutel` | the folder commands start in (they can reach everything you can, not only that folder) |
| `~/.local/share/applications/io.github.ivenge.sleutel.desktop` | by which your desktop knows the client |
| `~/.config/autostart/sleutel-client.desktop` | while **Start the client when I sign in** is on (it is, by default) |

## Building

`clients/build.sh` builds `sleutel-client-linux-amd64.tar.gz`, `sleutel-client-linux-arm64.tar.gz`,
`sleutel-client-windows-amd64.zip`, `sleutel-client-windows-arm64.zip`, `sleutel-client-macos.zip` and `sleutel-sign`
in `clients/dist`, the same
bytes every time from the same commit, whatever the umask of who builds (no cgo, `-trimpath`, `-buildvcs=false`, fixed
`-ldflags`, archives with the commit's time and the modes `0755`). It needs Go 1.24, `tar`, `gzip` and `zip`, and nothing else;
a release (`SLEUTEL_VERSION` set) needs the very Go of `desktop/.go-version` and the rcodesign `RCODESIGN_VERSION`
names, and stops before it builds anything without them, saying which it needs. For Windows it writes the program's
resources (manifest, version information, icon) with the repository's own `tools/winres` into a copy of the source,
and links a program of the Windows desktop (`-H windowsgui`). It stops when a release binary holds the test hook:
`clients/check-release.sh` reads the binary's symbols with `go tool nm` and refuses one that has
`sleutel/client/internal/testhook.Marker`, or whose symbols cannot be read, one whose Update could take a test's release
key and release server (`sleutel/client/internal/update.TestReleaseHook`, in a build with the test hook only), and a
Windows program without its manifest.

For a release, `SLEUTEL_VERSION=0.5.0` builds at that version (the tag's; anything but x.y.z stops the build before it
starts; with the APK, so does a minor or a patch above 99, which Android's versionCode could not order, and the Gradle
build refuses it too), and `SLEUTEL_MANIFEST=1` writes `manifest.json` with `sleutel-sign manifest`: the version,
the day of the commit and the sha256 of every file, the same bytes from two builds of one tag. It never writes
`manifest.json.sig`. `SLEUTEL_APK_UNSIGNED=1` leaves the APK unsigned as `sleutel-client-android-unsigned.apk`, for the
owner to sign, and `check-release.sh` then checks all of it but the signature (it checks the signed APK again later).
Both the build and `check-release.sh` compare every shared list a client is built with (`risk.json`,
`runs-anything.json`, `redact.json`, `terminals.json`, `files-deny.json`) with `protocol/`.

For macOS it builds the client for arm64 and amd64, joins them into one universal program with the repository's own
`tools/lipo` (`go tool nm` does not read a universal program, so `check-release.sh` splits it with the same tool and
checks both slices), writes `Info.plist` with `tools/plist` (both have tests that read their output back with Go's
`debug/macho` and the tool's own plist reader), and lays out `Sleutel client.app/Contents/{Info.plist,
MacOS/sleutel-client, Resources/}`. With `rcodesign` on the PATH it signs the bundle ad hoc as a whole; without it the
bundle stays unsigned and the build says so. A Developer ID signature and notarization need the owner's certificate
(open question 1).

The client's dependencies are pure Go: `golang.org/x/sys`, `github.com/godbus/dbus/v5` (the Secret Service,
notifications, the tray), `github.com/jezek/xgb` (the X server), `golang.org/x/image` with the Go Mono font (the text
of the client's own windows) and `golang.org/x/text`, which it needs, all BSD licensed; and on macOS
`github.com/ebitengine/purego` v0.10.2 (Apache 2.0), through which the client calls macOS's frameworks without cgo.

The tests: `cd clients/desktop && go vet ./... && go test ./...` (the tests of the client's own windows start an X
server with `xvfb-run`, and skip without one); `cd clients/sign && go test ./...`; from the repository's root, `node
--test test/client/*.test.js`. `test/client/linux-commands.test.js` runs the real client end to end: built with the
test hook (`go build -tags sleutel_testhooks`, which answers the client's questions from files of the test and can set
its terms; never released), as an unprivileged user (uid 65534, with `setpriv`), under `xvfb-run`, against the API
started from `api/`. It needs root for that, `setpriv`, `xvfb-run` and `git`, and skips without them.
`test/client/linux-screen.test.js` does the same for screenshots and batches of the mouse and keyboard, on an X server
of 1920×1080 with test windows of its own (`tools/xtest window`, which with `listen` prints the clicks and keys it gets),
keys of another program (`tools/xtest keys`) and of the person (`tools/xtest personkey`: the X server's own keyboard,
not an XTEST device), and the lock of the session told by a pretend logind on a system bus of the test's own
(`tools/fakelogind`, which needs `dbus-daemon`: `apt install dbus`); the client is never given the computer's system
bus. Every answer is held against `protocol/PROTOCOL.md` and against what the page's fake device answers to the same
job (`test/helpers/fake-device.js`).

The tests of the screen against a real X server have the build tag `x11test` and run under xvfb-run: `xvfb-run -a -s
'-screen 0 1920x1080x24' go test -tags x11test ./...`. They draw their own test windows through xgb
(`internal/screen/testwin`); those that draw over the whole screen start an X server of their own (Xvfb, also at 16
and 30 bits a pixel), so that they never cover the windows of another package's tests on the X server of xvfb-run.
The mouse and keyboard are tested the same way (`internal/input`, and the batch in `internal/agent` with a blanked app,
the client's own question window, a window of class xterm and a window that takes the point or the focus after the
question), and so is the take-over: a key or a button of Xvfb's own keyboard and mouse, sent through XTEST's device
events (`internal/testx`), is the person, and XTEST input of another program is not. What a real X server does
meanwhile is tested too: 5,100 changes of the keyboard map (which the server tells every connection of), the root
window as the keyboard's focus, a screen that changes its size (RandR), an overlay that takes no click, a blanked app
that moves while the screen is read, a window that comes to the front over the frame, a terminal that takes the
keyboard in the middle of a text, Caps Lock (also with its key switching the layout, grp:caps_toggle), a second layout
(setxkbmap us,de), a sentence in a script the map lacks,
and an X server that goes away. The lock is tested with a pretend
logind and a pretend screen saver on dbus-daemons of the tests' own (`internal/testbus`), in a plain `go test` too. A
plain `go test ./...` leaves the tests of the tag `x11test` out.

## Updates

Once a day the client asks your Sleutel server which client version it goes with (`GET /api/client/version`) and
GitHub's list of the project's releases. A newer version shows `Sleutel client 0.5.0 is available.` in the tray menu
(the menu bar's on a Mac) and at the top of the Terms page, with **Update**, **Open the release page** and **Not now**.
Not now hides that version until a newer one comes. The check and Update send nothing of the client's own: no key, no
terms, no device id.

**Update** is offered only when all of these hold:

- the client was built with the project's release key (a client without one shows the notice without Update);
- the release on GitHub has this computer's file (`sleutel-client-linux-amd64.tar.gz`, `sleutel-client-windows-amd64.zip`,
  `sleutel-client-macos.zip`, …) together with `manifest.json` and `manifest.json.sig`;
- the client can write the folder it is in. A client a package installed (into `/usr/bin`, for example) says `This client
  was installed by your package manager. Get the new version from the release page.` instead;
- no one else can change that folder: one another user owns, or one others may write without the sticky bit, says
  `Other people can change the folder this client is in, so it is not updated here. Get the new version from the release
  page.` (someone who can change it could put a program of their own in the new version's place just before it starts).
  Root, and on a Mac the admin group of `/Applications`, are not others; nor is your own group where the system gives
  each user one, named as they are and with no one else in it (Ubuntu, Debian and Fedora do, and `mkdir` there makes a
  folder that group may write). A folder of yours that others may write gets Update once you take that away
  (`chmod go-w` on the folder), if no one else is meant to change it. On Windows the client's own folder under
  `%LOCALAPPDATA%` is the person's alone; Update does not read a folder's access list there.

A version that only your server names has no files on GitHub's list, so its notice has no Update: a server can at most
show a notice. When GitHub has a newer release than the client, the notice names that release, whatever the server
says; the server's word counts only when GitHub's list cannot be read or has nothing newer, so a server cannot hide a
real release behind a version of its own.

Update asks in the client's own window first (`Update Sleutel client to 0.5.0?`). Then it downloads `manifest.json`,
`manifest.json.sig` and this computer's file from `https://github.com/ivenge/sleutel/releases/download/client-v0.5.0/`,
over HTTPS, following redirects only to GitHub's own hosts, and at most 64 KB, 1 KB and 200 MB. Before anything is
written next to the client it checks, in this order, and says why when one fails:

| Check | When it fails |
|---|---|
| the signature of `manifest.json` against the release key built into the client | `This update is not signed by Sleutel's release key, so it was not installed.` |
| the manifest names the version asked for, and it is newer than this one | `This is not a newer version than the one you have, so it was not installed.` |
| the manifest is in the very form `sleutel-sign manifest` writes (no key twice, no key of another case, no other white space), and this computer's file is in it by a plain name with the sha256 listed | `This download does not match the signed list of files, so it was not installed.` |
| on Windows and macOS, when this client is signed by a publisher (Authenticode, a Developer ID), the new one is signed by the same publisher | `This update is not signed by the same publisher as this client, so it was not installed.` |
| the downloads themselves | `The update could not be downloaded. Try again later.` |

Nothing is installed while the client asks you about a job, or while a job runs: Update says `The update waits until
Sleutel is done here: it is asking you something or at work on this computer.` and goes on once it is. Then it takes no
new job, writes the new version beside the old one under a temporary name and puts it in place:

- **Linux**: the new program takes the old one's name in one step (rename), and the client starts again as the new
  version, in the same terminal or session.
- **Windows**: a running program cannot be written over, so the client renames itself to `sleutel-client.old.exe`, gives
  the new one its name, starts it and ends. The new one deletes `sleutel-client.old.exe` when it starts. Something of
  that name that is in the way (a folder, say) is moved aside first and removed at the next start; where even that
  cannot be done, Update says `Something named sleutel-client.old.exe in this client's folder is in the way and cannot
  be moved, so nothing was installed.`
- **Mac**: the whole of `Sleutel client.app` is swapped for the new one in one step, and the client starts again. macOS
  then asks once whether Sleutel client may use its Keychain items, and a client that is not signed with a Developer ID
  needs its Screen Recording and Accessibility permissions again.

Your terms, your pairing and your log stay as they are. What an interrupted update left beside the program is removed at
the next start. It never installs an older version or the same one again.

### The owner's checklist (P12)

What only the owner can show, on the machines this repository cannot run:

- on a real Windows PC, Update of a client installed in `%LOCALAPPDATA%\Programs\Sleutel client\`: the running program
  becomes `sleutel-client.old.exe`, the new one starts, its start deletes the old file, and what SmartScreen and Defender
  say about the new program, signed and unsigned;
- on a real Windows PC with a client signed by the owner's certificate: an update signed by another certificate, or not
  signed, is refused with `This update is not signed by the same publisher as this client, so it was not installed.`;
- on a real Mac, Update of `Sleutel client.app` in `/Applications` as an administrator: the bundle is swapped whole,
  `codesign --verify --deep --strict` still passes for it, the client starts again from the menu bar, and macOS asks about
  the Keychain items once; as a standard user, who cannot write `/Applications`, the notice says the package-manager text;
- on a real Mac with a Developer ID build: an update of another Team ID is refused with the publisher text;
- on Linux, a client a `.deb` put in `/usr/bin` shows `This client was installed by your package manager. Get the new
  version from the release page.` and no Update.
- the release workflow's first run on a real tag `client-v…` (only GitHub runs it): `cargo install` of the rcodesign
  version `clients/build.sh` names succeeds on `ubuntu-latest`, and `codesign --verify --deep --strict` passes on the
  bundle rcodesign signed ad hoc, on `macos-latest`; a draft release with every file and `manifest.json`; without
  secrets the Mac zip is the build's own and the APK is left unsigned (`sleutel-client-android-unsigned.apk`); with
  them, a notarized copy that `spctl --assess` passes and an APK signed with the Android key; and the comparison of
  step 4 with the owner's own build of the tag (the Go of `clients/desktop/.go-version`) showing no line that differs
  but those of the files the workflow signed;
- on a real phone, the update notice: the Updates notification, Open the release page and Not now, and installing the
  release's APK over the app (Android, Updates in the Android section).
- the signing commands of Making a release, step 5, with the owner's own certificates (none is here): the osslsigncode
  line on each Windows zip (then `./sleutel-sign verify … --files` passes and a signed Windows client takes the update),
  and, with a Developer ID, the `rcodesign sign` and `rcodesign notary-submit` lines of the pinned rcodesign version
  (their options as `--help` names them), after which `codesign --verify --deep --strict` and `spctl --assess` pass on
  a Mac and a signed Mac client takes the update.

## Making a release (the owner)

A release is a tag `client-vX.Y.Z` whose GitHub release holds the files of every system and `manifest.json`, the list
of their sha256 sums, with `manifest.json.sig`, its signature by the **release key** (Ed25519). A client's Update
installs only a release whose manifest that key signed, newer than itself (see Updates); a phone installs an APK over
the app only when the same **Android key** signed both. Both keys are yours alone: make them on your own computer,
keep them off GitHub and out of every repository, and keep a copy somewhere safe. Whoever has the release key can sign
client releases; losing it means a new client version with a new key, which older clients cannot take by Update.
Losing the Android key means every phone must uninstall the app and install it again, which unpairs it.

**You sign only what you built yourself.** The workflow's draft is a second build, which you compare with yours; it is
never what you sign. Anyone who can write the draft (a collaborator, a token with `contents: write`, a step of the
workflow) could put a file of their own there, and the release key would then vouch for it. So every file of the
release, its manifest and the manifest's signature come from your own build of the tag, in `clients/dist`.

Builds are the same bytes from the same tag when they are made with the same tools, each named in one place: the Go
version in `clients/desktop/.go-version` (every program holds it; `clients/build.sh` stops a release with another
Go), the rcodesign that signs the Mac bundle ad hoc (`RCODESIGN_VERSION` in `clients/build.sh`, installed with `cargo
install --locked --version <that version> apple-codesign`; a release stops without it), and for the APK the Android
SDK's build-tools (`ANDROID_BUILD_TOOLS` in `clients/build.sh`), JDK 21, and the Gradle, Android Gradle plugin and
Kotlin versions the build files of `clients/android` name (the Gradle wrapper fetches its own Gradle).

### Once

1. The release key, on your own computer: `cd clients/sign && go build -o sleutel-sign . && ./sleutel-sign keygen
   ~/sleutel-release.key`. It prints the public key (`Public key: …`). Put that public key in
   `clients/desktop/internal/proto/releasekey.go` (`const ReleaseKey = "…"`) and commit it. The desktop clients are
   built with it, and the Android app reads that same line when it is built (`android/core/build.gradle.kts`), so every
   client holds one key. Until then no client offers Update: the notice has Open the release page and Not now only.
2. The Android key, on your own computer: `keytool -genkeypair -keystore ~/sleutel-android.p12 -storetype PKCS12 -alias
   sleutel -keyalg EC -groupname secp256r1 -validity 10000 -dname "CN=Sleutel client"`.
3. The tools of a release build, on the computer you build on: the Go of `clients/desktop/.go-version`, rcodesign
   (`cargo install --locked --version <RCODESIGN_VERSION of clients/build.sh> apple-codesign`), and an Android SDK with
   the build-tools `clients/build.sh` names (`sdkmanager --install "build-tools;<ANDROID_BUILD_TOOLS>"`).
4. The release workflow: `mkdir -p .github/workflows && cp clients/ci/client-release.yml .github/workflows/`, then commit
   and push it (pushing a workflow needs a token with the `workflow` scope, or GitHub's web page). It needs nothing else:
   it builds and tests every client and makes the draft you compare with. Secrets are optional; each step that signs
   skips without its secrets, and what they sign on GitHub's runner is never what you release:
   - `SLEUTEL_ANDROID_KEYSTORE_BASE64` (`base64 -w0 ~/sleutel-android.p12`), `SLEUTEL_ANDROID_KEY_ALIAS` (`sleutel`) and
     `SLEUTEL_ANDROID_KEY_PASSWORD`: the draft's APK is then signed with your Android key;
   - `SLEUTEL_APPLE_CERTIFICATE_BASE64` (your Developer ID Application certificate with its key, a .p12, in base64),
     `SLEUTEL_APPLE_CERTIFICATE_PASSWORD` and `SLEUTEL_APPLE_IDENTITY` (`Developer ID Application: … (TEAMID)`), and to
     notarize, an App Store Connect API key: `SLEUTEL_APPLE_API_KEY_BASE64` (the .p8, in base64),
     `SLEUTEL_APPLE_API_KEY_ID` and `SLEUTEL_APPLE_API_ISSUER`: the runner then checks that your certificate signs and
     notarizes the bundle, and the draft holds that signed copy.

   A key in the repository's secrets can be used by anyone who can run a workflow of the repository: with your Developer
   ID there, they can sign a Mac program with your Team ID, which macOS and a client signed by you accept as yours. Leave
   those secrets out unless you want the runner's check. The release key never goes into a secret: the workflow has no
   step that could use it.

### Every release (here 0.5.0)

1. Set `var Version = "0.5.0"` in `clients/desktop/internal/app/app.go` (the version of a build that is given none),
   commit, and push to main. Leave `clients/VERSION` as it is: servers link to the version it names, and 0.5.0 is not
   published yet.
2. Tag that commit and push the tag: `git tag client-v0.5.0 && git push origin client-v0.5.0`.
3. **With the workflow**, the tag starts `client-release.yml`: the tests (Go, X11, sleutel-sign, the Android app's, the
   Windows tests on `windows-latest`, the bundle on `macos-latest`), every file built with `clients/build.sh` at the
   tag's version, and a **draft** release `client-v0.5.0` with the files and `manifest.json`. **Without it**, skip the
   comparison of step 4 and make the draft from your own build in step 7 (`gh release create client-v0.5.0 --draft`).
4. **Build the tag yourself and compare.** On your own computer, in a clean checkout of the tag (`git checkout
   client-v0.5.0`), with the Go of `clients/desktop/.go-version` and the rcodesign `clients/build.sh` names:
   `SLEUTEL_VERSION=0.5.0 SLEUTEL_APK=1 SLEUTEL_APK_UNSIGNED=1 SLEUTEL_MANIFEST=1 ANDROID_HOME=<your Android SDK>
   clients/build.sh` makes every file and `manifest.json` in `clients/dist`. Download the draft only to compare it
   with yours: `gh release download client-v0.5.0 --dir ~/release-0.5.0`, then `diff ~/release-0.5.0/manifest.json
   clients/dist/manifest.json` and `(cd ~/release-0.5.0 && sha256sum sleutel-client-*.tar.gz sleutel-client-*.zip
   sleutel-client-android*.apk) | diff - <(cd clients/dist && sha256sum sleutel-client-*.tar.gz sleutel-client-*.zip
   sleutel-client-android*.apk)`. No line may differ, but for the files the workflow signed with your secrets: the APK
   (the draft's `sleutel-client-android.apk` against your `sleutel-client-android-unsigned.apk`) and, with your
   Developer ID, `sleutel-client-macos.zip`. Any other difference means the two builds are not of the same bytes: stop,
   sign nothing, and find out why (another Go, another rcodesign, a checkout that is not clean). Never sign or upload a
   file of `~/release-0.5.0`.
5. **Sign what needs your keys, in your own build** (`cd clients/dist`):
   - the APK: `apksigner sign --ks ~/sleutel-android.p12 --ks-key-alias sleutel --v1-signing-enabled false
     --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out sleutel-client-android.apk
     sleutel-client-android-unsigned.apk && ../check-release.sh sleutel-client-android.apk && rm
     sleutel-client-android-unsigned.apk sleutel-client-android-unsigned.apk.sha256`;
   - the Windows programs, with a code-signing certificate, for each of `amd64` and `arm64` (here `amd64`): `unzip
     sleutel-client-windows-amd64.zip && osslsigncode sign -pkcs12 <your certificate> -askpass -n "Sleutel client" -t
     <a timestamp server> -in sleutel-client.exe -out signed.exe && mv signed.exe sleutel-client.exe && rm
     sleutel-client-windows-amd64.zip && TZ=UTC zip -X -D -9 sleutel-client-windows-amd64.zip sleutel-client.exe &&
     ../check-release.sh sleutel-client.exe && rm sleutel-client.exe` (or `signtool` on Windows). Update takes only the
     entry `sleutel-client.exe` out of the zip, alone: a program left as `signed.exe` installs on no computer;
   - the Mac bundle, with a Developer ID (without one, leave `sleutel-client-macos.zip` as the build made it, signed ad
     hoc): `unzip sleutel-client-macos.zip && rcodesign sign --p12-file <your Developer ID .p12> --p12-password-file
     <a file with its password> --code-signature-flags runtime --for-notarization "Sleutel client.app" && rcodesign
     notary-submit --api-key-path <your App Store Connect key, as rcodesign encode-app-store-connect-api-key writes it>
     --staple "Sleutel client.app" && rm sleutel-client-macos.zip && (find "Sleutel client.app" | LC_ALL=C sort |
     TZ=UTC zip -q -X -9 -@ sleutel-client-macos.zip) && rm -r "Sleutel client.app"` (`rcodesign sign --help` and
     `rcodesign notary-submit --help` name the options of the version you have). rcodesign signs and notarizes on Linux
     and Windows as well as on a Mac;
   - then write the manifest anew over your files as they are now, with the date of the manifest the build wrote:
     `./sleutel-sign manifest 0.5.0 "$(sed -n 's/^  "released": "\(.*\)",$/\1/p' manifest.json)" manifest.json
     sleutel-client-linux-amd64.tar.gz sleutel-client-linux-arm64.tar.gz sleutel-client-windows-amd64.zip
     sleutel-client-windows-arm64.zip sleutel-client-macos.zip sleutel-client-android.apk`.
6. **Sign the manifest**, still in `clients/dist`: `./sleutel-sign sign ~/sleutel-release.key manifest.json` writes
   `manifest.json.sig`; check it with `./sleutel-sign verify <the public key> manifest.json --files`, which also opens
   each archive and says which one no client could install.
7. **Upload** from `clients/dist`, over what the draft holds: `gh release upload client-v0.5.0 --clobber manifest.json
   manifest.json.sig sleutel-client-linux-amd64.tar.gz sleutel-client-linux-arm64.tar.gz sleutel-client-windows-amd64.zip
   sleutel-client-windows-arm64.zip sleutel-client-macos.zip sleutel-client-android.apk`, and remove what is not yours:
   `gh release delete-asset client-v0.5.0 sleutel-client-android-unsigned.apk` when the draft has it.
8. **Publish the draft**: `gh release view client-v0.5.0 --json assets --jq '.assets[].name'` lists exactly the eight
   files of step 7; then `gh release edit client-v0.5.0 --draft=false`, or Publish release on its page. Clients see the
   new version within a day; their Update checks the signature, the version and the sums itself.
9. **Write the version into `clients/VERSION` on main** (`0.5.0`) and into `web/app/paired/release.js`
   (`export const RELEASE = '0.5.0';`; `test/unit/paired-release.test.js` fails until the two say the same), commit
   and push. Servers that update themselves pick it up, and Settings › Computer › Paired devices › **Get the Sleutel
   client** links to `client-v0.5.0` from then on; the first release's commit is also what makes Paired devices appear
   there. A server with a paired device installs only signed commits (main README: Paired devices, updates).

### Signed or not: what people see

| | Signed | Not signed by the OS's means |
|---|---|---|
| Linux | the manifest the release key signed is all it needs | the same |
| Windows | Authenticode with your certificate: Windows names the publisher, and Update takes only a program of the same publisher; SmartScreen may still warn while a new certificate has no reputation | **Windows protected your PC** (SmartScreen): **More info › Run anyway**; Smart App Control blocks it; Defender may quarantine it (see Windows) |
| Mac | Developer ID and notarized: it opens at once, Update takes only the same Team ID, and an update keeps the Screen Recording and Accessibility grants | signed ad hoc by `clients/build.sh` with rcodesign: macOS refuses the first start until **System Settings › Privacy & Security › Open Anyway**; after each update macOS asks about the Keychain again and the grants must be given again |
| Android | signed with your Android key: it installs over the app it updates | Android installs no unsigned APK; one signed with another key does not install over the app (uninstall first, which unpairs it) |

Once you publish a release with an Authenticode signature (or a Developer ID), sign every later release with a
certificate of the same subject (the same Team ID): a release that is not signed, or is signed by another subject, is
refused by every client that runs a signed version, with `This update is not signed by the same publisher as this
client, so it was not installed.`, and those clients must be installed by hand from the release page. A renewed
certificate keeps its subject only when its name and organization are the same.

Whatever the OS's signature, `manifest.json.sig` is what Update needs: a release without it, or whose manifest another
key signed, is never installed by Update, and its notice only links to its page.

# The Sleutel client protocol

How a Sleutel client (the program on a paired device) talks to a Sleutel server, and the rules every client shares.
The design is `DESIGN device-control` (§3.4 and §3.5 for this protocol, §1.6 and §2.3 for the rules); the server side
is `api/lib/paired.js`. The files next to this one are read by the server's tests, the Go client, the Kotlin client
and the page alike:

| File | What |
|---|---|
| `vectors/canonical.json` | the texts a client signs, with signatures to check; check codes; pairing codes as typed |
| `vectors/decide.json` | `plain()`, what the Terms page says to a prefix, and `decide()` (§ Deciding) |
| `vectors/batch.json` | how a batch of the mouse and keyboard goes (§ Batches) |
| `vectors/show.json` | `show()`: how a question shows a command or typed text (§ Showing) |
| `vectors/risk.json`, `risk.json` | the device risk list and its cases (§ The risk list) |
| `vectors/redact.json`, `redact.json` | what a device hides in its output (§ Hiding keys and tokens) |
| `runs-anything.json` | programs that start what they are given, which a command prefix may not start with, and how the words after each are read to name what it runs (§ Prefixes) |
| `terminals.json` | terminals and Run dialogs per OS |
| `files-deny.json`, `vectors/files.json` | where Files never writes, and how a device reads, lists and writes files in the folders the person chose (§ Files) |

Every regular expression in these files is in the dialect that RE2 (Go), Java (Kotlin) and JavaScript read alike:
no lookaround, no back-references, no inline flags; the flags are given apart (`i`: case does not matter, `m`: `^`
and `$` at every line).

## Names and numbers

- **Device id**: `pd-` and 16 characters of Crockford's base32 in lower case (`0-9a-z` without `i l o u`): 80 bits.
- **Job id**: `j-` and 12 such characters.
- **Pairing code**: 8 characters of Crockford's base32 in upper case (40 bits), shown with a dash after the fourth
  (`K7Q4-M2XD`). Read as typed: any case, with or without the dash or spaces, `O` for `0`, `I` and `L` for `1`. The
  code in a signed text is the 8 characters without the dash.
- **Check code**: sha256 over the bytes of the device's public key (SPKI DER), its first 8 bytes as an unsigned
  big-endian number, modulo 1,000,000, written as 6 digits with zeros in front. Shown as `482 913`.
- **Times**: milliseconds since 1970 (UTC), as decimal numbers.
- **Run id**: 16 random bytes in lower-case hex, new at every start of the client. **Nonce**: 16 random bytes in
  lower-case hex, new for every request.

## Keys and signatures

- A device key is ECDSA P-256. Its public half travels as SPKI DER in standard base64 with padding, written the one
  way it can be written. The private half never leaves the device.
- A signature is DER ECDSA over SHA-256, in base64url without padding.
- The **origin** of a server is the address the client paired with, as a browser writes an origin: `https://` or
  `http://`, the host in lower case, and the port only when it is not the default one
  (`https://sleutel.example.org`, `http://127.0.0.1:8787`). The server reads it from the Host it was reached at.

The texts that are signed, each line ended by `\n` except the last:

```
SLEUTEL-PAIR-2\n<origin>\n<code>\n<key>                                   (pairing: by the new key)
SLEUTEL-CLIENT-2\n<origin>\n<device id>\n<METHOD>\n<path>\n<time>\n<nonce>\n<run>\n<sha256 hex of the body>
SLEUTEL-ROTATE-2\n<origin>\n<device id>\n<new key>                         (a new key: by the new key)
```

`<path>` is the path as requested (`/api/client/poll`), `<METHOD>` in upper case, and the sha256 is over the exact
bytes of the body as sent (an empty body: the sha256 of nothing). A client hashes what it sends, never the JSON
written again.

## Pairing

1. The page makes a code (`POST /api/paired/code`, signed in): `{ code, expires, link }`, the link being
   `<origin>/#pair=<code>`. The client takes the address and the code, or the link.
2. The client asks the person in its own window first, makes its key pair, and posts, without a signature:
   `POST /api/client/pair` `{ code, key, name, os, osText, kind, client, can, proof }` with `os` one of `linux`,
   `windows`, `macos`, `android`, `kind` `computer` or `phone`, `client` its version (`0.1.0`), `can` what it can do
   (of `commands`, `input`, `files`, `screen`) and `proof` the signature of the pairing text above.
3. Answers: `200 { id, check, now }`; `400 { error: 'bad' }` (no key, no code, no proof, an OS that is none of
   those); `401 { error: 'code' }` (no such code, used, expired, or its account may no longer sign in);
   `401 { error: 'proof' }`; `429 { error: 'busy' }` (too many tries on the server).
4. The client shows the check code and polls, signed, as below. While the page has not confirmed, a poll waits up to
   50 seconds and answers `{ pending: true, now }`. Once the page confirms it answers `{ paired: true, jobs: [],
   cancel: [], now }`; when the page cancels, `401 { error: 'cancelled' }`; 10 minutes after the code was used without
   a confirm, `401 { error: 'expired' }`. Both stay the answer for 10 minutes.

A client is paired with one server at a time, and a new pairing starts with everything off.

## Signed requests

Every request to `/api/client/*` but `pair` and `GET version` carries:

```
x-sleutel: 1
content-type: application/json
x-sleutel-device: <device id>
x-sleutel-time:   <time>
x-sleutel-nonce:  <nonce>
x-sleutel-run:    <run id>
x-sleutel-sig:    <signature of the SLEUTEL-CLIENT-2 text>
```

The server refuses, with `401 {}` and nothing more, a request whose device is unknown, whose origin is not the one
the device paired with, whose time is 120 seconds or more from the server's clock, whose nonce it saw from that
device in the last 5 minutes, whose signature does not hold, or whose account may no longer sign in. It says more in
four cases only: `401 { error: 'revoked' }` (the device was unpaired: its key is gone, so this is said without a
signature), `401 { error: 'cloned' }` (two programs answer with this key), and `cancelled` and `expired` (pairing,
above). After too many failed requests it answers `429 { error: 'busy' }` for a minute.

Every answer of the server carries `now`, and every HTTP answer a `Date` header: a client whose requests are refused
for their time sets its offset by that, or by `GET /api/client/version` (`{ version, now }`, no signature and no
`x-sleutel` needed).

**Run ids.** A request with a new run id after another one is a restart: the jobs the old run had taken (acked or
posted a state for) and not finished end as `{ status: 'failed', reason: 'restarted' }`, and the next poll of the new
run carries `restarted: <the first such job id>` (the client then starts paused). A run seen in the last 10 minutes,
then another, then the first again means two programs hold the key: the device is marked cloned, its jobs end, and
every later request of it gets `401 { error: 'cloned' }` until it is unpaired.

## The routes of a device

| Route | Body | Answer |
|---|---|---|
| `POST /api/client/poll` | `{ report, acked: [job ids] }` | `{ jobs, cancel, now, restarted? }`, at once when there is something new, else after 50 seconds with what there is |
| `POST /api/client/state` | `{ job, state: 'asking' \| 'running', step? }` | `{ cancel, now }` |
| `POST /api/client/result` | `{ job, status, decision, reason?, words?, output?, image?, steps? }` | `{ ok: true, cancel, now }`; `ignored: true` for a job that ended already |
| `POST /api/client/rotate` | `{ key, proof }` (signed by the old key; proof by the new one) | `{ ok: true, keyAt }`; the old key fails from then on |
| `POST /api/client/bye` | `{}` | `{ ok: true }`: the device unpaired itself |
| `GET /api/client/version` | | `{ version, now }`: `clients/VERSION` of the server's checkout (`none` before the first release) |

- **One open poll per device and run**: a second poll of the same run ends the first with `{ jobs: [], cancel: [] }`.
- **acked** names every job the last answer brought, also those the client refuses (it then posts their result).
  The server sends a job until it is acked; a job it sent that the next poll does not ack is sent again, at most a few
  times. A client runs a job id once, and refuses a job past its `expires` (by its own clock and offset).
- **report** is what the device says about itself, shown in the page and never trusted:
  `{ terms: { commands, input, files, screen: 'off' | 'ask' | 'allow' }, standing: { <kind>: <end time> }, paused,
  locked, screen: [w, h], shell, workdir, can, folders }`; `can` names `screen` and `screen` gives the screen's size in pixels
  only where the client can take screenshots; `locked` is true while the device's screen is locked; `folders` names the
  folders the person chose for Files on the device, by the names the device gives them (`Documents`, `Home`), never their
  paths (§ Files). `workdir` with the home folder as `~` or `%USERPROFILE%` (the
  server writes it so in any case).
- **cancel** lists the jobs the page stopped that the device may have. The device ends them (and every program they
  started) and posts their result as `stopped`. During a batch it posts its state every 10 seconds and stops when an
  answer cancels it, when the batch has run 60 seconds, or when it has not reached the server for 30 seconds.

**A job** (in `jobs`):

```json
{ "id": "j-3f9k2m8qa1b2", "chat": { "id": "<chat id>", "title": "Plan the trip" }, "from": "model", "to": "Anthropic",
  "tainted": ["sandbox"], "created": 1766650000000, "expires": 1766650120000,
  "act": { "do": "run", "command": "git status", "timeout": 60 } }
```

- `from` is `model` or `terminal` (typed in Sleutel's terminal: the device shows that as the server's word).
- `to` is the service that gets what the job brings back, as the device's question names it.
- `tainted` lists what the chat has read from outside this device: `sandbox`, `device`, `web`, `files`. A tainted
  job never runs under a standing grant.
- A job of a private chat has the title `A private chat` and `"private": true`; the device's log keeps no chat id
  for it.
- `act.do` is `run` (`command`, `timeout` 1 to 90 seconds), `screenshot` (`fit`, `format`, below), `batch` (`space`,
  `steps`) or `files` (`op`, `folder`, `path`, `text` or `attachment`, or `items`: § Files).

**A screenshot** (`{ "do": "screenshot", "fit": { "edge": 1456, "tokens": 1568 }, "format": "jpeg" }`, `fit` and
`format` optional) is decided as See the screen (§ Deciding), asked on the device when the terms say so, and only then
taken:

- the whole screen (on X11 the root window, every display on it), with every window of a blanked app (by its app name:
  `WM_CLASS` on X11, either part, in any case), every other window of that app's process, and every window of the
  client's own (its questions, its frame, the browser's window of its Terms page) painted black before anything else
  reads the picture; a device that cannot read where the windows are takes none (`failed`, with `words`). A Wayland
  desktop tells no app where windows are: there the device takes the screen through the desktop's Screenshot portal
  only while no app is blanked (else `failed`, with `words`), with its own windows taken away for the moment of the
  capture instead of painted black; the desktop's no in its own dialog is `refused` with `refused-by-os` and `words`
  that start `refused by your desktop`, and a batch asks that desktop nothing more after it;
- the frame the device shows while Sleutel acts is hidden for the moment of the capture;
- fitted: at most `fit.edge` pixels on its long side (default 1456; 64 to 2048 taken) and `fit.tokens` visual tokens of
  ceil(w/28) × ceil(h/28) (default 1568; 16 to 4096 taken), keeping the screen's shape, never larger than the screen
  (1920×1080 gives 1456×819);
- a JPEG of quality 80 or a PNG as `format` asks, else whichever of the two is smaller; one over 4 MB of base64 is made
  again as a JPEG of a lower quality, then smaller, and its `type` says what it is.

The answer is `{ status: 'done', decision, image: { type, data, w, h } }`, `w` and `h` the picture's own size: the
model's next coordinates in that chat are pixels of it, which the device maps back to its screen
(x_screen = round(x × screenW / w) + originX).

**A batch** (`{ "do": "batch", "space": [1456, 819], "steps": [ { "do": "left_click", "coordinate": [412, 300] }, … ] }`)
holds 1 to 100 steps, each an action of the computer toolset with its inputs: `screenshot`, `zoom` (`region`),
`cursor_position`, `left_click`, `right_click`, `middle_click`, `double_click`, `triple_click` (`coordinate?`, `text?` the
keys held), `left_click_drag` (`start_coordinate`, `coordinate`), `mouse_move`, `scroll` (`scroll_direction`,
`scroll_amount` 1 to 20, `coordinate?`), `type` (`text`, at most 2,000 characters), `key` (`text`, keys joined with `+`,
several of those pressed in turn apart by spaces, `repeat` 1 to 100) and `wait` (`duration`, at most 10 seconds). A batch
with a step the device does not take is refused whole before anything is asked or done (`bad-job` with `words`,
`too-many-keys` for a key action of more than 100 presses: a key repeated more than 100 times, or its keys pressed in turn
times its repeat).
Coordinates are pixels of `space`, the last screenshot the model saw (else the chat's last one on the device), mapped to
the screen as for a screenshot; a point outside it fails that step. The screenshot, zoom and cursor steps are decided as
See the screen, `wait` needs nothing, the others as Use the mouse and keyboard, each at its own turn with what is on the
screen then (§ Batches): the window at the point (both ends of a drag) or the one with the keyboard; one of a blanked
app or of its process is `blanked`, one of the client's own `own`, a terminal (`terminals.json`) is decided as Run
commands too (an entry with `typing`, as File Explorer, whose address bar runs what is typed, only for the type and key
steps into it; one with `dialog` only for that program's dialogs, as Task Manager's Create new task). The question names each step it covers with that window's app, and each such step is bound to that very
window: another one there by its turn is `changed`, as is a step that asks then but did not when the question was asked,
and a type or key step in the middle of which another window takes the keyboard (no key goes there; `text` is the app
that has it now).

A type or key step that comes after a click or a drag still ahead when the question is asked (the step that asks among
them) is named for the window that click goes to, where its button is pressed, not for the one that has the keyboard
before it: a desktop that gives the keyboard to the window clicked, as most do, sends its keys there. At the step's own
turn the device still checks that that window has the keyboard, waiting at most 0.3 seconds for the window manager to
give it, and refuses the step as `changed` when it does not (`text` is the app that has it); nothing is typed into a
window the question did not name. A stop that comes during that wait (a take-over, a Stop, a pause or Off, a limit of
the batch) ends the step as `stopped` with its reason, as at any other moment, not as `changed`. A type or key step with no such click before it is named for the window that has the
keyboard when the question is asked.

On a Wayland desktop (GNOME, KDE) the device uses the mouse and keyboard through the desktop's RemoteDesktop portal, in
one session for the batch: opened at its first step of the mouse and keyboard, after the device's question, and closed
when the batch ends, whatever ends it. The desktop names no window at the point or with the keyboard, so there each
such step is decided as Run commands too (`terminal`, with `words` and no `text`), the question names no app and says
so, and no step is `changed`; while an app is blanked each such step is `blanked` (with `words`), and while a window of
the device's own is open `own`. The desktop's no in its own dialog, or a session without the mouse and keyboard, is
`refused` with `refused-by-os` and `words` that start `refused by your desktop`, and the batch asks that desktop
nothing more; the desktop ending the session itself (the person ending the sharing it shows) stops the batch as a
take-over. A Wayland desktop with no such portal (Sway, Hyprland) refuses the batch as `no-input` with `words`.

On Android a batch may also hold `screen_text` (no input), decided as See the screen: the step's `text` is the screen
as text, one line per node of the accessibility tree (its role, its text and where it is in the pixels of the last
screenshot), at most 16,000 characters, without the nodes of blanked apps and of the app itself and without what the
picture paints black, a password field named and never read. A phone has no pointer, no middle button and no keys to hold: `middle_click`, `mouse_move`,
`cursor_position`, a click or scroll with `text`, and a key other than Back, Home, Recents, Notifications and Return
refuse the batch as `bad-job` with `words`. Commands there run in Termux, whose programs are files other commands can
change, so a phone reads every command as `changeable`: a prefix never holds a standing grant there for a program found
through the PATH, only for one named by its folder, and then as on a computer (Deciding, step 4). On a phone the
app's own windows (its screens, its Stop Sleutel button) are black in every picture, and so is a border of 4 pixels
along the screen's edges, where the frame's red strips are (Android lists no window that takes no touch); no touch
lands within 5 pixels of an edge. While any app is blanked a window whose app Android does not name is black too, and
the soft keyboard is as black as the app it types into. A step is decided by every window its finger meets: for a
scroll also the one where its swipe starts, and for a touch on the soft keyboard also the app that has the input focus,
as typing into it (Termux `terminal`, a blanked app `blanked`, the app itself `own`). While a question or a
confirmation of the app is open the phone sends no touch, key or text, and such a step is `refused` with `own` and
`words`; its Stop Sleutel button, like the stop key of a computer, stops a batch as `takeover`, and a phone that locks
while a step acts refuses that step as `locked`.

A chat grant chosen at the question holds for each kind the question covered. The device posts its state with `step` (from
0) every 10 seconds while the batch runs, and `asking` without a step while its question is open; it stops it when an
answer cancels it, after 60 seconds (`batch-time`, the question's time not counted), when it has not reached the server
for 30 seconds (`server-lost`) and when the person at the device
uses its mouse or keyboard, or presses the stop key (`takeover`; for 10 seconds after that the device asks nothing and
does not use the mouse and keyboard, and such a step, or a screenshot that would ask, is `stopped` with `takeover`), and
lets go of every key and button it holds. A locked screen refuses screenshots and every step of the screen and of the
mouse and keyboard (`locked`); where the device cannot tell whether its screen is locked, it refuses the mouse and
keyboard as `locked` with `words`, asks about the screen, and holds no standing grant for either. The answer is `{ status, decision, reason?, words?, steps }`: the steps up to the one that ended the
batch (`{ status, reason?, text?, words?, image? }`; `text` the app a refused step met, or `x, y` for `cursor_position`),
the status and reason of that one (else `done`), and `decision` unless that one was not allowed, not answered, stopped
or failed. A batch that Pause all in Sleutel stops ends `refused` with reason paused-all, and keeps its steps: the one it
stopped at says paused-all too.

**A result**: `status` is `done`, `denied`, `timeout`, `refused`, `failed` or `stopped`; `decision` is `once`, `chat`,
`standing` or null; `reason` (when refused or stopped) one of `off`, `paused`, `cloned`, `locked`, `secure-desktop`,
`elevated`, `blanked`, `own`, `terminal`, `not-in-apps`, `changed`, `takeover`, `batch-time`, `server-lost`,
`refused-by-os`, `no-termux`, `no-accessibility`, `restarted`, `expired`, `seen-before`, `bad-job`, `too-many-keys`,
`no-screen`, `no-input`, and for Files `not-in-folders`, `bad-path`, `never-written`, `not-a-file`, `not-a-folder`,
`not-found`, `too-large`, `too-many-files` (§ Files); `words` what the OS said when it refused. `output`: `{ text, exit, ms, timedOut, clipped,
hidden, left, binary }` (text cut to 16,000 characters by the client, `hidden` how many values it hid, `left` how many
programs the command started still run). `image`: `{ type: 'image/jpeg' | 'image/png', data (base64, at most 4 MB),
w, h }`. A batch gives `steps: [{ status, reason?, text?, image? }]`, a files job `files: [...]` (§ Files).

**What the server answers for a job itself**, to the page: `{ status: 'offline', seen }` (the device did not poll for
70 seconds, or did not take the job within 2 minutes, or went away with it), `{ status: 'busy' }` (20 jobs wait for
that device), `{ status: 'refused', reason: 'unpaired' | 'cloned' | 'paused-all' }`, `{ status: 'failed', reason:
'restarted' | 'lost' }`, `{ status: 'stopped', reason: 'stopped-in-sleutel' }` (stopped before the device had it).

## The routes of the page

Signed in, as every route of the API: `GET /api/paired` (the devices, with `online`, `seen`, `state`, `report`,
`pageAsks`; `pausedAll`), `POST /api/paired/code` (`{ code, expires, now, link }`: `now` is the server's time, by which
the page counts the code's minutes), `pending { code }` (`{ waiting, expires }`, `{ device: { id, name,
os, osText, kind, check } }` or `{ expired: true }`), `confirm { id }`, `cancel { id }`, `rename { id, name }`,
`asks { id, pageAsks: 'never' | 'risky' | 'always' }`, `unpair { id }`, `pause { on }`, `act { device, chat: { id,
title, private }, from, to, tainted, job }` (waits up to 2 seconds: `{ done: result }` or `{ job, state }`), `wait {
job, state, step? }` (up to 25 seconds for another state or step, or the result) and `stop { jobs }`. An `act` or
`wait` whose request is closed before it was answered cancels its job.

Limits: 10 pairing codes an hour per account; 60 acts a minute per device and 120 per account (then 429); 20 waiting
jobs per device; 100 pairing tries a minute for the whole server and 20 per caller address; 300 failed signatures a
minute for the whole server and 30 per caller address, then 429 for a minute.

## Deciding

`decide(terms, grants, job, step, now)` gives `refuse` with a reason, `allow` (by a `standing` or a `chat` grant) or
`ask`, in this order (`vectors/decide.json`, `decide`):

1. Paused → `paused`; told cloned → `cloned`.
2. The kind is off → `off`. A step into a terminal or a Run dialog (`step.terminal`) while Run commands is off →
   `terminal`.
3. The facts of the step: `locked`, `secure-desktop`, `elevated`, `blanked`, `own`; a standing grant limited to some
   apps (`apps`) and this app is none of them → `not-in-apps`; a step the question named another app for
   (`step.asked`) → `changed`.
4. A **standing grant** of the kind holds when its end is in the future, it lasts no longer than its kind may (24
   hours for the screen, the mouse and keyboard and any command; 30 days for commands with prefixes and for files,
   counted from when it was set), the job is not tainted, the command (or the text typed into a terminal) is not
   flagged by the risk list, a command matches one of the prefixes when there are some (only a prefix that the Terms
   page takes counts: a grant saved with one it refuses allows nothing) and the program it names is not one another
   command may have put there (below), and for a terminal Run commands holds a standing grant without prefixes too →
   allow, `standing`.

   `job.changeable`, which the client works out for each command, says whether the file the command's first word runs,
   as its shell finds it, is one that commands can change: the client looks the word up as the shell does (the word
   itself when it holds a folder, else the first file of that name in the PATH commands run with that the person may
   run, as the shells pass over one they may not, an empty or relative folder of the PATH being the working folder). A
   folder of the PATH that starts with `~` is read both ways the shells read it: as bash does, which writes a leading
   `~` out before it looks there (`~/.local/bin` is the home folder's, `~name/bin` that user's, `~+` the working folder,
   `~-` `$OLDPWD`), and as written, as sh and dash do; the file is the first of the two that commands can change, and a
   `~` the client cannot read as bash does (a user it does not find in the passwd file) makes the file changeable. The
   file is changeable when it is in the home folder or the working folder, or when the person can write it, the folder
   it is in or a folder above it (as its owner, by a group of theirs, or because anyone can, but for a folder with the
   sticky bit, as `/tmp`), also where its links lead. A command whose first word has no folder and whose program is such
   a file (`ls` found as `~/.local/bin/ls`, which a command allowed without asking could have put there with
   `install -D x.sh ../.local/bin/ls`) matches no prefix of a standing grant: it is asked about. A prefix that names the
   file by its folder (`./build.sh`) names that very file, and is never `ok` (Prefixes), so its grant lasts 24 hours at
   most, as one for `make`, whose Makefile commands can change too. A chat grant allows any command of its chat, so it
   does not read `job.changeable`. `job.filesOpen`, which the client works out for each command too, says whether Files
   may write on the device without a question now (a standing grant of Files, or a chat grant of Files in any chat: the
   server names a job's chat; with no folder chosen Files can write nothing, and it is false). While it does, no prefix
   holds a standing grant, whatever the command's first word names,
   a program found through the PATH or one named by its folder (`/usr/bin/make build`, `./build.sh`): Files can write
   what a granted command reads (its Makefile, conftest.py, manage.py, package.json, the script it is given, the
   program itself when it lies in a chosen folder), so a grant of some commands would be one of any command. A standing
   grant of any command, and a chat grant, do not read `job.filesOpen`: they allow any command already. The question
   says why it asks: `Sleutel asks although you allowed commands that start with “make”, because Files may write in
   your folders without asking now, and a file there can change what “make” does.` A phone works it out as a computer
   does.
   `job.filesWrote` is when Files last wrote on the device without a question (a write decided `standing` or `chat`; in
   ms, 0 for never). The client keeps it with its terms, under their MAC, before it writes the file, so a client that
   ends in the middle still knows, and a terms file another program changed keeps none (and turns every kind off). The
   time it keeps is never earlier than the `set` of the grant of commands it follows, nor than the last such write: a
   clock set back does not make a write look older than the grant. A file that Files wrote then is still there once
   Files asks again (its chat grant ended, its standing grant ended or was narrowed), so a standing grant of some
   commands whose `set` is at that time or before it allows nothing without asking either, whatever the first word
   names, until the person gives the grant again in the client's own window (a new end time sets it anew, and a later
   `set` is a widening). A grant given after the last such write holds as before; so does every grant while Files never
   wrote without a question (Off, asking every time, or no folder chosen). A write the person allowed at its question
   does not count: the question showed what it writes. A grant of any command, and a chat grant, do not read
   `job.filesWrote`. The question says: `Sleutel asks although you allowed commands that start with “make”, because
   Files wrote in your folders without asking after you allowed them, and a file there can change what “make” does. Give
   that grant a new end time in Terms to let it hold again.` A phone keeps and reads it as a computer does.
5. A **chat grant** for this chat and kind holds before its end, the command is not flagged, and for a terminal there
   is a chat grant for commands too → allow, `chat`. A chat grant holds for a tainted job: a person chose it.
   A chat grant chosen at the question about a job `from: terminal` holds for the terminal jobs of that chat only,
   never for a `model` job of it (that question names no chat and says nothing of the AI); one chosen at the question
   about a `model` job covers the chat's terminal jobs too.
6. Otherwise → `ask`.

A files job is decided once, as Files, before its paths are read (§ Files): paused, cloned, Off, then a standing grant
(at most 30 days, never for a tainted job), a chat grant, else `ask`. Where its paths lead decides each of its files
after that, on the device.

### Prefixes

`plain(command, shell)` (`vectors/decide.json`, `plain`): the command is one line; its words are separated by spaces
or tabs; each word is made of letters, digits and `_ . / : = @ % + , -` only, or, in bash, sh, zsh and PowerShell, is a
single-quoted string with no quote, space or tab inside, and none of ``; | & < > ( ) { } $ \ ` `` (a quoted word is
literal text: those are syntax to a program that reads the word itself, as `find -exec … ';'` or `sh -c`); in
PowerShell and cmd there is no `@` and no `%`; in zsh no
word starts with `=`; fish and cmd take no quoted words. Anything else, and every character outside printable ASCII,
means the command matches no prefix (it is asked about, not refused). A prefix matches when the command's first words
are exactly the prefix's words.

What the Terms page says to a prefix (`vectors/decide.json`, `prefixes`) is decided by a closed rule that reads its first
word alone, never what a program does with the words after it:

- `bad` when it is not plain words (no quotes). A prefix of plain words carries none of the shell's own quoting
  (`'env'`, `"env"`, `\env`, `$'env'` are no plain words), and a command matches it only when its first words are
  exactly the prefix's words, so the first word is the program the shell runs.
- `refuse` when its first word does not name the program itself:
  - it holds `=`. In bash, sh, zsh and fish `NAME=value` before the program sets a variable for it, and a variable can
    make any program run anything (`PATH`, `LD_PRELOAD`, `BASH_ENV` …): `LANG=C make` and `LC_ALL=C` are refused, with
    `texts.assigns` (or `texts.assignsAny`, below);
  - it names a program that starts what it is given: a program of any `refuse` list of `runs-anything.json`, of every
    shell family (PowerShell runs on Linux, bash in WSL runs `cmd.exe`), one with an entry under `wrappers`, or one whose
    name matches a pattern of `refusePatterns` (the dynamic loader: `ld.so`, `ld-linux-x86-64.so.2`, `ld64.so.2`,
    `ld-musl-x86_64.so.1`, which runs the program it is given). The lists hold the wrappers (`env`, `nice`, `flock`,
    `timeout`, `sudo`, `xargs` …), the shells, the interpreters (`python`, `node`, `perl` …), the terminals, setarch
    and the names of its links (`linux32`, `linux64`, `i386`, `x86_64`, `uname26`, `athlon`, `arm64` and the other
    architectures), `capsh`, `run-parts`, `busybox` and `toybox`, the shells' own words that run what follows them
    (`coproc`, `noglob`, `not` …), and programs that were seen to run what follows them for real (`debconf`,
    `logsave`, `lldb`, `gtester`, `nodemon`, `pg_virtualenv`, `npx`, `pnpx`, `bunx`, `java`, `pdb`, more terminals and
    shells …). The name is read without its folder, in lower case (Windows and a Mac's disk ignore case), without dots
    at its end and without `.exe`, `.cmd`, `.bat`, `.com` or `.ps1`, and with or without the parts that do not change
    which program it is: a version at its end (`python3.12`, `lldb-18`, `gcc-13`), a build of it (`-static`, `.static`,
    `.bin`, `.real`, `-dbg`: `bash-static`, `valgrind.bin`, `python3-dbg`) and an architecture before or after it
    (`x86_64-linux-gnu-gdb`, `arm-none-eabi-gdb`, `perl5.38-x86_64-linux-gnu`), one after another: `/usr/bin/env`,
    `./env`, `../bin/nice`, `ENV.EXE` and `nice2` are `env` and `nice`. In PowerShell the name is the last part of the
    word after `/`, `\` and `:`. In cmd it is what cmd reads as the program, the text before the first `/` or `,`
    (`cmd/c` is `cmd /c`), after a drive's `:` (`C:cmd` is `cmd` in a folder of `C:`), and the last part of the word as
    well; a folder between them never names the program (`C:/Program-Files/Git/cmd/git.exe` is `git`, and
    `C:/tools/python/black.exe` is `black`). A program that runs others as administrator (the risk list's `admin`:
    `sudo`, `doas`, `pkexec` …) has `texts.admin`: every such command is asked about, whatever the terms say, so
    there is nothing to list instead. Any other has `texts.starts` (or `texts.startsAny`) when it has an entry under
    `wrappers` and is on the refuse list of this shell's family, else `texts.unknown`: the client cannot tell from its
    words what it runs.
- `ok` when its first word, without a folder, is the name of a program under `alone` of this shell's family, exactly
  (in PowerShell and cmd in any case): a program that starts no other program and writes nothing but its output,
  whatever its words and its files (`ls`, `cat`, `grep`, `du`, `df`, `wc`, `head`, `tail`, `Get-ChildItem`, `dir` …).
  `LS`, `ls.exe`, `ls2` and `cat.ps1` are other programs.
- `warn` for any other program: it can run other programs through its options or a file another command can change,
  or the client does not know whether it can, as it cannot read every program there is. Its text is that of its
  program under `warn` of `runs-anything.json`, its name read as above, also by another name of it under `aliases`
  (`mawk` is `awk`, `vimdiff` is `vim`, `cc` and `g++` are `gcc`, `gmake` is `make`), with `{prefix}` filled in (`gcc`
  runs any program through `-wrapper`, `rg` through `--pre`, `sort` through `--compress-program`, `make` a Makefile
  or a shell its words name); else `texts.folder` for a program under `alone` named by its folder (`/usr/bin/ls`, a
  file other commands may be able to change; listed by its name it may last 30 days), `texts.file` for another one
  named by its folder (`./build.sh`) and `texts.other` for a program the client does not know (`black .`).

So `nice make`, `flock /tmp/lock make`, `timeout inf make`, `env -u HOME make`, `xargs -a list grep TODO`,
`tmux new-session make`, `chroot /srv/root make test`, `python manage.py check`, `sudo apt update`, `Start-Process
-FilePath notepad` and `start /d build notepad` are refused, for any length of time; `make`, `grep TODO`, `./manage.py
check` (24 hours at most) and `notepad` are what to list instead.

The refusal says what to list instead. `texts.starts` and `texts.assigns` name, as `{instead}`, the program the prefix
runs with the words after it (`nice make` → `make`, `flock /tmp/lock make test` → `make test`, `LANG=C make` → `make`;
a value written with an option under `runs` alone: `env -Smake test` → `make`), `{program}` its first word and
`{before}` the words before it, when the strict reader below says it for certain: the words at the start that hold `=`
are passed over, each program that starts others is read by its entry, and a reading is certain when it is the only one,
something stands where the program would be, the program is not one with no entry in this shell, and its name holds no
`=` (`nice FOO=1` runs a program of that name, which could not be listed); for a program with `subcommands` only a
program of `runs-anything.json`'s lists counts there. When the words do not say it for certain (`nice`, `flock
/tmp/lock`, `env sh`, `env -S=ls`), `texts.startsAny` and `texts.assignsAny` name as `{before}` the words up to the last
program that starts others that was read for certain (`env sh`), and as `{instead}` the program that its example under
`examples` runs (`sh build.sh` → `./build.sh`), or that of the `default` example. A script without a folder, a name that
ends in `.sh`, `.py`, `.js`, `.pl`, `.rb` and the like, is named as a file of the working folder (`python manage.py
check` → `./manage.py check`, `bash build.sh` → `./build.sh`), which is what runs it on its own (a bare `manage.py` is
no program in the PATH), with `texts.startsScript`, which says so; in cmd, which runs a file of the working folder by
its name, it stays as it is. What a refusal names to list is a prefix the Terms page takes.

#### The strict reader (for the text of a refusal only)

A program that starts others runs the program its entry under `wrappers` puts after its words; the reading finds
where that program stands:

- The words after it are read in turn. An option is a word that starts with `-` or `+`, or `/` in PowerShell and cmd
  (there compared in lower case). An option under `runs` is followed by what it runs (`xterm -e make`, `python -m pip`,
  `cmd /c dir`); under `clusters` written as the rest of its word (`env -Smake`), and before the operands as a long
  option written with its value after `=` (`env --split-string=make`), it runs that value when the value names
  something, and a value that names nothing (`env -S-i`, which env reads again as its own `-i`, `env
  --split-string=FOO=1`, an empty one) does not say what it runs. A short option written with `=` takes `=` and what
  follows as its value, as getopt gives it (`env -S=ls` gives `-S` the value `=ls`, which env sets as a variable
  before it runs what follows): such a word is an option that takes no word. Under `clusters` `getopt` a long option
  may be shortened as getopt_long takes it, to a start no other long option of the entry has (`env --s=make` and `env
  --split make` are `--split-string`); a start that more than one long option has is refused by the program, which
  then runs nothing (`env --d=make`). One under `values` takes the next word as its value (`sudo -u root`, `env -u
  HOME`, `timeout -s KILL`), also when it is under `flags` too; one under `flags`, or one that holds `=`, takes none;
  any other option may take the next word or not, and both readings count. Under `clusters`, in bash, sh, zsh and fish,
  a word that starts with one `-` and a letter (under `shell` also one that starts with `+`: `bash +oo pipefail
  errexit` unsets two options) is short options run together, read letter by letter, each letter as its option with
  `-` (a shell reads a letter alike with either sign: `bash +c make` runs make): a letter whose option (`-x`) is under
  `flags` is followed by the next letter; one under `runs` by what it runs, the rest of the word (`getopt`, `env
  -Smake`) or else the next word; one under `values` by its value. `getopt` (the GNU, util-linux and other getopt
  readers) takes as the value the rest of the word or, when the letter is the last, the next word (`stdbuf -oL make`,
  `env -iu HOME make`); `shell` (the shells) takes the next word, one for each such letter, and reads the letters after
  it on (`bash -oe pipefail build.sh` runs build.sh). A letter under no list may be a flag, followed by the next letter,
  or take a value: under `getopt` the rest of the word or the next word, under `shell` the next word with the letters
  after it read on; every reading counts. Under `numbers` (`nice`) a word `-10`, `--10` or `-+10` is an option without
  a value. `--` ends the options. Then come as many words as `operands` says (one for `flock`: the lock file; one for
  `timeout`: the duration; one for `chroot`, `taskset`, `chrt`, `sg`, `faketime`, `lckdo`, `runcon` and `setarch`,
  whose architecture comes first; its links named for an architecture, as `linux64` or `x86_64`, take none), and the
  first word after them that names something (it is no option and no number or duration) is what it runs, read as a
  program of its own from there. After the operands only an option exactly under `runs` counts (`flock /tmp/l
  --command=make` runs a program of that name).
- A word that holds `=` in that place is the program it runs as well (`nice ./a=b/sh x` runs that shell, which runs
  x), with two exceptions: a program under `assigns` (`env`, `sudo`) sets a variable with every such word and passes it
  over (`env FOO=1 make` runs make), and one under `evaluates` (`eval`, `watch`, `time`, `sg`, `firejail`: what follows
  is given to a shell) passes over the words that set a variable, as the shell does (`eval FOO=1 make`). In PowerShell
  and cmd a word that holds `=` is passed over there.
- A program that `permutes` (the terminals) takes its options anywhere on the line: only a word after an option under
  `runs` is what it runs.
- A reading in which nothing stands where the program would be (`flock /tmp/lock`, `timeout inf`, `env -u HOME`,
  `sudo -u root`) does not say what runs.

A standing grant of Run commands with prefixes lasts at most 30 days only when every prefix is `ok`; with one that is
`warn` (it can run other programs through its options or files, or the client does not know whether it can, so it can
become any command) it lasts at most 24 hours, as one for any command, and the Terms page says why with that prefix's
text.

### Batches

`vectors/batch.json`: steps that decide allows run; at the first step that asks, one question covers it and every
later step that asks; a No (or no answer) ends the batch there, and the later steps are not done; a refused step stops
the batch.

## Showing

`show(text)` (`vectors/show.json`) gives what a question shows, its lines and characters, and its warnings:

- every character that is hard to see is shown as `⟦U+XXXX⟧` (4 to 6 hex digits, upper case): the control
  characters but newline and tab (Cc), format characters (Cf: bidi controls, zero-width characters and joiners, the
  byte-order mark, the soft hyphen, tags), private use (Co), unassigned (Cn), surrogates, line and paragraph
  separators, every space but the plain space (Zs), variation selectors, U+034F, the Hangul fillers (U+115F, U+1160,
  U+3164, U+FFA0) and U+180B–U+180F;
- a final line break is no empty line; every run of more than 8 spaces or tabs in a line (also a line of nothing
  else) is shown as `⟦N spaces⟧`, `⟦N tabs⟧` or `⟦N spaces and tabs⟧`, as such a run pushes what follows it out of
  sight; then empty lines (or of spaces and tabs only) at the start or the end, and more than two in a row, are shown
  as `⟦N empty lines⟧` (`⟦1 empty line⟧`);
- `lines` and `chars` (code points) are those of the text as it came;
- the warnings, in this order: `This text holds N characters that are hard to see; they are shown as ⟦U+…⟧.` (`1
  character that is … it is shown`), `This text has empty lines at its start or end, or many in a row; they are shown
  as ⟦… empty lines⟧.`, `This text has long runs of spaces or tabs; they are shown as ⟦… spaces⟧ or ⟦… tabs⟧.`, and
  for each word (letters and their marks, none of them hard to see) of more than one script,
  three at most: `The word “сurl” mixes Latin and Cyrillic letters.`

Text is always shown as plain text, never as markup, in a scrolling box, in full.

## The risk list

`risk.json`: commands that are asked about although a grant covers them, whatever the device's network. A command
meets a reason when one of its patterns for the command's shell family (`posix` for bash, sh, zsh and fish;
`powershell`; `cmd`), or for the family of a shell the command starts (bash, sh, zsh, dash, ksh, mksh, fish, csh,
tcsh, ash or wsl; powershell or pwsh; cmd with /c, /k or /r after at most eight other switches), matches anywhere in
it. The question says `Sleutel asks although you allowed commands, because this command <text>.` It is a help, not a
guarantee, and only adds questions. So that a long command is read at once, a pattern reads at most 32 words of the
rest of a line after a program's name, and at most eight options in a row where an option could hold the start of what
it looks for. The patterns read the command with each
carriage return, vertical tab and Unicode space but the plain one (U+0085, U+00A0, U+1680, U+2000 to U+200A, U+2028,
U+2029, U+202F, U+205F, U+3000, U+FEFF) as a plain space, the long s (U+017F) as s and the Kelvin sign (U+212A) as k:
RE2, Java and JavaScript then read `\s`, `^`, `$` and the flag `i` alike, so the page and every client ask about the
same commands. On Windows, `startup` knows the usual ways a command starts a program outside its job (the Task
Scheduler, WMI, COM, Explorer with something to open, and `shell:` or `ms-*:` addresses opened through Start-Process,
Invoke-Item, Process.Start, rundll32 or WScript.Shell), not an address of another scheme (`calculator:`) nor what a
variable holds, except that it asks about Process.Start of a variable. On a Mac, `startup` knows the usual ways a command
starts a program outside its process group (`open` with something to open where a command starts, also after `if`,
`while`, `!`, `then`, `do`, `exec`, `eval`, `command`, `nice`, `caffeinate`, `arch`, `sudo`, `env`, a variable set before
it, `xargs`, find's `-exec` or a shell's `-c`, and with a backslash or quotes around it; `osascript` telling an app to do
something or running a script from a file, also after its options, a pipe or its input; `brew services start`; code that
calls `setsid`, `setpgrp` or `setpgid` or starts a child in a new session or detached; zsh's `&!` and `&|`; and a
background job inside `( )` or `{ }`). A Mac's disk does not tell capital letters from small ones, so `open`,
`osascript`, `brew`, `launchctl`, `crontab`, `nohup`, `screen` and `tmux` count in any case. It does not see what an app
or a script file does once it runs, nor `open` given by a variable or after a program it does not list. It reads at
most eight command words, options or option values in a row (`xargs -n 1` is two), and a variable's value with no
more than three `(`, `{` or `` ` `` after its first.

## Hiding keys and tokens

`redact.json`: with **Hide what looks like private keys and tokens** on, each pattern in order replaces every match
by `[hidden on the device: looks like a <what>]` (after the text of group `keep`, so the name of a `KEY=value` line
stays), and `output.hidden` counts the replacements.

## Files

Files reads and writes only in the folders the person chose on the device itself, in its own terms: the desktop
clients' Terms page (**+ Add folder**, **Remove**), the app's Terms screen. Nothing the server or the page sends adds a
folder, widens a grant or reaches outside the folders; the device reports the names of its folders (`folders`), never
their paths. `vectors/files.json` holds the cases every client decides alike, and `files-deny.json` where a write never
goes.

**Choosing a folder** (`vectors/files.json`, `folders`). The device takes the folder's real path (symlinks, junctions and
aliases resolved) and names it by its last part (`Documents`); the home folder is `Home`, never the person's account
name, and a root keeps its path (`/`, `C:`); a name the device has already gets ` (2)`, ` (3)` … A folder that is the
home folder or holds it is chosen only after the Terms page warns: `This is your whole home folder. Sleutel could then
read everything in it. Choose a folder inside it instead, or confirm.` (on a phone, the root of its storage). A folder
that holds the client's own files (its terms, its keys, its log) or lies in them is refused, but for the home folder and
what holds it, where those files are refused one by one instead. The home folder and the client's own folders are
compared by their real paths too (a home reached through a link, `~/.config` kept in a dotfiles folder), so the real
home folder is still `Home` and warned of, and the client's own files are never reached through a link. **Add folder**
takes a path as people paste one: in quotes (Explorer's Copy as path) or as a `file://` address. Adding a folder widens the terms and goes through the
client's own confirmation; removing one narrows them at once, also from the command line (`sleutel-client terms files
remove <name>`).

**A job**: `{ "do": "files", "op": "list" | "read" | "write", "folder": "Documents", "path": "Projects/notes.md" }`,
a write with `text` (at most 2 MB of UTF-8) or `attachment: { name, data }` (a file attached to the chat, its bytes in
standard base64, at most 2 MB), a read with `for: "download"` when the page fetches a file for the person, not for the
AI. Several files of one turn of the AI go in one job, asked once: `{ "do": "files", "items": [ { op, folder, path, … },
… ] }`, 1 to 20 items, each of the fields above. A job with an item the device does not take is refused whole before
anything is asked or done: `bad-job` (no op of these three, no folder, a path that is no text, a write with neither or
both of text and attachment, data that is no base64, `for` with another value or op), `too-many-files` (more than 20),
`too-large` (a write past 2 MB). The relay takes a job of at most 256 KB of JSON (`api/lib/paired.js`), so the page
refuses a write that would need a larger one before it sends it.

**The path** (`paths`) is relative to its folder, in parts split at `/` and `\` alike on every computer; `.` and empty
parts are left out, so `""` and `.` are the folder itself. It is refused as `not-in-folders` when it starts with `/`, `\`,
a letter and a colon (a drive) or `~`, or has a part `..` (also one that would come back); as `bad-path` when it holds a
control character (U+0000 to U+001F, U+007F to U+009F), a part longer than 255 bytes or more than 4096 bytes in all, and
on Windows a part with `: * ? " < > |`, one that ends in a dot or a space (Windows would cut them, and make another file
than the question names), or a device name (`con`, `prn`, `aux`, `nul`, `com0` to `com9`, `lpt0` to `lpt9`, also with ¹
² ³, `conin$`, `conout$`, with any ending and in any case).

**On the disk** (`trees`): the device opens the chosen folder again by its real path at each job and refuses it when it is
no longer that folder (`not-in-folders`). It then goes down the path one part at a time without following a link by
itself: a symlink (on Windows also a junction or another reparse point) is followed to where it leads, and the real path
must lie in the chosen folder again, else `not-in-folders`; a link to nothing is `not-found`, links that lead to each
other `not-a-file`. An alias of macOS is a file, never followed. A named pipe, a socket, a device and anything else that
is no regular file or folder is `not-a-file` (it is never opened, so nothing waits for it), so is a folder where a file is
read or written, and a file where a folder is listed or gone through is `not-a-folder`. What the client keeps of its own
(its terms, keys, log) is `not-in-folders` wherever it is.

**list** gives the entries of one folder, no deeper (the AI lists a folder inside by its path): folders first, then
files, each by the code points of their names (not UTF-16's order), at most 500 (`lists`). An entry is `{ name, kind:
"file" | "folder", size, modified }` (bytes; ms), a symlink by where it leads, and one that leads out, to nothing or to
no file or folder, a pipe or a device, and a name that no path of a job can name (a line break in it, bytes that are
no UTF-8), is left out and counted in `skipped`. The answer: `{ status: "done", op:
"list", folder, path, entries, more, skipped }`, `more` the entries past the 500th.

**read** brings one file (`text`): its first 2 MB, as `text` when they are UTF-8 without a null byte (a letter the cut at
2 MB would split is left whole for the next read; a byte-order mark is no letter of it), or UTF-16 that starts with its
byte-order mark, as Windows PowerShell and Notepad write it (without a null letter or half of a pair; a pair the cut would
split is left whole), brought as UTF-8, with what looks like a private key or a token hidden as in command output when
Hide what looks like private keys and tokens is on (`hidden` counts them); else as `data` (base64) with `binary: true`
when the file has at most 2 MB, else nothing; `left` counts the bytes of the file not brought. The page never gives
`data` to the AI as text: it lists the file under the reply, to download. A read `for: "download"` brings the file as
`data` whatever it holds, hides nothing, and brings nothing of a file past 2 MB; it is taken only for a file in
`Sleutel out` of the folder by its real path (what the AI wrote for the person) or a file that is no text (whose bytes
a plain read brings too), and else refused as `not-in-folders` with `words` `Sleutel sends to your browser only the files
in “Sleutel out” and files that are not text.`, before the question. The answer: `{ status: "done", op: "read", folder, path,
size, modified, text | data, binary?, hidden?, left }`.

**write** makes or replaces one file, never through a link: the folders it needs are made inside the chosen one (not
through a link, never outside it, never one that the rules below refuse), and the file is written under a new name in its
folder first and then put in place of the old one: new files are made with mode 0644, folders 0755, less the umask, and a
file in place of an old one gets the old one's mode without its executable bits (on Windows its access list without the
right to run it), so a private file stays private and a write never makes a program. A file that is read-only here is
not replaced: `refused` as `not-a-file` with `words` `This file is read-only on this computer, so Sleutel does not
replace it.`, before the question. It is refused as `never-written`, with the rule's `why`
as `words`, when its real path meets a rule of `files-deny.json` (`deny`): a part that starts with a dot (`.ssh`, `.git`,
`.config`, `.bashrc` …), the Startup and AppData folders and PowerShell's profile folders on Windows, LaunchAgents,
LaunchDaemons and the Library folder of the home folder (not iCloud Drive and the cloud folders in it) on a Mac, and a
file that would run when opened: on Windows `.exe .bat .cmd .ps1 .psm1 .vbs .vbe .js .jse .wsf .wsh .msi .lnk .scr .com
.pif .hta .cpl .reg` and more, on a Mac `.app .command .tool .terminal .workflow .pkg .dmg` and more (also as the name
of a folder on the path), on Linux `.desktop .kdelnk .jar .exe .msi` (a `.sh` is text: it never gets the executable bit),
anything in a folder whose name ends in `.git` (a bare Git repository), and Python's `.pth` and `sitecustomize.py`
everywhere. The rules of names hold on every computer, as a disk of one OS is often written from another (a Windows
partition of a dual boot, WSL's `/mnt/c`, a share); the rules of endings of another OS hold too where the client can tell
the disk is of that OS's kind (from Linux NTFS, FAT, exFAT, CIFS and SMB, fuseblk and WSL's drives as Windows', HFS+ as
macOS'; from macOS msdos, exfat, ntfs and smbfs as Windows'; `deny` cases with `disk`). Names are compared in any case, with the four letters a disk folds to a plain one
folded too. A name that is a symlink, a folder, a pipe or anything but a regular file is not replaced (`not-a-file`).
The answer: `{ status: "done", op: "write", folder, path, size, replaced }`.

**The answer** of a job: `{ status, decision, reason?, words?, files: [ { status, reason?, words?, op, folder, path, … } ]
}`, one entry per item in order. The job is refused (or not allowed, not answered, stopped) whole, without `files`, when
its kind is; else each item that its path refuses is `refused` with its reason before the question, the others are asked
in one question and done in turn, and the job's status is `done` when one was done, else that of its first item. A
failure of the disk is `failed` with `not-found` or the system's `words` (`permission denied`, `no space left on device`).
One answer brings at most 16 MB of `text` and `data` together (`limits.answerBytes`), so that it fits in what the relay
takes from a device: a read past that is `refused` as `too-large` with `words` `Together the files of this job come to
more than 16 MB. Read this one in a job of its own.`, and the reads before it are answered as they are.

**The question** (`words`) names what happens, as the person named the folder: `Sleutel wants to read “notes.md” in
Documents.`, `Sleutel wants to write “report.md” (12 KB) in Documents › Sleutel out.` (with `It replaces the file
“report.md” that is there now (3 KB).` when it does), `Sleutel wants to list the folder Documents › Projects.`, `Sleutel
wants to send “report.md” (12 KB) in Documents › Sleutel out to your browser.`, the chat, the server and the service
what is read goes to; the text a write brings in its box through show(), or the attached file's name and size. A job of
several items lists them as steps (`Read “notes.md” in Documents`). Sizes are written as `1 byte`, `999 bytes`, `12 KB`,
`2.1 MB` (`sizes`: 1000 bytes to a KB, a KB rounded, a MB with one decimal).

**On a phone** (the Android app; `os: android` in the vectors). A folder is a tree the person picked with Android's own
folder picker (`ACTION_OPEN_DOCUMENT_TREE`), kept with the access Android persists for it, and the app has no other way
to its storage: no storage permission, no file path. The app names the tree by where it is as the person reads it
(`/storage/emulated/0/Documents` for the phone's storage, `/storage/<card>/…` for a memory card, the path of a folder of
Downloads, or `/` and its own name for a folder of another app, a cloud drive or Termux), as every client names a folder;
the root of the phone's storage is the home folder the Terms screen warns of. The path of a job is gone down name by name
from the tree through `DocumentsContract`: a name as it is written, or, where only one name of the folder is the same in
any case, that one (the phone's shared storage does not tell capital letters from small ones). Android's provider itself
refuses a document that is not in the tree, and its shared storage makes no symlinks, so the trees of the vectors a
phone's documents can hold are the ones without links, pipes and junctions. A document only its own app can open (a
cloud drive's own documents, `FLAG_VIRTUAL_DOCUMENT`) is `not-a-file` and is left out of a listing and counted in
`skipped`. A write is made under a new name in its folder and renamed in place once it is whole; a file it replaces is
first moved aside under a name of its own and deleted last, and put back when anything fails, so a failed write leaves
the old file as it was; a provider that would give the new file another name (because another program took the name
meanwhile) fails the write (`failed`, with words) and the new file goes. A document has no mode, so no app can make a
program by writing one. `files-deny.json` has a phone's own rule (`android-runs`): an app package or code an app loads
(`.apk .apks .apkm .xapk .dex .jar .so`) is never written, with the dot rule (Termux's `~/.termux`, `~/.bashrc` …) and
Python's on a phone too. A folder whose access Android took back is `refused` as `not-in-folders` with words that say so.
The phone reports `files` in `can` and its folders by name, as the computers do.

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
| `desktop/` | the client for Linux (Windows and macOS follow), in Go: `go test ./...` there |
| `sign/` | `sleutel-sign`, which signs the manifest of a release with the release key |
| `build.sh` | every build of the Linux client, the same bytes each time |

The design, with every text the client shows, is DESIGN device-control. Linux is the first system; this version runs
**commands**. The client's own windows (the question it asks before a command, the confirmation of wider terms, the
first-run screen), the Terms page, the tray icon, notifications and the stop key come in the next part. Until then a
build of this folder answers every question of its own window with No: it cannot pair, its terms cannot be widened, and
so it runs nothing. Nothing of it is released before those windows are there.

## What the client cannot stop

A command that Sleutel runs, runs as you. It can do anything you can do: read your files, start programs that keep
running, change what starts when you sign in, and change or replace the Sleutel client itself. The client makes the
easy ways fail and the others visible (see below), but the real line is what you allow:

- **Ask every time** shows exactly what will run, and nothing runs until you say so on this computer.
- **Allow without asking** for any command is as wide as letting someone sit at this computer, so it lasts at most
  24 hours. Commands that start with listed words ("only commands that start with `git status`") may last 30 days.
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
- **Every program a command starts is one group.** With a systemd user manager each command runs in a scope of its own;
  either way the client is the *subreaper* of what commands start and marks them, so the time limit, Stop and the stop
  key end programs that left their group or forked twice. Programs a command leaves running are counted, and can be
  ended.
- It refuses to start as root: `Sleutel client does not run as administrator (or root), because every command it runs
  would then have those rights. Start it as yourself.`

## Install and pair (Linux)

1. Download `sleutel-client-linux-amd64.tar.gz` (or `-arm64`) from the release that **Settings › Computer › Paired
   devices › Get the Sleutel client** names, and unpack it: `tar xf sleutel-client-linux-amd64.tar.gz`.
2. In Sleutel: **Settings › Computer › Paired devices › Pair a device…** shows an address, a code and a pairing link.
3. On this computer: `./sleutel-client-linux-amd64/sleutel-client pair '<the pairing link>' --name Laptop`, or with the
   address and the code: `sleutel-client pair https://sleutel.example.org K7Q4-M2XD --name Laptop`. The client asks
   you in its own window first. It then shows a check code: `Waiting for you to confirm in Sleutel. Check code: 482 913`.
4. In Sleutel, check that the page shows the same code, and press **Pair “Laptop”**. The client says `Paired with
   sleutel.example.org. Everything is off until you turn it on here, in Terms.`

Pairing again (with the same or another Sleutel) unpairs the old one first, and the new terms start with everything Off.
The client writes `~/.local/share/applications/io.github.ivenge.sleutel.desktop` and, with **Start the client when I
sign in** (on by default), `~/.config/autostart/sleutel-client.desktop`.

If pairing fails, the client says why: the code expired or was used, the address cannot be reached or is not Sleutel,
or Cloudflare stands in the way (see the main README: Paired devices, Cloudflare).

## The command line

| Command | Does |
|---|---|
| `sleutel-client` | runs the client. A second start shows the first one's window and ends. |
| `sleutel-client pair <link> [--name N]` | pairs (above) |
| `sleutel-client terms` | shows the terms |
| `sleutel-client terms commands off` (or `ask`, for a kind that allows without asking) | narrows a kind: `commands`, `input`, `files`, `screen` |
| `sleutel-client terms commands until 17:30` / `until now` | an earlier end of a standing grant |
| `sleutel-client terms commands remove git push` | takes a prefix off the list |
| `sleutel-client terms question 30` / `terms chat 5` / `terms hide on` | a shorter question time or chat grant; hide keys again |
| `sleutel-client pause` | pauses the client; it stays paused until you resume it in its window |
| `sleutel-client log` | what Sleutel asked and did here (kept 30 days, never sent anywhere) |
| `sleutel-client unpair` | unpairs: stops everything, tells Sleutel, deletes the key and the terms |
| `sleutel-client uninstall` | unpairs, and removes the key (also from the keyring), the terms, the log and the start-at-sign-in file |
| `sleutel-client version` | the version |

Every widening (Off to Ask, Ask to Allow, a later end, a new prefix, Resume, a longer question time) is refused on the
command line.

## What the client keeps

| Where | What |
|---|---|
| the Secret Service (GNOME Keyring, KWallet) | the device key and the MAC key of the terms; without a keyring, `~/.config/sleutel-client/key.pem` and `terms-mac.secret` (mode 0600), and the client says `Your desktop has no keyring, so the key is a file. A backup of your home folder holds it.` |
| `~/.config/sleutel-client/terms.json` | the terms, the settings and which Sleutel it is paired with, under the MAC |
| `~/.local/state/sleutel-client/log.jsonl` | the local log |
| `~/.local/state/sleutel-client/` | the lock that keeps the client to one run per user, the mark of a running command |
| `~/Sleutel` | the folder commands start in (they can reach everything you can, not only that folder) |

## Building

`clients/build.sh` builds `sleutel-client-linux-amd64.tar.gz`, `sleutel-client-linux-arm64.tar.gz` and `sleutel-sign`
in `clients/dist`, the same bytes every time from the same commit (no cgo, `-trimpath`, `-buildvcs=false`, fixed
`-ldflags`, archives with the commit's time). It needs Go 1.24 and nothing else. It stops when a release binary holds
the test hook. The tests: `cd clients/desktop && go vet ./... && go test ./...`; `cd clients/sign && go test ./...`;
from the repository's root, `node --test test/client/*.test.js`.

## Making a release (the owner)

A release is signed with the **release key**, an Ed25519 key pair. Its public half is built into every client, so a
client can check an update by itself. Its private half is yours alone: make it on your own computer, keep it off
GitHub and out of every repository, and keep a copy somewhere safe. Whoever has it can sign client releases. Losing it
means a new client version with a new key.

The first release, `client-v0.1.0`, once:

1. On your own computer: `cd clients/sign && go build && ./sleutel-sign keygen ~/sleutel-release.key`. It prints the
   public key (`Public key: …`).
2. Put that public key in `clients/desktop/internal/proto/releasekey.go` (`const ReleaseKey = "…"`), and commit it.

Every release (here for 0.1.0):

1. Set `var Version = "0.1.0"` in `clients/desktop/internal/app/app.go` and write `0.1.0` in `clients/VERSION`.
   This release commit is what makes Paired devices appear in Sleutel's Settings.
2. `clients/build.sh` (on a clean checkout of that commit).
3. `cd clients/dist && ./sleutel-sign manifest 0.1.0 $(date -u +%F) manifest.json sleutel-client-linux-*.tar.gz`, then
   `./sleutel-sign sign ~/sleutel-release.key manifest.json`, and check it with
   `./sleutel-sign verify <the public key> manifest.json --files`.
4. Tag the commit `client-v0.1.0` and push the tag. On GitHub, make a release for that tag and upload
   `sleutel-client-linux-amd64.tar.gz`, `sleutel-client-linux-arm64.tar.gz`, `manifest.json` and `manifest.json.sig`.
   The Linux client needs no other signature; Windows and macOS builds come later, with their own signing.
5. Push the release commit to main. Servers that update themselves pick it up; a server with a paired device installs
   only signed commits (main README: Paired devices, updates).

Builds are reproducible, so anyone can check that a release's files are the ones `clients/build.sh` makes from its tag.

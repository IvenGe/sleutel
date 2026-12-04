# Sleutel

A self-hosted AI chat web app (installable as a PWA). It talks to **Claude, ChatGPT, DeepSeek** or a local
OpenAI-compatible model, and syncs chats, projects and settings across devices. It runs on a VPS behind
**Cloudflare Access**, which handles sign-in.

## How it fits together

```
browser (index.html PWA)
   │  model calls go straight from the browser to the provider (with your own API keys)
   │  /api/*, /share/*
   ▼
nginx_schreiffaut_webserver  ──►  sleutel_api  (Node, port 8787, volume sleutel_data)
                                     │  private network sleutel_internal + shared token
                                     ▼
                                  sleutel_runner (Node, port 8790, has the Docker socket)
                                     │  makes a sandbox from the environment of the chat
                                     ▼
                                  sandbox containers
                                     ├─ no network
                                     ├─ limited:  unix socket ──► sleutel_egress (host allowlist) ──► internet
                                     └─ open:     network sleutel_sandbox (firewalled) ──► internet
```

| Path | What it is |
|---|---|
| `index.html` | The page: its HTML and CSS. It loads the scripts under `web/app/`. |
| `web/app/` | The front end, as ES modules the browser loads as they are (no build step): chat UI, settings, provider and model picker, projects, Markdown rendering, export to .docx/HTML, sharing, scheduled tasks, sandbox tool and its environments. See [The code](#the-code). |
| `web/` | PWA bits: `manifest.webmanifest`, service worker `sw.js`, icons. |
| `api/server.js`, `api/lib/` | Sync API with no dependencies. It checks the Cloudflare Access JWT (`Cf-Access-Jwt-Assertion`) and stores data per e-mail under `/data`. `server.js` puts the parts in `lib/` together. |
| `runner/runner.js` | Sandbox runner. It talks to the Docker Engine over the unix socket and runs the model's shell commands in locked-down containers. It checks and caps everything an environment asks for. |
| `runner/lib/` | The parts of the runner, one job per file: the Docker client, the checks on an environment, the kinds of network, storage and extra packages, the life of a sandbox, the disk limit, running a command, the clean-up, the status report and the HTTP layer. `runner/runner.js` only reads the settings and puts the parts together. |
| `runner/egress.js` | Egress proxy for sandboxes with a limited network: it lets through only the hosts on the list of their environment. |
| `runner/test/` | Tests of the runner and the proxy (see [Tests](#tests)). |
| `sandbox/Dockerfile` | The "base" image, the computer the model gets: Debian + Python (numpy, pandas, matplotlib…), Node, pandoc, ImageMagick, etc. |
| `sandbox/dev/Dockerfile` | The "dev" image: the base plus Go, Node.js 22, PostgreSQL 16 and shellcheck. |
| `sandbox/job` | The `job` command in the images, for work that takes longer than one command may. |
| `install.sh` | One-shot installer/updater for the VPS (see below). |
| `test/`, `api/test/`, `runner/test/` | Tests of the page, the API and the runner (see [Tests](#tests)). |

## The code

Sleutel has no dependencies and no build step: the browser loads the modules under `web/app/` as they are, and the
API and the runner need nothing but Node.js. The code is split by what a part is responsible for, and a part gets
what it needs handed to it instead of reaching for it.

**The page** (`web/app/`) is layered. A module may use its own layer and the ones below it, never one above:

| Layer | Folder | What is in it |
|---|---|---|
| 4 | `main.js` | The one place that knows every part. It puts them together and starts the app; it reads as a table of contents. |
| 3 | `features/`, `sandbox/` | What Sleutel can do: projects, memory, canvas, plan mode, agents, voice, costs, shares, scheduled tasks, the sandbox computer and its environments, ... |
| 2 | `ui/`, `files/` | The general parts of the screen (sidebar, conversation, message box, menus, Settings), and the files made from a reply (.docx, .pdf, .pptx, .xlsx). |
| 1 | `chat/` | Talking to the models: the send loop, the stream, the system prompt, and one module per request format in `chat/formats/` (Anthropic Messages, Chat Completions, Responses). |
| 0 | `core/` | Settings, storage, the chats in memory, encryption and sync. It knows nothing of the screen. |

A lower layer reaches a higher one only through what `main.js` hands it:

- **Events.** The core says what happened (`notice`, `chats-changed`, `settings-replaced`, `sync-state-changed`, ...)
  and `main.js` lists who hears it: `on('chats-changed', renderAll)`.
- **Lists.** The screen is built from lists that `main.js` fills: the lines of the + menu (`setPlusMenu`), the pills
  above the message box (`setPills`), the / commands (`setSlashCommands`), the pages of Settings
  (`setSettingsPages`), the buttons under a message (`setMessageActions`), the parts under a reply
  (`setReplyParts`), the special blocks in a reply (`setBlockKinds`) and the menu of a chat (`setChatMenu`).

So a new feature is a module under `features/` that exports its entries (a menu line, a pill, a command, a part of
a Settings page), plus its names in the lists of `main.js`; the modules of the screen are not touched. A new
request format is a module in `chat/formats/` with the same members as the other three and a line in
`chat/formats/index.js`. `test/arch.test.js` checks the layers, so an import that points up fails the tests.

**The API** (`api/`) follows the same idea. `server.js` reads the settings, builds every part in `lib/` with the
things that part needs (the files, the clock, `fetch`, a rate limiter) and starts listening. No part reads the
environment, the clock or the network by itself, so each is tested on its own with stand-ins (`api/test/unit/`).
Every part brings its own routes; a new part is a file in `lib/` and its name in the list in `server.js`.

**The runner** (`runner/`) is built the same way: `runner.js` reads the settings and puts the parts in `lib/`
together, and the parts get Docker, the clock and the settings handed to them (`runner/test/unit/` tests them with a
Docker that only exists in memory). The kinds of network, storage and extra packages are tables: a new kind is a
new entry with the same members, not a new `if` in the code that makes a sandbox.


## API (`api/server.js`)

Every route except `/health` and `GET /share/*` requires a valid Cloudflare Access token. Write requests must also send
`x-sleutel: 1` and a JSON content type, as a CSRF guard.

| Route | Purpose |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/me` | Signed-in e-mail |
| `GET /api/sync`, `POST /api/batch` | Fetch and upload chats |
| `PUT /api/settings`, `PUT /api/projects` | Store settings / projects |
| `GET /api/kb` | Knowledge base (project files) |
| `POST /api/fetch` | Server-side web page fetch for the model (60/min per user, blocks private addresses) |
| `GET/PUT /api/tasks`, `POST /api/tasks/:id/run` | Scheduled prompts (hourly/daily/weekdays/weekend, time-zone aware). They run on the server and append the answer to a chat. |
| `GET /api/shares`, `POST /api/share`, `DELETE /api/share/:id` | Public read-only share links |
| `GET /share/:id` | Public shared-chat page (needs a Cloudflare Access *Bypass* rule for `/share` and `/icons`) |
| `POST /api/sandbox/{run,file,log,stop,status}` | Proxy to the sandbox runner (120 commands a minute per user) |
| `GET/DELETE /api/sandbox/audit` | The user's log of what ran on the server |

Environment: `CF_TEAM_DOMAIN`, `CF_ACCESS_AUD` (required), `ALLOWED_EMAILS`, `RUNNER_URL`, `RUNNER_TOKEN`,
`SITE_ANTHROPIC_KEY` (optional server-side fallback key for scheduled tasks), `MAX_BODY_MB`, `DATA_DIR`,
`DEV_EMAIL` (local testing only: skips auth).

## The sandbox computer

With "Computer" turned on in a chat, the model gets a `run_command` tool. Its commands run on the VPS in a
sandbox container. What that sandbox is, is set by the **environment** of the chat.

Files attached to the chat go along with the next command into `/workspace/data`, and files a command leaves in
`/workspace/out` can be downloaded under the reply. Those two folders belong to the commands: when one put a file
called `data` or `out` in their place, the sandbox starts all the same and the answer says what is in the way
(the attached files then go along again with the next command).

### Environments

Environments are made in *Settings › Automation* and picked per chat (the + menu › *Computer*, or `/computer`). A
chat stays in the environment it ran its first command in. An environment is part of the user's settings; with
every command the browser sends its description along, and the runner checks and caps all of it.

| Setting | Meaning |
|---|---|
| Image | What the sandbox starts from: `base`, `dev`, or an image of your own (below). |
| Extra packages | System (apt), Python (pip) and npm packages on top of the image, by name. The server installs them once, into an image of its own for that list (below). |
| Start folder | Where commands start, for example `/workspace/project`. Until that folder exists they start in `/workspace`. |
| Sandboxes | *One per chat* (thrown away with its files after a while without use) or *one shared workspace* that all chats in the environment use and that is kept on the server until you reset it. |
| Storage | In memory (RAM disks that take their room from the sandbox's memory: /workspace up to half of it, the home folder a quarter, /tmp an eighth) or on disk with a size limit. A shared workspace is always on disk. |
| Network | *No network*, *limited* (only the listed hosts, at most 300, optionally with the package registries of npm, PyPI, Go and Rust, and GitHub), or *open internet*. |
| Memory, CPU, processes, idle time | Within what the server allows. |
| Setup script | Runs once, when the workspace is made: clone a repository, install packages. Progress shows in the chat, and the log is in Settings. A script that fails is tried again at the next start of the sandbox, so write it so that it can run twice. |
| Start script | Runs every time the sandbox starts: start a database, for example. |
| Variables | Set for every command, at most 50. Not for passwords or keys: they are stored with the settings. |
| Ask before a command runs | For this environment only: never, always, or for risky commands. Left alone, the general setting counts. |
| Notes for the model | Added to what the model is told about its sandbox: where the code is, how to build and test it. |

Two environments come with Sleutel:

- **Default** – the base image, one sandbox per chat, in memory, with the internet on or off. This is what a
  chat uses when nothing else is picked.
- **ARTEX** – a ready-made option for working on [BaaRai/ARTEX](https://github.com/BaaRai/ARTEX): the dev
  image, a shared workspace of 8 GB on disk, and a network limited to GitHub and the package registries. Its setup
  script clones the repository to `/workspace/artex`, downloads the Go modules and npm packages and makes a
  PostgreSQL database for the tests; its start script starts that database. It is for reading, building and
  testing the code and reaches nothing else. It can be changed or deleted like any other environment; once
  deleted it does not come back by itself (*Add ARTEX again* in Settings brings it back).

More ways to get one, all in *Settings › Automation*:

- **From a Git repository** – give the https address of a public repository (and a branch, if you like). Sleutel
  proposes an environment for it: the dev image, a shared workspace on disk, a network limited to the package
  registries and the host of the repository, a setup script that clones it and installs what it lists for npm,
  pip, Go or Rust, and the checkout as start folder. The proposal opens in the editor; nothing is saved before
  you say so there.
- **Duplicate** and **Copy as JSON** in the editor of an environment, and **Import** to paste such a copy, here or
  on another Sleutel. An import opens in the editor as well, so its scripts can be read before they are kept.

*Ask before a command runs* makes the app show each command and wait for *Run* or *Skip*: never, always, or only
for commands that look risky (pushing to a git server, sending data out, deleting a kept workspace, …). That list
is a help, not a guarantee. There is a general setting and one per environment.

**Terminal** (per environment in Settings, in the + menu under *Computer*, or `/terminal`) lets you run commands
yourself: in the sandbox of the chat that is open, in the shared workspace of an environment, or in a sandbox of
its own to try an environment out. It goes through the same checks, limits and activity log as the commands of
the model. *Stop* there, and stopping a reply in a chat, also stops the command on the server.

### Images

`install.sh` builds `sleutel-sandbox` (base) and `sleutel-sandbox-dev` (dev). Any other local image can be offered
as well: build it `FROM sleutel-sandbox`, keep user 1000, and give it a label with a short name of its own. The
runner picks it up within half a minute.

```dockerfile
FROM sleutel-sandbox
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
LABEL sleutel.sandbox.image="media" sleutel.sandbox.title="Media" \
      sleutel.sandbox.about="The base image plus ffmpeg." \
      sleutel.sandbox.hint="Debian Linux with Python, Node.js and ffmpeg."
USER 1000:1000
```

The `hint` is what the model is told about the image. In every image, `job start NAME COMMAND` runs a command in
the background and `job wait | log | list | stop` follow it, because one command may take 90 seconds at most.

For a few extra packages no image has to be written: list them in the environment. The runner then makes an
image `sleutel-sandbox-built:<hash>` from the chosen image plus those packages, the first time a command needs
it; that command waits (the chat shows the log) and later sandboxes start from it at once, also without network.
The same list on the same image gives the same image for every user. Such images are removed when their base
image has changed, when nobody used them for `BUILT_KEEP_DAYS`, or when there are more than `MAX_BUILT_IMAGES`.
An image counts as changed when its layers or its configuration differ, not when it was merely built again:
running `install.sh` again does not make every environment install its packages again.

### Safeguards

- Every sandbox runs as non-root uid 1000 with all capabilities dropped, `no-new-privileges`, a read-only system
  and no setuid programs. Memory, CPU, the number of processes and the size of a file are limited.
- A user has at most `MAX_PER_USER` sandboxes; all sandboxes together stay within `TOTAL_MEM_MB`. Sandboxes are
  made and started one at a time, so commands that come at the same moment cannot pass these limits together, and
  without an answer from Docker about the server's memory no sandbox is made. A sandbox is removed after its idle
  time, unless a background job is still running in it. A chat's workspace on disk whose sandbox is gone (making it
  again failed, or Docker lost it) waits just as long for the chat's next command, which makes the sandbox again.
- **No network** sandboxes have no network interface. **Limited** ones have none either: they get a unix socket to
  `sleutel_egress`, which lets a connection through only when the host is on the list of that sandbox and resolves
  to a public address. What it refuses is shown in the chat and told to the model. **Open** sandboxes are on a
  network of their own; the `sleutel-sandbox-fw` systemd unit adds iptables rules that keep that network away from
  private ranges and the VPS itself. The egress proxy is on the same firewalled network.
- A workspace on disk is watched: a sandbox that goes over its limit, or keeps writing when the server's disk has
  less than `MIN_FREE_MB` left, is stopped. The runner measures with the image's own `du` (the runner's programs
  are looked up in the system's folders only, so a program of the user cannot stand in for them), makes folders the
  user closed readable again before a command, and asks Docker about what `du` still cannot read. Below
  `MIN_FREE_MB` the free space of the disk decides, not `du`: a sandbox is stopped once the disk lost more than
  64 MB below that mark while it was at work. A user may keep `MAX_WORKSPACES` workspaces of `MAX_USER_DISK_MB`
  together.
- A sandbox that ran out of processes (a fork bomb) is cleaned out instead of left unusable.
- A command stops when the one who asked for it leaves (Stop in the app, a closed page), with what it started in
  the foreground. Background jobs of the `job` helper stay.
- A sandbox runs one command at a time. One that comes while another runs (a second chat in a shared workspace,
  the terminal) waits at most 20 seconds, less when it may take long itself, so that it still fits in the time the
  API gives a request; then the app hears that it has not run yet and asks again a moment later.
- Extra packages are the one thing that is installed as root, so that is kept apart: a container of its own from
  the image, without anybody's files, on the firewalled sandbox network, with only the rights a package manager
  needs, for at most `BUILD_MAX_MIN` minutes. Of the request only package names reach it, after a check that
  leaves room for nothing else (no options, links or paths). The result has no setuid programs, and the
  sandboxes that start from it are as locked down as any other.
- Every sandbox and workspace belongs to one user; nobody else can run in it, read from it or remove it.
- Only the runner has the Docker socket, and it runs as an ordinary user with a read-only system. Only
  `sleutel_api` can reach the runner, and it must present the shared token. The egress proxy has neither.
- The runner keeps its memory small, so that no user can end it for everybody: the files sent along with one
  command are at most 20 MB together (a request over 32 MB is refused), requests with files are taken in one at a
  time, and a file fetched from `/workspace/out` (at most 50 MB) goes to the one who asked piece by piece.
- The API allows 120 commands a minute per user and keeps a log per user of what ran (Settings › Automation ›
  Activity log). With encryption turned on in the app, the log leaves out the commands themselves.

What this does **not** do:

- The limited network is an allowlist of hosts, not of what is sent to them. A sandbox that may reach GitHub or a
  package registry can also upload there. Use "no network" for work that must stay inside.
- The disk limit is soft: what is written within a second or so can still get through before the sandbox is
  stopped. Files that a program deleted but keeps open count for nothing until the server's disk is down to
  `MIN_FREE_MB`; then every sandbox with a workspace on disk that is at work while the disk shrinks is stopped.
- The model's commands are isolated by the Linux kernel that the VPS shares with its containers, not by a virtual
  machine.
- Extra packages come from Debian, PyPI and npm as they are: Sleutel checks their names, not what is in them. A
  package runs its install scripts as root in the build container, and its code later runs in the sandboxes of
  the environment. List packages you would install on a computer of your own.

### Limits of the server

`/etc/sleutel/runner.env` (made by `install.sh`) holds the settings of the runner; run `install.sh` again after a
change.

| Setting | Default | Meaning |
|---|---|---|
| `SANDBOX_MEM_MB` | 768 (`install.sh` writes it; a runner without the setting gives 1024) | Memory of a sandbox that asks for nothing else |
| `MAX_MEM_MB` | half of the server's memory, at most 4096 | The most one sandbox may get |
| `TOTAL_MEM_MB` | 60% of the server's memory | All running sandboxes together |
| `SANDBOX_CPUS`, `MAX_CPUS`, `MAX_PIDS` | 1, 2, 1024 | CPUs by default and at most; processes at most |
| `MAX_PER_USER` | 3 | Sandboxes per user |
| `IDLE_MIN`, `MAX_IDLE_MIN` | 60, 720 | Minutes without use before a sandbox is removed: by default and at most |
| `MAX_DISK_MB` | 10240 | The largest workspace on disk; 0 turns workspaces on disk off |
| `MAX_USER_DISK_MB`, `MAX_WORKSPACES` | 3 × `MAX_DISK_MB`, 8 | Per user: disk for all workspaces together, and how many |
| `MIN_FREE_MB` | 5120 | Free space the server's disk keeps |
| `SETUP_MAX_MIN`, `JOB_MAX_MIN` | 30, 120 | How long a setup script and a background job may run |
| `MAX_BUILT_IMAGES` | 12 | Images with extra packages the server keeps; 0 turns extra packages off |
| `BUILD_MAX_MIN`, `BUILT_KEEP_DAYS` | 20, 30 | How long installing extra packages may take; days an unused image with packages is kept |
| `ALLOW_OPEN_NET` | 1 | 0: no open internet for sandboxes |

## Deploy

On the VPS, as root:

```bash
bash install.sh <Cloudflare Access AUD tag of the "sleutel" app>
```

After the first time the tag can be left out:

```bash
bash install.sh
```

The script backs up the current page, nginx config and data volume to `/root/plugin-updates/sleutel-<timestamp>`. It then:

1. Builds the images `sleutel-api`, `sleutel-runner`, `sleutel-sandbox` and `sleutel-sandbox-dev` (`--no-dev` skips
   the last one). Nothing that runs is touched before the builds have succeeded.
2. Creates the sandbox network and firewall, the folder `/var/lib/sleutel/egress` that the runner, the egress proxy
   and the limited sandboxes share, and the runner token in `/root/.sleutel-runner-token`.
3. Restarts `sleutel_egress`, `sleutel_runner` and `sleutel_api`. Sandboxes keep running, and their next command
   starts a new one when their image has changed; workspaces on disk stay.
4. Copies in the front-end files, and writes the nginx vhost when there is none yet. nginx is only asked to load a
   configuration that passes `nginx -t`: a new vhost that it refuses is taken away again (or the one from before
   is put back), so the other sites on that nginx are not at risk. On a server without IPv6 the vhost listens on
   IPv4 only.
5. Runs smoke checks, among them a command in a sandbox of each kind (no network, limited network, on disk).

What was added by hand on the server stays:

- `sleutel_api` is started again with the settings the running one has (for example `-e SITE_ANTHROPIC_KEY=...`),
  and with those in `/etc/sleutel/api.env` when that file exists (one `NAME=value` per line; make it readable for
  root only when it holds a key). Never commit a key. To take a setting away that the running container has, give
  it an empty value in that file (`NAME=`).
- An existing nginx vhost is left alone, so a `location /anthropic/` block that proxies to `api.anthropic.com` with
  a site-wide `x-api-key` ("Anthropic included") stays. `--nginx` writes the vhost of this repository over it; the
  old one is in the backup.

Updating only the front end does not need `install.sh`; copy the page into the nginx container:

```bash
docker exec -i nginx_schreiffaut_webserver sh -c 'cat > /usr/share/nginx/html/sleutel/index.html' < index.html
```

An older page keeps working with a newer server (it uses the default environment). A newer page with an older
server works in the default environment only: a chat in an environment of your own runs no commands until
`install.sh` has been run, because the older server would run them in the default sandbox instead.

## Local testing

```bash
cd api && DEV_EMAIL=me@example.com DATA_DIR=./data node server.js
```

## Tests

All tests use the test runner of Node.js (22 or newer) and are started from the root of the repository. Give
`node --test` files, not a folder.

```bash
node --test test/arch.test.js test/unit/*.test.js
```

checks the layers of the page (see [The code](#the-code)) and the modules of the page that need no browser: the
request formats, merging what two devices changed, encryption, search in a chat.

```bash
node --test api/test/unit/*.test.js api/test/api.test.js
```

checks the API: every part on its own with stand-ins, and the whole server from the outside over HTTP (sign-in,
sync, shares, scheduled tasks, fetching pages, the road to the runner). `SLEUTEL_SLOW=1` adds the tests that wait
for a real timer.

```bash
node --test test/ui/*.test.js
```

drives the page in a real browser against an API of its own and pretend models (`test/mock/server.js`): chats,
the request each service gets, replies, the sidebar, providers, plan mode, agents and masking. It needs
[Playwright](https://playwright.dev) with Chromium, which is not part of this repository
(`npm install --no-save playwright && npx playwright install chromium`). The tests of the sandbox computer in it
run only when `SLEUTEL_RUNNER_URL` and `SLEUTEL_RUNNER_TOKEN` point at a running runner. The pretend models are
also handy for trying the page by hand: see the top of `test/mock/server.js`.

```bash
node --test runner/test/egress.test.js runner/test/spec.test.js
node --test runner/test/unit/*.test.js
```

checks the host rules of the egress proxy and how the runner checks and caps an environment, and then every part of
the runner on its own: with a Docker that only exists in memory (`runner/test/unit/fakes.js`), a clock that the test
moves, and a folder that is gone afterwards. They need nothing but Node.js, and never touch a real Docker.

```bash
SLEUTEL_E2E=1 node --test runner/test/e2e.test.js
```

runs the runner and the egress proxy against a real Docker daemon with the `sleutel-sandbox` image: isolation,
time limits, stopping a command, files in and out, a fork bomb, a memory hog, the three network modes, setup and
start scripts, the start folder, extra packages, a shared environment, the disk limit and the limit on sandboxes
per user. It needs root (or a user that may use Docker and write the egress folder), and it is for a development
machine: it removes the images with extra packages that were made there. `SLEUTEL_E2E_OFFLINE=1` skips the tests
that need the internet; `SLEUTEL_E2E=slow` runs the three-minute test of the clean-up of unused sandboxes.

## Keyboard shortcuts

Press `?` or `Ctrl+/` in the app for the list: `Ctrl+Shift+O` new chat, `Ctrl+K` search, `Ctrl+B` sidebar,
`Ctrl+U` attach, `Ctrl+Shift+;` copy last reply, `Ctrl+Shift+E` edit last message, `Ctrl+End` jump to latest,
`Esc` (in the message box) stops a reply.

# Sleutel

A self-hosted AI chat web app (installable as a PWA). It talks to **Claude, ChatGPT, DeepSeek, Gemini**, the models
on **OpenRouter** (Kimi K3.1 Pro and any other), a model on your own computer, or any other service that speaks the
OpenAI format, and syncs chats, projects and settings across devices. It runs on a VPS behind **Cloudflare Access**,
which handles sign-in.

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
| `clients/` | The Sleutel client for your own devices (see [Paired devices](#paired-devices)): the protocol every client speaks with its test cases (`clients/protocol/`), the client for Linux (`clients/desktop/`, Go), the tool that signs a client release (`clients/sign/`) and `clients/build.sh`. How to install, pair and release it: `clients/README.md`. The server runs none of it. |
| `test/`, `api/test/`, `runner/test/` | Tests of the page, the API and the runner (see [Tests](#tests)). |
| `test/client/` | Tests of the Linux client from outside: the real program paired with an API of its own, as a user that is not root (see [Tests](#tests)). |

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

**The AI services** are data: what Sleutel knows about a service (its address, where its key goes, its request
format, which of the models it lists are offered) is an entry in `core/providers.js`. Claude, ChatGPT and DeepSeek
have a key field in Settings › Models & keys. Below it, under *Found on this computer* (`features/services.js`):

- **Cards** for the services that are added with one key: Gemini, with a free key from Google AI Studio, and Kimi
  K3.1 Pro through OpenRouter. With an OpenRouter key any other model of its list can be put in the menu as well.
  Each key is checked before it is kept, and is kept with the other keys (encrypted with them when encryption is on).
- **Detect** looks for model servers on this computer (Ollama, LM Studio, Jan, GPT4All, KoboldCpp, llama.cpp,
  vLLM, ...; one that is found becomes the local model with *Use*) and for agent programs on the sandbox computer
  (Claude Code, Codex CLI, Gemini CLI, Qwen Code, OpenCode, Aider, ...), also from the packages of the
  environments. What it looks for is listed in `features/findable.js`. A model server must let the page connect
  (CORS), and the browser may ask whether the page may look on the local network.
- **Add an AI by its address**: any service in the OpenAI format, in your network or on the internet, with a key
  if it asks for one. Its list of models is asked first, so what is added works.

Scheduled tasks run on the server and use Claude, ChatGPT or DeepSeek only.

**The API** (`api/`) follows the same idea. `server.js` reads the settings, builds every part in `lib/` with the
things that part needs (the files, the clock, `fetch`, a rate limiter) and starts listening. No part reads the
environment, the clock or the network by itself, so each is tested on its own with stand-ins (`api/test/unit/`).
Every part brings its own routes; a new part is a file in `lib/` and its name in the list in `server.js`.

**The runner** (`runner/`) is built the same way: `runner.js` reads the settings and puts the parts in `lib/`
together, and the parts get Docker, the clock and the settings handed to them (`runner/test/unit/` tests them with a
Docker that only exists in memory). The kinds of network, storage and extra packages are tables: a new kind is a
new entry with the same members, not a new `if` in the code that makes a sandbox.


## API (`api/server.js`)

Every route except `/health`, `GET /share/*` and `/api/client/*` (the Sleutel client, see [Paired devices](#paired-devices))
requires a valid Cloudflare Access token. Write requests must also send
`x-sleutel: 1` and a JSON content type, as a CSRF guard. An address with a character that looks like another, which
lower case or NFKC would turn into someone else's (the Kelvin sign for K, a fullwidth letter, a ligature such as ﬁ, a
capital outside A to Z such as İ), is refused at sign-in with words that say so, stops the API from starting when it is
in `ALLOWED_EMAILS`, `OWNER_EMAIL` or `DEV_EMAIL` (write a capital such as Å or É there in lower case before you update),
and makes its line of the file of limits a bad one: the address that line was read as before, in lower case, has the
limit 0 until it is put right, unless it has a line of its own. Every other address is read in lower case as before,
so no account moves.

| Route | Purpose |
|---|---|
| `GET /api/health` | Health check |
| `GET /api/me` | Signed-in e-mail; for the page's sync also which sync the server speaks (`sync: 1`), the largest chat and request body in bytes (`maxChat`, `maxBody`), the account's lock (`lock`, its fingerprint) and how many deleted chats in its trash are not encrypted (`trash.plain`); `owner: true` for the owner of the site alone (`OWNER_EMAIL`), and no such key for anyone else |
| `GET /api/sync`, `POST /api/batch` | Fetch and upload chats: in pages of `PAGE_MB`, each upload and delete on the revision it was made on (see [Sync](#sync-of-chats-settings-and-projects)) |
| `PUT /api/settings`, `PUT /api/projects` | Store settings / projects, on the revision they were made on; the lock of the settings changes only with the word for it |
| `GET /api/v2/trash`, `POST /api/v2/trash/fetch`, `POST /api/v2/trash/drop` | The trash of deleted chats: the list (newest first), the chats named to restore (one is put back with an upload on its delete's revision), and Delete for good (see [Sync](#sync-of-chats-settings-and-projects)) |
| `GET /api/kb` | Knowledge base (project files) |
| `POST /api/anthropic/v1/messages`, `POST /api/anthropic/v1/messages/count_tokens`, `GET /api/anthropic/v1/models` | Claude with the key of the site, for everyone who can sign in (404 `not included` without `SITE_ANTHROPIC_KEY`; see [Claude included](#claude-included)) |
| `POST /api/fetch` | Server-side web page fetch for the model (60/min per user, blocks private addresses) |
| `GET/PUT /api/tasks`, `POST /api/tasks/:id/run` | Scheduled prompts (hourly/daily/weekdays/weekend, time-zone aware). They run on the server and append the answer to a chat; the server keeps the last ten runs of each task (when, how long, tokens, why it failed); a run that fails on 429, a 5xx, a time-out or no connection is asked once more five minutes later, and a run cut off by a restart runs once more, unless the task's next time came while the server was down: that run is asked in its place. |
| `GET/DELETE /api/spend` | What scheduled tasks used: tokens per day, service and model, kept on the server because no page is open when they run. `days` is what the user's own keys paid, `siteDays` what `SITE_ANTHROPIC_KEY` paid. Usage & costs adds `days` to the page's own count and to the budget, and shows `siteDays` apart; its Reset clears this as well. |
| `GET /api/shares`, `POST /api/share`, `PUT /api/share/:id`, `DELETE /api/share/:id` | Public read-only share links. A link lives a day, a week, a month or until it is stopped (`ttl`: `day`, `week`, `month`, `none`), in days of the calendar of the page (`tz`: its time zone, only used to work out the end, so a link made at noon ends at noon also across a change of summer time; without one, days of 24 hours); a link that was given no lifetime lives a week, and links made before lifetimes live until they are stopped. `PUT /api/share/:id` puts the chat as it is now under the same address and end: only the chat the link was made of (409 for another, and for a chat that was deleted, also once its delete took the link along), and only while the link works (410 once it ended, by its list line or by its copy). The list holds only the links that have not ended, with when each ends (`endsAt`), was last updated (`updatedAt`) and was last opened (`lastOpened`: a time only, nothing about who, written at most once a minute). Every ten minutes the server sweeps ended links off the list and the disk. A copy that no list names any more (a write that failed halfway) is removed a day later. A list of links that was cut off (a crash while it was written) is made again from the copies at the next new link, Stop sharing, Update link, delete of a chat or load of the list, so the links it named keep working and can be stopped; a link made before this update comes back as a link of no chat: stop it from Settings › Data controls, as deleting its chat does not take it along. Deleting a chat (`POST /api/batch`) takes back its links too, and a deleted chat cannot be shared (409). Links of chats deleted before this was so are taken back when the API starts. A link shows at most the last 500 messages of a chat and at most 8 million characters of text; the page says how many came before (the page sends only those messages, and how many came before them as `before`; the answer of `POST` and `PUT` names them all: `cut`). A link made before this is shown as it is. Share this reply, under a reply, makes a link to that question and its reply only (`part: true`: the page sends those two messages alone, under the chat's title, which its question says; the copy and its list line keep the mark, the list gives it with the first 60 characters of what it shares (`label`, so that Settings tells the replies of one chat apart), the page of the link says 'One reply from a chat', and a `PUT` of it answers 409: make a new link instead). |
| `GET /share/:id` | Public shared-chat page (needs a Cloudflare Access *Bypass* rule for `/share` and `/icons`). Its footer says until when the link works. An open is noted for the owner's list as a time and nothing else. From the moment a link ends it answers 410 with a page that says 'This link has ended', and nothing of the chat; 30 days later the address is one that does not exist (404). The page drawn of a copy is kept in the API's memory for that version of the copy (at most 64 MB of pages in all, the one shown least recently going first, and none over 16 MB; nothing of it is written to disk), so a visit of the same version draws nothing; Stop sharing, Update link, the delete of a chat and the sweep drop it at once. The answer names the version (`ETag`: a tag that says nothing of the copy itself, made anew when the API starts), and a visit with `If-None-Match` of it gets 304 with no body. |
| `POST /api/sandbox/{run,file,log,stop,status}` | Proxy to the sandbox runner (120 commands a minute per user) |
| `GET/DELETE /api/sandbox/audit` | The user's log of what ran on the server |
| `GET /api/owner/people` | For the owner of the site only (403 `owner only` for everyone else): this month (`month`) and a row per account, `{ email, createdAt, seenAt, spent, limit, requests, bytes, sandboxes }`: what they spent on the site's Claude key this month and their limit in dollars, the answers counted, the size of their folder (null while it is counted) and the sandboxes the runner says run for them (null when it did not answer in five seconds); see [The owner of the site](#the-owner-of-the-site) |
| `GET /api/owner/health` | For the owner of the site only (403 for everyone else): a check of the server, `{ at, claude, runner, disk, data, backup, versions }`: the road to Claude (key set, limit, the file of limits, its last answer and its last error), the runner, the free disk, the size of the data, the nightly copy and when the API started; no address, key or path |

Scheduled tasks run only for people who can still sign in: not for an address that is no longer in
`ALLOWED_EMAILS` (when that list is set), and not for someone who has not opened Sleutel for 30 days. Their tasks
are kept and pick up again at the next visit. The day of the last visit is kept in `meta.json`; for a folder from
before that was kept, the newest of the settings, projects, knowledge files and sandbox log stands in for it. With encryption turned on in the app the server runs no task either,
and writes nothing for one: it cannot read the user's keys, and question and answer would have to be kept readable.
Such a task says `paused: encryption is on` and picks up when encryption is turned off. What a task should do stays
readable on the server, so the app still lists the tasks then, to be paused or deleted. Chats of tasks that an older
server wrote readable under encryption are sent again, sealed, by the next device that has them.

The chat of a task keeps at most 400 messages: past that, the oldest runs of the task go first, and what you write in
that chat yourself is never taken out, so a chat you filled yourself can hold more. A run whose reply you asked again
or edited, or whose question you edited, stays with its question and reply, also while you look at the task's own
version.

Environment: `CF_TEAM_DOMAIN`, `CF_ACCESS_AUD` (required), `ALLOWED_EMAILS`, `RUNNER_URL`, `RUNNER_TOKEN`,
`SITE_ANTHROPIC_KEY` (optional server-side fallback key for scheduled tasks), `SITE_ANTHROPIC_LIMIT` and
`SITE_ANTHROPIC_LIMITS_FILE` (what each person may spend on that key a month, see [Claude included](#claude-included)),
`OWNER_EMAIL` (the one address that sees the people and a check of the server, see [The owner of the site](#the-owner-of-the-site)), `DATA_DIR`,
`BACKUP_DIR`, `BACKUP_KEEP` and `BACKUP_HOUR` (the nightly copy of the data folder, see [Nightly copy of the data](#nightly-copy-of-the-data)),
`DEV_EMAIL` (local testing only: skips auth), `MAX_BODY_MB` and the settings of sync (see [Sync](#sync-of-chats-settings-and-projects)).
- `MAX_BODY_MB`: the largest body of a request, default 40 (it was 100). A value that does not begin with a whole number means 40;
  of any other only the whole number it begins with counts (12.5 is 12, 1e3 is 1), and the least is 1. A larger body is read
  to its end without being kept, and answered 413 once it ended, so the caller hears why. It counts for every route that takes a body:
  an upload of chats, the knowledge files and the road to Claude. nginx's `client_max_body_size` must not be smaller.
  install.sh runs the API with 512 MB of memory and a heap of 384 MB (`NODE_OPTIONS=--max-old-space-size=384`), so that
  several of the largest bodies at once fit.
  The bodies of the requests read at the same moment share that much too: a large upload that comes while another
  one is read and handled waits for it (a body near the limit takes several times its size while it is handled).
  What a body of a quarter of the limit or more left is collected as soon as it was handled, before the next one is
  read: Node sizes its heap by the memory of the machine, not by what the container allows, and would otherwise
  still hold it (three uploads near the limit at once ended the API in its container of 384 MB). A heap limit of
  its own (`NODE_OPTIONS=--max-old-space-size=256` at 384 MB) and more memory for the container give more room.

`SITE_ANTHROPIC_KEY` also lets everyone who can sign in use Claude without a key of their own, at most
`SITE_ANTHROPIC_PER_MINUTE` messages a minute per person (default 60), and at most `SITE_ANTHROPIC_LIMIT` dollars a
month per person (empty or not set: no limit), or what `SITE_ANTHROPIC_LIMITS_FILE` gives their address (install.sh
sets it to `/owner/limits`, the file `/etc/sleutel/owner/limits`): see [Claude included](#claude-included).

Run one API process per data folder. `install.sh` does this; never start a second `node api/server.js` or container
on the same `DATA_DIR`: a save reads a person's list of chats and writes it back in one step, and a second process
in between would lose what the other one wrote.

Put a backup of the data folder back only while the API is stopped. When it starts again, every pull says that it
started anew (`boot`), and each page then compares what it holds with the server's list and sends again what the
server lost. Put back under a running API, a backup is not noticed until the API is started again: no page compares,
chats deleted since the backup are on the server again without any page hearing of it, newer versions the pages hold
are not sent again, and the API still counts the proposals it knew of, so encryption cannot be turned on. Stop the
API first, then put the backup back, then start it.

### Sync of chats, settings and projects

Every change of a person's records is one step of their account, made once the whole request is in, and written to
disk durably: the records first, the index last. Each record carries the revision of the account it was written at,
who wrote it and the revisions before it. A page uploads a chat, a delete, its settings or its projects on the
revision it had of them; when another device wrote in between, the server changes nothing and says so (a conflict),
and the page merges. A deleted chat goes to the trash (`trash/` of the account) and its tombstone stays. The first
request of an account after a start puts right what a crash left. A pull comes in pages and tells a tab its own
writes without their content.

A tab still open with the page from before this version sends no label, and changes nothing on the server: its pulls
get "nothing new", and what it uploads (chats, deletes, settings, projects) is kept aside as proposals in `legacy/`,
answered as done, which a page of this version merges. A chat such a tab deletes stays on the server until a page
of this version merges that delete, but its shared links stop working at once, as that page tells the person. Under
encryption it gets 401 ("Your session ended") for anything that would turn the lock off or change it, or send
something readable, and keeps its work. Once encryption is turned on, off or changed from a page of this version,
every request of such a tab gets 401: it asks to be reloaded. Such a change waits while such a tab was about in the
last 10 minutes (the page asks whether to go on) and while proposals with content wait to be merged; turning
encryption on also removes the deleted chats in the trash that are not encrypted (the page names how many first).
The server keeps when such a tab was last about in memory and in the account's index, also when it is stopped
(`docker stop`, the updater); after a crash it knows of such a tab only once it asks again.

A tab of the older page that says "Your session ended" after encryption was turned on, or with `SYNC_OLD=closed`,
keeps what was written since only in that browser: reload that tab, and do not sign out there, which drops it.
A tab of the older page whose browser storage is full shows its chats without their attachments after a reload, and
sends no change to them, until the page of this version is loaded (it takes the attachments back from the server).

- `MAX_CHAT_MB`: the largest chat, default 32. The page keeps a larger one on its device; one from an older page is
  skipped, and the log says so.
- `PAGE_MB`: what one answer of a pull holds at most, default 16; a chat larger than that comes alone. A first sync
  of a large account comes in pages, so the API holds about one page at a time.
- `PROPOSALS_MAX_MB`: what the proposals of older pages may hold per account, default 256. An upload that would pass
  it gets 507: that page says Offline, keeps its work and tries again.
- `SYNC_OLD`: `auto` (the default: older pages are served as above) or `closed` (every request of an older page gets
  401, in every account). Any other value stops the start. `closed` is for good in an account that changes anything
  while it is set: its older pages stay shut out after `SYNC_OLD` is back to `auto` (`p0` in its `index.json`); an
  account that changed nothing is open again.

Deleted chats are kept in the trash for 60 days, or up to 1 GB per account: past that the oldest go first. The page
lists them (`GET /api/v2/trash`: who deleted each, when, its size, and the lock it is sealed under), restores one by
fetching it (`POST /api/v2/trash/fetch`, in pages of `PAGE_MB`) and uploading it again on its id, and deletes one for
good (`POST /api/v2/trash/drop`). The clean-up runs when the API starts and then once an hour, also with
`NO_SCHEDULER` set (that stops scheduled tasks only). These routes are there for every account although the rest of
`/api/v2/` is not.
- `TRASH_DAYS`: how many days a deleted chat stays in the trash, default 60, at least 1.
- `TRASH_MAX_MB`: how much the trash of one account keeps, default 1024 (1 GB), at least 1.

### Sync in the page

What a person sees of sync, on a page of this version:

- **Two devices that changed the same thing before they synced keep both changes.** A chat continued on both
  becomes one chat whose conversations are two versions of the message where they parted (Previous version and
  Next version switch between them), and the page says that two versions were kept. A title, a setting or a
  project text that both changed keeps the other device's value and puts this one aside. A switch or a pick (the
  theme, the model, a toggle) is not put aside: the value that reached the server first stands.
- **Kept aside.** A chat with something put aside shows a chip "Kept aside: *n*" next to its title. It lists each
  value, why it was put aside and when, with **Use** (puts it back on every device) and **Dismiss** (drops it; the
  same merge made again does not bring it back). Settings › Data controls › Kept aside does the same for the
  settings and the projects; a key there shows only its last 4 characters.
- **Busy chats wait.** While a message or a work plan is edited, a compared answer is on its way, a reply is written
  or a chat is being named, another device's copy of that chat waits until that is done, and then comes in with both
  changes kept. So a new title from another device shows once the edit box closes.
- **Only Delete chat and Delete all chats delete.** A chat this browser lost (its storage was full, or a reload came
  at the wrong moment) is fetched back from the server, never deleted there.
- **Deleted chats.** Settings › Data controls › Deleted chats › Show lists the chats deleted on any device, the
  newest first, with when, where and how large. **Restore** brings one back on every device (as a new chat when its
  place was taken meanwhile); **Delete for good** removes it from the server after a question. They stay for 60
  days (`TRASH_DAYS`). A chat deleted in the page takes its attached files along at once, so it comes back without
  them, and the page says so.
- **The sync line** in Settings › Account says "Everything is on the server. Checked at *HH:MM*." only when every
  change of this device is there. Otherwise it says how many changes are not, and a line under it names them (a
  chat too large for the server, the browser's storage full, offline, a question about encryption that waits).
- **When the browser's storage is full,** the page says once "Browser storage is full; your latest changes are only
  in this tab until they reach the server." It keeps the text of the chats and leaves pictures, files and long
  texts to the server; opening such a chat fetches it whole again. While something is not on the server and would
  be lost, the browser asks before the tab is closed or reloaded.
- **Sign out** first sends what it can. When something is still not on the server, it says how many changes and
  why, and offers **Stay signed in**, **Download them first** (the file of Export chats) or **Sign out and remove
  them**. When another address signs in, the unsent changes of the one before stay in this browser, and the page
  offers to download or remove them; signing in as that address again sends them.
- **Encryption changed on another device** is never followed by emptying this one: the page keeps what it holds,
  sends nothing over the account's lock, and asks for the passphrase (or whether to turn encryption on for the
  account again or off here). Only encryption turned off by someone who had the passphrase is followed by itself.
- **An older version of the page** still open on another device or tab is named once: "An older version of the
  page was used with this account at *HH:MM* on another device or tab. Reload it there." What it sends is merged in
  without replacing newer work. A chat it deletes is not deleted by itself: the page asks **Delete them here too**
  or **Keep them**. Before encryption is turned on, off or changed while such a tab was about, the page asks, as
  that tab can sync no more afterwards.

Limits of this version:

- **Two tabs of one browser share one copy** in the browser's storage. Work done offline in a tab that is closed
  before it synced can be overwritten by the other tab's next save. Online, both tabs send on the revision they
  had, so nothing is lost on the server.
- A merge after a long time apart may put aside a value that was not a real conflict, or bring back a label that
  was removed: **Dismiss** drops such an aside.
- A chat larger than `MAX_CHAT_MB` (32 MB with its attachments) stays on its device; the sync line names it.
- A tab with the older page sees nothing new from the other devices until it is reloaded, while its own line may
  still say it synced.
- A tab still on the page from before a chat could have several computers merges chats by its own older rules until
  it is reloaded (the Reload notice): it can switch back on a computer another device switched off, lose its own pick
  of an environment, and leave an aside named `computersAt` (when each computer was switched), which **Dismiss** drops.

### Export and import of chats

Settings › Data controls › Your chats › **Export** downloads one `.json` file with the projects and the saved chats
(private chats are left out), the files kept on the Sleutel server put back in it; **Import** adds the chats and
projects of such a file that are not here yet. Import also takes the export of ChatGPT or Claude.ai (the zip or its
conversations.json): each conversation becomes a chat labelled #chatgpt or #claude-ai with its title, and the chats come
in with the text of their messages and their artifacts or canvas documents (each as its title and a code block, in its
place in the answer); pictures, the contents of attached files and the work of tools (searches, code that ran) are not
imported (the names of attached files, or "a picture", stand as the last line of their message). The page asks first,
with how many conversations it found and how many of them are here already; the same file imported again adds nothing
twice, and a newer export adds what was said since to a chat imported before, unless that chat was changed here since
its import (it is then left as it is, and the page says so). The file is read in the browser: nothing of it goes to a
model or another service, and the chats go where every chat goes (this browser, the account on the Sleutel server,
sealed there and here when encryption is on). This browser keeps about 5 MB for the site: with encryption on, or without
an account, the imported chats have to fit in it, so the page brings in the newest conversations that fit and says how
many are left out (a later import brings them in once there is room). Sealed, text in Cyrillic, Greek or Arabic takes
twice the room of text in Latin script, and Chinese or Japanese three times as much, so fewer such conversations fit.
With an account and encryption off, chats that do not fit are kept on the Sleutel server and not in this browser, and
the page says so before and after the import. A file over 300 MB is not read; a zip of the export that is larger than
that (it holds the pictures too) is unzipped first, and its conversations.json imported.

### Files on the server

The API can keep large attachments for a chat, so that they need not live in the browser's storage: with an account,
the page puts a file over 256 KiB there once its chat is saved (never one of a private chat), keeps only a reference
in the chat, and fetches the bytes back when a request, a preview, a download, the privacy mask or the computer needs
them; an export holds the files themselves again. What it keeps: per account and per chat, the bytes of each file in
parts, under `users/<hash>/files/<chat>/<file id>/` in the data folder, and nothing anywhere else. The page encrypts
every file with a key of its own that lives only in the chat, so `files/` holds no file name, no type and no key. The
chat itself holds them: without encryption (Settings › Security) the server's copy of the chat carries the key, as it
carried the file itself before, so the server could read those files; with encryption on, the chat and its keys are
sealed and the server holds only ciphertext.
The routes are `GET /api/files` (what is kept, the limits, and when each file goes), `PUT /api/files/:chat/:fid`
(start or resume an upload), `PUT /api/files/:chat/:fid/:n` (one part, `application/octet-stream` with `x-sleutel: 1`
and `x-sha256`), `POST /api/files/:chat/:fid/done`, `GET /api/files/:chat/:fid` (a download, with `Range`), and
`DELETE /api/files/:chat/:fid` and `DELETE /api/files/:chat`. A file belongs to one chat, so a chat made from another
one (a branch, a duplicate, an import) gets copies of its files: `PUT /api/files/:chat/:fid` with
`{"from": {"chat": ..., "fid": ...}}` copies a finished file of the same account. A copy shares the parts of its
source on the disk (hard links: the data folder needs a file system that has them, as every Linux one does), so it
takes no room there, but the quota counts it as a file of its own; each stays when the other goes.

- `FILES_QUOTA_MB`: what one account may keep, default 2048. `0` turns the store off: there is no `/api/files`
  route, and the page keeps files as it does without a server.
- `FILES_MAX_MB`: the largest file, default 256, never more than the quota.
- `FILES_PART_MB`: the largest part, 1 to 64, default 8. Every part is a request of its own, far under nginx's
  100 MB, so a file larger than one request goes up in parts.
- `FILES_MIN_FREE_MB`: the free space the data disk keeps, default 2048; a file or a part that would go below it is
  refused (507). On a small disk, such as a test machine, set it to `0`.
- `FILES_GRACE_DAYS`: how long the files of a chat the server deleted stay, default 7, 0 (at once) to 3650.

The server refuses a project file when its disk is down to FILES_MIN_FREE_MB, as it refuses server files, and keeps at
most FILES_QUOTA_MB of project files (2,048 MB when the file store is off) and 1,000 of them for each person. Settings ›
Storage shows how much of it your project files take, and removes files that no project lists (left on the server by
adding files that did not finish) once they are more than 7 days old. Chats and
settings are refused only when the disk is down to its last 64 MB, or to FILES_MIN_FREE_MB if that is lower. Shared links
and scheduled tasks are refused like chats and settings: when the disk is down to its last 64 MB, or to FILES_MIN_FREE_MB
if that is lower. A change of the tasks that takes no more room, such as pausing or deleting one, still goes through, so
that a task can always be stopped. Server files
and project files are counted apart: neither takes room from the other's quota. A project file kept again as the lock now
is (sealed when encryption is turned on, which makes it about a third larger) is held only to that last room of chats and
settings, on what it adds, and may take a person's project files to half again FILES_QUOTA_MB, so that no readable copy
stays on the server once encryption is on. So is one kept again no larger than it was (readable again when encryption
is turned off). What a file may be kept at is counted from the size it had when it was last checked as a new one: sealed,
at most half again that size; readable, no larger than that. Any other save, such as a readable file saved again larger,
or saved in turn readable and sealed and larger each time, is checked as a new one.

When files go: while a chat exists its files stay, also while it is in the trash or while an old page's copy of it
waits to be merged. Once a chat the server deleted has left its trash (deleted for good, or by the clean-up of the
trash after `TRASH_DAYS`), its files go after `FILES_GRACE_DAYS`. A chat a person deletes
in the page (its Delete, or Delete all chats) takes its files along sooner: once the server has the delete, that page
removes them itself, also when it was offline at the delete, was loaded again since, or could not send the delete for a
while (it keeps trying for `FILES_GRACE_DAYS`, at least a day). It removes the files its own copy of the chat used: a file another
device added meanwhile (that device may still bring the chat back with it) is left to the rules here, and so is a file
that another chat (a branch whose copies could not be made) still uses when it cannot get a copy of its own at the
delete either. A delete that came from another device leaves them to the rules here (and a chat gone from the
browser's storage is no delete at all: the page takes it back from the server). The files of a chat
the server does not know yet (one still being made) go 7 days after they were last sent. Files sent, or still being
sent, after their chat was deleted go 7 days after they were last sent too, also with `FILES_GRACE_DAYS=0` (a device
that had not heard of the delete may still bring the chat back). An upload that was never finished goes after 24
hours. The API looks right after it deletes a chat, when it starts, and every hour; what a stop in the middle of a
removal left goes at the next start. Before the first part of a file goes up, its block in the chat keeps the upload
(the file's id, its part size and its key, sealed with the chat like the reference), so a page closed or reloaded in the
middle, or after the file went up but before the chat took its reference (while the reply is still being written),
finishes it the next time: it swaps in a file that went up whole, sends the parts that are missing, or removes what can
no longer be sent (the bytes of a file the services cannot read are only in the page it was attached in).

Large attachments the chats still hold in the browser (kept there by a page from before this store, or because their
upload failed) move to the server by themselves after the first sync of a page load: one file at a time, the chat saved
after each, so the browser's storage shrinks as they go and a reload goes on where it was. Nothing moves for a private
chat, while Sleutel is locked, or without the store. Before it saves a chat, the move asks the server whether it still
keeps that chat: one that another device deleted is left as it is, so that a device which has not heard of the delete
yet does not put the chat back. When two devices move the same chat at the same time, the one that began first moves
the whole chat and the other leaves it to that one, so each file is kept once. Settings › Storage shows what the server keeps: the space used of
the quota, how far such a move is, the chats with files (the largest first) and when the files of a deleted chat go. It
removes the files of one chat, and the files no chat uses: only once this device is in sync, never one made in the last
day, and only of a chat this device holds that changed here after the file was last sent (another device may still
hold a newer copy that uses it, and not have sent it yet). The files of a chat that this device does not have, a deleted
one too (another device may still bring it back with a picture it sent), are left to the rules here.

The backups of `install.sh` copy the whole data volume, these files too (but not an upload still under way), so every
backup grows by what they take.
To remove every stored file by hand, stop the API and run `rm -r users/*/files` in the data folder. An older API
never reads `files/` and leaves it as it is.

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

Under such a question, *Always allow…* keeps the first words of a command for that environment: a later command
that starts with exactly those words runs without asking, as long as it is one line of plain words and not risky.
For ls, cat, grep and other programs that run nothing else that holds until you take it out; for any other program
(git, npm, make, …), which can run other programs through its options or files, for 24 hours. A kept command runs
without the login profile, without variables such as `LD_PRELOAD`, and finds programs only in the folders of the
image, so a program of the same name that another command put in `~/.local/bin`, or a line in `~/.bash_profile`,
does not run in its place, and a program a command installed in the home folder (`pip`, `npm -g`) is not found; `job
start` cannot be kept, as it starts any command. The setup and start scripts of an environment run in a login
shell, so a kept command never starts them: when they still have to run (the sandbox was made or started again, or
cleaned out after it ran out of processes), that command is asked about once, and Run starts them. What a command
writes in the files a program reads (`package.json`, a Makefile, the settings of Git) can still change what it does.
The runner's own clean-up of a sandbox starts Python isolated, from `/`. A server older than
this asks about every command until `install.sh` is run there again. A shell or a program that starts other programs (bash, env, sudo,
python, xargs and the like) cannot be kept. The editor of an environment lists them, and Settings › Computer those
of Default.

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
  Activity log). With encryption turned on in the app, the log leaves out the commands themselves, and the
  commands it kept before are taken out of it at that moment. With encryption on, the log keeps neither the
  commands, nor the hosts they tried to reach, nor the error texts of the sandbox, also in lines written before
  encryption was turned on. The commands of a private chat are written there
  without the command and without the chat, and its sandboxes are removed with their files when the chat is left,
  also by closing the page, signing out or locking Sleutel (a shared workspace keeps what its commands wrote there).
  A removal that cannot reach the server is sent again once it can, for an hour while Sleutel stays open. A sandbox
  the server made for a command that had not answered yet when the chat was left stays until its idle time, unless
  the sandbox part of the server is recent enough to remove the sandboxes of one chat (running `install.sh` again
  makes it so).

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
| `DOCKER_TIMEOUT_S` | 60 | Seconds a call to Docker may go without an answer; at least 5, at most 86,400 (a day) |

A call to Docker that gets no answer within a minute (DOCKER_TIMEOUT_S) ends, and so does one whose answer Docker breaks
off (it restarted while it answered). A command whose sandbox or program Docker did not make in time then says that the
sandbox computer did not answer and that the command did not run, and the stop of the sandboxes of a deleted environment
or chat that Docker did not answer is sent again later.

## Deploy

On the VPS, as root:

```bash
bash install.sh <Cloudflare Access AUD tag of the "sleutel" app>
```

After the first time the tag can be left out:

```bash
bash install.sh
```

To update a server that runs Sleutel to the newest version on GitHub, as root, in the folder of its clone (to find
it: `find / -xdev -maxdepth 4 -name install.sh -path '*sleutel*'`):

```bash
git pull origin main
```

```bash
bash install.sh
```

The last line is `Done.` when the update worked. When it says FAILED, what ran before keeps running and the lines
above it say what went wrong. When git answers `detected dubious ownership` (the clone belongs to another user than
root), tell git once that the folder is yours with `git config --global --add safe.directory "$(pwd)"`, and pull
again.

The script does the following, in this order. No container that runs is touched before step 6, and a step that
fails stops the run and says what was wrong.

1. Copies the current page, the nginx vhost and the settings of `sleutel_api` to
   `/root/plugin-updates/sleutel-<timestamp>` (a folder for root only: the settings can hold a key).
2. Builds the images `sleutel-api`, `sleutel-runner`, `sleutel-sandbox` and `sleutel-sandbox-dev` (`--no-dev` skips
   the last one).
3. Tries the settings files on the new images, because Docker refuses a file with a line such as
   `export NAME=value` or `NAME = value`, and checks that the runner may use the Docker socket.
4. Adds a copy of the data volume to the backup. Without that copy the update does not go on; a copy that fails
   (the API keeps running, and a file it replaces while tar reads the folder makes tar fail) is made again, three
   tries in all, and when all three fail the run says what tar said. The copy gets its name (`sleutel_data.tgz`)
   only once it can be read back, so a run that is stopped while it copies leaves none.
   The backups with the newest five copies of the data that can be read back are kept whole, and so is every
   backup made after them; of older ones only a copy of a vhost that differs from the one in use stays, because it
   may hold what was added by hand.
5. Creates the sandbox network and firewall, the folder `/var/lib/sleutel/egress` that the runner, the egress proxy
   and the limited sandboxes share, and the runner token in `/root/.sleutel-runner-token`.
6. Replaces `sleutel_egress`, `sleutel_runner` and `sleutel_api`. The containers that run are stopped and set aside
   under the name `<name>_old`, the new ones are started and asked whether they answer (the API also whether it
   reaches the runner), and only then the old ones are removed. When a new one does not start or does not answer
   within half a minute, the new ones are taken away, the old ones run again and the script stops with the last
   lines the failed one wrote. The API is away for the few seconds this takes. Sandboxes keep running, and their
   next command starts a new one when their image has changed; workspaces on disk stay.
7. Copies in the page (see below), and writes the nginx vhost when there is none yet. nginx is only asked to load a
   configuration that passes `nginx -t`: a new vhost that it refuses is taken away again (or the one from before
   is put back), so the other sites on that nginx are not at risk. On a server without IPv6 the vhost listens on
   IPv4 only. A configuration that nginx refuses, also one this script did not change, makes the run end with
   `FAILED`: nginx would not start again with it.
8. Sets up the automatic updates (see [Updates from GitHub](#updates-from-github)): `sleutel-update`, its settings
   and its timer.
9. Runs checks: nginx serves the page and its scripts, the API answers and refuses a request without a login, and
   a sandbox of each kind (no network, limited network, on disk) runs a command. Every check prints `ok` or
   `FAILED`. The last line is `Done.` only when all of them passed; otherwise it starts with `FAILED` and the exit
   status is 1. Before that last line the commit it installed is written down, also when a check failed: that
   version runs now.

One run at a time: while `sleutel-update` or another run of `install.sh` works, `install.sh` says so and does
nothing.

A run that was cut off while it replaced the containers (Ctrl-C, the terminal was closed, the server went down)
leaves nothing half done for long: the script puts the old containers back when it is stopped before the new ones
answered, and leaves the new ones running when it is stopped while it removes the old ones; the next run first
settles what an earlier one left.

What was added by hand on the server stays:

- `sleutel_api` is started again with the settings the running one has (for example `-e SITE_ANTHROPIC_KEY=...`),
  and with those in `/etc/sleutel/api.env` when that file exists (one `NAME=value` per line; make it readable for
  root only when it holds a key). Never commit a key. To take a setting away that the running container has, give
  it an empty value in that file (`NAME=`). When there is no `sleutel_api` container to ask, the settings come from
  the copy the last run kept in its backup (`api.env`), and the script says so.
- An existing nginx vhost is left alone, so a `location /anthropic/` block that proxies to `api.anthropic.com` with
  a site-wide `x-api-key` stays, and the page keeps using it (see [Claude included](#claude-included)). `--nginx`
  writes the vhost of this repository over it; the old one is in the backup.

### Claude included

The people who use the site can use Claude without a key of their own, with a key of the site. To switch that on,
add the line `SITE_ANTHROPIC_KEY=sk-ant-...` to `/etc/sleutel/api.env` (make the file readable for root only:
`chmod 600 /etc/sleutel/api.env`) and run `bash install.sh`. Nothing has to be added to the vhost: the API passes
the page's calls to Claude on itself, under `/api/`, which every vhost of `install.sh` already sends to it.

What that means:

- Everyone who can sign in (everyone Cloudflare Access lets in, or only the addresses in `ALLOWED_EMAILS` when that
  is set) uses that key, and what they ask Claude is paid from the account of the key. Claude works in the page
  without a key, and Settings says that a key is included for everyone on the site. Scheduled tasks of people
  without a key of their own use it too.
- The key stays on the server. The API passes on three calls only, the list of models, a message, and the count of
  the tokens of a message that Claude refused, to see whether it was longer than the model takes
  (`/api/anthropic/v1/models`, `/api/anthropic/v1/messages` and `/api/anthropic/v1/messages/count_tokens`), and of
  what the browser sends only the body and three headers (`content-type`, `anthropic-version`, `anthropic-beta`):
  cookies and the token of Cloudflare Access stay on the server. An answer is passed on as it comes. Per person at
  most `SITE_ANTHROPIC_PER_MINUTE` messages a minute go through (default 60); a count counts as a message. The list
  of models, which the page asks for each time it loads, has a limit of its own (30 a minute) and does not use those
  up.
- Somebody who saves a key of their own in Settings uses that key, and their calls go from the browser straight to
  `api.anthropic.com`, not through the site.

What each person spends on the key is counted on the server, per account, in a file of their own
(`site-ledger.json` in their folder) that no route serves and that the person's own Reset of Usage & costs does not
clear: every answer that goes through `/api/anthropic/v1/messages` and every scheduled task on the key, at Anthropic's
list prices of December 2026 (`api/lib/prices.js`, which comes with each update; a count of tokens and the list of
models cost nothing). The counts are estimates: the invoice of the key's account is what counts. A model the table
does not name costs the most of the table, so that a new name never passes a limit; a model dearer than that which
the table does not name (one Anthropic serves to invited organisations only) is counted at that most too. Other
surcharges Anthropic may bill (the time of code execution) are not counted. An answer that is cut off (Stop, a
dropped connection) counts its input, and as output the most of what came and a token for every 20 ms since it began,
as thinking is billed while nothing of it shows; a message that went whole to Anthropic and whose answer was not
waited for, or broke off before it said what it used (an answer that is not streamed says it at its end), counts its
message at a token for every three bytes, and as output the larger of a token for every three bytes that came and one
for every 20 ms, at the most of the table. An answer Anthropic refused counts nothing. Of the betas a caller asks for
(the `anthropic-beta` header), only the one the page uses goes on to Anthropic (`mcp-client-2025-11-20`, for
connectors): others, such as compaction, server-side fallbacks and the advisor tool, make attempts that the usage of an
answer leaves out or bills at another model's price. An answer whose usage lists several attempts all the same is
counted as all of them, at the most of the table.

A limit per person and month is set with `SITE_ANTHROPIC_LIMIT` in `/etc/sleutel/api.env`, in dollars with at most two
decimals (`SITE_ANTHROPIC_LIMIT=20`; `0`: nobody without a line of their own uses the key; anything that is no amount
stops the API from starting, with a line that says so). It starts again at 00:00 UTC on the 1st of each month.
`/etc/sleutel/owner/limits` gives some addresses a limit of their own, one line each; install.sh writes it with an
example in comments the first time:

```
owner@example.test = none
friend@example.test = 5
```

`none` is no limit (the owner is limited like everyone else without such a line). The API reads the file again
within five seconds of a save, and must be able to read it as group 1000: every run of install.sh gives it that group
and mode 640 again (on many servers group 1000 is that of the first login user, who can then read the addresses in it
too). A line it cannot read gives its address the limit 0 until it is put right, so that a typo never lifts a limit;
the log names its line number. While the file is there but the API cannot read it, the limits it read before stay;
when it has read none since it started, everyone has the limit 0 until it can, and the log says so; a message then
gets 503 with `The server could not read the spending limits of Claude on this site just now. Try again in a moment.`
(the page asks again 30 seconds later, three times, then shows these words under the reply with Retry), and a scheduled
task fails with the same words, not those of a limit reached, and runs at its next time. A file that is away
for a moment (an editor that saves by renaming it) keeps the limits read before for five seconds; one that is gone for
longer gives everyone `SITE_ANTHROPIC_LIMIT`. A limit is per address: where Cloudflare Access lets in a whole domain, or anyone with
a one-time PIN, every new address (also `friend+1@example.test`) gets `SITE_ANTHROPIC_LIMIT`. To keep the key to the
people invited, set `SITE_ANTHROPIC_LIMIT=0` and give each of them a line.

At or over the limit a message gets 429 with these words, and nothing reaches Anthropic:
`You reached this month's spending limit for Claude on this site: $20.00 of $20.00. It starts again at 00:00 UTC on 1 January.
To go on before then, add an Anthropic API key of your own in Settings.` The page says it once, under the reply, with
a button to add a key of one's own; it does not ask again. A scheduled task on the key is not asked either: its run
fails with `This month's spending limit for Claude on this site is reached (...)` and the task runs at its next time.
While a limit applies, what the messages in flight may cost counts at once (a message holds its input at the most of
the table from its start, and a stream what it has cost so far), so that requests sent together near the limit do not
all go. That hold is a guess (a photo holds what text of its size would, until its answer says what it used), so a
message that only what the person has in flight would take past the limit is not told the month is over: it gets 429
`Your other answers from Claude through this site are still running and may use up the rest of this month's limit.`
with a retry-after of 10 seconds, which the page waits out, and a task is asked again five minutes later. At most 8 of
a person's messages are in flight at once (the ninth gets 429 and the page waits for it); and of several streams that
pass the limit together by what their answers said they used, all but the last are cut off, which the page asks again
and then says. A hold that is only a guess (of a message whose answer has not said what it uses yet, of an answer
that is not streamed, of a task) makes a new message wait but never cuts off a stream that runs. So a person passes the
limit by at most one answer, and by what at most 8 answers that are not streamed cost when they run together. A task
holds the most its run may cost while it runs, and one that runs into the server's clock of 240 s, or is in flight when
the API stops, is counted at that most. Without a limit nothing is refused, and everything is counted.

A hand-made `/anthropic/` block of the vhost passes by the API, and so by the count and the limit; the page uses it
first. Take it out to count and limit Claude: at the end of every run the installer says so when it is there.

To switch it off, give the key an empty value in that file (`SITE_ANTHROPIC_KEY=`) and run the installer again
(and take a hand-made `/anthropic/` block out of the vhost, when it has one).
Without the key, Anthropic is a service like the others in the page: Claude needs a key of one's own, and
nothing says that one is included.

The page finds out what the site offers every time it loads: it asks a hand-made `/anthropic/` route first, then
the API's own road. A server with a hand-made `location /anthropic/` block therefore keeps working as before, and
that block wins when both are there. With `SITE_ANTHROPIC_KEY` set the block is not needed any more; taking it out
(or writing the vhost again with `--nginx`) lets the API's road do the work, which passes on less of what the
browser sends (a hand-made block passes on its cookies, the token of Cloudflare Access among them, unless it
clears them) and limits the calls per person. At the end of every run the installer says how Claude is included,
or that it is not.

### The owner of the site

The person who runs the server can see who uses it and whether it is healthy, in *Settings › Account*. Add their
address to `/etc/sleutel/api.env` and run `bash install.sh`:

```
OWNER_EMAIL=owner@example.test
```

One address, without anything around it (it is trimmed and read in lower case); anything else (a list, a typo)
stops the API from starting, with a line that says so without repeating the value. Without it nobody is the owner. The
log says that an owner is set, never the address, and no answer of the API holds it but the owner's own list of people.

Whoever Cloudflare Access lets in under that address is the owner: give the application a sign-in method that proves
the address, such as the one-time PIN to the mailbox, or a provider that gives verified addresses only. An address
that only looks like it (with a plus part, a dot at its end, a letter of another alphabet that looks the same) is
another account, and never the owner.

What the owner sees, and nobody else (everyone else gets 403 from `/api/owner/people` and `/api/owner/health`, and
their page never asks):

- *People*: a row per account on the server: the address, what they spent on the site's Claude key this month (in
  UTC) and their limit, how much they keep on the server, the day they were last here, and the sandboxes that run for
  them right now. The sizes are counted at most every ten minutes, in one walk of the data folder that follows no
  link; the runner is asked for at most five seconds (on a server with many accounts not every one may fit in that
  time: their sandboxes are then not known, and the check says the runner answers but could not count them all).
- *Server check*: whether Claude is included and what the road to it last heard (an answer, or Anthropic refusing
  the key, a limit of its account, an error or no connection), the limit and whether the file of limits can be read
  (with the numbers of the lines it cannot read), whether the runner answers and what runs, the free space of the data
  disk (a warning under `FILES_MIN_FREE_MB` and a gigabyte more), the size of the data folder, the nightly copy (when
  the last one was made and the next is due, or why the last one stopped), and since when the API runs. *Check again* asks once more. Which version of the page runs is said by *General › This app*.

It never shows a key, the settings, the titles or messages of chats, the names of files, the commands that ran in a
sandbox, the addresses people come from, or a path on the server. Tell the people who use the site that its owner
sees what they spend on Claude, what they keep on the server and when they were last there.

### Nightly copy of the data

Once a night the API copies its data folder, with the chats, settings, projects, files and ledgers of every account,
into a volume of its own, `sleutel_backups`, which install.sh makes and mounts at `/backups` (`BACKUP_DIR=/backups`).
An update turns the copies on by itself on a server that updates itself; the API's log says once at its start where
and when they are made.

- **When**: once a day from `BACKUP_HOUR` on, in UTC (default 2: 03:00 in Brussels in winter, 04:00 in summer). A
  copy that did not work is not tried again that day; after a restart it is tried once more.
- **Where**: the copy of 30 December 2026 is the folder `/backups/2026-12-30`. It is written as `2026-12-30.part`
  and gets its name only once every file and folder of it is on the disk, with its `backup.json` (when it was made,
  how long it took, how many files were copied or linked, their bytes, and `seq`, its place in the order the copies
  were made): a copy with a name is whole. A copy that goes is renamed `2026-12-30.gone` first, so a stop while it is
  taken away leaves no copy with a name that is not whole either. What a restart or a power cut left of a copy
  (`.part` or `.gone`) is taken away when the API starts again.
- **How many**: the `BACKUP_KEEP` copies made last stay (default 14, at most 365); older ones go. Newest means made
  last, by `seq` and not by the name: a copy made while the clock was set ahead for a moment (a server that starts
  before its clock is put right) is not kept longer for its name, and no copy is linked to it once a newer one is
  made. Nothing else in the folder is ever touched. A file that did not change since the copy before is a hard link
  to it, so 14 copies take little more room than one and what changed. Left out: writes under way
  (`*.<pid>.<ms>.tmp`), uploads under way (`<file>.up`, as the update's own copy leaves them out) and files being
  removed (`*.gone`); a link in the data folder is not followed.
- **A full disk**: a copy never takes the disk under `FILES_MIN_FREE_MB` and a gigabyte, also not with one file
  larger than that gigabyte (the free space is looked at before such a file is copied). Under that it does not
  start, or stops on the way, leaves nothing of itself and keeps the copies before it. The copies hold what people
  deleted, so when the disk gets that low between two nights the oldest copies give way to the data, one at most
  every ten minutes; the one made last always stays. The owner's *Server check* says when the last copy was made,
  or why the last one stopped, and the log says it too, by a code and never by a path.
- **Off, or at another hour**: `BACKUP_KEEP=0` (or `BACKUP_HOUR=4`) in `/etc/sleutel/api.env`, then `bash install.sh`.
  A `BACKUP_DIR` that is the data folder, inside it or around it makes no copy at all, and the check says so. An API
  started by hand without `BACKUP_DIR` makes none.

The copies lie on the same disk as the data (`/var/lib/docker/volumes/sleutel_backups/_data`), so a disk that fails
takes them along. Copy that folder to another machine now and then, as privately as the server itself: it holds every
person's chats, files and settings. What a person deletes stays in the copies for up to `BACKUP_KEEP` days, and in the
update's own copies in `/root/plugin-updates`. The download a person makes in Sleutel itself is another thing, and of
their own data only.

A copy is made while the server runs. Put it back only while `sleutel_api` is stopped (see above, under the API): when
it starts again, each account is repaired at its first request as after a crash, and each page sends again what the
server lost. Put it back with the commands below: `restore.js` copies each file as `cp -a` does and never makes a link
(`cp -l`, `cp -al`, `rsync --link-dest` and `ln` would share the files with the copies, and the sandbox log is appended
in place, so a linked file would change every copy with it). One person's folder (`users/<32 hex>`, the start of the
sha256 of their address) can be put back alone; a whole copy takes everyone back to that night. A restore keeps what was
spent on the site's Claude key this month, the paired devices and the shared links as they are now: a device unpaired
or a link stopped since that night stays so, and what was spent since then still counts. It leaves free on the disk what
the server keeps free, `FILES_MIN_FREE_MB` (2048 MB unless you give it): where `/etc/sleutel/api.env` sets another
value, give the same to the restore with `-e FILES_MIN_FREE_MB=<MB>` in its `docker run` line.

```
docker stop sleutel_api
# one person:
docker run --rm --network none -v sleutel_data:/data -v sleutel_backups:/backups sleutel-api node restore.js 2026-12-30 <32 hex>
# or everyone:
docker run --rm --network none -v sleutel_data:/data -v sleutel_backups:/backups sleutel-api node restore.js 2026-12-30
# a restore that did not finish (a kill, a power cut): put back what was there, or take away what it left
docker run --rm --network none -v sleutel_data:/data -v sleutel_backups:/backups sleutel-api node restore.js undo
docker start sleutel_api
```

### The page

The page is `index.html` and the scripts under `web/app/`. The installer copies the scripts to a folder
`app/<version>/` in the web root, where the version is a hash of what is in them and in `index.html` (the CSS of
the page is there, and a page that is open learns of a new version by its name), and makes `index.html` load them
from `/app/<version>/`. A script therefore never changes at its address:

- the vhost serves `/app/` with a lifetime of a year (`location /app/`), while `index.html`, `sw.js` and the
  manifest are asked for again on every visit;
- the service worker keeps the scripts of the page it has and does not ask the server for them again;
- a tab that still shows the page from before keeps finding its own scripts: the folders of the two versions
  before the current one stay, older ones are removed.

A vhost from before this layout has no `/app/` route. The page works with it, but browsers then ask for every
script on each visit; `--nginx` writes the vhost again, and the installer says so when the route is missing.

Updating only the front end needs no images and no containers:

```bash
bash install.sh --page
```

installs the scripts in their versioned folder, `index.html`, the icons, the manifest and the service worker, and
checks that nginx serves them. It builds nothing, touches no container and makes no backup. (Copying `index.html`
into the nginx container by hand does not work any more: the page would point at scripts that are not there.)

An older page keeps working with a newer server (it uses the default environment). A newer page with an older
server works in the default environment only: a chat in an environment of your own runs no commands until
`install.sh` has been run without `--page`, because the older server would run them in the default sandbox instead.

### When the server is of no use

The service worker (`web/sw.js`) asks the server for the page on every visit, and keeps a copy of the last page
that was whole: the page, every script it lists, and the libraries and the stylesheet of the fonts that it takes
from other sites. It shows that copy instead of the answer of the server

- when the server cannot be reached,
- when the server answers with an error of its own (status 500 and up: nginx without the app behind it, the error
  page of Cloudflare), and
- when four seconds have passed and the page is not there in full, as on a phone with a poor connection that
  neither answers nor fails.

A redirect (the way to the sign-in of Cloudflare Access) and a refusal (401, 403, 404) are shown as they come.
Only the page of the app is ever kept as the page, and a new page takes the place of the kept one only when all
its scripts could be fetched, so the kept copy can always start. The worker never answers for `/api/`, `/share/`
or `/cdn-cgi/`: what needs the server still needs it. The copy is made when the worker is installed, at the end
of the first visit, and after that on every visit.

### Tests of the installer

```bash
node --test test/install/*.test.js
```

runs `install.sh` from start to end on a pretend server: a scratch folder with stand-ins for `docker` and `curl`
that write down every call. They check the order in which containers are replaced, that a failed update leaves
what ran before (also when the script is stopped half-way), the backup, the checks at the end and `--page`, and
they open the installed page in a browser to check the versioned scripts and what the service worker shows when
the server is down, answers with an error, or does not answer. They need no Docker, no server and no internet.
They cannot show what the real Docker and the real nginx do; after a change to `install.sh`, try on a server (or
a rehearsal machine): a first install, an update, an update with a bad line in `/etc/sleutel/api.env` (must stop
at step 3), an update with a setting that keeps the new API from starting, for example `CF_TEAM_DOMAIN=` in
`api.env` (the old containers must come back), Ctrl-C while step 6 runs (the old containers must come back), and
`--page`.

`test/install/update.test.js` does the same for `sleutel-update`, with a git repository in a scratch folder as
GitHub and a stand-in for `install.sh`; the tests of `install.sh` check what it sets up for it. They cannot show
what systemd does with the timer: on a server, `systemctl list-timers sleutel-update.timer` shows when it runs next.

## Updates from GitHub

The server keeps itself up to date with the branch `main` of
[github.com/IvenGe/sleutel](https://github.com/IvenGe/sleutel), where every tested version goes. To set that up,
run the installer by hand once more after this version is on the server (as root, in your checkout):

```bash
git pull && bash install.sh
```

From then on the updates come by themselves. Every hour (at a moment within the first quarter of the hour) the
timer `sleutel-update.timer` runs `/usr/local/sbin/sleutel-update`, which `install.sh` puts in place. A run:

1. fetches `main` into a clone of its own, `/var/lib/sleutel/update/src`. Your checkout on the server is never
   touched, and a change of yours in it never stops an update;
2. does nothing when the newest commit is the one that runs. A newer commit is installed only when it builds on the
   one that runs (its history goes through it). After a force push that rewrote the history, or when `main` was set
   back to an older commit, nothing is installed and the status says why: run `bash install.sh` by hand in the
   checkout you choose;
3. installs the newer commit with the `install.sh` of that commit: `install.sh --page` when only `web/` and
   `index.html` changed, nothing at all when only the Sleutel clients changed (`clients/`, but for
   `clients/VERSION`: the server runs nothing of them; the commit is written down as what runs), and otherwise a
   full install with the options of the last run by hand that matter (`--no-dev`). That is the same install as by hand, with its backup, the containers that are only replaced when
   the new ones answer, and its checks;
4. when that install does not end with `Done.`, goes back: the commit that ran before is installed again the same
   way, and the commit that failed is not tried again. A newer commit on `main` is. A run that is stopped or killed
   on that way back leaves it to the next run, which finishes it first. A commit whose install was stopped twice
   before it ended (an install that hangs: systemd stops a run after an hour) is not tried again either. When the
   way back itself fails, or was stopped twice, it is not started again: nothing more is installed, and every run
   says so (never "up to date", as the commit that failed may run), until you run `bash install.sh` by hand.

`install.sh` writes down at its end which commit runs, in `/var/lib/sleutel/update/installed` (with `+local` when the
checkout it ran from has changes of its own in what it installs). A server that was installed from a copy without
git has nothing written down there, and its first update installs the newest commit of `main`. The page gets two
small files next to it: `version.json` (the version of its scripts and the commit) and `update.json` (the state of
the updates). Sleutel shows them in Settings › General › This app: the version that runs, with a link to its commit
on GitHub, and what the last look for updates found, in words. The page never starts an update. A page that is open
asks the server which version it has a minute after it opens, whenever it is shown again, and every half hour; when
the server has a newer one, a line under the message box says so, with a Reload button. It never reloads by itself,
and while a reply is being written, or a message is being typed, its Reload waits until that reply is done or that
message is sent. A page served straight from the repository (not installed by `install.sh`) has no version of its
own and shows none of this.

Three commands, as root:

```bash
sleutel-update            # look now, and install a newer version when there is one (what the timer runs)
sleutel-update --check    # look now and say what would happen; nothing is installed
sleutel-update --status   # what the last run found and did, in words
```

What the last run found and did is in `/var/lib/sleutel/update/status.json`; what the last 10 runs said, with all
that `install.sh` said in them, is in `/var/lib/sleutel/update/runs/`; systemd keeps the rest
(`journalctl -u sleutel-update`).

The settings are in `/etc/sleutel/update.env`, made by the first run of `install.sh` and only root's (mode 600).
One `NAME=value` per line; what is missing is the default:

| Setting | Default | What it is |
| --- | --- | --- |
| `REMOTE` | `https://github.com/IvenGe/sleutel.git` | the repository |
| `BRANCH` | `main` | its branch |
| `WHEN` | `hourly` | `hourly`, `daily` (at about 04:00) or `off` |
| `INSTALL_ARGS` | (none) | the options of a full install, `--no-dev` or none (anything else stops the updates, and the status says so); every run of `install.sh` sets it |
| `VERIFY` | `0` | `1`: only a commit with a signature that `git verify-commit` accepts with the keys of root is installed |
| `HTML` | | the folder nginx serves, for `update.json`; every run of `install.sh` sets it |

`install.sh` keeps what you change in that file, apart from `INSTALL_ARGS` and `HTML`, and `WHEN` when it is given
`--auto-update`. To turn the updates off, or to have them once a day:

```bash
bash install.sh --auto-update=off       # the timer is stopped and turned off
bash install.sh --auto-update=daily     # every day at about 04:00; --auto-update=hourly goes back to every hour
```

Without the option a run of `install.sh` leaves this as it was. `--page` leaves the updates alone altogether. While
an update runs, `install.sh` by hand says so and does nothing; run it again when the update is done.

What it means: whoever can push to `main` of that repository can run code as root on this server, within the hour.
So keep that GitHub account safe (two-factor sign-in, and no token with write access left lying around); with
`VERIFY=1` only signed commits get in (import the key of whoever signs into the GnuPG keyring of root first).

## Paired devices

Your own computers and phones can be paired with your Sleutel through the **Sleutel client**, a program that runs on
the device (Linux first; Windows, Mac and Android later). A chat can then ask to use such a device: run a command
there, and later see its screen and use its mouse and keyboard. **The device decides**: nothing runs, is seen or is
typed there unless the client on it allows it, on terms that are set on the device itself. The server and the page
cannot change those terms or answer the device's questions; they only pass jobs on and bring the results back.

This version has the server's part: pairing and the relay (`api/lib/paired.js`), and the protocol the clients speak
(`clients/protocol/PROTOCOL.md`). The page shows nothing of paired devices until the first client release is
published: `clients/VERSION` says `none` until then, and `GET /api/client/version` says so too. The API learns the
version when its image is built (install.sh gives `clients/VERSION` of the checkout as the build argument
`CLIENT_VERSION`, which `api/Dockerfile` writes into the image), never from a setting of its container.

Client releases are tags `client-vX.Y.Z` on GitHub, and Settings › Computer › Paired devices › **Get the Sleutel
client** links to the one `clients/VERSION` names. The workflow `clients/ci/client-release.yml` (copied once into
`.github/workflows/`) builds and tests every client on such a tag and makes a draft release with `manifest.json`, the
sums of its files. The owner builds the same tag on their own computer (the same bytes), compares the two, and signs
and uploads only their own build: its manifest signed with the release key, which never leaves their computer. A
client's Update installs nothing the release key did not sign. The steps, with a signed build and without:
`clients/README.md`, Making a release (the owner).

In the page, once the server names a release, Settings › Computer has a section **Paired devices** (`web/app/paired/`):
- **Pair a device…** shows this server's address, a code that works once for 10 minutes and a pairing link to paste
  into the client, with the time the code has left. Once a client used the code, the dialog names that device and its
  check code: pair it only when the client shows the same six digits, else choose **It does not, cancel**.
- Each device's row says what it is, whether it is online (or since when it is offline, or paused on the device), and
  what it last reported of its terms ("On the device: commands ask each time · …"): a description, never a setting.
  Its menu has **Ask in Sleutel too** (a question in the page on top of the device's own), **Rename…** and
  **Unpair…**. A device whose key two programs answer with can only be unpaired.
- **Pause all paired devices** makes the server refuse every job (one a device is asking about or running is stopped
  there, and the model is told the devices were paused in Sleutel); **Get the Sleutel client** opens the release on
  GitHub that this server names; the last line says how the server's own updates stand (below).

The page names the release of its own checkout too (`web/app/paired/release.js`, which a unit test keeps the same as
`clients/VERSION`: a release commit names it in both). While that says `none`, the page asks the server nothing about
paired devices or the client, and sends what a page of before did. Once it names a release, the page asks the server
which release it names when Settings › Computer or + › Computer is first shown; an API built from an older checkout
names none, and then nothing of paired devices shows either. A chat that holds a device all the same (synced from a
browser of before, or imported) shows and sends, where no release is named, what a page of before did: a computer
whose environment is gone.

A paired device is then one more computer of a chat, next to the sandboxes:
- **+ › Computer** lists **Your paired devices** after the environments, each with a switch and a line that says what it
  is and how it stands ("Your Windows computer · online · commands ask on the device"), and **Pair a device…**. One
  message can use at most 3 devices; they do not count against the sandboxes the server keeps per person. Each device
  switched on has a pill ("Device: Laptop"): greyed once the device was unpaired, red when two programs answer with its
  key, which can then not be switched on.
- The model gets the device's name in the `computer` argument of `run_command` (or, when the device is the only
  computer, a tool and a text about that device alone), with its system, its shell and its working folder as the device
  last reported them. Each command asks **on the device** as its terms say; meanwhile the step says
  `Waiting for your OK on “Laptop”` and the chat waits for your OK in the list. Steps always name the device, and say
  when a command left programs running there. Stop in the page stops the command on the device.
- **Ask in Sleutel too** (the row menu in Settings) adds the page's own question before every command, or before the
  commands the device risk list flags (`clients/protocol/risk.json`, which the page holds a copy of in
  `web/app/paired/risk.js`; a unit test keeps it the file), also when a command starts another shell (`bash -c`, `wsl`,
  `pwsh -c`, `cmd /c`), whose patterns then count too. The page asks the server for the devices anew before each reply
  that has one, so a choice made in another browser counts at once. The page's choice of when to ask for sandboxes never
  counts for a device.
- A device's commands run with the real values: it is your own computer, and its files hold them. Under the privacy
  mask, what comes back is masked before it goes to the service, and output the mask cannot vouch for (that of a
  command whose private values were put back, and every later output of that device in the reply; output that looks
  encoded, also wrapped as `base64` and `xxd -p` print it or spaced out as `od`, `xxd` and `hexdump` do; output that is
  not all text) waits for **Send**. What the device's system says when it refuses something is masked as an output is.
- A device that is no longer paired is named to the model only as refused: nothing is said of its system or shell.
- A device switched on in a chat syncs with the chat. In another browser of the same account it is a computer of that
  chat too (the account has the same paired devices); anywhere else (another account, a page of before) it reads as a
  computer the chat no longer has, and nothing is sent to it.

What a command prints can carry text written to steer the model, and the model is what carries data from one computer
to another, so the page asks first where that could do harm, whatever the page asks otherwise and also after Run all
(sandbox/tool.js `askReach`, `core/computers.js`):
- **A command on a device after the chat read the output of a sandbox or of another device** asks in the page: `Sleutel
  asks first, because this command runs on “Laptop” (your own computer) after this chat read the output of “Quiet
  room” (no network), so what came from there could act on your computer.`
- **A command on a sandbox with a network, or on another device, after the chat read from a device** asks too: `…runs
  on “Default” (open internet) after this chat read from your own device “Laptop”, so it could send what it read there
  out.` A sandbox without network does not ask: it can send nothing anywhere, unless all chats of its environment share
  its workspace (`…so what it read there could reach the other chats that share its workspace.`).
- Both count what the whole chat read, earlier replies too, from the steps the chat keeps (so also after a reload);
  **Run** covers that computer for the rest of the reply. Between two sandboxes the rule stays as it was: within one
  reply.
- **A reply that can use a device sends neither web search nor connectors**, as both run at the service where no
  question of Sleutel's can stop them; a step says so (`Web search and connectors are off in this reply, because it
  can use your device “Laptop”`). Research mode searches nothing then, and the token-saving router's choice of web
  search is dropped the same way. The same holds for every later reply of a chat that read from a device, also once the
  device is switched off, as what it printed is still in the chat (`…because this chat read from your device
  “Laptop”`); a new chat searches again.
- **Each job says what the chat has read from outside that device** (`tainted`: the output of a sandbox or of another
  device; the web, a reply of a scheduled task included; an attached file or the passages of the project's files;
  `paired/run.js`), and the device never runs such a job under a standing grant: it asks. Its own output does not count.
- The attached files go to the sandboxes only: with only devices switched on, a file too large to send goes in part,
  and the model is not told it is on a computer.

**The terminal** (+ › Computer › Terminal, or `/terminal`) opens on a device too: a chat whose one computer is a device
(switched on, or used earlier in the chat) opens its terminal at once, and a chat with more computers offers the device
in its choice next to the sandboxes, as `Your paired device · switched on`, so that an environment of the same name is
not taken for it. Each device keeps its own history of the lines typed (the up arrow), apart from the sandboxes'. Each
line typed there goes to the device as a job `from: terminal`, and the device asks (or runs it) as its terms say; its
question says `Sleutel says this was typed in its terminal, not by the AI.` where a command of the model names the chat.
The page asks nothing of its own, as for a sandbox's terminal, and while the device asks the terminal says
`Asking on “Laptop”…`. What comes back shows in the terminal only (it goes to no model, so the privacy mask has nothing
to do), with saved secrets hidden; a refusal shows there in the words the step of a model's command uses (`[You did not
allow it on the device]`). Stop, or closing the terminal, stops the command on the device. The job says what the chat
read from outside the device, as the model's do, so a standing grant there asks first.

**The screen of a device.** A device whose client lets Sleutel ask for its screen (it reports `screen` or `input` on
ask or allow) can be looked at and used by the model, with its mouse and keyboard; the device asks for each of them
as its terms say, and the page never answers that question (`web/app/paired/`, `sandbox/tool.js`):
- **Claude** models that take it get Anthropic's computer toolset (`computer_toolset_20260801`, with the members that
  hold a mouse button or a key down turned off); older Claude models, OpenAI, Gemini, and the models of other services
  that are known to see pictures get a tool called `screen` with the same actions. A model that cannot see pictures
  (DeepSeek, and any model the page knows nothing of) gets neither and is told why. When Claude refuses the toolset for a model, the request goes again with the
  `screen` tool, and this browser remembers that model (`toolsetOk`, not synced).
- **One screen per reply**: with more devices switched on, the main one's screen is used and the others are commands
  only, in what the model is told and on their lines in + › Computer. A call of the screen that names another computer
  does nothing, and the model is told which screen the reply has.
- The actions of one turn go to the device as **one batch**, which it asks one question for. A No, a question nobody
  answers, an app in front that changed, or any other refusal ends the batch, and the model is told which actions were
  not done; after a changed app it is told to take a new screenshot. **Ask in Sleutel too** set to every command and
  action asks in the page once before the actions of a turn (each listed, typed text in full), and the reach questions
  above ask for actions too. **Run all** under a command covers the further commands of that device in the reply; under
  its actions it covers commands and actions. Stop while the device asks leaves the steps saying `Stopped on “Laptop”`.
- Each step says what was done (`Clicked on “Laptop”`, `at 412, 300`; for typing only how many characters). **A
  screenshot is shown in its step while the page is open** and never kept: after a reload the step says
  `Looked at the screen of “Laptop” (1456×819); the picture was not kept.`, and nothing of it is in the stored chat,
  the sync or a backup. The first time the model uses a device in a browser, a notice says so once, in the words of
  the pairing dialog's last line (what commands print is kept in the chat, screenshots are not).
- **Under the privacy mask every screenshot waits** under its step: **Send**, **Don't send** (the model is told the
  user chose not to send pictures of their screen), or **Send all screenshots of this reply**. The mask cannot read a
  picture.
- A reply takes at most **50 screenshots**, at most **20 MB** of pictures together, and, with a screen, **80 rounds** of
  tools. A PNG screenshot over 400 KB goes out as a JPEG of the same size when that is smaller. A screenshot that is too
  large for Claude, or whose picture is not the size the device gave, is not sent, and the model is told so. Claude's
  requests ask Anthropic to clear old tool results once they grow long (the beta `context-management-2025-06-27`,
  keeping commands and the last 8 results); where that is refused, the reply goes on without it and takes at most 25
  screenshots, and the page asks that model without it until it is loaded again.

**The files of a device.** A device whose client has Files on (ask or allow) and folders chosen on it gets the tool
`device_files` in every format that offers `run_command`, and the model is told those folders by the names the device
gave them, never their paths (`web/app/paired/files.js`). It lists a folder (500 entries at most, not what its folders hold), reads (the
first 2 MB of a text file; a file that is not text is named with its size and nothing of it goes to the model) and
writes (text, or a file attached to the chat, by its name), at most 20 files in one turn, asked about on the device in
one question; the device resolves each path itself and refuses one outside its folders, a dot folder and the places
`clients/protocol/files-deny.json` names, in its own words, which the model gets as they are. A write larger than the
server passes to a device in one job (256 KB of JSON, so about 190 KB for an attached file) is refused in words; the
server's limit stays. Files written in `<folder>/Sleutel out`, and files read whole that are not text (a picture, a
PDF), are listed under the reply as `From “Laptop”:`, with their names and sizes; a press asks the device again, as a
read for your browser, and the file comes through the server once, from its memory only (nothing of it is written to
the server's disk), or the toast says why not (`“report.md” did not come from “Laptop”: you did not allow it on the
device.`). The device itself sends your browser only a file of `Sleutel out` or one that is not text, and refuses
any other download in its own words, before it asks. What a chat read through `device_files` makes the jobs
of every other device say `files`, so a standing grant there asks first; the jobs of the device it came from do not.

The **activity log** of Settings › Computer shows what each device did next to what ran in the sandboxes: the command
(or `Screenshot 1456×819`, `Typed 11 characters`, `Looked at the screen`, `Paired`, …) and then the device, how it went (`allowed once`, `chat
grant`, `not allowed`, `no answer`, `turned off on the device`, …) and its exit code.

### Cloudflare: what you add by hand, once

The client is a program, not a browser: it cannot sign in through Cloudflare Access, and Cloudflare's checks for
bots can stop it. Without the two changes below no client can reach your Sleutel: pairing ends with `Sleutel refused
the pairing` (it met the sign-in page of Access) or `Cloudflare asked this computer to prove it is a person`. In the
Cloudflare dashboard:

1. **An Access application with a Bypass policy for `/api/client/`.** Add a self-hosted application for your
   Sleutel host with the path `api/client/`, and give it one policy whose action is **Bypass** (include: Everyone),
   as for the public pages of shared chats. Only `/api/client/` gets it: `/api/paired/`, which the page uses to pair
   and to send jobs, stays behind your sign-in like every other route. Every request to `/api/client/` carries a
   signature by the key of a paired device, and the API answers anything else with 401 and nothing more.
2. **A WAF custom rule that skips the managed rules for `/api/client/`.** Add a custom rule with the expression
   `starts_with(http.request.uri.path, "/api/client/")` and the action **Skip**, skipping all managed rules and, under
   the other components to skip, the Browser Integrity Check (and Super Bot Fight Mode where your plan offers it). Put
   it first.
3. **Bot Fight Mode off, when a client reports a challenge.** On the free plan Bot Fight Mode cannot be skipped for
   one path. When a client says `Cloudflare asked this computer to prove it is a person`, turn Bot Fight Mode off
   (Security, Bots).

The long polls of the clients wait 50 seconds at most, below the 100 seconds after which Cloudflare cuts a request
off, and nginx needs no change: `/api/client/` is under the `/api/` it already passes on.

### What the server keeps

- Per account, `paired.json` in the account's folder: each device's id, name, kind, operating system and client
  version, its **public** key (the private one never leaves the device), the address it paired with, what it last
  said about itself (its terms, the end of standing grants, its shell and working folder, with the home folder as
  `~` or `%USERPROFILE%`), when it was last seen, and Ask in Sleutel too. It is not one of the synced records: the
  page's sync never sends it, and a backup the page makes holds nothing of it.
- For the whole server, `paired/index.json` in the data folder: which account folder (its 32-letter name, never an
  e-mail address) a device belongs to, and the devices unpaired in the last 30 days, so that such a device still
  hears that it was unpaired. Next to it `paired/count`: how many devices are paired, for the updater (below).
- In memory only, gone when the API restarts: pairing codes (one use, 10 minutes), pairings that wait for the page
  (10 minutes), jobs and their results, waiting requests, nonces and run ids.
- The activity log (`sandbox-log.jsonl`, Settings › Computer) gets a line for each job a device did, and for pairing,
  confirming, cancelling, renaming, unpairing, a new key, two programs answering with one key, a restart during a
  job and Pause all. Typed text is never written, only its length; with encryption on, the command is left out; for a
  private chat neither the chat nor the command is written. With encryption on, the names of devices and what they
  report stay readable on the server, as the names of environments do.
- Unpairing (in the page, from the device, or after 180 days without contact) deletes the device's key at once and
  ends its jobs. A pairing code is good for one pairing within 10 minutes; at most 100 pairing tries a minute reach
  the whole server, and while no code waits the server reads no pairing at all (one it reads is 16 KB at most).
- After a new key (every 90 days) the record keeps the key before it, only to see a copy of it: a request signed with
  that old key by another run of the client than the one that made the new key means two programs held the key, and
  the device is marked as such (`cloned`) until it is unpaired.
- More than 300 signatures a minute that the server checked and that failed close `/api/client/` for a minute for
  every device. Refusals that cost the server nothing (an unknown device, another server, a time more than 2 minutes
  off or before the API started, a nonce seen before) count only against the address they came from.

| Route | Purpose |
|---|---|
| `GET /api/paired`, `POST /api/paired/{code,pending,confirm,cancel,rename,asks,unpair,pause}` | The page: the devices of the account, pairing with a code and its check code, the row menu, Pause all paired devices (signed in, as every route) |
| `POST /api/paired/{act,wait,stop}` | The page: a job for one of the account's own devices (60 a minute per device, 120 per account, 20 waiting per device), its state and result, and Stop, which names a job by its id or by the reference the page sent with act (a Stop that comes before its act stops that act too; the device never gets the reference) |
| `POST /api/client/{pair,poll,state,result,rotate,bye}`, `GET /api/client/version` | The Sleutel client: no sign-in, each request signed by the device's key (`clients/protocol/PROTOCOL.md`) |

### Updates of a server with paired devices

The updater (`sleutel-update`, see [Updates from GitHub](#updates-from-github)) installs every newer commit of `main`
by default, within the hour. Whoever takes over that branch could then serve a new page to your Sleutel, and a page
can use everything your paired devices allow without asking. So **while a device is paired, the updater installs
only signed versions**, as with `VERIFY=1`, whatever `update.env` says: a commit without a signature that
`git verify-commit` accepts with the keys of root is not installed, and the status says
`Devices are paired with this server, so only signed versions are installed (README: Paired devices, updates).
Nothing was installed.` Settings › General › This app then reads `Not updated: … has no signature that the server
accepts.`, and Settings › Computer › Paired devices `Updates of this server are on hold: devices are paired, and the
newest version is not signed.` A server with no paired device updates as before.

How the updater knows: the API keeps the number of paired devices in `paired/count` of its data folder, raised
before a new device can be used and lowered once one is gone. Each run reads that file in the running `sleutel_api`
with `docker exec` (no network; the script only reads), and keeps the answer in `/var/lib/sleutel/update/paired`
with its time. When the API cannot be asked (it is down, or Docker is), the last answer counts, and the status says
so. An API from before paired devices has no such folder: none is paired.

To let such a server update by itself again, sign the commits of `main` on your own computer and give root on the
server your public key:

```bash
# on your own computer, once
gpg --quick-gen-key "Sleutel releases <releases@example.org>" ed25519 sign 2y
git config --global user.signingkey releases@example.org
git config --global commit.gpgsign true          # every commit is signed from now on
gpg --armor --export releases@example.org > sleutel-signing.asc
```

```bash
# on the server, as root, with that file copied there
gpg --import sleutel-signing.asc
sleutel-update --check                            # says whether the newest commit would be installed
```

Merges made on github.com are signed with GitHub's own key, not yours, so they are not installed. Do not import
GitHub's key for them: whoever takes over your GitHub account could then sign as GitHub does. Merge on your own
computer and push. Or update by hand, as root, in a checkout you trust: `git pull origin main`, then
`bash install.sh`.

## Local testing

```bash
cd api && DEV_EMAIL=me@example.com DATA_DIR=./data node server.js
```

Run one API process per data folder: never start a second `node api/server.js` or container on the same `DATA_DIR`
(stop the one of `install.sh` first, or give the local one a folder of its own).

## Tests

All tests use the test runner of Node.js (22 or newer) and are started from the root of the repository. Give
`node --test` files, not a folder.

```bash
node --test test/arch.test.js test/unit/*.test.js
```

checks the layers of the page (see [The code](#the-code)) and the modules of the page that need no browser: the
request formats, merging what two devices changed, encryption, search in a chat. `test/unit/secret-shapes.test.js`
reads every tracked file, and every new one not yet added that git does not ignore, and fails on a literal shaped
like a real key or token (of Anthropic, GitHub, GitLab, Slack or AWS, a PEM key header, a JWT), also right after an
escape such as `\n` or `%3D`, so a test puts its made-up values together at run time.

```bash
node --test "test/unit/sync-sim/**/*.test.mjs"
bash test/unit/sync-sim/mutants.sh
```

runs the prototypes of two sync designs (`test/unit/sync-sim/a` and `c`): random histories of three devices and a
server (`SIM_SEEDS=60000` for more than the 300 it runs by default), the scenarios and the rules tests, and the
probes that found holes in them. Each probe shows its hole in the prototype, and has a safe twin that runs on the
page's own sync rules (`web/app/core/sync-rules.js`); the twins of `probe-C2` wait (todo) for version 2's store.
`test/unit/sync-sim/p1` runs random histories of three devices on the page's rules against the server's, and
`p1-model-page.test.mjs` runs `api/test/sync-v1.test.js` with the page's merges. `mutants.sh` breaks one rule at a
time (of the prototypes, the server and the page) in a copy outside the checkout and says which test notices; run
it by hand after a change to the rules.

```bash
node --test api/test/unit/*.test.js api/test/api.test.js
```

checks the API: every part on its own with stand-ins, and the whole server from the outside over HTTP (sign-in,
sync, shares, scheduled tasks, fetching pages, the road to the runner). `SLEUTEL_SLOW=1` adds the tests that wait
for a real timer.

```bash
node --test api/test/sync-v1.test.js api/test/sync-v2.test.js
```

checks sync from the outside: what an API answers today's page and the page of this version, and what it keeps on
disk (`sync-v1`), and the trash and its clean-up (`sync-v2`; one of its tests waits half a minute for the API's
interval).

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
(cd clients/desktop && go vet ./... && go test ./...)
node --test test/client/*.test.js
```

checks the Linux client: every part of it in Go (the tests that start a program do so as a user that is not root, as
the client refuses root), then from outside: what the Go client signs is what the API checks, the real client built
with the test hook and run as an unprivileged user, paired with an API of its own, and the pretend device of
`test/helpers/fake-device.js` that the API's tests use. The client's windows are drawn on a virtual X server, so
`test/client/` needs `xvfb-run` (Xvfb), `setpriv` and root to start them; Go 1.24 or newer builds the client.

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

Press `?` or `Ctrl+/` in the app for the list: `Ctrl+Shift+O` new chat, `Ctrl+K` search chats, actions and settings, `Ctrl+B` sidebar,
`Ctrl+U` attach, `Ctrl+Shift+;` copy last reply, `Ctrl+Shift+E` edit last message, `Ctrl+End` jump to latest,
`Esc` (in the message box) stops a reply.

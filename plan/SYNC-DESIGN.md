# Sleutel sync: the final specification

Status: design, ready to build. Nothing in any repository was changed to write it.

Sources:
- the three designs in `scratchpad/sync-design/`: `design-A.md` (smallest safe change), `design-B.md` (the server decides) and `design-C.md` (local store first);
- the verdicts of the three judges: data safety chose C, the upgrade chose B, size chose C;
- the findings in `scratchpad/fix/SYNC.md` (24) and `scratchpad/fix/VAULT.md` (6), and the twelve of the review "state-sync".

**The base is design C.** It has the store with one record per chat behind one interface, the invariants, the pull
without content, explicit tombstones, the import that keeps the old keys until everything is safe, and the
prototype. Design B adds the server parts: the guard against old pages, proposals from old pages (here from the
first server step on, in place of B's kept versions), the account flags, the 30-day backup and the upgrade tables.
Design A adds the lock rule that works from the first server step, the lock kept in one place, the Release 1
stopgaps and the test tools (sim, mutants, `legacyHash`). Every hole the judges found is closed in section 8, one
row per hole.

How to read it:
- Sections 2 to 7 are the design.
- Section 8 maps the judges' holes to the rules that close them.
- Section 9 is the test plan; section 10 is the build order.
- Section 11 lists what was left out and the risks; section 12 is the final table, one row per finding.

Every rule is written as a function with inputs and outputs. The function names are the names to use in the code.
Server rules live in `api/lib/sync-rules.js`; page rules live in `web/app/core/sync-rules.js` and its siblings
(section 5). Both are pure, so `node --test` can run them without a browser, a disk or a network.

---

## 1. Summary

### 1.1 What changes

**The server** gets six things:
- revisions per account;
- one synchronous step per account change (`accounts.change`), run only after the request body has arrived;
- a trash folder in place of `unlink`;
- delete notes (tombstones) that are kept for good;
- proposals: what an old page uploads is kept aside, never applied, and a newer page merges it;
- a guard that stops any page from dropping or replacing the lock without saying so.

Version 2 adds:
- a pull that carries no content;
- a fetch by id;
- a push where every record names the revision it was built on (compare-and-set);
- a lock route with compare-and-set.

**The page** gets two things:
- **Release 1:** today's engine with stopgaps (call it P1). Deletes come only from an explicit list. Every upload names its base. Two versions that differ are merged by the same pure functions version 2 uses, without a base, and so are the proposals old pages left. The lock is compared before anything else. Sign-out waits and asks. Sealing works in pieces.
- **Version 2:** a store in IndexedDB with one record per chat. Each record's marks are written in the same step as its content. On top of that come:
  - an engine that pulls marks, fetches by id and pushes with a base;
  - three-way merges, with the base kept as signatures;
  - the lock as a state machine;
  - an import from today's localStorage that can be repeated;
  - a status line that is computed by one function.

### 1.2 The steps

| step | phase | what | ships | closes (finding ids, section 12) |
|---|---|---|---|---|
| 0 | 1 | tests first: browser tests per finding (failing, marked `todo`), API tests that pin today's answers, a model of today's engine, the prototypes and the judges' probes | alone | none |
| 1 | 1 | server nets on today's routes; old pages' uploads become proposals (3.3, 3.5) | **Release 1**, with step 2 | fully: server-index-lost-update, index-race, first-sync-oom, big-chat-upload-oom. The server half of: the delete findings (stale-cache-deletes, chat-store-overflow-deletes-on-server, storage-full-deletes-chats, sync-deletes-when-store-full, pictures-fill-storage), lock-dropped-by-stale-device, chat-overwrite-two-devices, stale-upload-overwrites, settings-last-writer-wins, task-result-lost-while-chat-answers |
| 2 | 1 | page stopgaps P1 (5.12, 6.6) | **Release 1**, with step 1 | the six VAULT findings (seal-b64-limit, vault-seal-size-limit, seal-fails-above-125kb, enable-lock-half-on, unlock-dialog-escapable, passphrase-trimmed-on-set); lock-dropped-by-stale-device; lock-resets-model; first-signin-reload-loop; settings-form-overwrites-synced; local-copy-dropped-unsynced; the page half of the delete findings; chat-overwrite-two-devices, stale-upload-overwrites, settings-last-writer-wins, task-result-lost-while-chat-answers (base plus merge); own-push-echo, sync-echo-redraw, own-sync-echo-replaces-chat, editor-edits-lost-after-sync; slim-copy-overwrites-edits; full-download-every-start. After Release 1 no finding is open but anthropic-hardwired-proxy (another package). |
| 3 | 2 | server version 2 routes, the account flags, the trash and proposal routes; not yet used (3.4) | alone | none (it prepares step 4) |
| 4 | 2 | page version 2 for accounts without a lock: the IndexedDB store, the engine, the import, tabs, the status line; switched on per address (`SYNC_V2`) | alone | none left open; for those accounts it removes P1's limits (11.2): the 5 MB ceiling, two tabs on one copy, merges without a base, echo of other devices' copies |
| 5 | 2 | encryption on version 2: the lock route, `lockStep`, conversion record by record; locked accounts join `SYNC_V2` | alone | the same, for accounts with a lock |
| 6 | 3 (later) | trash and proposals UI: restore deleted chats, the waiting proposals, "What sync did" | alone | comfort, no finding |
| 7 | 3 (later) | `SYNC_V2=all`; old routes closed (`SYNC_OLD=closed`); the P1 engine removed (the import stays) | alone | none (cleanup) |
| later | 3 | data key (wrapped key), attachments stored once by hash, project files in the store, model per device, finding 11 | — | anthropic-hardwired-proxy (other package) |

Ordering rule: every finding that deletes or overwrites data on the server is closed in Release 1 (steps 1 and 2,
which ship together), and so is every other finding of the two packages. Phase 2 removes the limits of today's
storage. Phase 3 adds the restore UI and the cleanup.

Steps 1 and 2 ship together for two reasons:
- Step 1 turns every upload of an unlabelled page into a proposal, and only P1 merges them. Without step 2, devices would stop seeing each other's work.
- `install.sh` already deploys the page and the API together.

Every other step can ship alone and leaves the tool at least as safe as before.

---

## 2. Invariants and words

### 2.1 Invariants

Every rule below exists to keep these true. Each test in section 9 names the invariant it checks.

| id | invariant |
|---|---|
| H1 | **A delete is never inferred.** A delete leaves a device only from a tombstone (version 2) or the list `meta.del` (P1). Either is made only by a person's delete: delete chat, "Delete all chats" after its confirmation, or "Remove" on a chat that another device deleted. No rule turns "not here" into "deleted". The server never applies a delete from an unlabelled page (P0). |
| H2 | **Marks are never ahead of content.** In version 2, a record's revision, base and dirty mark are written in the same store step as its content. In P1, a failed write of the chat list marks the notes `stale`, so they are not trusted at the next start. |
| H3 | **Every upload names its base.** P1 and version 2 send the revision each record was built on. The server writes only when that is still the current revision; otherwise it answers with a conflict. An unlabelled request (P0) never writes a record: what it uploads is kept as a proposal, and a newer page merges it (3.5). |
| H4 | **A merge drops nothing that was written.** Conversations that went different ways become versions of the message where they parted. A text field that loses goes to the aside list. Asides are kept until the person dismisses them. |
| H5 | **The lock moves only on purpose.** The lock lives in one place, `settings.json` `data.lock`, and its fingerprint is its salt (`''` when off). It changes only through a labelled lock word (P1) or the lock route (version 2), both compare-and-set on the fingerprint. Every version 2 push names the fingerprint it was made under. While a lock is set, the server takes only sealed records. |
| H6 | **With a lock, nothing readable is stored.** No plain chat, key, connector, memory item or aside reaches localStorage, IndexedDB, the server, the trash or a proposal. Base signatures and kept copies count as stored. |
| H7 | **The cursor is the server's, per account.** A cursor is a revision the server handed out for that account, never a clock reading. Revisions only rise within an account. |
| H8 | **The status line tells the truth.** It says "Everything is on the server" only when nothing is unsent, nothing is held, nothing is stored in the tab alone, and the last round ended without error. Every other state has a row of its own (section 5.11). |

### 2.2 Words

| word | meaning |
|---|---|
| P0 | Today's page and its requests. They carry no label. |
| P1 | The Release 1 engine: today's engine with the stopgaps of section 5.12. Its requests carry `pv: 1` (body) or `pv=1` (query), and a tab id. |
| version 2 | The new routes under `/api/v2/` and the engine that uses them. |
| revision, `rev` | A number the server hands out per account, from `nextRev` (section 3.2). Each write gets a new one. |
| cursor | The highest revision a device has seen in pulls. The next pull asks for what comes after it. |
| base | The revision a device built a record on. An upload is accepted only when its base is still the record's current revision on the server. Base 0 means the device never had a server copy. |
| tombstone | On the server: `idx.deleted[id] = rev`, kept for good. On a device: a pending delete `{id, base}`. |
| trash entry | A file in `trash/`: a deleted chat as it was. It is kept for `TRASH_DAYS`. |
| proposal | What an old page (P0) uploaded, which the server keeps aside instead of applying (`legacy/`, section 3.5). A newer page merges it like its own change, without a base. |
| writer tag, `by` | Who wrote a version or a proposal. `p0:<hash of user agent and address>` (old page; only shown to the person), `p1:<tab id>`, `d:<device id>` (version 2), `task:<task id>`, `repair`. |
| `wid` | Write id: `<device id>.<n>`, with `n` rising per device. A version 2 device sends it with every upload, so it can recognize its own write when the answer was lost (adopt, section 5.5). |
| `k`, fingerprint, `fp` | The lock a record is sealed under: the lock's salt, or `''` for plain. Every record on the wire and on disk carries it. |
| `hist` | The last 32 earlier versions of a record as `[rev, wid]` pairs, kept in its file head. A device uses it to see whether the server's copy grew from its own version (restore) or from an upload of its own whose answer was lost (adopt), section 5.4. |
| record | On a device in version 2, one chat: its marks (`rev`, `k`, `seq`, `dirty`, `size`, `sent`, `held`, `room`) plus a box with its content and its base. |
| box | `{chat, base}`. Plain when there is no lock; `{enc}` sealed with the lock key when there is one. |
| dirty | The record has a change this device has not had accepted by the server. |
| held | A dirty record that is not sent, with a reason (`too-big`, `other-key`, `import`, `busy`). The status line counts it. |
| busy | A chat that is being answered (streaming), or that has an editor open (message edit, plan editor, agent editor). |
| aside | `{id, at, dev, path, value, why}`: a value that lost a merge, kept in the chat (`chat.asides`) or in the settings (`S.asides`). It is shown until the person uses it or dismisses it. |
| versions | The way `chat/versions.js` already keeps alternative tails of a conversation (`m.versions`, `m.vi`). |
| account flags | `idx.p0`: `open` (old pages are served as proposals) or `closed` (old pages get 401, after any lock change). `idx.v2`: set at the account's first version 2 request; P1 pages then get 409 `sync2`. See section 3.5. |
| lock state | The state of a device: OFF, UNLOCKED, LOCKED, ASK-ON, ASK-CHANGED or ASK-OFF (section 6). |

---

## 3. The server

### 3.1 What is on disk

Each account directory holds what it holds today, plus a few new fields and two new folders. File names stay as
they are today (`a.chatFile(id)`, `a.blob('settings')`, `a.blob('projects')`).

| file | content | new in step |
|---|---|---|
| `index.json` | `{rev, chats: {id: rev}, deleted: {id: rev}, v2: bool, p0: 'open'\|'closed', oldSeen: ms}`. `rev` is the account's revision counter. `deleted` is kept for good. | 1 (`rev`, `p0`, `oldSeen`); 3 (`v2`) |
| a chat file | `{rev, by, wid, k, hist: [[rev, wid], …], shas: [sha, …], at, data}`. `data` is always the last key: the server copies it out of the file text without parsing it (3.3). `shas` holds the sha-256 (16 hex digits) of the data of this version and of the 32 before it; the server uses it only to drop proposals that bring nothing new (3.5). Today's files (`{rev, size, data}`) stay readable; missing fields count as `by: 'p0:'`, `wid: ''`, `k: kOf(data, '')`, `hist: []`, `shas: []`. | 1 |
| settings, projects | the same head: `{rev, by, wid, k, hist, shas, at, data}` | 1 |
| `trash/<id>@<rev>.json` | `{at, by, rec}`: a deleted chat. `rec` is the record file as it was; `by` is who deleted it. Nothing else goes to the trash: no request replaces a version without a base (3.5). | 1 |
| `legacy/<pid>.json` | a proposal (3.5): `{pid, kind: 'chat'\|'del'\|'settings'\|'projects', id, by, at, k, sha, size, data}` | 1 |

Every file is written by `writeJsonDurable(path, value)`: write a temporary file, `fsync` it, rename it into place,
then `fsync` the directory. Record files are written before the index, and a move to the trash happens before the
index records the delete. A crash in between therefore leaves only states that `repairPlan` handles (3.2).

One API process per data folder. This is documented in the README: two processes would interleave their account
steps.

### 3.2 The server's core functions

`api/lib/accounts.js`:

- **`change(dir, fn) → answer`**. It reads `index.json`, calls `fn(idx, io)` and performs what `fn` asked for, in
  this order: record files, trash moves, the index. `fn` is synchronous and must not `await`. `io` offers `readFile`,
  `readHead`, `write`, `moveToTrash` and `writeProposal`, all synchronous. Every route that changes an account calls
  `change` only after the whole request body has been read. Node runs one step at a time, so no read-change-write
  of one account can interleave with another. Scheduled tasks write through `change` too (3.6).

`api/lib/sync-rules.js` (pure):

| function | inputs → output |
|---|---|
| `nextRev(idx, now)` | → `idx.rev = max(idx.rev + 1, now)`; returns it. Revisions rise per account and stay above every cursor that today's pages hold, because today's cursors are clock readings. |
| `labelOf(path, query, body)` | → `'v2'` for `/api/v2/…`; `'p1'` when `query.pv === '1'` or `body.pv === 1`; else `'p0'` |
| `writerTag({label, tab, dev, ua, addr, task})` | → `'p0:' + sha256(ua + ' ' + addr).slice(0, 12)`, `'p1:' + tab`, `'d:' + dev` or `'task:' + task`. It is written as `by` into heads and proposals. P1 uses it to leave out its own uploads (`same`, 3.3); for P0 it only names the old page to the person, and no rule depends on it. |
| `kOf(data, fp)` | → `''` when `data` has no `enc`; else `data.k`, or `fp` when the record carries no `k` (sealed by P0) |
| `headOf(prev, data, ctx)` | → the head of a new version: `{rev: ctx.rev, by: ctx.by, wid: ctx.wid \|\| '', k: kOf(data, ctx.fp), hist: prev ? [[prev.rev, prev.wid], …prev.hist].slice(0, 32) : [], shas: [sha(data), …(prev ? prev.shas : [])].slice(0, 33), at: ctx.now, data}`. Every write of a record builds its head with it, whoever writes: P1, version 2, a task or `repairPlan`. `sha(data)` is the first 16 hex digits of the sha-256 of the data's JSON text. |
| `lockOf(settingsData)` | → `{fp: data.lock ? data.lock.salt : '', lock: data.lock \|\| null}` |
| `envelopeOk(data, fp)` | → when `fp === ''`: `data` has no `enc`. Else: the keys of `data` are a subset of `id, updatedAt, enc, k`, `enc` is set, and `data.k` is absent or equal to `fp`. |
| `secretsPlain(d)` | → true when `d` holds any of: a key in `d.keys`, `d.localKey`, an item in `d.connectors`, an item in `d.memory.items`, an item in `d.asides` |
| `applyPut(idx, id, base, data, ctx)` | → `{rev}` \| `{conflict: {id, rev, gone}}` \| `{refused: why}`. `cur = idx.chats[id] ?? idx.deleted[id] ?? 0`. `envelopeOk` fails → `refused: 'lock'`. Size over `maxChat` → `refused: 'too-big'`. `base !== cur` → conflict (with `gone: true` when `cur` is a tombstone). Data byte-equal to the stored data → `{rev: cur}`, nothing written. Else: write with `nextRev`, `hist = [[cur, prev.wid], …prev.hist].slice(0, 32)`, `delete idx.deleted[id]`. |
| `applyDelete(idx, id, base, ctx)` | → `{rev}` \| `{conflict}`. Live and `idx.chats[id] === base`: move the file to `trash/<id>@<base>.json`, then `idx.deleted[id] = nextRev`. Live with another revision → conflict. Not live → `{rev: idx.deleted[id] ?? 0}` (already gone: done). |
| `applyDoc(cur, base, data, ctx)` | for settings and projects → `{rev}` \| `{conflict: {rev}}` \| `{refused: why}`, by the same base rule. With a lock: settings must not be `secretsPlain`, and projects must be `{enc, k}`. |
| `digestOf(pairs)` | → cyrb53 over the lines `id + ':' + rev`, sorted by id, joined with `\n`, in base 36. The page has the same function; a test pins both to the same outputs. |
| `pageOf(entries, max)` | entries sorted by rising rev, each with its byte size → `{take, more, cursor}`. It takes entries while the total stays ≤ `max`, always at least one. `cursor` is the rev of the last entry taken when `more`, else `null` (the caller uses `idx.rev`). |
| `repairPlan(idx, files, trash, now)` | → `{idx, moves, renumbers, log}`, by the table below |
| `renumbered(head, rev)` | → the head of a record that keeps its data and takes revision `rev`: everything the head held stays (who wrote it, when, its lock, its shas), and `hist` starts with `[head.rev, head.wid]`, as `headOf`'s does. The repair writes it for every `renumbers` entry. |

`repairPlan` runs once per account and process, inside the first `change` of that account. It is the repair B and
A asked for: it never writes a tombstone for a file that is missing.

| what it finds | what it does |
|---|---|
| a chat file whose id the index does not list | listed at `nextRev` (below) |
| a file with `file.rev > idx.deleted[id]` | listed at `nextRev`, delete the tombstone (an interrupted put after a delete) |
| a file with `file.rev <= idx.deleted[id]` | move the file to the trash (an interrupted delete) |
| `chats[id] !== file.rev` | listed at `nextRev` (an interrupted index write) |
| a file that cannot be read | left alone: neither listed, moved nor unlisted; log `unreadable <id>` |
| `chats[id]` with no file, and `trash/<id>@<chats[id]>.json` exists | finish the delete: `deleted[id] = nextRev`, remove `chats[id]` |
| `chats[id]` with no file and nothing in the trash | remove `chats[id]`, no tombstone, log `lost <id>`. Devices that hold the chat upload it again at their start check (5.4). |
| always | `idx.rev = max(idx.rev, every rev in chats, deleted, settings and projects, now)`: the revision floor |

Listed at `nextRev`: a chat the repair lists (again) takes the next revision above the floor, not its file's. A device
that synced after the file was written holds a cursor above the file's revision and would never get the chat at that
revision. The record takes the same revision: `renumbers: [{id, from: file.rev, rev}]`, each written with
`renumbered`, so the index and the record agree and the next start finds nothing to do. The data does not change.
The floor is set first, so every revision the repair hands out comes after all the revisions it found.

After a disk error (ENOSPC, EROFS, EIO) the repair is not rerun at every request: it is retried at most once a minute.
The repair reads only the head of each chat file, never the whole file. Temporary files `<name>.<pid>.<ms>.tmp` that
a killed server left behind are removed. Only one API process may serve a data folder (README).

### 3.3 Release 1: today's routes, made safe (step 1)

The routes and the answer shapes stay. Labelled requests (P1) get the rules below. Unlabelled requests (P0) first
pass the lock guard below; then 3.5 serves them: their uploads become proposals, and their pulls get nothing new.

**`GET /api/me`** → `{email, sync: 1|2, maxChat, maxBody, lock: fp, trash: {plain: n}}`.
- `sync` is 2 when the account is in `SYNC_V2` (3.7), from step 3 on.
- `trash.plain` counts the plain trash entries (6.4, turning the lock on).

**`GET /api/sync`**
- P0: 3.5 ("nothing new").
- P1: `?since=&pv=1&tab=[&ids=a,b][&list=1][&legacy=1]` →
  `{now, more, boot, legacy: n, oldSeen, chats: [{id, rev, k, hist, data} | {id, rev, same: 1}], deleted: [[id, rev]], settings?: {rev, k, hist, data} | {rev, same: 1}, projects?: same shape, lock: fp, list?: {chats: [[id, rev]], deleted: [[id, rev]], settings: rev, projects: rev}, maxChat}`.
  - Entries come in rising rev (chats, tombstones, settings, projects together), paged by `pageOf(…, 16 MB)`.
  - `now` is the cursor of the page: a revision (`idx.rev` when nothing more comes), never a clock reading. A write in the same millisecond as a pull gets a higher revision and comes in the next pull (index-race).
  - The answer is built from the files' text: `data` is copied out of each file without parsing it.
  - A record whose head has `by === 'p1:' + tab` comes as `same` without data: no echo of the tab's own upload.
  - `ids=` returns those records whatever `since` is, always with data. The reserved names `settings` and `projects` return those two.
  - `list=1` adds the list of every live and deleted id with its rev (no content).
  - `legacy=1` adds `legacy: {items: [{pid, kind, id, by, at, k, data}], left: n}`: the waiting proposals, oldest first, paged like the rest (5.12).
  - `legacy` (a number) counts the waiting proposals; `oldSeen` is when an unlabelled request last came.
  - `hist` is the record's `[rev, wid]` pairs, so P1 can tell whether the server's copy grew from its own (`descends`, 5.4).
  - `boot` is the time the API process started. It changes after every restart, and so after a restore from a backup, which the README says to do with the server stopped. P1 and version 2 run their start check when it changes (5.4, 5.12).

**`PUT /api/settings`**
- P0: `{data}`.
  - `lockGuardP0(curFp, nextFp, secretsPlain(data))` → 401 when `nextFp !== curFp`, or when a lock is set and `secretsPlain`.
  - Otherwise 3.5: a proposal of kind `settings`.
- P1: `{pv: 1, tab, base, data, lock?: 'on'|'off'|'change', force?: true}`. The checks, in this order:
  1. `lockGuardP1` (table below) → 409 `{error: 'lock', lock: curFp}`, 409 `{error: 'old-pages', oldSeen}` or 409 `{error: 'proposals', n}`;
  2. `base !== cur.rev` → 409 `{error: 'conflict', rev}`;
  3. a lock set after the write and `secretsPlain` → 409 `{error: 'lock', lock: curFp}`;
  4. write → `{rev}`.

  After an accepted lock change:
  - `idx.p0 = 'closed'`.
  - On `on`, the plain trash entries of the account are removed. The page warned about them first (6.4).

| current fp | next fp | `lock` word | `lockGuardP1` |
|---|---|---|---|
| F | F | none | ok, no lock change |
| `''` | F | `on` | lock change |
| F | `''` | `off` | lock change |
| F | F2 ≠ F | `change` | lock change |
| any other pair or word | | | 409 `lock` |
| a lock change, an unlabelled request in the last 10 minutes (`now - oldSeen < 10 min`), no `force` | | | 409 `old-pages` |
| a lock change, while proposals with content wait | | | 409 `proposals`: the page merges them first (5.12). Nothing plain stays on the server after turning on, and nothing is left sealed under a lock that goes away. |

**`PUT /api/projects`**
- P0: `{data}`. With a lock, `data` must be `{enc}`, with `k` absent or equal to the lock's fp (else 401). Then 3.5: a proposal of kind `projects`.
- P1: `{pv: 1, tab, base, data}` → base check as for settings → `{rev}` or 409 `conflict`.

**`POST /api/batch`**
- P0: `{put: [data], del: [id]}`.
  - Puts:
    - When a put is not `envelopeOk(data, curFp)` (plain under a lock, or sealed under another lock), the whole request gets 401. This is a device that has not seen the lock change (finding 3); 401 makes it say "reload".
    - A put over `maxChat` is skipped and logged.
    - Otherwise 3.5: each put becomes a proposal of kind `chat`.
  - Deletes are **not applied**. Each one becomes a proposal of kind `del` (3.5).
  - Everything is answered as done (3.5), so the page does not send it again.
- P1: `{pv: 1, tab, put: [data], base: {id: rev}, del: [id], done: [pid]}`.
  - Every put goes through `applyPut(idx, id, base[id] ?? 0, …)`.
  - Every delete goes through `applyDelete(idx, id, base[id], …)`.
  - `done` names proposals whose merge an earlier batch carried and the server accepted (5.12). They are removed.
  - Answer: `{revs: {id: rev}, conflicts: [{id, rev, gone}], refused: [{id, why}], now}`.

**Limits.**
- `MAX_BODY` drops from 100 MB to 40 MB. `createBodyReader(max)` already counts bytes as they arrive and keeps nothing past the limit; it answers 413 once the body has ended, so the caller gets the answer and not a lost connection. Memory therefore never holds more than `MAX_BODY` per request.
- `maxChat` is 32 MB.
- The container memory limit belongs to the INSTALL package (`--memory 512m`).
- Together these close big-chat-upload-oom. P1 holds a chat over `maxChat` itself, with a status line (5.8).

### 3.4 Version 2 routes (step 3)

All routes take and give JSON. A request outside an account in `SYNC_V2` gets 404, so a page never uses version 2
by accident. The first version 2 request of an account sets `idx.v2 = true` (3.5).

**`GET /api/v2/pull?since=<cursor>&limit=<n>&dev=<device id>`** →
```
{ cursor, more, reset,
  changes: [[id, rev, gone, k, wid]],        // rising rev; gone 0|1; no content
  settings: {rev, k, wid}, projects: {rev, k, wid},
  lock: {fp, rev},
  count, digest,                              // last page only: live chats and digestOf(live [id, rev])
  boot,                                       // when the API process started (3.3)
  legacy: n, oldSeen: ms|0, trash: {plain: n}, maxChat, maxBody }
```
- `limit` defaults to 5000 changes per page.
- `reset: true` when `since > idx.rev`: the server went back, for example a restore from a backup. The answer then lists everything, as for `since = 0`.

**`POST /api/v2/fetch`** `{ids: [id], settings: bool, projects: bool, max: bytes}` →
`{chats: [{id, rev, k, wid, hist, data}], gone: [[id, rev]], left: [id], settings?: {rev, k, wid, hist, data}, projects?: …}`.
- Built from the file texts. It stops before `max`, which defaults to 16 MB, and always includes one record.
- `left` lists the ids that did not fit.

**`POST /api/v2/push`** `{dev, lock: fp, chats: [{id, base, wid, k, data}], del: [{id, base, wid}], settings?: {base, wid, k, data}, projects?: {base, wid, k, data}}`
- When `lock` differs from the account's fp → 409 `{error: 'lock', lock: {fp, rev}}`. Nothing is applied.
- Otherwise: each chat goes through `applyPut`, each delete through `applyDelete`, settings and projects through `applyDoc`. Each written head gets `by: 'd:' + dev` and the `wid`. All of this happens in one `change`.
- Answer 200: `{revs: {id: rev}, conflicts: [{id, rev, gone}], refused: [{id, why}], settings?: {rev} | {conflict: {rev}} | {refused: why}, projects?: …, cursor}`.
- A body over `maxBody` → 413.

**`PUT /api/v2/lock`** `{dev, was: fp, lock: {salt, check} | null, settings: {base, wid, k, data}, force?: true}` →
- 200 `{rev, lock: {fp, rev}}`;
- 409 `{error: 'lock', lock}` when `was` is not the current fp;
- 409 `{error: 'old-pages', oldSeen}` when an unlabelled request came in the last 10 minutes and `force` is not set;
- 409 `{error: 'conflict', rev}` when the settings base is old;
- 409 `{error: 'proposals', n}` when proposals with content wait. The device merges them first (5.4), for the same reason as in P1 (3.3).
- 400 when `settings.data` does not fit the new lock: under a lock, the secrets must be sealed with `k` equal to the new fp.

On 200, in one `change`:
- the settings are written, with the lock inside them;
- `idx.p0 = 'closed'`;
- on turning on, the plain trash entries are removed.

**`GET /api/v2/list`** → `{chats: [[id, rev, k, wid]], deleted: [[id, rev]], settings: {rev}, projects: {rev}, cursor, count, digest}`.
Used by the start check (5.4).

**Trash** (used from step 6; there from step 3):
- `GET /api/v2/trash` → `{items: [{tid, id, rev, by, at, size, k}]}`;
- `POST /api/v2/trash/fetch` `{tids, max}` → `{items: [{tid, id, rev, k, data}], left}`;
- `POST /api/v2/trash/drop` `{tids}` → `{ok: true}`.

A restore is a fetch followed by a normal push: as a new chat, or onto the same id with `base` = its tombstone revision. The server never merges.

**Proposals:**
- `GET /api/v2/legacy` → `{items: [{pid, kind, id, by, at, k, size}]}`;
- `POST /api/v2/legacy/fetch` `{pids, max}` → `{items: [… with data], left}`;
- `POST /api/v2/legacy/done` `{pids}` → `{ok: true}`.

**Clean-up.** Trash entries are removed after `TRASH_DAYS` (60 by default). When an account's trash passes `TRASH_MAX_MB`, the oldest are removed first. `trashDue(entries, now, days, maxBytes) → [tid]` decides which.

### 3.5 Old pages: proposals (from step 1)

From step 1 on, an unlabelled request (P0) never changes a record, and it is sent no record. Today's page sends no
base, so anything it writes could replace someone else's newer work; and its pull takes a server copy over its own
unsent change when the server's `updatedAt` is newer. So the server keeps what it uploads aside, as a proposal, and a
newer page merges it: P1 from step 2, version 2 from step 4. `oldRoute(idx, label) → how to serve`:

| `idx.p0` | P0 (unlabelled) | P1 (labelled) |
|---|---|---|
| `open` | After the lock guard of 3.3: `GET /api/sync` → 200 "nothing new", `{now: since, chats: [], deleted: []}`, without settings or projects. So the old page never takes a copy over its own work, and never sees a lock change (its wipe branch cannot run). `POST /api/batch`, `PUT /api/settings` and `PUT /api/projects`: every put and every delete becomes a proposal, answered as done: `/batch` → `{revs: {}, now: idx.rev}` (today's page reads nothing from it); settings and projects → `{rev: cur.rev}`. | `idx.v2` ? 409 `{error: 'sync2'}` (P1 stops and asks for a reload, 5.12) : the rules of 3.3 |
| `closed` | 401 to every request | as above |

- `idx.p0` only moves from `open` to `closed`: at any accepted lock change (3.3, 3.4), or for every account with `SYNC_OLD=closed`.
- `idx.v2` only moves from false to true, at the account's first version 2 request.
- Every unlabelled request sets `oldSeen = now`. It is kept in memory and written with the next index write. Newer pages show it (7.3).

**Proposals** (`legacy/<pid>.json`, `{pid, kind: 'chat'|'del'|'settings'|'projects', id, by, at, k, sha, size, data}`).
`addProposal(idx, heads, list, item) → 'added' | 'known' | 'full'`:

| condition | result |
|---|---|
| a proposal with the same `kind`, `id` and `sha` exists | `known`: nothing written |
| kind `chat`, `settings` or `projects`, and `sha` is in the record's `shas` | `known`: the old page sent back a version the record already had, so it holds nothing new |
| the account's proposals would pass `PROPOSALS_MAX_MB` (256 by default) | `full`: the request gets 507; the old page shows "Offline" and keeps its work |
| otherwise | `added` |

- `sha` is `sha(data)` (3.2); for `del` it is the id.
- A proposal is never replaced by a later one from the same page. An old page whose store lost its newest copy can send an older one afterwards, so the later upload is not always the fuller one.
- Every answer is "done", so the old page does not send the same thing again.
- A newer page merges the proposals of one record oldest first, each into the result of the one before, without a base (5.4 `planLegacy`, 5.12 `p1Legacy`). The server's copy keeps its values, and the proposal's differing ones become versions and asides. A `del` proposal is never applied by itself: the page asks the person (5.6).
- After the push that carries a merge is accepted, the page marks those proposals done (`done` in the P1 batch, `legacy/done` in version 2), and the server removes them.

### 3.6 Scheduled tasks

`runTask` writes its result through `change`, as one step:
1. read the chat file;
2. when the account has a lock, write nothing: the task pauses, as today;
3. otherwise, append the task's messages, each with `task` and `at` as today;
4. write with `nextRev` and `by: 'task:' + id`, adding `[old rev, old wid]` to `hist`.

The model's answer arrives before the step starts. Nothing is read before the await and written after it, which
closes the task half of index-race. A device that uploads the same chat afterwards:
- P1 or version 2: the device's base is old, so its upload gets a conflict and the merge appends the task messages (5.2).
- An old page: its upload becomes a proposal; the page that merges it keeps both the task's messages and the old page's (5.2).

### 3.7 Configuration

| variable | default | meaning |
|---|---|---|
| `SYNC_V2` | empty | addresses (comma-separated) or `all`: the accounts that get `sync: 2` and the version 2 routes |
| `SYNC_OLD` | `auto` | `auto`: states as in 3.5. `closed`: every unlabelled request gets 401, every labelled one 409 `sync2`. |
| `MAX_BODY_MB`, `MAX_CHAT_MB`, `PAGE_MB` | 40, 32, 16 | request limit, one chat, one answer page |
| `TRASH_DAYS`, `TRASH_MAX_MB` | 60, 1024 | how long and how much the trash keeps per account |
| `PROPOSALS_MAX_MB` | 256 | proposals per account |

---

## 4. The state a device keeps

### 4.1 Release 1 (P1): today's keys, more notes

P1 keeps today's localStorage keys:
- `sleutel.account`;
- `sleutel.u.<acct>.settings.v1`, `chats.v1`, `projects.v1`, `vault.v1`;
- the notes `sleutel.u.<acct>.sync.v1`.

Two ids are added:
- `tab`: a random id made at each page load and kept in memory only. A reload or a duplicated tab gets a new one, so two tabs never share it. (A duplicated tab copies `sessionStorage`; with a shared id, one tab would take the other's uploads for its own, mark them `same`, and later upload its older copy on their revision.) A reloaded tab gets its own last uploads back once, and `p1Incoming` row 4 sees that they are the same;
- `localStorage['sleutel.dev']`: a random device id, created now for use by version 2.

The notes `sync.v1`:

| field | today | P1 | meaning |
|---|---|---|---|
| `since` | yes | yes | the cursor (now `idx.rev` of the account, H7) |
| `sig` | yes | yes | `{id: legacyHash(lockTag + JSON(chat))}` of what was last synced, as today |
| `set`, `proj` | yes | yes | signatures of settings and projects, as today |
| `pv` | no | `1` | written by P1. A missing `pv` tells P1 the notes come from today's page (`p1Start`, 5.12). |
| `rev` | no | `{id: rev}` | the server revision of each chat as last seen. It is the base of the next upload. |
| `setRev`, `projRev` | no | numbers | the same for settings and projects |
| `del` | no | `{id: rev}` | chats the person deleted, with the revision they had. This is the only source of deletes (H1). |
| `stale` | no | `{at}` or absent | set when a write of the chat list or the vault failed (H2) |
| `legacyDone` | no | `[pid]` | proposals whose merge the server accepted; sent in `done` with the next batch (5.12) |
| `held` | no | `{id: why}` | chats that are not sent (`too-big`, `slim`), for the status line |
| `lockWait` | no | fp or absent | the account's lock that this device has not adopted yet (ASK states, 6.6) |
| `boot` | no | number | the server's `boot` at the last check. When an answer carries another one, `p1Start` runs again (5.12). |
| `lockSeen` | no | fp or absent | the last lock this device saw the account hold while it held the same one. It tells "turned off elsewhere" apart from "my lock never reached the server" (7.1). |

What is sealed: as today.
- With a lock, chats, projects, keys, local key, connectors, memory and the settings' asides live in `vault.v1`, sealed.
- `settings.v1` keeps only the readable part, with the secrets and the asides emptied. P1 adds `asides` to what `saveSettingsLocal` empties under a lock.
- The notes hold ids, revisions and today's signatures, nothing else.

### 4.2 Version 2: the store (step 4)

One IndexedDB database per browser profile, `sleutel-v2`. Every key starts with the account (`acct`, the address;
`''` without an account), so a first sign-in moves records instead of copying a database (5.9).

| object store | key | value | sealed with a lock |
|---|---|---|---|
| `records` | `[acct, id]` | `{acct, id, rev, k, bk, seq, dirty, size, at, sent: [{wid, seq}], held, room, tabNewer, box}` | `box` |
| `docs` | `[acct, 'settings' \| 'projects']` | `{acct, name, rev, k, seq, dirty, sent, pub, box}` | `box` |
| `tombs` | `[acct, id]` | `{acct, id, base, wid, at}` | no (ids and revisions only) |
| `notes` | `acct` | `{acct, dev, cursor, wid, fetch: {id: {why, rev}}, lock: {state, fp, seen, oldKeys}, check: {at, count, digest, boot}, imported: {at, v1hash: {name: hash}}, legacySeen}` | `lock.oldKeys` |
| `backup` | `[acct, at]` | `{acct, at, keys: {name: string}}`: the raw values of the v1 keys at import time, kept for 30 days | yes, once a lock is on (`sealStore` seals it too) |

The parts of a record:
- **The marks** (`rev`, `k`, `bk`, `seq`, `dirty`, `size`, `at`, `sent`, `held`, `room`, `tabNewer`) are always readable.
  - `k` is the lock fingerprint of the server's copy; `bk` is the one this box is sealed under (6.1).
  - `seq` rises with every change of the record on this device.
  - `at` is when it was last opened, for eviction.
  - `sent` holds the last four uploads, used to adopt one (5.5).
- **The box** is `{chat, base}`:
  - `chat` is the chat as the app uses it.
  - `base` is `baseOf(server copy at rev)` (5.1) while the record is dirty, else `null` (then the base is the chat itself).
  - With a lock the box is `{enc}`: `seal({chat, base}, key)`. Field signatures can give away short values, so they are sealed too (H6).
  - `box: null` means the content was evicted: only allowed when the record is clean (Q2).
- **Settings** keep:
  - `pub`: the readable part, which today's `settings.v1` also keeps readable under a lock. It holds theme, look, model, provider, instructions, skills and the lock object, so the page can be painted before unlocking.
  - `box`: `{sec, base, sentValue}`. `sec` is keys, local key, connectors, memory and asides. `base` is the whole settings value at `rev`. `sentValue` maps each wid in `sent` to the value sent with it (5.4, row 5).
- **Projects** keep `box: {value, base, sentValue}`.

### 4.3 The store interface and the queue

`web/app/core/store.js`:

```
openStore({acct, backend}) → store
store.load()            → {marks: {id: marks}, docs: {settings, projects}, tombs: {id: tomb}, notes}   // no content
store.get(id)           → {marks, box}                                // the caller opens the box
store.apply(ops, notes) → {ok: true} | {ok: false, reason: 'quota' | 'stale' | 'error', op}
store.moveAccount(from, to, n) → {moved, left}                         // first sign-in, n records per step
store.backupV1(keys), store.dropBackup(at), store.wipe(acct)
```

One `apply` is one IndexedDB transaction over `records`, `docs`, `tombs` and `notes`: all of it is stored or none of
it (H2). Boxes are sealed before the transaction opens, because WebCrypto is asynchronous and an idle IndexedDB
transaction commits by itself.

The operations (`ops`), after design C's prototype:

| op | effect |
|---|---|
| `edit {id, box, size, expectSeq}` | the person or a reply changed a chat: new box, `dirty = 1`, `seq + 1`. When the record was clean, its old content becomes the base first (inside the box the caller built). Fails with `stale` when the stored `seq` is not `expectSeq` (4.5). |
| `delete {id, expectSeq}` | the person deleted the chat: the record goes, and a tomb `{id, base: rev}` is added when `rev > 0`. This is the only op that makes a tomb (H1). |
| `putChat {rec}` | a chat from the server: the whole record |
| `clean {id, rev, seq}` | an upload was accepted and nothing changed since: `rev`, `dirty = 0`, `base = null` |
| `synced {id, rev, box}` | accepted, but the chat changed again meanwhile: new `rev`; the box keeps the chat and takes what was sent as its base |
| `rebase {id, rev, box}` | the chat stays dirty on top of a newer server revision (merge result, or kept against a delete) |
| `removeChat {id}`, `putTomb`, `removeTomb {id}` | as named |
| `putDoc {name, doc, expectSeq}` | settings or projects |
| `evict {ids}` | `box = null` for clean records |

Backends:
- `idbBackend`: IndexedDB.
- `memBackend({quota, failNext})`: everything in memory. It is the backend of every unit test: `quota` makes it run out of room, `failNext` makes the next `apply` fail. Design C's prototype `store.mjs` is its start.
- `memBackend` with `lsJournal`, when IndexedDB is missing or cannot be opened. The dirty records and the tombs (sealed under a lock) are mirrored into `localStorage['sleutel.u.<acct>.journal.v2']`, so unsent work survives a reload. Clean records are fetched again at each start. The status line says so (5.11, row 4).

**The queue: memory leads, the store follows.** `app.chats` stays the truth for the screen. Today's call sites keep
calling `saveChats()`. `saveChats()` calls `changedChats(app.chats, stored)`, which returns the chats whose `sigOf`
differs from the signature of their stored version (a map in memory). It enqueues one `edit` per changed chat. One
writer applies the queue in order. While ops wait, `queue.pending > 0`: the status line, the warning before closing
the tab and Lock now look at it. A call site that knows its chat may pass the id, so only that chat is hashed.

### 4.4 Storage full

`planRoom(need, marks, now) → ids` returns the clean records with a body, least recently opened first, whose sizes
add up to at least `need`. It never picks the open chat or a busy one. On a `quota` failure the engine applies
`evict` with those ids and tries the same ops once more. Then:

| rule | what happens |
|---|---|
| Q1 | Stored content is never replaced by less. An `apply` that fails leaves the stored box as it was (one transaction). No rule writes a record without content over one with content. That was design C's stub rule, and it is gone. |
| Q2 | Only clean bodies are evicted. Their marks stay. An evicted chat is fetched by id when it is opened (5.4). |
| Q3 | A dirty record whose new box still does not fit keeps its last stored box and base and gets `tabNewer: true`. The newer version lives in memory; it is uploaded from memory, and the tab warns before closing. When the upload is accepted, the record becomes clean with `box: null`. The server holds it now, so nothing is lost when the tab closes. |
| Q4 | Pulled content that does not fit stays on the fetch list with reason `room`. It is not applied, and its marks do not move. Opening it shows the server's copy without storing it. |
| Q5 | When even marks do not fit, `apply` fails with `quota`. The engine stops storing, keeps everything in memory, still uploads, and the status line says what to do. |

Today's `writeChatsLocal`, with its slim copies and its silent failures, is not used by version 2. P1 keeps it with
the `stale` mark (5.12).

### 4.5 Two tabs

- **One sync leader per account.** It is chosen with `navigator.locks.request('sleutel-sync:' + acct, …)`. Without Web Locks, a lease in `notes.leader = {tab, until}` is renewed every 10 seconds by compare-and-set. Only the leader pulls and pushes. Every tab writes its own edits.
- **Compare-and-set per record.** An `edit` names the `seq` the tab loaded. When another tab wrote in between, the op fails with `stale`. The tab then merges and retries: `mergeChat(baseOf(its loaded copy), its memory, the stored chat)`. Two tabs that change the same chat therefore end like two devices: versions and asides, nothing lost.
- **Settings and projects** follow the same rule: `putDoc` names the `seq`, and on `stale` the tab runs `merge3(the value it loaded, its value, the stored value)`. It always merges against the value it loaded, never against a base another tab moved on (the judges' hole on B).
- **Telling other tabs.** After each `apply` the writer posts `{ids, docs}` on `BroadcastChannel('sleutel:' + acct)`. The other tabs reload those records. A busy tab merges when it is idle again.
- **A tab with the old page in the same browser** (P0 or P1 code) still writes the v1 keys. At start, and on every `storage` event for those keys, the new page compares `hashOf(value)` with `notes.imported.v1hash[name]`. When one differs, it runs the import again for that key (7.2). The import merges without a base and never deletes, so the old tab's work is folded in.
- **Two tabs without an account** use the same store with `acct = ''`, and the same rules apply.

---

## 5. The rules

All functions in this section are pure. They take values and return values: no store, no network, no clock (time
is passed in as `now`) and no DOM. The engine (`core/sync.js` in version 2, `core/sync-v1.js` for P1) calls them and
carries out what they return.

| module | functions |
|---|---|
| `web/app/core/sync-rules.js` | `canon`, `sigOf`, `legacyHash`, `wire`, `fieldKind`, `baseOf`, `mergeChat`, `fork`, `unslim`, `merge3`, `mergeSet`, `SETTINGS_SCHEMA`, `PROJECTS_SCHEMA`, `formChanges`, `planPull`, `decideIncoming`, `descends`, `planAudit`, `planLegacy`, `planPush`, `afterPush`, `planRoom`, `digestOf`, `changedChats`, `chooseModel`, the P1 functions of 5.12 |
| `web/app/core/sync-status.js` | `statusOf` |
| `web/app/core/lock.js` | `lockStep` (section 6) |
| `web/app/core/sync-import.js` | `classifyImport`, `planImport` (section 7) |
| `api/lib/sync-rules.js` | the server functions of section 3 |

The file `sync-merge.js` from the split that is in progress becomes `sync-rules.js`. Its `localChatWins` and
`deleteApplies` give way to `p1Incoming` (5.12). Its `hash` stays as `legacyHash`.

### 5.1 Signatures and the base

- `canon(v)` gives JSON with the keys of every object sorted and `undefined` left out.
- `sigOf(v)` is cyrb53 over `canon(v)`, in base 36. It is used only to compare: the chance that two different values give the same signature is about 2^-53.
- `legacyHash(s)` is today's FNV-1a hash plus the length, unchanged. Its outputs are pinned by a test on fixed inputs, so the import can recognize today's signatures.
- `wire(chat)` is the chat as it travels: without top-level keys that start with `_` (`_slim` and other local marks), and without `pending` on messages.
- `baseOf(chat)` gives `{sig: sigOf(wire(chat)), f: {key: v}}`. For every key, `v` is the value itself when `fieldKind(key)` is `set` or `map`, and `sigOf(value)` otherwise. `messages` is one signature over the whole list. Together this is enough for every three-way rule below, so no second full copy of a chat is ever stored. The base lives inside the box, so a lock seals it (H6).
- `fieldKind(key)` is the table of chat fields. A unit test lists every key the app writes into a chat (gathered from the code) and fails when one is missing from the table. That way a new field always gets a decision.

| keys | kind | merged by |
|---|---|---|
| `id` | id | never differs |
| `messages` | messages | the message rules of 5.2 |
| `title`, `brief` | text | theirs; mine to the asides |
| `pinned`, `archived`, `projectId`, `envId`, `taskId`, `branchOf` | choice | theirs; mine to the asides |
| `labels`, `maskWords` | set | `mergeSet` |
| `maskMap` | map | `merge3` per key, every value a choice |
| `updatedAt` | max | the larger |
| `createdAt` | min | the smaller |
| `unread`, `titled` | or | true when either is true |
| `asides` | asides | union by aside id |
| keys starting with `_` | local | never sent, never compared |
| any other key | unknown | as text: theirs, mine to the asides |

### 5.2 Chats: `mergeChat(base, mine, theirs) → {kind, chat, asides, notes}`

`base` is a `baseOf` value or `UNKNOWN`. `mine` is the chat on this device; `theirs` is the copy that came from the
server, from a proposal or from another tab. `kind` is `'same' | 'theirs' | 'mine' | 'merged'`. There is no whole-chat
copy: messages become versions and fields become asides. That is one outcome per kind of content, as the size judge
asked.

1. `sigOf(wire(mine)) === sigOf(wire(theirs))` → `same`.
2. When base is known and `sigOf(wire(mine)) === base.sig` → `theirs`. When `sigOf(wire(theirs)) === base.sig` → `mine`.
3. **Messages.** Let `M` and `T` be the two message lists, `B` the base signature of the list (or unknown), and `p = lcp(M, T)`, the length of the common start:

| condition (first that holds) | messages |
|---|---|
| `M` equals `T` | `T` |
| base known and `sigOf(M) === B` | `T` (only they changed it) |
| base known and `sigOf(T) === B` | `M` (only this device changed it) |
| `p === M.length` | `T` (theirs holds everything of mine and more) |
| `p === T.length` | `M` |
| every message in `T.slice(p)` carries `task` | `[...M, ...T.slice(p)]`: a scheduled task's results are added after this device's messages (task-result-lost-while-chat-answers) |
| otherwise | `fork(M, T, p)`, and note `{code: 'forked', at: p}` |

   `fork(M, T, p)` is design C's function, unchanged:
   - Both tails from message `p` on become versions of message `p`, in the shape `chat/versions.js` uses (`m.versions`, `m.vi`).
   - Theirs come first, so the numbers other devices know stay the same.
   - The version shown is the one this device showed.
   - A tail that is the start of another tail is not added twice.

4. **Every other key** in `mine`, `theirs` or the base, except `id`, `messages` and local keys. `same(a, b)` compares values, or a value with a base signature:

| condition (first that holds) | value |
|---|---|
| `same(m, t)` | `t` |
| base known and `same(m, b)` | `t` |
| base known and `same(t, b)` | `m` |
| kind `max`, `min`, `or` | the larger, the smaller, `m \|\| t` |
| kind `set` | `mergeSet(b, m, t)`: items in both are kept; with a base, an item removed on one side goes; without one, the union |
| kind `map` | `merge3(b, m, t, MAP_SCHEMA).value` |
| kind `asides` | union by id |
| kind `text`, `choice`, `unknown` | `t`, and when `m !== undefined` the aside `{id: sigOf([key, m]), at: now, dev, path: key, value: m, why: base known ? 'both-changed' : 'no-base'}` |

5. `chat = {...theirs, ...the values of step 4, messages, asides: union(theirs.asides, mine.asides, the new asides)}`. Then `kind`: `theirs` when the result equals theirs, `mine` when it equals mine, else `merged`.

**Asides are deterministic.** An aside's id is made from its content, so running the same merge again does not add
a second one. **Dismiss** replaces the aside by `{id, dismissed: at}`. The union keeps a dismissed entry over a live
one with the same id, so an old page that keeps sending the same value does not bring the aside back. Asides live in `chat.asides`; there they are sealed with the chat and synced. The chat header shows
"Kept aside: 1" with **Use** (put the value back, which is an ordinary edit) and **Dismiss** (the person's choice to
drop it).

**`unslim(mine, theirs)`** is design C's function. It puts the attachments back into a copy that today's code
stored without them (`_slim`): at the same message position and file name, wherever the message is otherwise the
same. Only P1 and the import use it.

### 5.3 Settings and projects: `merge3(base, mine, theirs, schema, path) → {value, asides}`

`schema(path)` gives a kind; paths look like `keys.openai`, `skills#<id>.instructions` or `spend.days.<d>.<m>.in`.
The first rule that applies:

| # | condition | value |
|---|---|---|
| 1 | kind `device` | mine (it is never sent and never taken) |
| 2 | kind `lock` | theirs (the lock moves only through `lockStep`, H5) |
| 3 | base known, `eq(mine, base)` | theirs |
| 4 | base known, `eq(theirs, base)` | mine |
| 5 | kind `counter` | base known: `max(0, t + (m - b))`, with an absent value counting as 0 on every side. No base: `max(m, t)`. |
| 6 | `eq(mine, theirs)` and no counter below this path | theirs |
| 7 | one side `undefined` | base known: the side that changed stays (a change beats a removal). No base: the defined side. |
| 8 | kind `object` | each key of the union, recursively |
| 9 | kind `list` (items with `id`) | below |
| 10 | kind `set` | `mergeSet(b, m, t)` |
| 11 | kind `value` (a switch or a pick) | theirs. Mine is noted in the sync log (a stated limit, 11.2). |
| 12 | kind `text`, or a string of unknown kind | theirs, and mine to `asides` with its path |

**Lists by id** (rule 9):
- The result keeps theirs' order and adds mine's new items after it. Each item is merged recursively, with its base item.
- Removals are remembered in `_gone[listPath]`: a set of ids, merged as a union and capped at 1000 per list. A device adds an id there when the person removes the item.
- An id in the merged `_gone` is left out of the result, with two exceptions:
  - With a base: when the side that still has the item changed it since the base, the item stays and its id leaves `_gone` (a change beats a removal).
  - Without a base: the item is left out, and its value goes to `asides` with `why: 'removed-elsewhere'`.
- So a merge without a base, such as an old page's proposal or the import, cannot bring back what was removed, and cannot lose an edit either (the hole the upgrade judge found).

**`SETTINGS_SCHEMA`**. Every key of `S` that the code uses today is listed. A unit test reads the keys used in the
code and fails on one that is not listed.

| paths | kind |
|---|---|
| `sideClosed`, `models`, `allModels`, `imageModels`, `prices`, `effortOk`, `_auto` | device |
| `lock` | lock |
| `name`, `system`, `localUrl`, `localKey`, `keys.*`, `skills#*.name`, `skills#*.instructions`, `memory.items#*.*` text fields, `connectors#*.*` text fields, `prompts#*.*` text fields, `council.*` text fields | text |
| `theme`, `look`, `effort`, `provider`, `model`, `imageModel`, `modelPicked`, `maxTokens`, `autoTitle`, `fileHint`, `saveWeb`, `readLinks`, `webSearch`, `saveTokens`, `saveExtreme`, `saveLocal`, `planMode`, `planReview`, `memory.on`, `compare.on`, `skills#*.on`, `voice.*`, `research.*`, `sandbox.*`, `mask.*`, `tierModels.*`, `allowed.*` and every boolean or number not listed elsewhere | value |
| `keys`, `memory`, `compare`, `voice`, `research`, `sandbox`, `council`, `mask`, `tierModels`, `spend`, `saved` | object |
| `skills`, `connectors`, `memory.items`, `prompts`, `council.agents` | list |
| `compare.models` | set |
| `spend.days.*.*.in`, `.out`, `.n`, and `saved.*` | counter |
| `asides` | list (union; an aside is never merged away) |
| `_gone` | object of sets (union) |

`PROJECTS_SCHEMA`:
- the projects form a list;
- `name`, `instructions` and the text fields of a file are text;
- `files` is a list;
- `color`, `icon` and `envId` are values.

**Asides in the settings:**
- `S.asides` (list by id) holds them: `{id, at, dev, path, value, why}`. **Dismiss** works as for chats: `{id, dismissed: at}` stays and wins the union.
- With a lock they belong to the sealed part, next to the keys (4.1, 4.2).
- Settings shows them under "Kept aside", with **Use** and **Dismiss**. An aside of a key shows only the last 4 characters.

**`formChanges(filled, current) → [path]`**:
- `filled` is the value each field of the Settings form had when the form was filled; `current` is the value at "Done".
- The result lists only the paths the person changed.
- `saveSettingsForm` writes only those into `S`. A form filled before a pull therefore cannot write old values back (settings-form-overwrites-synced). Changing a field and changing it back gives no path.

### 5.4 Pull (version 2)

**`planPull(changes, marks, tombs, busy) → {ops, fetch: {id: {why, rev}}, notices}`**, for each `[id, rev, gone, k, wid]`
of a page, with `rec = marks[id]` and `tomb = tombs[id]`. The first row that holds:

| # | condition | result |
|---|---|---|
| 1 | `tomb` and `gone` | `removeTomb` (deleted on both sides) |
| 2 | `tomb`, not `gone`, `rev === tomb.base` | nothing: this device's delete waits to be sent |
| 3 | `tomb`, not `gone`, `rev !== tomb.base` | `removeTomb`, fetch `undeleted`, notice `changed-after-delete`: it was changed elsewhere after the person deleted it here, so it comes back (H4) |
| 4 | `rec` and `wid` is in `rec.sent` | adopt. When that upload's `seq === rec.seq`: `clean(rev)`, no fetch. Else fetch `adopt`. The answer to this device's own upload was lost; this is its own write. |
| 5 | `gone`, no `rec` | nothing |
| 6 | `gone`, `rec`, and `rec.dirty` or `busy(id)` | `rebase(rev)`: the record stays dirty on top of the tombstone, and its upload brings the chat back. Notice `kept-deleted-elsewhere`, with **Remove** (an ordinary delete). |
| 7 | `gone`, `rec` clean | `removeChat` |
| 8 | `rev === rec.rev` | nothing (known; this includes this device's own uploads) |
| 9 | `rec` and `rev < rec.rev` | fetch `behind`: the server is behind this device (a restore) |
| 10 | otherwise | fetch `new` or `changed` |

The ops, the fetch list and the page's cursor go into the store in one `apply`. Because the fetch list holds what
still has to come, the cursor may move past it. Fetching is done by id, in pages of at most 16 MB, newest first and
the open chat before everything else.

**`decideIncoming(rec, inc, ctx) → action`**:
- `inc` is `{id, rev, k, wid, hist, data}`.
- `ctx` is `{busy, canOpen}`. `canOpen` is false when `inc.k` is neither the device's fp nor the fp of a key in `notes.lock.oldKeys`.

| # | condition | action |
|---|---|---|
| 1 | `!canOpen` | `undecodable`: stays on the fetch list (`why: 'key'`); the status line counts it |
| 2 | `busy` | `defer`: stays on the fetch list (`why: 'busy'`) until `onIdle(id)` |
| 3 | no `rec`, or `rec.box === null` and not dirty | `take` |
| 4 | `inc.rev === rec.rev` | `known` |
| 5 | `own = ownWrite(rec.sent, inc)` is found | This device's upload `own.wid` was applied, and its answer was lost. When `own.wid === inc.wid` (the server still holds that upload): `adopt`, with base `baseOf(inc.data)`, rev `inc.rev` and the chat unchanged, dirty when it differs from `inc.data`. When another write came after it: `merge` on top of `inc.rev`. For a chat the merge uses the record's own base, and the prefix rules of 5.2 make that safe. For settings and projects the base becomes what was sent, `box.sentValue[own.wid]`, so a counter is never counted twice, even when another device wrote in between (the judges' hole on B and C). |
| 6 | `!descends(rec.rev, inc)` | `restore`: `mergeChat(UNKNOWN, mine, inc.data)` on top of `inc.rev`. The server lost this device's version: its content is kept (versions and asides) and uploaded again. |
| 7 | `rec.dirty` | `merge`: `mergeChat(rec.box.base, mine, inc.data)` on top of `inc.rev` |
| 8 | otherwise | `take` |

`ownWrite(sent, inc)` gives the newest `{wid}` of `sent` that equals `inc.wid` or appears in `inc.hist`, or nothing.
`descends(r, inc)` is true when any of these holds:
- `r === 0`;
- `inc.rev === r`;
- a pair in `inc.hist` has rev `r`;
- `inc.hist.length === 32` and `r` is below every rev in it. A record that old is taken as grown from it: a stated limit (11.2).
For `take`, `putChat` stores `{rev: inc.rev, k, dirty: 0, box: {chat: inc.data, base: null}}`. For a merge, a
result of kind `theirs` is a take. Any other kind is
`rebase {rev: inc.rev, box: {chat: result.chat, base: baseOf(inc.data)}}`, and the record stays dirty.

**Settings and projects** follow the same rows: the pull carries `{rev, k, wid}`, the device fetches them when the
rev is new, and `merge3` takes the place of `mergeChat`. Their base is a full copy (4.2), which is small.

**The start check (the audit).**
- The last page of every pull carries `count`, `digest` and `boot`. The server keeps the digest of each account in memory and computes it again after a change.
- The device compares them when one of these holds, and only then (between two rounds a dirty record on top of a tombstone makes the pairs differ for a moment, so comparing always would only cost requests):
  - it is the first pull since this tab started;
  - `boot` differs from `notes.check.boot`: the API restarted, as it does after a restore from a backup;
  - the pull says `reset`.
- The device computes `digestOf` over its own pairs:
  - every record with `rev > 0`, as `[id, rec.rev]`;
  - every tomb, as `[id, tomb.base]`;
  - every fetch-list entry, as `[id, its rev]`.
- Equal: done.
- Different: the device calls `GET /api/v2/list` and `planAudit(list, marks, tombs, fetch) → {ops, fetch, notices}`:

| server | device | action |
|---|---|---|
| live `r` | `rec.rev === r`, or a tomb with `base === r` | nothing |
| live `r` | `rec.rev < r`, or no record and no tomb | fetch `missed` |
| live `r` | `rec.rev > r` | fetch `behind` (→ `restore`) |
| live `r` | tomb with `base !== r` | as pull row 3 |
| tombstone `r` | `rec` clean | `removeChat` |
| tombstone `r` | `rec` dirty | `rebase(r)` |
| tombstone `r` | tomb | `removeTomb` |
| absent | `rec.rev > 0` with a box | `rebase(0)`: uploaded as new; notice `restored-to-server` |
| absent | `rec.rev > 0`, evicted | notice `lost-on-server`; the status line names it; nothing can be restored from here |
| absent | tomb | `removeTomb` |

A pull with `reset: true` runs the list without comparing first. `reset` alone would miss a restore: once anyone
writes after it, `nextRev` puts the revision above every cursor again. That is why `boot` is there. A version 2 device
holds marks for all of its records, so this check is cheap. It catches what the judges asked about: a restore from a backup, a lost index entry
(`repairPlan` logs `lost`), and a record a device missed.

**Proposals from old pages: `planLegacy(items, marks, docs, tombs) → {ops, fetch, notices, done}`.** The device runs
it when the pull says `legacy > 0` and it is OFF or UNLOCKED. It fetches the items (`/api/v2/legacy/fetch`) and
takes them per record, oldest first; each one is merged into the result of the one before. The first row that holds:

| kind | condition | what happens |
|---|---|---|
| `chat` | `k` is not the device's fp and not openable with a key in `notes.lock.oldKeys` | left waiting (status row 14) |
| `chat` | a record here whose box is evicted, or the id is on the fetch list | fetch it first (`why: 'legacy'`); the item waits for the next run |
| `chat` | a record here | `mergeChat(UNKNOWN, proposal, its chat)`. The server's values stand; the proposal's other values become versions and asides. The result is dirty when it differs (`rebase` on the record's rev). |
| `chat` | a tomb here, or the server's tombstone | a dirty record on the tombstone's rev, with the notice `kept-deleted-elsewhere` and **Remove** (pull row 6): an old page changed it after it was deleted |
| `chat` | nothing here and nothing on the server | a new dirty record on rev 0 |
| `settings`, `projects` | | `merge3(UNKNOWN, proposal, current, schema)`; dirty when it differs |
| `del` | | never applied. One notice per old page (`by`): "An older version of the page on another device deleted *n* chats: *titles*. **Delete them here too** / **Keep them**." Only **Delete them here too** makes tombs (H1). |

`done` lists the items whose results are stored. After the push that carries them is accepted,
`POST /api/v2/legacy/done` removes them. A `del` item is removed after the person has answered. P1 uses the same
table with its own notes (`p1Legacy`, 5.12).

### 5.5 Push (version 2)

**`planPush(marks, tombs, docs, notes, limits, lockFp, busy) → {batches, del, docs, held, sent, widNext}`**:
- Every dirty record goes through the first row that holds:

| condition | result |
|---|---|
| the chat is streaming | held `busy` (an open editor does not hold it; the record changes only when the editor saves) |
| the record is on the fetch list | held `merge-first` |
| `rec.bk !== lockFp` | held `other-key`: its box is still under another lock and is sealed again first (6.5) |
| the record came from the import and is not classified yet | held `import` |
| `rec.size > limits.maxChat` | held `too-big` |
| otherwise | `{id, base: rec.rev, wid: dev + '.' + (++n), seq: rec.seq}` |

- Records are grouped into batches whose size stays under `limits.maxBody - 64 KB`.
- Every tomb goes into `del` as `{id, base, wid}`. A tomb with `k !== lockFp` is held `convert-first` (6.5): a plain record is sealed before it is deleted.
- Settings and projects go into `docs` when they are dirty, as `{base: doc.rev, wid}`.
- `sent` lists the `{wid, seq}` to add to each record's `sent` (the last four are kept). For settings and projects the value sent goes into `box.sentValue[wid]`. The engine stores all of this and `notes.wid` in one `apply` **before** the request leaves. A lost answer can then be adopted, even after a reload.

**`afterPush(sentBatch, answer, marks, tombs) → {ops, fetch, held, notices}`**:

| answer for a record | ops |
|---|---|
| `revs[id]`, record unchanged since (`rec.seq === sent.seq`) | `clean(rev)` |
| `revs[id]`, record changed since | `synced(rev)`: what was sent becomes the base, and the record stays dirty |
| `revs[id]`, record deleted meanwhile | `putTomb {id, base: rev}` |
| `conflicts[id]` | fetch `conflict` → `decideIncoming` (merge, or adopt when it was this device's own write) |
| `refused[id] = 'too-big'` | held `too-big` |
| `refused[id] = 'lock'` | held `other-key` and `lockStep(event 'server')` |
| `revs[id]` for a delete | `removeTomb` |
| `conflicts[id]` for a delete | `removeTomb`, fetch `undeleted`, notice `changed-after-delete` |
| settings or projects `{rev}` | `clean` or `synced` |
| settings or projects `{conflict}` | fetch the doc, `merge3(doc.base, mine, theirs)`, push again |
| 409 `lock` for the whole request | nothing applied: `lockStep(event 'server', lock)` |
| no answer (the network failed) | nothing. `sent` remembers the wids. The next pull adopts the write (pull row 4), or the record goes again with a new wid on the same base. When the first try had in fact been applied, the second gets a conflict, and the fetch adopts it (`decideIncoming` row 5). A counter is therefore never counted twice: the judges' hole. |

### 5.6 Deletes

- **Made only by the person (H1):**
  - delete chat;
  - "Delete all chats", after its confirmation;
  - **Remove** on a kept chat (pull row 6);
  - **Delete them here too** on an old page's deletes (5.4).
  
  Each is one `delete` op: the record goes, and a tomb `{id, base: rec.rev, k: rec.k}` is added when `rec.rev > 0`.
- **Sent** in the next push as `{id, base}`. The server moves the chat to the trash and writes a tombstone that is kept for good (`applyDelete`).
- **Received** through pull rows 1 and 5 to 7, or the start check.
- **A delete against a change** made elsewhere keeps the change: pull row 3, or a delete conflict. The person sees a notice and can delete again.
- **With a lock, the server never puts a plain chat in the trash.** `applyDelete` refuses (`'lock'`) a delete of a record whose `k` is not the lock's fp. The device seals such a record first (6.5), then deletes it, so the trash holds the sealed version (H6).
- **P1** uses `meta.del` the same way (5.12).

### 5.7 Busy: a reply that streams, an editor that is open

- `busy(id)` is true while:
  - a reply or a compared answer streams into the chat;
  - an editor is open on it: the message edit box, the plan editor or the agent editor (each does `app.busy.add(id)` while open);
  - its title is being made.
- **Effects:**
  - pull row 6 keeps a busy chat that was deleted elsewhere;
  - `decideIncoming` row 2 defers what arrives for a busy chat (it stays on the fetch list, and the cursor may move on);
  - `planPush` holds a streaming chat.
- **When it ends**, `onIdle(id)` merges what waits for that chat, then pushes. A scheduled task's result that arrived during a reply is joined by the task row of 5.2.
- **Code that waits for an answer looks the chat up by id** when the answer arrives (`chatById(id)`), and never keeps the object across an `await`: `startCompare`, `nameChat`, the plan and agent editors, tool results. A merge may replace the object, so the old one must not be written to (editor-edits-lost-after-sync, own-sync-echo-replaces-chat).
- **Settings that arrive** are merged into `S` path by path, never by `Object.assign` of the whole value. A form that is open keeps its `filled` snapshot for `formChanges`.

### 5.8 A chat that is too big, and the first sync

- **Too big.** `limits.maxChat` (32 MB) and `limits.maxBody` (40 MB) come from `/api/me`. A record over `maxChat` is held `too-big`. The status line names it, and the chat stays on this device until the person makes it smaller. Storing attachments apart is a later phase.
- **First sync** (cursor 0):
  - The pull pages carry marks only (5000 per page).
  - Fetches go in pages of at most 16 MB, and every page is applied in its own store step. Memory never holds more than one page.
  - On the server both answers are built from the file texts (3.3), which closes first-sync-oom.
- **P1** pages the old route the same way (3.3, 5.12).

### 5.9 Sign-out, another account, first sign-in

**Sign-out: `signOutPlan({unsent, reason}) → 'go' | {ask: {count, reason}}`.**
- The engine first runs a round (pull and push) and waits for it, at most 20 seconds.
- `unsent` counts:
  - dirty records and docs;
  - tombs;
  - records with `tabNewer`;
  - `queue.pending`.
- With `unsent` at 0, the answer is `go`: forget this device (`store.wipe(acct)`, the v1 keys, the backup), then log out.
- Otherwise the page asks: "*N* changes are not on the server yet (*reason*)." The choices:
  - **Stay signed in**;
  - **Download them first**: today's backup file, then the question comes again;
  - **Sign out and remove them**.

  Only the last one removes them (local-copy-dropped-unsynced).

**Another account in this browser: `switchPlan({prevUnsent}) → 'drop-prev' | 'keep-prev'`.** It runs when `/api/me` gives another address than `sleutel.account`:
- **Nothing unsent:** the previous account's data is removed, as today, for privacy.
- **Something unsent:** the store keeps it untouched under its own `acct`. The new account's page says: "This browser holds *N* changes of *address* that are not on the server. Sign in as that address to send them, or **Download** / **Remove** them."

**First sign-in** (data without an account in this browser): `store.moveAccount('', acct, 50)`.
- It moves up to 50 records per transaction: put under the new key and delete the old one in the same transaction, so a record is never missing and never doubled.
- `notes['']` gets `moving: acct` first. An interrupted move goes on at the next start.
- The moved records are dirty with rev 0 and are uploaded as new.
- The settings go through `merge3(UNKNOWN, local, account's)`, with texts to the asides.
- A lock is handled by 6.4. Version 2 never reloads the page for this, so there is no loop (first-signin-reload-loop). P1's rule is in 5.12.

### 5.10 The model choice: `chooseModel({stored, lists, locked, loaded, ready}) → {provider, model, auto, save}`

| condition | result |
|---|---|
| `locked` or `!loaded` | the stored choice as it is, `auto: false` |
| `ready(stored.provider)` and the model is in its list | the stored choice |
| `ready(stored.provider)` and the model is not in its list | `{provider: stored.provider, model: first of its list, auto: true}` |
| the provider is not ready | `{provider: first ready one, model: its first, auto: true}` |

- `save` is always false. The stored choice changes only when the person picks one.
- The fallback is marked `S._auto`, which is device-only and never sent.
- `ensureModel` uses this function and never saves.
- `refreshModels` saves the model lists (device-only) but not the choice.
- **Lock now** keeps the model lists.

Together this closes lock-resets-model.

### 5.11 The status line: `statusOf(s) → {level, text, detail}`

Input `s`:
- `{engine, phase, lock, net, quota, tabNewer, room, unsent, held, undecodable, toFetch, converting, busy, proposals, lostOnServer, lastOk, encrypted, maxChatMB}`;
- `unsent = {chats, deletes, docs}` and `held = {tooBig, otherKey, conflict}`;
- `N` below is `unsent.chats + unsent.deletes + unsent.docs`.

The first row that holds gives the line. `detail` lists the chats behind the numbers, so the line can be clicked
(H8, guarantee 6).

| # | condition | level | text |
|---|---|---|---|
| 1 | `phase === 'local'` | info | Only on this device (not signed in). |
| 2 | `net === 'old-server'` | bad | The server is older than this page. Nothing is synced; everything stays on this device. |
| 3 | `net === 'sync2'` | waiting | This account now uses the newer sync. Reload the page to go on; nothing here is lost. |
| 4 | `quota` | bad | Browser storage is full: nothing more can be saved on this device. *N* changes are only in this tab. Download a backup or free space. (Without IndexedDB: "This browser cannot keep chats; they are fetched at each start.") |
| 5 | `tabNewer > 0` | bad | Browser storage is full: *n* chats are only in this tab[ and not on the server yet]. |
| 6 | `lock === 'ASK-ON'` | waiting | Encryption was turned on on another device. Enter the passphrase to go on syncing[; *N* changes wait here]. |
| 7 | `lock === 'ASK-CHANGED'` | waiting | The passphrase was changed on another device. Enter the new passphrase[; *N* changes wait here]. |
| 8 | `lock === 'ASK-OFF'` | waiting | Encryption was turned off on another device. Enter your passphrase once to open what is stored here. |
| 9 | `lock === 'LOCKED'` | waiting | Locked.[ *N* changes wait for your passphrase.] |
| 10 | `net === 'auth'` | waiting | Your session ended.[ *N* changes are only on this device.] Reload to sign in again. |
| 11 | `net === 'offline'` | waiting | Offline.[ *N* changes are only on this device.] |
| 12 | `busy`, `toFetch > 0` or `converting > 0` | busy | Syncing… / Downloading *n* chats… / Encrypting *n* chats… (Decrypting, when the lock was turned off) |
| 13 | `held.tooBig > 0` | bad | *n* chats are too big for the server (over *maxChatMB* MB) and are only on this device. |
| 14 | `held.otherKey + undecodable > 0` | waiting | *n* chats are sealed with an earlier passphrase and wait for the device that changed it. (**Enter the previous passphrase**) |
| 15 | `held.conflict > 0` | waiting | *n* chats could not be merged yet; trying again. |
| 16 | `lostOnServer > 0` | bad | The server lost *n* chats that this device no longer holds in full. |
| 17 | `N > 0` | waiting | *N* changes are not on the server yet. |
| 18 | `room > 0` | ok | Everything is on the server. *n* chats do not fit on this device; they are fetched when opened. |
| 19 | `proposals > 0` | ok | Everything is on the server. Changes from an older version of the page wait for you (*n*). |
| 20 | otherwise | ok | Everything is on the server[, encrypted]. Checked at *HH:MM*. |

### 5.12 Release 1: the page on today's routes (P1, step 2)

P1 is today's engine (`core/sync.js` after the split, renamed `core/sync-v1.js` in step 4) with the rules below. It
uses the pure functions of 5.1 to 5.3 and 5.10 to 5.11 without a base: P1 keeps no base copies. It sends every
request labelled (`pv: 1`, `tab`). In version 2 only the accounts that are not yet switched use it, and step 7
removes it.

**One round.** `round()` = pull every page (while `more`), then the proposals when `legacy > 0` (`p1Legacy`, below), then the fetches by `ids=`, then push. `push()` on its own
always runs a whole round, so P1 never uploads before it has seen the server's newer copies. That replaces today's
`schedule(push)` without a pull.

**`p1Start(meta, local, list) → {meta, fetchIds}`.** It runs before the first round:
- when `meta.pv` is missing (the notes were written by today's page);
- when `meta.stale` is set (H2);
- when an answer carries a `boot` other than `meta.boot` (the API restarted, as after a restore from a backup). The round stops after that pull, runs `p1Start` and starts again.

It asks for the content-free list (`GET /api/sync?pv=1&list=1`). For each local chat the first row that holds
applies.

| for | condition | result |
|---|---|---|
| each local chat | the list's rev (live or deleted) is below `meta.rev[id]`, or the id is in neither list while `meta.rev[id]` is set | the server went back (a restore) or lost it: the chat counts as changed here (`delete meta.sig[id]`), with `meta.rev[id]` = the list's rev, or 0 when it is not there. It goes up in this round; when someone wrote on top of the restored copy meanwhile, the base check gives a conflict and row 6 merges (notice `restored-to-server`). |
| each local chat | `legacyHash(lockTag + JSON(chat)) === meta.sig[id]` (the copy is what was last synced) | `meta.rev[id] = list rev` when that rev is at most `meta.since`; otherwise no base yet (the pull brings the newer copy) |
| each local chat | the signature differs or is missing (changed here, or an old copy kept by a store that stopped saving) | `fetchIds += id`; the copy that comes is merged without a base (`p1Incoming`, `forced`) |
| each live chat in `list` | not here, not in `meta.del`, rev at most `meta.since` (a store that lost it) | `fetchIds += id`: it comes back. Absence never means deleted (H1). |
| settings, projects | the list's rev is below `meta.setRev` (or `meta.projRev`) | the server went back: they count as changed here (`meta.set = ''`, or `meta.proj = ''`) and go up on the list's rev |
| always | | `meta.pv = 1`, `meta.boot = boot`, `meta.stale` removed |

**`p1Incoming(local, rec, ctx) → {action, chat?}`**:
- `rec` is a record of a pull page or an `ids=` answer.
- `ctx` is `{busy, forced, lockTag, sig: meta.sig[id]}`.

| # | condition | action |
|---|---|---|
| 1 | `busy(id)` | `skip`. The page's cursor must not pass `rec.rev` (below). |
| 2 | `rec.same` | `own`: `meta.rev[id] = rec.rev`; nothing else (no echo) |
| 3 | no local copy | `take` |
| 4 | the local copy and `rec.data` give the same `legacyHash` | `same`: `meta.sig`, `meta.rev` set; no redraw (sync-echo-redraw) |
| 5 | not `forced`, not `_slim`, `meta.sig[id]` equals the local signature (not changed here), and `descends(meta.rev[id] ?? 0, rec)` (the server's copy grew from the one this device has, 5.4) | `take` |
| 6 | otherwise (changed here, a `_slim` copy, `forced`, or a server copy that did not grow from this one) | `merge`: `mergeChat(UNKNOWN, local._slim ? unslim(local, rec.data) : local, rec.data).chat`, `meta.rev[id] = rec.rev`. The result stays "changed here" and goes up with base `rec.rev`. A result with new versions or asides shows the toast "Two versions of '*title*' were kept". |

- Replacing a chat (rows 3, 5, 6) puts the new object in `app.chats` at the same place. Code that waits looks chats up by id (5.7).
- `renderAll` runs only when a row 3, 5, 6 or a removal happened (sync-echo-redraw, own-sync-echo-replaces-chat).
- Today's rule "local wins when its `updatedAt` is not older" is gone: no clock decides which content wins.
- Today's rule "a `_slim` copy is always replaced" is gone: a slim copy that was changed is merged (slim-copy-overwrites-edits).

**The cursor after a page: `p1Cursor(page, skipped) → since`.**
- `since = skipped.length ? min(page.now, min(rev of skipped) - 1) : page.now`. A skipped chat therefore comes again in the next pull (task-result-lost-while-chat-answers, editor-edits-lost-after-sync).
- Today's start rule "`since = 0` when any chat is `_slim`" is removed (full-download-every-start). A slim chat gets its attachments by `ids=` when it is opened or changed. The result is shown and stored when it fits.

**`p1Tombstone(local, [id, rev], meta) → action`**:

| condition | action |
|---|---|
| the id is in `meta.del` | `delete meta.del[id]` (deleted on both sides); remove the local copy if any |
| a local copy unchanged here (signature equals `meta.sig[id]`) | remove it |
| a local copy changed here | keep it, `meta.rev[id] = rev`; the push brings it back. Notice `kept-deleted-elsewhere`. |
| no local copy | nothing |

**Settings and projects from a pull** go through `p1Lock` first (6.6). Then:
- not changed here (`setSig() === meta.set`) and `descends(meta.setRev ?? 0, rec)`: applied path by path (5.7), `meta.setRev = rev`;
- otherwise (changed here, or a server copy that did not grow from this one): `merge3(UNKNOWN, local, server, SETTINGS_SCHEMA)`; the result is applied and stays changed, and is pushed with `base = rev`;
- `same`: only `meta.setRev = rev`.

Projects follow the same rule with `PROJECTS_SCHEMA` and `meta.projRev`. Today's rule "when changed here, only add
unknown projects" goes, because `merge3` also keeps changes to known ones.

**Proposals: `p1Legacy(items, local, meta) → {changed, fetchIds, notices, done}`.** When a pull says `legacy > 0`
and the tab is not locked, the round asks for them (`legacy=1`) and runs the table of `planLegacy` (5.4) with P1's
notes:
- "a record here" is a local chat;
- "box evicted" is a `_slim` copy, and "the fetch list" is `fetchIds`;
- "a tomb here" is `meta.del[id]`: the old page changed a chat that the person deleted here, so the change wins, `meta.del[id]` goes, and the notice is `changed-after-delete`;
- a merged chat counts as changed here and goes up on `meta.rev[id] ?? 0`; merged settings and projects are pushed with `meta.setRev` and `meta.projRev`.

`meta.legacyDone` keeps the pids whose merge result the server has accepted (its put or settings answer came back
with a revision). P1 sends them in `done` with the next batch, never in the batch that carries the result. A proposal
therefore leaves the server only when its content is in the record.

**`p1Push(chats, meta, limits, busy) → {put, base, del, held, needIds}`**:

| chat | result |
|---|---|
| private, or streaming | not sent (as today) |
| `_slim` and changed here | `needIds += id`: it is fetched and merged (row 6) in this round, then sent whole |
| `_slim` and not changed | not sent (as today) |
| wire size over `limits.maxChat` | `held[id] = 'too-big'` (status line; a toast once) |
| signature differs from `meta.sig[id]` | `put += wireChat(chat)`, `base[id] = meta.rev[id] ?? 0` |

- Deletes: `del = keys(meta.del)`, with `base[id] = meta.del[id]`.
- Order: settings (`{pv, tab, base: meta.setRev, data}`), projects, then chats in batches of 8 MB with the deletes in the last batch.
- `wireChat` adds `k: salt` to every sealed record.

**`p1AfterPush(meta, sent, answer) → {meta, fetchIds, held}`**:

| answer | effect |
|---|---|
| `revs[id]` of a put | `meta.rev[id] = rev`, `meta.sig[id] = the sent signature` |
| `revs[id]` of a delete | `delete meta.del[id]`, `meta.sig[id]`, `meta.rev[id]` |
| `conflicts` | `fetchIds += id` → merge (row 6) → sent again in the next round. After 3 conflicts on one chat in a minute it is held `conflict` (status row 15) and tried again a minute later. |
| a delete in `conflicts` | `delete meta.del[id]`; the chat is fetched and comes back with the notice `changed-after-delete` |
| `refused: too-big` | held |
| `refused: lock`, or 409 `lock` | `p1Lock` with the lock in the answer |
| settings or projects 409 `conflict` | `GET /api/sync?pv=1&ids=settings,projects`, then `merge3(UNKNOWN, …)`, then push again |
| 409 `sync2` | P1 stops syncing; status row 3. Nothing is removed; the next page load imports it (7.2). |
| 409 `old-pages` | the question of 6.6 |
| 401 | status row 10, as today |

**`p1Delete(meta, ids)`.** Delete chat and "Delete all chats" set `meta.del[id] = meta.rev[id]` for each id with a
revision, in the same notes write that removes the chats from the list. A chat that never reached the server is
only removed. Push sends `meta.del` and never anything inferred (H1, stale-cache-deletes and its relatives).

**`p1WriteLocal(chats) → 'all' | 'slim' | 'none'`** (today's `writeChatsLocal`, as `local.js` already returns it):
- First it tries everything.
- Then the slim copy, which now also drops `m.images[*].data`, attachments inside `m.versions`, text blocks over 256 KB and run outputs (pictures-fill-storage, chat-store-overflow-deletes-on-server, storage-full-deletes-chats).
- On `'none'`, and on a failed vault write:
  - `meta.stale = {at}` is written (a few bytes);
  - the toast "Browser storage is full; your latest changes are only in this tab until they reach the server" shows with sync on too;
  - the tab warns before closing while anything is unsent.

  The next start runs `p1Start`.

**`p1FirstSignIn(email) → {moved, reload}`** (today's `switchAccount` without an account):
- For each name (`settings.v1`, `chats.v1`, `projects.v1`, `vault.v1`), in order:
  1. read `v`;
  2. when the account's key already exists, leave both and stop with the message "This browser already holds data of this address; your local data stays under Settings → Backup";
  3. otherwise `removeItem` the local key **first**, then `setItem` the account key;
  4. if that fails, write `v` back under the local key (it fits: its room was just freed) and stop with "Signing in could not finish: browser storage is full. **Download a backup** / **Try again**".
- `sleutel.account` is written only when every name moved.
- The page reloads only when `sleutel.account` now holds the address. `sessionStorage['sleutel.reloads']` counts automatic reloads, and a second one within 60 seconds does not happen (first-signin-reload-loop).

**Closing the tab.** While anything is unsent (counted as for sign-out, below), P1 asks the browser to warn before
the tab closes (`beforeunload`). Two P1 tabs of one browser still share one copy in localStorage, as today: work
done offline in a tab that is closed before it syncs can be overwritten by the other tab's next write. This is a
stated limit of Release 1 (11.2); version 2 closes it (4.5).

**Sign-out and another account in P1.**
- `signOutPlan` (5.9) uses P1's counts: chats whose signature differs, `meta.del`, settings and projects changed, `meta.stale`.
- Today's `signOut` ignored the result of `push`. P1 runs `round()`, waits, and asks.
- Another account in the browser follows `switchPlan`: with something unsent, the previous account's keys stay.

**The status line in P1** is `statusOf` with P1's counts:
- `unsent` as for sign-out;
- `tabNewer` is 1 while `meta.stale` is set and changes are unsent;
- `held` from `meta.held`.

Today's "Synced at *HH:MM*" after a push with nothing to send is replaced by row 20, and only after a round that
ended without error (H8).

**Asides in P1.** The same small UI as version 2 (5.2, 5.3): a chip in the chat header and "Kept aside" in Settings.
P1 is the first engine that makes asides, so the UI ships in step 2.

---

## 6. Encryption

### 6.1 What is sealed, and where

- The key comes from the passphrase and the lock's salt (PBKDF2, 310,000 rounds, AES-GCM 256), as today.
- It is held in memory only (`app.vaultKey`) and never stored.
- The passphrase is used exactly as typed (passphrase-trimmed-on-set; 6.6 for passphrases set by today's code).
- The lock object stays what it is today, `{salt, check}`, where `check = seal({ok: true}, key)`. Its fingerprint is its salt.

| place | with a lock | without |
|---|---|---|
| server, chat | `{id, updatedAt, enc, k}` | the chat |
| server, projects | `{enc, k}` | the list |
| server, settings | the readable part (theme, model, instructions, skills, …) plus `lock`, `k`, and `vault: seal({keys, localKey, connectors, memory, asides}, key)` | everything readable |
| server, trash and proposals | as they were stored or sent; plain entries are removed when the lock goes on (6.4) | readable |
| P1 device | `vault.v1` sealed; `settings.v1` without secrets and asides; notes with ids, revisions and today's signatures | today's keys |
| version 2 device | every `box` sealed (content and base signatures), `notes.lock.oldKeys` sealed, `backup` sealed; marks, tombs, cursor and `pub` readable | boxes readable |

Each record remembers two fingerprints:
- `rec.k`: the lock its server copy is sealed under, as the server reported it;
- `rec.bk`: the lock its box here is sealed under.

`notes.lock.fp` is the device's lock.

### 6.2 States

| state | what it means | the device's store | sync |
|---|---|---|---|
| OFF | no lock, here or on the account | readable | on |
| UNLOCKED(F) | lock F, key in memory | sealed with F, readable through the key | on |
| LOCKED(F) | lock F, no key (after a start or Lock now) | sealed, **read-only** | paused |
| ASK-ON(F) | the account has lock F, this device has none: encryption was turned on elsewhere | readable, untouched | paused |
| ASK-CHANGED(F, F2, haveOld) | the account moved from F to F2; `haveOld` tells whether the key of F is in memory | sealed with F, untouched | paused |
| ASK-OFF(F) | the account has no lock any more, this device is LOCKED(F) | sealed, untouched | paused |

In every ASK state and in LOCKED, nothing in the browser is changed or removed. The person can only choose to do
so (rows 14 and 16 below). That closes the lock half of local-copy-dropped-unsynced.

### 6.3 `lockStep(state, event) → {state, effects}`

The function is pure. The engine derives keys and tries the `check` values first, then passes the outcome in the
event.

**The events:**
- `boot {fp}`;
- `server {fp, lock}`, from `/api/me`, every pull, a push's 409 or the lock route's 409. When the account's fp equals the device's, the engine also sets `notes.lock.seen = fp` (`meta.lockSeen` in P1);
- `pass {opensNew, opensOld}`, where `opensOld` means the key opens the device's own lock and `opensNew` the account's;
- `pass2 {opensOld, opensNew}`, where the person typed both passphrases;
- `forget {confirmed}`, `choose {what}`;
- `turnOn {lock}`, `turnOff`, `change {lock}`;
- `route {ok} | {conflict: lock} | {oldPages} | {proposals}`;
- `lockNow {pending}`;
- `converted {fp}`.

**The effects:**
- `pause`, `resume`;
- `ask(kind)`, with kind `unlock`, `on`, `changed`, `both`, `off` or `old-pages`;
- `openStore`, `sealStore(fp)`, `resealStore(from, to)`, `unsealStore`, `closeStore`, `wipeStore`;
- `setFp(fp)`, `putLock(was, lock)`, `convert(from, to)`;
- `keepOldKey(fp)`, `dropOldKey(fp)`;
- `warnTrash`, `refuse(text)`.

| # | state | event | condition | next state | effects |
|---|---|---|---|---|---|
| 1 | — | `boot` | `fp === ''` | OFF | — |
| 2 | — | `boot` | `fp === F` | LOCKED(F) | `pause`, `closeStore`, `ask('unlock')` |
| 3 | OFF | `server` | fp F | ASK-ON(F) | `pause`, `ask('on')` |
| 4 | ASK-ON(F) | `pass` | `opensNew` | UNLOCKED(F) | `sealStore(F)`, `setFp(F)`, `resume` |
| 5 | ASK-ON(F) | `server` | fp `''` | OFF | `resume` (turned back off) |
| 6 | ASK-ON(F) | `server` | fp F2 | ASK-ON(F2) | `ask('on')` |
| 7 | LOCKED(F) | `pass` | `opensOld`, account F or not known (offline) | UNLOCKED(F) | `openStore`, `resume` |
| 8 | LOCKED(F) | `server` | fp F2 ≠ F, not `''` | ASK-CHANGED(F, F2, false) | `ask('both')` |
| 9 | LOCKED(F) | `server` | fp `''` | ASK-OFF(F) | `ask('off')` |
| 10 | UNLOCKED(F) | `server` | fp F2 ≠ F, not `''` | ASK-CHANGED(F, F2, true) | `pause`, `ask('changed')` |
| 11 | UNLOCKED(F) | `server` | fp `''`, and `seen === F` | OFF | `pause`, `unsealStore`, `setFp('')`, `convert(F, '')`, `resume`. The account held F before and holds none now, so the person turned it off elsewhere. This device holds the key, so it follows. |
| 11b | UNLOCKED(F) | `server` | fp `''`, and `seen !== F` | UNLOCKED(F) | `pause`, `ask('account-off')`: "Encryption is on in this browser but not for your account. **Turn it on for the account** / **Turn it off here**." This device's lock never reached the server. |
| 11c | UNLOCKED(F) | `choose 'turn-on'` (after 11b) | | UNLOCKED(F) | `putLock('', lock)`; on `route ok`: `convert('', F)`, `resume` |
| 11d | UNLOCKED(F) | `choose 'off-here'` (after 11b) | | OFF | `unsealStore`, `setFp('')`, `resume` |
| 12 | ASK-CHANGED(F, F2, true) | `pass` | `opensNew` | UNLOCKED(F2) | `keepOldKey(F)`, `resealStore(F, F2)`, `setFp(F2)`, `convert(F, F2)`, `resume` |
| 13 | ASK-CHANGED(F, F2, false) | `pass2` | `opensOld` and `opensNew` | UNLOCKED(F2) | `openStore`, `keepOldKey(F)`, `resealStore(F, F2)`, `setFp(F2)`, `convert(F, F2)`, `resume` |
| 14 | ASK-CHANGED(F, F2, false) | `forget` | `confirmed`: the person chose "I do not know the previous passphrase" after seeing how many unsent changes it drops | ASK-ON(F2) | `wipeStore`, `ask('on')` |
| 15 | ASK-OFF(F) | `pass` | `opensOld` | OFF | `openStore`, `unsealStore`, `setFp('')`, `resume` |
| 16 | ASK-OFF(F) | `forget` | `confirmed` | OFF | `wipeStore`, `resume` |
| 17 | UNLOCKED(F) | `lockNow` | `pending === 0` | LOCKED(F) | `closeStore` (the key is dropped; the model lists stay) |
| 18 | UNLOCKED(F) | `lockNow` | `pending > 0` | UNLOCKED(F) | `refuse('n changes are not stored yet')` |
| 19 | OFF | `turnOn` | with an account | OFF | `warnTrash`, `pause`, `putLock('', lock)` |
| 20 | OFF | `route ok` (after 19) | | UNLOCKED(F) | `sealStore(F)`, `setFp(F)`, `convert('', F)`, `resume` |
| 21 | OFF | `turnOn` | no account | UNLOCKED(F) | `sealStore(F)`, `setFp(F)` |
| 22 | UNLOCKED(F) | `turnOff` | | UNLOCKED(F) | `pause`, `putLock(F, null)` |
| 23 | UNLOCKED(F) | `route ok` (after 22) | | OFF | `unsealStore`, `setFp('')`, `convert(F, '')`, `resume` |
| 24 | UNLOCKED(F) | `change` | | UNLOCKED(F) | `pause`, `putLock(F, lock2)` |
| 25 | UNLOCKED(F) | `route ok` (after 24) | | UNLOCKED(F2) | `keepOldKey(F)`, `resealStore(F, F2)`, `setFp(F2)`, `convert(F, F2)`, `resume` |
| 26 | any, route pending | `route conflict` | the account's lock is L | as `server {fp: L}` from the state before | — |
| 27 | any, route pending | `route oldPages` | | unchanged | `ask('old-pages')`: **Continue anyway** sends again with `force`; **Cancel** resumes |
| 28 | any, route pending | `route proposals` | | unchanged | merge the proposals (5.4), then send again |
| 29 | UNLOCKED(F2) | `converted` | no record left with `k === F` | UNLOCKED(F2) | `dropOldKey(F)` |
| 30 | LOCKED, ASK-OFF, or ASK-CHANGED without the old key | any edit | | unchanged | `refuse`: the store is read-only, and the page shows the lock screen |
| 31 | any | any other pair | | unchanged | — (an event that does not fit the state changes nothing) |

Every row is a unit test, and so is "any other pair". Reading the store, making keys and talking to the server happen
in the engine, never in `lockStep`.

### 6.4 The flows in words

- **Turn encryption on, here.**
  1. Settings asks for the passphrase twice and keeps it as typed. A salt and a key are made, and the lock is `{salt, check}`.
  2. With an account and plain trash entries on the server (`/api/me.trash.plain > 0`), the page says: "The server keeps *n* deleted chats that are not encrypted. Turning encryption on removes them." **Turn on** or **Cancel**.
  3. The lock route sets the lock with compare-and-set (`was: ''`). The settings go with it, their secrets sealed under the new key.
  4. Only then is the local store sealed (`sealStore`, record by record, each in its own store step), and the server's records are converted (6.5).
  5. When the route refuses (`lock`), the device follows the account's lock instead (row 26). Nothing local was changed yet.
- **Turned on elsewhere.**
  - An OFF device sees the account's fp on its next pull or `/api/me` and goes to ASK-ON. Its sync pauses, and its store stays readable for local work.
  - After the passphrase, the store is sealed and sync resumes. Its unsent changes go up sealed, with their bases.
  - Nothing was wiped (local-copy-dropped-unsynced) and nothing plain was uploaded: the push names `lock: ''`, and the server answers 409 lock (lock-dropped-by-stale-device).
- **Passphrase changed elsewhere.**
  - An UNLOCKED device asks for the new passphrase only.
  - A LOCKED device asks for both, because its store is sealed with the old one.
  - "I do not know the previous passphrase" drops only this device's store, after a question that names the count of unsent changes (row 14).
- **Turned off elsewhere.**
  - An UNLOCKED device follows (row 11).
  - A LOCKED device asks for its passphrase once to open what it holds (ASK-OFF).
- **Lock now.**
  - The queue is flushed first. With anything not stored, Lock now refuses and says why (row 18).
  - Then the key is dropped. The model lists stay (lock-resets-model).
- **The unlock dialog** in LOCKED cannot be closed: Esc is ignored and there is no close button. In the ASK states it has **Not now**: the dialog closes, sync stays paused, and the status line keeps a button to come back. This closes unlock-dialog-escapable. A locked store cannot be written, so an empty screen after Esc can no longer overwrite anything.
- **First sign-in with a lock** (version 2). The store without an account is sealed with F.
  - The account has no lock: the page asks "Encryption is on in this browser. Turn it on for *address* too?" **Turn on** runs rows 19 and 20. **Turn it off here** unseals the store.
  - The account has F2: row 10 or 8, then the passphrase.

### 6.5 Conversion, record by record

`planConvert(marks, tombs, fp, canOpen) → {upload, fetch, wait, tombs}` runs on every UNLOCKED or OFF device after
each pull:

| record or tomb | condition | result |
|---|---|---|
| record, `rev > 0`, `rec.k !== fp`, box here with `bk === fp` | | `upload`: marked dirty on its own base; the push sends the box under `fp` |
| record, `rec.k !== fp`, box evicted, or `bk !== fp` | `canOpen(rec.k)` | `fetch`, then open, seal (or unseal when `fp === ''`) and upload |
| record, `rec.k !== fp` | `!canOpen(rec.k)` | `wait` (status row 14) |
| tomb, `tomb.k !== fp` | `canOpen(tomb.k)` | `tombs`: fetch the server copy, seal it under `fp`, upload it on `tomb.base`, set `tomb.base` to the new rev and `tomb.k = fp`, then the delete goes. A plain record is sealed before it is deleted (H6). |

- **Several devices may convert at once.** The loser of the race gets a conflict, fetches, and finds the same content: `mergeChat` gives `same`, and the record is clean.
- **No plain copy is left behind.** A labelled write keeps no version, so the plain file is replaced in place.
- **While records still carry the old `k`**, the status line shows "Encrypting *n* chats…" (row 12), or row 14 for records this device cannot open. Records waiting for the old key are converted by the device that changed the passphrase, which keeps the old key sealed in `notes.lock.oldKeys` until row 29. A device that knows the old passphrase can help by entering it (**Enter the previous passphrase**, 5.11 row 14).

### 6.6 Release 1: the lock in P1

- **`b64(bytes)`** works in pieces of 32,768 bytes (`String.fromCharCode.apply(null, slice)` per piece, then joined). `unb64` stays. This closes seal-b64-limit, vault-seal-size-limit and seal-fails-above-125kb. The test seals and opens 3 MB.
- **`enableLock` in a safe order** (enable-lock-half-on, seal-b64-limit):
  1. Make the lock and the key; the passphrase is taken as typed.
  2. `seal` everything: chats, projects, keys, local key, connectors, memory, asides.
  3. Write `vault.v1`, read it back, and `unseal` it. When the counts differ or any step fails: remove `vault.v1` and stop with "Encryption could not be turned on: *reason*. Nothing was changed."
  4. With an account:
     - The trash warning of 6.4.
     - `PUT /api/settings {pv: 1, tab, base: meta.setRev, data, lock: 'on'}`.
     - 409 `old-pages` → the question of 6.3 row 27.
     - 409 `conflict` → merge the settings and send again.
     - 409 `proposals` → merge them (`p1Legacy`), push, and send again.
     - 409 `lock` → `p1Lock`.
     - 409 `sync2`, 401 or no answer → remove `vault.v1` and stop with the message of step 3; nothing here was changed. When the request did reach the server and only its answer was lost, the next pull finds the account locked and this device not, and `p1Lock` asks for the passphrase (ASK-ON).
  5. Only now:
     - `S.lock = lock` and `app.vaultKey = key`;
     - `chats.v1`, `projects.v1` and the secrets in `settings.v1` are removed;
     - every chat is sent again sealed, on its base, because the lock tag changed every signature. The server's plain files are replaced in place.

  A tab closed between steps 4 and 5 finds the account locked and itself not: `p1Lock` gives ASK-ON, and nothing is lost.
- **Turning off** (`turnLockOff`):
  1. With an account, `PUT /api/settings {…, lock: 'off'}` with the secrets plain. Its 409 answers are handled as when turning on (step 4 above); on any other failure nothing here changes.
  2. Then `chats.v1`, `projects.v1` and the settings are written readable. `vault.v1` is removed only after those writes succeeded.
  3. Then `S.lock` and the key go.
- **Changing the passphrase** is the same as turning on, with `lock: 'change'`. The vault is rewritten under the new key and read back before the route is called.
- **`p1Lock(server, device, hasKey) → action`** runs on every pull **before** anything is applied or sent (lock-dropped-by-stale-device):

| account | device | action |
|---|---|---|
| same fp | | go on |
| F | none | ASK-ON: pause, keep everything, `meta.lockWait = F`, ask. After the passphrase opens `check`: steps 2, 3 and 5 of `enableLock` (no route), then `merge3` of the settings. |
| F2 | F, key in memory | ASK-CHANGED: pause, ask for the new passphrase, rewrite `vault.v1` under it (write, read back), `S.lock = F2`, go on |
| F2 | F, locked | ask both passphrases. "I do not know the previous passphrase" drops `vault.v1` after a question with the count, then continues as ASK-ON. |
| none | F, key in memory, `meta.lockSeen === F` | turned off elsewhere: follow (steps 2 and 3 of turning off), then go on |
| none | F, key in memory, `meta.lockSeen !== F` | this device's lock never reached the server (an old page's refused change, or a tab closed in `enableLock`): ask "**Turn it on for the account** / **Turn it off here**" |
| none | F, locked | ASK-OFF: ask once, open `vault.v1`, then as the two rows above |

  Today's branch that wiped local chats, projects and the vault and reset the notes is removed: P1 never removes
  local data because of a lock change.
- **`showUnlock` in P1:**
  - The dialog's `cancel` event is always prevented, and it has no close button while locked. While locked, `saveVault` and `writeChatsLocal` do nothing (unlock-dialog-escapable).
  - When `S.lock` is set but there is no `vault.v1` (the half-on state today's code could leave), a passphrase that opens `S.lock.check` gives empty lists **and** resets the notes to `{since: 0, sig: {}, rev: {}, del: {}, pv: 1}`. Everything is fetched, and nothing is taken for deleted (seal-b64-limit).
  - The passphrase is tried as typed, then trimmed, for passphrases saved by today's code, which trimmed them (passphrase-trimmed-on-set).
- **Lock now in P1** refuses while a vault write is pending or the last one failed. It keeps `S.models` and the model lists (lock-resets-model).

---

## 7. The upgrade

### 7.1 Release 1 day (steps 1 and 2)

**The server.**
- The first request of each account after the start runs `repairPlan` (3.2).
- The revision floor puts `idx.rev` at or above the clock at that moment. Every cursor today's pages hold is a clock reading from before, so no page's cursor ever goes back.
- Today's files stay readable as they are. New heads are written as records change.

**A tab with today's page (P0) that stays open** is served by 3.5:
- **Its pulls** get "nothing new". It no longer sees other devices' changes, so it can no longer take a server copy over its own unsent work. The newer pages tell the person to reload it (7.3).
- **Its uploads** become proposals, answered as done. The first P1 tab of the account that runs a round merges them into the records (`p1Legacy`), so they reach every device without replacing anything.
- **Its deletes** are not carried out. They become `del` proposals, and a P1 tab asks the person "Delete them here too?" (5.4). Deletes that today's page infers after its store failed therefore never reach the server unasked.
- **A lock change** gets 401. The tab then paints "Your session ended. Reload the page to sign in again." Its own storage already holds the change: a lock and a vault, or readable chats without a lock.

  After the reload, P1 compares and asks. Today's page cannot tell why the server refused, so P1 asks instead of
  guessing. With the lock set here and none on the account, P1 asks: "Encryption is on in this browser but not for
  your account. **Turn it on for the account** / **Turn it off here**." The answer is skipped when `meta.lockSeen`
  shows the account had this lock before: then it was turned off elsewhere, and P1 follows. P1 writes `lockSeen`
  each time a pull shows the account holding the same lock as this device. When the account has another lock, the account's lock wins: ASK-CHANGED.
  Nothing is lost; the change is made again in P1.

**The first load of P1.** The notes have no `pv`, so `p1Start` runs:
- one content-free list;
- fetches only for chats whose local copy does not match the notes, or that the store lost.

A full download happens only when every copy is suspect: `stale` with a store that kept nothing. Nothing is taken
for deleted.

**The service worker** answers page loads from the network first (as today; the step-0 tests pin it). An online
reload therefore always brings the current page.

### 7.2 The day an account moves to version 2 (steps 4 and 5): the import

**`engineFor(me, store) → 'v1' | 'v2' | {engine: 'v1', stranded: n}`**:

| `/api/me.sync` | a version 2 store for this account | engine |
|---|---|---|
| 2, the account has a lock (`/api/me.lock !== ''`), and the page is the step 4 page (`V2_LOCK` false) | either | v1: step 4 serves accounts without a lock only (10.1) |
| 2 | either | v2 (the import first when v1 keys exist) |
| 1 | none, or nothing unsent in it | v1 (P1) |
| 1 | with unsent records (the account was moved back, 7.7) | v1, plus the notice "*n* changes from the newer sync wait in this browser" and **Download** (today's backup format, which P1's import reads) |

**The import, `planImport` and `classifyImport` in `core/sync-import.js`.** Each step can be repeated, and the v1
keys stay until the last step.

| step | what | when it fails or the tab closes |
|---|---|---|
| M0 | Detect: v1 keys exist for this account, and `notes.imported` is missing or its `v1hash` differs from `hashOf` of a key | — |
| M1 | Backup: the raw v1 strings go into the `backup` store in one `apply`. A sealed `vault.v1` stays sealed. | nothing changed; M0 again at the next start |
| M2 | Read `settings.v1`, `chats.v1` (`vault.v1` after unlocking: a LOCKED device waits here, 7.5), `projects.v1` and the notes (P0's or P1's). | — |
| M3 | Store every chat as a record: `rev: 0`, `dirty: 1`, `held: 'import'`, `imp: {sig: notes.sig[id], rev: notes.rev?.[id], del: notes.del?.[id], h: legacyHash(lockTag + JSON(chat)), slim, stale: !!notes.stale}`. Never without its content. In batches, one `apply` each. A chat already in the store from an earlier run is compared: the same content is skipped; different content is merged in (`mergeChat(UNKNOWN, v1 copy, stored)`). | v1 keys untouched; M0 again. When the store is full, the engine runs from memory (Q5 mode, 4.4) and the v1 keys stay. |
| M4 | Online, classify each record against the server, by `classifyImport` (below). This is the account's first version 2 request, so from here on P1 pages of this account get 409 `sync2`. | records stay `held: 'import'`; M4 again |
| M5 | Settings and projects. When `legacyHash` of the local settings equals `notes.set` and `stale` is not set: take the server's. Otherwise `merge3(UNKNOWN, local, server)`, and the result is dirty. Projects the same, with `notes.proj`. The lock: `lockStep` with the account's fp and the local `S.lock`. A lock that is here but not on the account asks the question of 7.1. | — |
| M6 | A normal push round. `held: 'import'` is lifted from each classified record. | `sent` makes the push safe to repeat |
| M7 | When every record is classified and a push round ended: remove `settings.v1`, `chats.v1`, `projects.v1`, `vault.v1` and `sync.v1`, and set `notes.imported = {at, v1hash}`. The backup stays 30 days: **Download** in Settings → Backup, then it is dropped. | v1 keys still there; M0 again finds the work done (same content) |

**`classifyImport(imp, server, fetched) → action`**. `server` is the pull's change for the id (live, tombstone or
none). `fetched` is the server's copy when it was fetched. The first row that holds:

| # | condition | action |
|---|---|---|
| 1 | no trace on the server, and `imp.del` | drop it here (the delete never reached the server; the chat was never there) |
| 2 | no trace on the server | upload as new (base 0) |
| 3 | live `r`, `imp.del` set | `r === imp.del` (unchanged since the person deleted it): a tomb `{id, base: r}`, so the delete goes. Otherwise the chat changed since: take the server's copy, notice `changed-after-delete`. |
| 4 | live `r`, not `imp.stale`, `imp.h === imp.sig` (this copy is exactly what was last synced) | `imp.rev === r`: clean on `r`, no fetch. Otherwise: fetch and take. |
| 5 | live `r`, otherwise (changed here, slim, stale, no signature) | fetch. `legacyHash` of the server copy equals `imp.h`: clean on `r`. Otherwise `mergeChat(UNKNOWN, imp.slim ? unslim(chat, fetched) : chat, fetched)` on base `r`, dirty unless the result is `theirs`. |
| 6 | tombstone `r` | `imp.h === imp.sig` (unchanged here): drop it here. Otherwise keep it: `rebase(r)`, so it comes back, with the notice `kept-deleted-elsewhere`. |

The judges' probes pass here:
- A store that stopped saving, plus an edit, a regenerated answer or a rename (probe-A tests 1 and 2), goes to row 5.
- Its copy is older and different. `mergeChat` keeps the server's newer messages and makes versions where the two went different ways. The local title is set aside, not logged and lost (probe-C case e).

A chat that the server has and the notes list but this browser lacks is fetched by the normal pull rows. It is
never deleted (H1).

**An old tab in the same browser after the import.** It keeps writing the v1 keys. Their hash no longer matches
`notes.imported.v1hash`, so M0 to M7 run again for those keys (4.5). Every chat in them is compared with the store:
- the same: nothing;
- different: merged in as `mergeChat(UNKNOWN, v1 copy, stored)` and uploaded;
- not in the store: added, base 0, so the server's conflict answer merges it.

A chat missing from the v1 keys is left alone: absence is not a delete.

### 7.3 Old pages: what they really do

| page | account | what it sees and does |
|---|---|---|
| P0 | `p0` open | Its pulls get "nothing new", so it sees nobody else's changes. Its uploads become proposals and are answered as done. After each round it paints "Synced at *HH:MM*", which is true in the sense that what it wrote is on the server, waiting to be merged. A P1 or version 2 page merges the proposals (5.4, 5.12). |
| P0 | `p0` closed | Every request gets 401, but today's code does not stop on 401. Each 30-second pull paints "Your session ended. Reload the page to sign in again."; the push that follows paints "Synced at *HH:MM*" again when there is nothing to send. With something to send, the push gets 401 and "Your session ended" stays. Its unsent work is in its localStorage, and the next load of a newer page takes it in (`p1Start`, 5.12, or the import, 7.2). The old page cannot be told the truth (11.2). |
| P1 | `v2` set | 409 `sync2` on every request. It stops and shows row 3: "This account now uses the newer sync. Reload the page to go on; nothing here is lost." Its data is in its v1 keys, and the reload imports them. |
| P1 | `v2` not set, lock changed by another device | `p1Lock` (6.6) |

The newer pages (P1 and version 2) tell the person about old pages. When an answer carries `oldSeen` from the last
24 hours, they show: "An older version of the page was used with this account at *time* on another device or tab.
Reload it there."

### 7.4 A device that comes back after months

- **It loads the new page** (online). On a version 2 account the import runs:
  - chats unchanged here take the server's newer versions (row 4);
  - chats changed or kept by a store that stopped saving are merged (row 5);
  - chats deleted elsewhere in the meantime are removed when unchanged here and kept when changed. Tombstones are kept for good, so a delete from any time is still known.
  - chats it lacks are fetched.

  Nothing on the server is deleted or overwritten because this device is old: every upload carries a base.
- **On a Release 1 account** P1 pulls from its cursor in pages. Its notes are P1's, so `p1Start` does not run unless the store failed. Its uploads carry bases.
- **It starts offline with today's page cached.** It works on its local data. Back online, it syncs by the account's state: Release 1 nets, proposals, or 401 and "reload".
- **A version 2 device whose cursor is months old** pulls marks in pages and fetches what changed. A record with more than 32 writes since its own is taken as grown from it. That is only wrong after a restore of the server (11.2).

### 7.5 A locked device

- The import may do M0 and M1 before the passphrase: it copies raw strings, and a sealed vault stays sealed.
- M2 to M7 wait in LOCKED. Nothing else is read or written.
- After the passphrase, `lockStep` first deals with what changed on the account meanwhile (6.3 rows 7 to 9). The import then goes on.
- `/api/me` tells a waiting device whether the account's lock is still the one it knows, so the dialog asks for the right passphrases (row 8 asks for both).

### 7.6 Cut short: tab closed, storage full, server restarted

| when | what is left | what happens next |
|---|---|---|
| during the import | v1 keys, possibly part of the records | M0 again, and the same content is skipped (7.2) |
| between `sent` and the push answer | `sent` wids in the records | the next pull adopts them (5.5) |
| storage full during the import | v1 keys, a memory engine | status row 4. The import is tried again at the next start. |
| server restarted between two requests | the files and the index, in the order of 3.1 | `repairPlan` at the account's first request |
| during `moveAccount` | `notes[''].moving` | the move goes on at the next start |
| during a lock conversion | records with the old `k`, `oldKeys` sealed | `planConvert` goes on after the next unlock |

### 7.7 Going back to an older version

| from → to | what happens | what keeps it safe |
|---|---|---|
| Release 1 → today's code | Today's server reads `rev` and `data` from the heads and ignores the rest, and ignores `trash/` and `legacy/`. Today's page ignores P1's extra notes. | A step-0 test runs today's server against a Release 1 data folder. Proposals that were not merged yet stay in `legacy/` and are merged after the next upgrade; nothing removes them. |
| step 4 or 5 → P1 for an account (taken out of `SYNC_V2`, or the page rolled back) | `/api/me.sync` is 1, so P1 runs. Its v1 keys were removed by M7, so it starts as a fresh browser and fetches everything. Unsent version 2 records stay in IndexedDB, with the stranded notice and **Download** (7.2). | `engineFor`; the IndexedDB store is never removed by P1 |
| server step 3 → Release 1 | `idx.v2` is unknown to the older server, so P1 pages sync again. Proposals stay in `legacy/`, and P1 merges them. | The lock lives only in `settings.json`, so the older server sees the same lock as the newer one. No second copy can go stale (the judges' hole on B and C). |
| the data key (later phase) | An older page could not open records sealed with a data key. | Not built now (11.1). When it comes, it needs its own rule: records keep their passphrase seal until the account is `closed` for older pages. |

---

## 8. Every hole the judges found, and what closes it

Judges: S = data safety, U = the upgrade, Z = size and testability. The number is the hole's place in that judge's
list for that design. The tests named here are in section 9.

| judge, design, # | the hole, in short | closed by |
|---|---|---|
| S-A1, U-A1, Z-A1 | Frozen store plus an edit, a regenerated answer or Retry on another device: A uploaded the frozen copy as new work (probe-A tests 1 and 3, `a-stale-retry`, `stale-variants`) | The import and P1's start never take notes as the base of a copy that does not match them: `classifyImport` row 5 and `p1Start` merge without a base, so the server's newer messages stay and divergent tails become versions (7.2, 5.12). The probes are required tests (9.4). |
| S-A2, Z-A2 | Frozen store plus a rename: the stale title won (probe-A test 2, test 4) | `mergeChat` step 4: theirs stands, mine goes to the asides. No rule compares `updatedAt` to choose content (5.2). |
| S-A3, Z-A3, S-C2, Z-C4 | Server put back from a backup: newer acknowledged text lost (probe-A test 3/5, probe-C cases b and b2) | `hist` in every head (`headOf`, 3.2), `descends` and the `restore` row (5.4). The check with `count`, `digest` and the list runs at each start, after every restart of the API (`boot`) and on `reset`. P1 uses the same `descends` and runs `p1Start` on a new `boot` (5.12). |
| S-A4 | A key or the profile name changed on two devices: one value dropped | `SETTINGS_SCHEMA`: `keys.*`, `name`, `localKey`, `localUrl` and every text are kind `text`, so the loser goes to the asides (5.3) |
| S-A5 | `updatedAt` from device clocks decided the upgrade | No rule uses a clock to pick content. `updatedAt` is only merged as a maximum (5.2, 5.12, 7.2). |
| S-A6 | Storage full is normal under the 5 MB limit | Version 2 stores in IndexedDB with Q1 to Q5 (4.4). P1 keeps the `stale` mark, the toast with sync on and the warning before closing; the limit is stated until step 4 (11.2). |
| S-A7 | Old pages overwrite each other before the account's first version 2 request, and there is no restore route | From step 1 an old page never writes a record: its uploads are proposals, and P1 merges them from step 2 (3.5, 5.12). Every freshly loaded page is P1 and sends bases. Deleted chats stay in the trash; the trash routes come in step 3 and the UI in step 6. |
| S-A8, S-C8 | An old cached tab, or a tab that does not answer BroadcastChannel, next to a new tab | No hello is needed. Records are compare-and-set on `seq` (4.5), and v1 keys an old tab writes are imported again when their hash changes (7.2). |
| S-A9 | Two tabs without an account overwrite each other | The same store with `acct = ''` and the same `seq` rule (4.5) |
| S-A10, Z-B3 (partly) | P2b was one release with no smaller fallback | Split into step 3 (server, unused), step 4 (page, accounts without a lock, per address by `SYNC_V2`) and step 5 (lock). Each ships alone (10). |
| S-B1 | Two tabs at the same revision: the second tab writes over the first | `edit` names `seq`; on `stale` the tab merges against the base it loaded (4.5) |
| S-B2 | Delete elsewhere against a canvas or plan edit here: the dirty copy was dropped because its messages equalled the base | Pull row 6 keeps every dirty or busy record, whatever field changed (5.4) |
| S-B3 | Kept values expired after 30 days or 10 entries | Asides never expire. Only **Dismiss** removes one (5.2, 5.3). |
| S-B4, S-C3, Z-B5, Z-C3 | The answer to a settings upload was lost, and a counter doubled (probe-C case c) | Write ids: `ownWrite(sent, inc)` finds this device's own upload in `inc.wid` or `inc.hist`; the base becomes `sentValue` (5.4 row 5, 5.5). Also correct when another device wrote in between. |
| S-B5, U-B3 | `keepDue` with every old page as one writer `'old'` | `keepDue` is gone. Old pages never replace a version, so nothing depends on telling them apart: every distinct upload is its own proposal, and none replaces another (3.5). The writer tag only names the page to the person. |
| S-B6, Z-B4 | Finding 3 open through steps 1 to 4 | `lockGuardP0` and `lockGuardP1` in step 1, `envelopeOk` on every unlabelled put, `p1Lock` in step 2 (3.3, 6.6) |
| S-B7 | Plain chats deleted under a lock stayed readable in the trash | `applyDelete` refuses a delete of a record not sealed under the lock. The device seals first (`planConvert` tombs row). Turning the lock on removes plain trash entries after a warning (3.3, 3.4, 5.6, 6.5). |
| S-B8, Z-B2 | No prototype; tables never run | Step 0 ports design C's prototype and design A's sim and mutants. The probes become required tests, and the sim then drives the real engine (9.5). |
| S-C1, Z-C1, Z-C2 | The stub rule: a full store replaced a stored body by a stub; after a reload the work was gone (probe-C2 cases 1 and 2) | Q1 to Q5: content is never replaced by less, only clean bodies are evicted, and a dirty record keeps its last stored box (`tabNewer`) (4.4) |
| S-C4 | An open edit box was repainted away by a pull | `busy(id)` includes open editors; incoming copies wait on the fetch list (5.7) |
| S-C5 | Lock now after a step stored as a stub lost tab-only content | `lockStep` row 18: Lock now is refused while anything is not stored. There are no stubs. |
| S-C6, Z-C5 | Upgrade without a base: a stale title won, the newer one went to a log of 50 entries (probe-C case e) | Theirs stands; the local value goes to the asides, which are visible and synced (5.2, 7.2) |
| S-C7 | Steps 1 to 4 wrote through old routes without a base | P1 sends bases from Release 1 on, and the server answers conflicts (3.3, 5.12) |
| S-C9 | No fsync | `writeJsonDurable`: fsync the file and the directory (3.1) |
| S-C10 | About 150 call sites would move to the store | `saveChats()` stays. `changedChats` compares signatures, and an id may be passed (4.3). |
| U-A2 | An old tab with a full store after version 2: 401 made it lose memory-only work | While `idx.p0` is `open`, its writes become proposals, answered as done (3.5). 401 comes only after a lock change, which first warns about old pages seen in the last 10 minutes (3.3, 6.3 row 27). |
| U-A3, U-C5 | Wrong claim that a 401 stops the old page; GET 401 followed by push 200 | 7.3 describes today's code as it is. An open account answers both consistently (200 "nothing new", proposals); a closed one answers 401 to everything. |
| U-A4, U-C4 | A lock change reaches old tabs through today's pull, and their wipe branch drops unsent chats | Unlabelled lock changes get 401. After any labelled lock change the account is `closed` for unlabelled pages, so none of them ever receives a new lock and runs its wipe (3.3, 3.5). P1 has no wipe branch (6.6). |
| U-A5 | v1 keys removed with no copy | M7 runs only after everything is classified and a push round ended. A 30-day backup with **Download** is kept (7.2). |
| U-A6 | Rollback: the old page starts empty while unsent work waits unseen | `engineFor` shows the stranded notice with **Download** (7.2, 7.7). Heads lacking `hist` after a rollback lead to `restore` merges, which are safe. |
| U-B1, U-C3 | A stale lock after a rollback (`idx.lock`, `lock.json`) | The lock lives only in `settings.json` `data.lock` (H5, 3.1) |
| U-B2 | The old-only state accepted writes in the wrong envelope | `envelopeOk` from step 1: 401 (3.3). And an old page's write is never applied anyway (3.5). |
| U-B4, U-C6 | Proposals merged without a base bring back settings items deleted on a new page | List tombstones `_gone` and the `removed-elsewhere` aside (5.3). Dismissed asides stay dismissed (5.2). |
| U-B5 | A stale old tab sees nothing for days | Stated limit (11.2), now from Release 1 on. The newer pages show the `oldSeen` notice "reload it there" (7.3). |
| U-B6 | No IndexedDB: offline changes lost at closing | `memBackend` with `lsJournal` for dirty records and tombs (4.3) |
| U-C1 | The step 1 lock rule was not written as inputs and outputs | The `lockGuardP0` and `lockGuardP1` tables (3.3) |
| U-C2 | Turning encryption off from an old page left the tab "Offline" for good, or stored a lock it kept | 401 with "reload". P1 then compares and asks (6.6, 7.1). |
| Z-A5 | Too many device states: snapshot levels, per-tab records, six marks per chat | None of these. One record per chat with one set of marks (4.2). |
| Z-A6 | Three read paths for one job | Version 2: pull (marks), fetch (by id), list (the start check). P1, which is temporary, has `since`, `ids=` and `list=1` (3.3, 3.4). |
| Z-A7, Z-B7, Z-C6 | The lock function was prose, letters, or tests only; `chooseModel` was tests only | `lockStep` with next state and effects as values (6.3); `chooseModel` as a table (5.10) |
| Z-A8 | Encryption without an account was not specified | `lockStep` row 21; first sign-in with a lock (6.4) |
| Z-A9 | Several functions were not in the prototype | Every function has unit cases (9.1). The sim covers merges, pull, push and adoption (9.5). |
| Z-B1, Z-C7 | Too many mechanisms | Taken out:<br>- hard links;<br>- the single-process guard (replaced by "one process per data folder", documented);<br>- the third trash kind (and the second, below);<br>- the data key (later);<br>- design C's localStorage engine (replaced by a one-key journal with no repairs);<br>- top-level await at boot (the engine starts after `store.load()`);<br>- kept versions (`keepDue`) and their trash kind: an old page's write is a proposal from step 1 on.<br>Proposals stay, because the upgrade judge needs them, but as one rule for every old page, deduplicated by content and limited in size (3.5). |
| Z-B3 | Two engines in the page during steps 4 to 7 | They share every rule (`sync-rules.js`). P1 is frozen after step 2 except for fixes, and step 7 removes it. The cost is stated in 11.3. |
| Z-B6 | Two tabs: unclear base for settings | `putDoc` names `seq`, and the merge is against the value the tab loaded (4.5) |

---

## 9. The test plan

Everything runs with `node --test` and the existing browser harness (`test/ui/lib.js`, Playwright). Nothing new is
installed. Each test names the invariant (H1 to H8) or the finding it guards.

### 9.1 Unit tests of the page's rules (`test/unit/`)

| function | cases (one `test()` each) |
|---|---|
| `canon`, `sigOf` | key order does not matter; `undefined` is left out; different values differ |
| `legacyHash` | equals today's `hash` on five fixed strings (outputs pinned from today's code) |
| `wire` | drops keys that start with `_`, and `pending` on messages |
| `fieldKind` | **classification test**: every key the app writes into a chat (a list in the test, gathered from the code) has a kind; an unknown key fails the test |
| `baseOf` | set and map values are kept as values; other fields as signatures; `messages` as one signature |
| `mergeChat` | **messages:** equal; only theirs changed; only mine changed; mine a prefix of theirs; theirs a prefix of mine; a task tail added after a reply; two different tails make versions, with theirs first, the shown one kept, a prefix not added twice, and existing versions kept. **Fields:** each kind (max, min, or; set with and without a base; map; asides; text, choice and unknown go to an aside with `why`). **Asides:** deterministic ids, so merging twice gives one aside; a dismissed aside stays dismissed. **Whole cases:** pin against message gives one chat with both; two titles give theirs plus an aside; the result is never a second chat. |
| `unslim` | an attachment comes back at the same place and file name; a changed message keeps its placeholder; a chat that is not slim is unchanged |
| `merge3` | each rule 1 to 12. **Counters:** two devices add 3 each gives +6; equal numbers still add; an absent value is 0; never below 0; no base gives the maximum; rule 6 never applies above a counter. **Lists:** added on both sides; removed on one; removed against changed, with a base (kept) and without (removed, plus a `removed-elsewhere` aside); `_gone` union and its cap. **Other kinds:** set; value gives theirs; text gives an aside; device keys never taken; `lock` never touched. |
| `SETTINGS_SCHEMA` | **classification test**: every `S.<key>` used in the code has a kind |
| `formChanges` | nothing touched gives nothing; one field; changed and changed back gives nothing |
| `planPull` | rows 1 to 10, one each; row order (a busy dirty record; adoption before "known"); ops, fetch list and cursor returned together |
| `decideIncoming`, `ownWrite`, `descends` | rows 1 to 8. `ownWrite`: by the current wid, by a wid in `hist`, none. `descends`: zero; equal; in `hist`; `hist` full and older; not found gives `restore`. Settings: a lost answer, then another device writes, and the counter is right (row 5). |
| `planAudit` | every row of the start-check table |
| `planLegacy` | every row: another `k` waits; an evicted record is fetched first; a record here is merged; a tomb or tombstone brings the chat back with its notice; nothing anywhere gives a new record; settings by `merge3`; a `del` is never applied and one notice lists an old page's deletes; proposals of one record are taken oldest first |
| `planPush` | every hold reason; batches under `maxBody`; tombs; `convert-first`; docs; `sent` and `sentValue` stored before the request |
| `afterPush` | every row, including no answer followed by a pull that adopts, and a conflict that adopts |
| `planRoom` | clean records only, least recently opened first, never the open or a busy chat, enough bytes |
| `digestOf` | empty; order does not matter; equal to the server's on the shared fixture `test/fixtures/digest.json` |
| `changedChats` | an in-place edit is found; unchanged chats are not returned; with an id only that chat is hashed |
| `chooseModel` | each row of 5.10 |
| `statusOf` | one case per row 1 to 20; the first match wins; the counts appear in the text; ", encrypted" |
| `lockStep` | every row of 6.3, plus a test that walks the whole grid of states and events and checks that every pair not in the table changes nothing |
| `planConvert` | each row of 6.5 |
| `classifyImport`, `planImport` | rows 1 to 6; M0 to M7 run twice give the same store; stopped after each step and run again |
| `engineFor`, `signOutPlan`, `switchPlan` | each row |
| P1: `p1Start`, `p1Incoming`, `p1Cursor`, `p1Tombstone`, `p1Push`, `p1AfterPush`, `p1Delete`, `p1WriteLocal`, `p1FirstSignIn`, `p1Lock`, `p1Legacy` | each row of their tables in 5.12 and 6.6; `p1FirstSignIn` removes before it writes, puts back on failure, and reloads at most once; `p1Start` on a new `boot` sends back what the server lost; `done` is never sent in the batch that carries the merge |
| `seal`, `b64` | 3 MB sealed and opened; `k` is the salt; a wrong passphrase fails and says so; as typed, then trimmed |
| `store` on `memBackend` | `apply` is all or nothing (`failNext`); Q1 to Q5 with `quota`; `stale` on `seq`; `moveAccount` stopped and resumed; `lsJournal` round trip. The same file runs once in a real browser against `idbBackend` (from design C's `idb-check.cjs`). |

### 9.2 Unit tests of the server's rules (`api/test/unit/sync-rules.test.js`)

| function | cases |
|---|---|
| `nextRev` | rises; a clock that went back; the floor |
| `labelOf`, `writerTag`, `kOf`, `lockOf` | each input shape |
| `envelopeOk`, `secretsPlain` | plain without a lock; sealed under the lock; a wrong `k`; extra keys; each secret field |
| `headOf` | `hist` grows by the previous `[rev, wid]` and stops at 32; `shas` holds this version's and the 32 before; a first version has empty lists |
| `applyPut`, `applyDelete`, `applyDoc` | every outcome; the trash name; the `hist` pair; equal data writes nothing |
| `lockGuardP0`, `lockGuardP1` | every row, `old-pages` and `force` |
| `oldRoute` | every cell of the 3.5 table |
| `pageOf` | the limit; at least one entry; the cursor |
| `repairPlan` | every row |
| `trashDue` | days; size cap; oldest first |
| `addProposal` | each row: the same content twice is `known`; content equal to one in the record's `shas` is `known`; over the limit is `full` (507); a later upload never replaces an earlier one; `del` keyed by the id |

### 9.3 The API from outside (`api/test/`, with the fake clock that exists)

`sync-v1.test.js` (Release 1). Today's engine is copied into `test/helpers/p0-model.mjs` as a Node client. It is a
faithful copy of today's pull and push decisions (`wt-base` `core/sync.js`, lines 98 to 185), so the old routes can be
driven the way today's page drives them.
- Two P1 batches at the same time, one with a slow body (`agents/1/t9-indexrace.js`, sent with `pv: 1`): both chats are in the next sync (server-index-lost-update, index-race). The same with two P0 batches: both become proposals, and neither is lost.
- The `todo` test "a change in the same millisecond as a sync is in the next sync" passes with P1 requests (index-race).
- P0: a pull gets "nothing new" and no settings; every put and every delete becomes a proposal and is answered as done; an upload equal to a version the record had is dropped; nothing in the account's records changes. A P1 round then merges the proposals, and `done` removes them only in the batch after the one that was accepted.
- A P0 lock change gets 401. A P0 plain put under a lock gets 401.
- A P1 put or delete on an old base gets a conflict.
- A P1 lock change without the word gets 409; with the word while a P0 was seen, 409 `old-pages`; with `force` it is applied, and P0 then gets 401 everywhere.
- P1 gets `same` for its own tab's write, paging with `more` at 16 MB, `ids=` (including `settings` and `projects`) and `list=1`.
- A task writes during an upload of the same chat: the upload gets a conflict (stale-upload-overwrites, task-result-lost-while-chat-answers).
- A body over 40 MB gets 413, and the server's memory stays within a bound measured in the test while it is sent. A chat over 32 MB is refused (P1: `refused: too-big`; P0: skipped and logged) (big-chat-upload-oom).
- An 80 MB account's first P1 sync comes in pages, and the server's memory stays within a bound measured in the test (first-sync-oom).
- **Rollback:** today's server (`wt-base/api/server.js`) is started on a Release 1 data folder and serves it.

`sync-v2.test.js` (steps 3 to 5):
- `pull`: marks only, rising order, pages, `reset`, and `count`, `digest` and `boot` on the last page; `boot` changes after a restart.
- `fetch`: `max`, `left`, `hist`.
- `push`: 409 `lock`, the base rules, `wid` and `hist` stored, the refusal reasons.
- The lock route: `was`, `old-pages`, `conflict`, `proposals`, removal of plain trash entries.
- `list`, the trash routes, the proposal routes.
- P0 and P1 against accounts with `v2` set, with `p0` open and closed.
- `repairPlan` after a simulated crash: files written, index not.

### 9.4 The judges' probes are required tests

They are ported to `node --test` against the real rules and `memBackend`. Each must pass:
- `work-judge-safety/probe-A.test.mjs` tests 1 to 4: a frozen store plus an edit or a regenerated answer; a frozen store plus a rename; a restore from a backup; a lost settings answer.
- `work-judge-safety/probe-C.mjs` cases b and b2 (restore), c (counter) and e (an upgrade with a changed title).
- `work-judge-safety/probe-C2.mjs` cases 1 and 2: a full store, then the tab closes.
- `.judge-upgrade/checks/a-stale-retry.test.mjs` and `stale-variants.test.mjs`: a frozen store plus Retry on another device.

### 9.5 Random histories

- **Design C's prototype** (`work-C/proto`: `device.mjs`, `server.mjs`, `store.mjs`, `rules.test.mjs`) moves into `test/unit/sync-sim/` in step 0 and is brought in line with this specification: Q rules instead of stubs, `wid` and `hist`, asides, `restore`.
- **Design A's** `sim.mjs` (300 histories on fixed seeds, a few seconds) and `mutants.sh` come along. `mutants.sh` breaks one rule at a time, and each break must make a test fail. It is run by hand after a change to the rules.
- **The events:** edits, deletes, a streaming reply, a task's write, lost answers, a full store, a closed tab, a server restored from a backup, a lock change, and two tabs.
- **Checked after every history:**
  - H1: no delete reached the server that no person made;
  - H4: every text any device wrote is on the server, in the chat, in a version or in an aside, unless a person deleted or dismissed it;
  - after a quiet round every device equals the server;
  - H8: `statusOf` says "Everything is on the server" only when it is true.
- **In step 4** the model device is replaced by the real `core/sync.js` on `memBackend`, with the server's route handlers called in the same process. The same histories then drive the real engine. That closes the gap the judges named between the rules and the engine.

### 9.6 Browser tests: one per finding, failing today

Each test is ported from the reviewer's script and is run once against the old checkout (`stack({repo: <old
checkout>})`), to show that it fails there for the stated reason. A second `open(app)` is a second device. The tests
run:
- on Release 1 (engine v1);
- from step 4 also with the account in `SYNC_V2` (engine v2);
- from step 5 also with a lock.

| file | finding | steps (source script under `scratchpad/agents/`) | today | after |
|---|---|---|---|---|
| `sync-lock` | seal-b64-limit | a 300 KB chat; turn encryption on; reload; unlock (`1/t1-lock.js`, `1/t1b-vault.js`) | empty list; the chats are deleted on the server | every chat here and on the server; the server's files hold `enc` and `k`, no `messages` |
| `sync-lock` | vault-seal-size-limit | vault with 200 KB of content (`28/r16-vault-limit.js`) | the vault write fails silently | written and opened |
| `sync-lock` | seal-fails-above-125kb | a 130 KB chat pushed with a lock (`26/t-lock.js`) | the push throws; never synced | synced, sealed |
| `sync-lock` | enable-lock-half-on | turn on with the storage almost full (`28/r14-lock-quota.js`) | lock set, vault missing | "could not be turned on; nothing was changed", or fully on |
| `sync-lock` | unlock-dialog-escapable | locked start; Esc twice; type a message (`28/r20-unlock-variants.js`) | the vault is overwritten with only the new message | the dialog stays; nothing is written |
| `sync-lock` | passphrase-trimmed-on-set | set `' secret '`, reload, unlock with the same (`28/r4-passphrase-trim.js`) | refused | opens; a passphrase saved trimmed by today's code opens too |
| `sync-lock` | lock-dropped-by-stale-device | A turns encryption on; B was offline with a change; B comes back (`1/t13-lockoff.js`) | the account's lock is gone | B asks for the passphrase; the lock stays; B's change is on the server, sealed |
| `sync-lock` | lock-resets-model | choose a service and model; turn on; reload; unlock; then Lock now and unlock (`1/t2-lockmodel.js`, `1/t2b-locknow.js`) | Claude Haiku | the chosen model |
| `sync-storage` | stale-cache-deletes | fill the storage; three new chats; continue an old one; reload (`1/t4-quota.js`) | three chats deleted on the server, the old one put back | all four here and on the server; the status line named the full storage |
| `sync-storage` | chat-store-overflow-deletes-on-server | two run results with 3 MB files; a new chat; reload (`26/t-quota2.js`, `26/t-quota3.js`) | the new chat deleted, chat A rolled back | both kept |
| `sync-storage` | storage-full-deletes-chats | attach a 6 MB CSV; more chats; reload (scenario of fix/SYNC.md) | chats deleted on the server | kept |
| `sync-storage` | sync-deletes-when-store-full | 400 chats (6.9 MB) in a new browser; reload (`31/t2-many.js`, `31/t3-grow.js`) | 400 deleted on the server | none deleted; the status line names the storage |
| `sync-storage` | pictures-fill-storage | two generated pictures; go on; reload (`25/t14-quota-sync.js`, `25/t14b-quota-sync.js`) | pictures and later messages gone everywhere | kept |
| `sync-storage` | slim-copy-overwrites-edits | photos over the slim limit; reload; type at once (`1/t10-slim.js`) | the message is gone | it stays |
| `sync-storage` | full-download-every-start | 20 chats with a 2 MB picture each; reload twice; count the bytes (`31/t5b.js`) | 46 MB at every start | marks only after the first start (v2); only the chats it lacks (P1) |
| `sync-settings` | settings-last-writer-wins | A adds a key, a skill and a memory; B, not synced, switches the theme; B starts during A's change; projects (`1/t6-settings.js`, `1/t6b-startrace.js`, `1/t15-projects.js`) | A's additions are gone | all of it on both |
| `sync-settings` | settings-form-overwrites-synced | B saves instructions, name and a key; A opens Settings early and presses Done (`28/r5-stale-form.js`) | erased on the server and on B | kept |
| `sync-conflict` | chat-overwrite-two-devices | A adds a message; B, not synced, adds another; variant: A pins, B adds (`1/t12-conflict.js`) | A's message is gone | one chat with two versions where they parted; in the variant, one chat with both |
| `sync-conflict` | stale-upload-overwrites | a task adds its answer; the phone sends a follow-up 5 s later from its older copy | the task's answer is gone | one chat with both |
| `sync-conflict` | task-result-lost-while-chat-answers | a slow answer in a task's chat while the task runs twice (`26/t-tasks.js`) | the second run is gone | both runs and the answer |
| `sync-echo` | own-push-echo | send; count the bytes of the next sync; open an edit box; wait a round (`1/t3-echo.js`, `1/t14-traffic.js`) | the whole chat comes back; the edit is lost | no content comes back; the edit stays |
| `sync-echo` | sync-echo-redraw | an open edit box and a selection; wait 30 s (`3/t5-editbox.js`, `3/t6-scroll.js`) | both gone | both kept |
| `sync-echo` | own-sync-echo-replaces-chat | an edit box; compare with a slow model (`31/t6-echo.js`) | the box closes; the card stays at "Writing…" | the box stays; the card is filled |
| `sync-echo` | editor-edits-lost-after-sync | the plan editor and the agent editor open across a pull (`2/e12-misc2.js`) | the edit is lost after "Agent saved" | saved |
| `sync-signout` | local-copy-dropped-unsynced | the API unreachable; write a chat; sign out (`1/t8-signout.js`); plus B writes offline while A turns on encryption (`1/t7-lockother.js`) | the chat is gone | a question with the count; "Stay signed in" keeps it, and it is sent when the API is back; after the passphrase the chat is on the server |
| `sync-account` | first-signin-reload-loop | local mode with 3 MB of chats; first sign-in (`1/t5-firstsignin.js`) | the page reloads without end | one reload at most; the chats are under the account and on the server |

Two more browser tests guard the guarantees rather than one finding:
- **Canary (H6, guarantee 4)**, in `sync-lock`: a marker word goes into a chat, an attachment, a key, the local key, a connector, a memory item and an aside. Encryption is turned on, a second device follows, a chat is deleted, the passphrase is changed and an old page uploads. Then localStorage, IndexedDB and the account's whole folder (records, trash, `legacy/`) are searched for the word: it is nowhere.
- **Status line (H8, guarantee 6)**, in `sync-storage`: for each state the tests above pass through, the line's text and its `detail` name the chats behind the numbers, and "Everything is on the server" appears only when every chat of this device, fetched back from the server by the test, equals the device's copy.

The server findings (server-index-lost-update, index-race, first-sync-oom, big-chat-upload-oom) are proven by the
API tests in 9.3. `29/big.js` is the source for the two out-of-memory cases.

### 9.7 Upgrade and rollback (`test/ui/sync-upgrade.test.js`)

| test | situation | must hold |
|---|---|---|
| U1 | storage as today's page leaves it (readable; with a vault; notes newer than the list; slim copies), then Release 1 | nothing deleted on the server; what was unsent is uploaded; nothing old put over something new |
| U2 | storage as P1 leaves it (with `del`, `rev`, `stale`), then version 2 | as U1; the v1 keys are removed only after the push; the backup is there with **Download** |
| U3 | a tab of today's page (`mock.start({repo: <old>})`) next to a P1 page on the Release 1 API | its uploads become proposals and the P1 page merges them (both versions kept); its deletes are asked about on the P1 page; its lock change gets 401; a P1 lock change with it open gets `old-pages`, and after `force` it gets 401 everywhere |
| U4 | today's page against an account on version 2 | its writes become proposals; a version 2 page merges them; its deletes are asked about |
| U5 | a P1 tab when its account moves | 409 `sync2`, status row 3, and the reload imports it |
| U6 | a locked device with today's data | nothing read before the passphrase; then the import |
| U7 | a device back after months (fake clock) with a store that stopped saving | nothing lost; nothing old uploaded over new |
| U8 | an account moved back from version 2 to P1 | the stranded notice; **Download** holds the unsent records |
| U9 | the import stopped after each M step (test hook `window.__syncStopAt`) | the next start finishes it; nothing doubled |
| U10 | from step 4: two pages in one browser profile, offline; each changes the same chat; one is closed; the other goes online | both versions on the server |
| U11 | the server stopped, restored from a backup and started, while one device stays open with newer acknowledged text and another writes on top of the restored copy | the open device's next pull sees a new `boot` and runs the check (`p1Start` on P1): its text goes back to the server; the chat the other device wrote on ends with both versions. Run on P1 and on version 2. |
| U12 | P1: a tab is duplicated (the copy shares `sessionStorage`); both copies change the same chat while online, then one is reloaded | each tab has its own id; the server holds both changes; no upload marked `same` was made by the other tab |

### 9.8 Once, by hand, before `SYNC_V2=all`

Take a copy of a real data folder and an export of a real browser profile into a test stack. Upgrade them, then
compare the list of chats and their signatures on both sides before and after. The installer rehearsal that exists
gets this as one more step.

---

## 10. The build order

The steps are ordered so that every finding that deletes or overwrites data on the server is closed first, in
Release 1 (steps 1 and 2). Each step below says:
- what it builds and where;
- which findings it closes (section 12 has the rule and the test per finding);
- why it is safe to ship on its own;
- the gate: the tests that must pass before it ships;
- how to go back.

File names follow the module layout of the `solid` work (`api/lib/*.js`, `web/app/core/*.js`). Another agent is
splitting `core/sync.js` right now, so a function may end up in a neighbouring module. The functions and their rules
are what count.

### 10.1 The steps

**Step 0: tests first** (phase 1, ships alone)
- **What:**
  - `test/helpers/p0-model.mjs`: today's pull and push decisions (`wt-base` `core/sync.js`), copied as a Node client, so the API tests can speak like today's page.
  - `api/test/sync-v1.test.js` pins today's answers. Step 1 then changes only the answers it means to change, and the diff of this file shows them.
  - The browser tests of 9.6, marked `todo`. Each is run once against the old checkout and seen to fail for the reason its row states; that run is noted at the top of the file.
  - `test/unit/sync-sim/`: design C's prototype and design A's `sim.mjs` and `mutants.sh` (9.5). The judges' probes as `todo` tests (9.4).
  - Pinned outputs: `legacyHash` on fixed inputs; `test/fixtures/digest.json`.
  - A helper that starts today's server (`wt-base/api/server.js`) on a given data folder, for the rollback tests.
  - A test that pins the service worker: page loads go to the network first.
- **Closes:** nothing.
- **Safe alone:** no product code changes.
- **Gate:** `node --test` passes, with the `todo` marks in place.

**Step 1: the server's nets** (phase 1; Release 1, ships with step 2)
- **What** (3.1 to 3.3, 3.5, 3.6):
  - revisions per account: `nextRev`, `idx.rev` and the floor;
  - `accounts.change` after the whole body, and `writeJsonDurable`;
  - heads by `headOf` (`by`, `wid`, `k`, `hist`, `shas`, `at`), `data` last;
  - `trash/` in place of `unlink`; tombstones kept for good; `repairPlan`;
  - every unlabelled upload becomes a proposal (`addProposal`), and unlabelled pulls get "nothing new";
  - `lockGuardP0`, `lockGuardP1`, `envelopeOk`, `secretsPlain`; `idx.p0 = 'closed'` after a lock change;
  - P1's fields: `base`, `conflicts`, `refused`, `same`, `ids=`, `list=1`, `legacy=1`, `done`, paging, `hist`, `boot`, `oldSeen`;
  - `/api/me` with `sync`, `maxChat`, `maxBody`, `lock`, `trash`;
  - scheduled tasks through `change`;
  - limits: `MAX_BODY` 40 MB, `maxChat` 32 MB.
- **Where:**
  - `api/lib/sync-rules.js` (new, pure);
  - `api/lib/accounts.js` (`change`, durable writes, the repair once per account and process);
  - `api/lib/storage.js` (the four routes, by label);
  - `api/lib/tasks.js`;
  - `api/lib/config.js`;
  - `api/server.js` (wiring). `revisions.js` stays for the knowledge base; chats, settings and projects take `nextRev` per account.
  - README: one API process per data folder; restore a backup with the server stopped; the new variables.
- **Closes:**
  - fully: server-index-lost-update, index-race, first-sync-oom, big-chat-upload-oom;
  - the server half of every delete finding (stale-cache-deletes, chat-store-overflow-deletes-on-server, storage-full-deletes-chats, sync-deletes-when-store-full, pictures-fill-storage): no delete or stale copy from an old page reaches a record;
  - the server half of lock-dropped-by-stale-device;
  - the server half of chat-overwrite-two-devices, stale-upload-overwrites, settings-last-writer-wins and task-result-lost-while-chat-answers: the base check, and tasks through `change`.
- **Safe alone:** for today's pages it is. They keep running: every answer keeps its shape, uploads are answered as done, and a lock change gets 401, which today's page shows as "session ended" while it keeps its data. Nothing is removed from disk: `unlink` became the trash.
- **Why it still ships with step 2:** without P1, nobody merges the proposals, so devices would stop seeing each other's work.
- **Gate:**
  - 9.2: every server rule;
  - 9.3 `sync-v1.test.js`, with the P0 model and a P1 model, including `t9-indexrace` and the same-millisecond test;
  - the rollback test: today's server on a Release 1 folder;
  - the step-0 API tests change only where this step means to.
- **Back:** today's API. It reads the new heads (`rev`, `data`). Proposals stay in `legacy/` for the next upgrade (7.7).

**Step 2: the page's stopgaps, P1** (phase 1; Release 1, ships with step 1)
- **What** (4.1, 5.1 to 5.3, 5.7 to 5.12, 6.6):
  - the pure rules in `core/sync-rules.js`: `sync-merge.js` grows into it (`canon`, `sigOf`, `legacyHash`, `wire`, `fieldKind`, `baseOf`, `mergeChat`, `fork`, `unslim`, `merge3`, `mergeSet`, the schemas, `formChanges`, `descends`, `digestOf`, `changedChats`, `chooseModel`, and the `p1…` functions);
  - `core/sync-status.js` (`statusOf`);
  - the P1 engine in `core/sync.js`: `round()`, labelled requests, `p1Start`, `p1Incoming`, `p1Cursor`, `p1Tombstone`, `p1Legacy`, `p1Push`, `p1AfterPush`, `p1Delete`; the tab id (per page load) and `sleutel.dev`;
  - `core/local.js`: `p1WriteLocal`, with the slim rules, the `stale` mark and the toast with sync on; the warning before closing;
  - the lock:
    - `core/seal.js`: `b64` in pieces;
    - `ui/lock.js` and `core/vault.js`: the `enableLock` order, `turnLockOff`, `p1Lock` before anything, the `showUnlock` guards, Lock now;
  - `core/account.js`: `p1FirstSignIn`; sign-out by `signOutPlan`; `switchPlan`;
  - settings:
    - `ui/settings.js` and `core/settings.js`: `saveSettingsForm` by `formChanges`; pulled settings applied path by path;
    - `chat/models.js`: `ensureModel` and `refreshModels` through `chooseModel`;
  - busy chats:
    - `chat/send.js` (`nameChat`), `features/compare.js` (`startCompare`) and the plan and agent editors: `app.busy` while open, `chatById` after every `await`;
    - `ui/chat-menu.js`: `deleteChat` through `p1Delete`;
  - redraw only on change; the aside chip in the chat header and "Kept aside" in Settings; the `oldSeen` notice.
- **Closes** (with step 1):
  - the six VAULT findings;
  - lock-dropped-by-stale-device, lock-resets-model, first-signin-reload-loop;
  - settings-form-overwrites-synced, local-copy-dropped-unsynced;
  - the page half of every delete finding: deletes only from `meta.del`, the `stale` mark, a slim copy that keeps text;
  - chat-overwrite-two-devices, stale-upload-overwrites, settings-last-writer-wins, task-result-lost-while-chat-answers;
  - own-push-echo, sync-echo-redraw, own-sync-echo-replaces-chat, editor-edits-lost-after-sync;
  - slim-copy-overwrites-edits, full-download-every-start.

  After Release 1 every finding is closed except anthropic-hardwired-proxy, which belongs to another package (12).
- **Safe alone:** with step 1 it is. P1 only adds refusals and merges, never a delete it was not given.
- **Gate:**
  - 9.1 for every function this step ships;
  - 9.4 against the P1 functions: probe-A tests 1 to 4, probe-C cases b, b2, c and e, `a-stale-retry`, `stale-variants`;
  - 9.6: every browser test drops its `todo` and passes, and so do the canary and status line tests;
  - 9.7: U1, U3, U7, U11 and U12 on P1.
- **Back:** the previous page, together with the previous API. Today's page ignores P1's extra notes.

**Step 3: version 2 on the server** (phase 2, ships alone)
- **What** (3.4, 3.5):
  - the routes `pull`, `fetch`, `push`, `lock` and `list`, and the trash and proposal routes, in `api/lib/sync-v2.js` (new), on the rules of `sync-rules.js`;
  - `idx.v2`, and P1's 409 `sync2`;
  - the digest kept per account in memory;
  - `trashDue` and the clean-up;
  - `SYNC_V2` and `SYNC_OLD`.
- **Closes:** nothing. It prepares step 4.
- **Safe alone:** no page calls it. The routes answer 404 outside `SYNC_V2`, which is empty by default, and the old routes behave as in Release 1 while `idx.v2` is false.
- **Gate:**
  - 9.2: `oldRoute`, `addProposal`, `trashDue`;
  - 9.3 `sync-v2.test.js`;
  - every Release 1 test unchanged.
- **Back:** the Release 1 API. It ignores `idx.v2`.

**Step 4: version 2 on the page, for accounts without a lock** (phase 2, ships alone)
- **What** (4.2 to 4.5, 5.4 to 5.6, 7.2):
  - `core/store.js` (new): `idbBackend`, `memBackend`, `lsJournal`, `apply`, `moveAccount`, the backup;
  - the version 2 engine in `core/sync.js`; P1 moves to `core/sync-v1.js`;
  - `engineFor` at boot, after `store.load()`;
  - `core/sync-import.js` (new): `classifyImport`, `planImport`, M0 to M7, and the re-import when a v1 key changes;
  - the pull, fetch and push rules, adoption, the start check, `planLegacy`, `planRoom`, Q1 to Q5;
  - the sync leader (Web Locks), `seq` compare-and-set, BroadcastChannel;
  - the status rows of version 2; `navigator.storage.persist()`; **Download** of the backup in Settings → Backup.
- **Who gets it:** addresses that do not use encryption are added to `SYNC_V2` one by one, the operator's own first.
  - An account with a lock stays on P1: `engineFor` gives v1 while `V2_LOCK` is false (7.2).
  - On a version 2 account the encryption setting says "comes with the next update".
  - A device whose v1 data has a lock while the account has none gets the question of 6.3 row 11b. In this step only **Turn it off here** is offered (the vault is opened with the passphrase and imported readable). Until the person chooses, the import waits and nothing syncs.
- **Closes:** no finding is left open after Release 1. This step removes the limits of P1 for these accounts:
  - the 5 MB ceiling and its slim copies;
  - two tabs sharing one copy;
  - merges without a base, and their spare asides;
  - P1's echo of other devices' copies, where version 2 pulls marks only.
- **Safe alone:**
  - Switched on per address.
  - The import keeps the v1 keys until everything is on the server, and keeps a 30-day backup.
  - Any other account runs P1 as before.
- **Gate:**
  - 9.1 for the store and the version 2 functions;
  - 9.4: every probe against version 2, probe-C2 included;
  - 9.5: the sim drives the real engine on `memBackend`, and `mutants.sh` passes;
  - 9.6 on version 2; 9.7 U2, U4, U5 and U7 to U11;
  - the store tests once in a real browser on `idbBackend`;
  - 9.8 by hand on the operator's own account.
- **Back:**
  - Take the address out of `SYNC_V2`. `engineFor` then gives P1 and the stranded notice with **Download** (7.7).
  - Or deploy the step 3 page.

**Step 5: encryption on version 2** (phase 2, ships alone)
- **What** (6.1 to 6.5):
  - `core/lock.js` (new): `lockStep`, every row as a table entry;
  - the lock route in use;
  - `sealStore`, `resealStore` and `unsealStore` in the store; `planConvert`; `oldKeys`;
  - the unlock and ask dialogs of version 2; first sign-in with a lock;
  - the import's M2 waits in LOCKED;
  - `V2_LOCK = true`: locked accounts may join `SYNC_V2`.
- **Closes:** the same as step 4, now for accounts with a lock.
- **Safe alone:**
  - Locked accounts are added one by one.
  - Until an account is added, it runs P1 with the Release 1 lock rules.
  - A conversion that is cut off goes on after the next unlock (7.6).
- **Gate:**
  - every `lockStep` row and the "any other pair" walk; every `planConvert` row;
  - 9.6 `sync-lock` on version 2 with a lock, and the canary;
  - U6;
  - a conversion stopped after each record and resumed.
- **Back:** as step 4.

**Step 6: the trash and proposals UI** (phase 3, later, ships alone)
- **What:**
  - Settings → "Deleted chats": restore as a new chat, or onto its id (fetch, then a normal push on the tombstone's revision), and drop;
  - the list of waiting proposals, with what they would change;
  - "What sync did": merges, asides and notices of the last 30 days, kept on the device.
- **Closes:** no finding. It makes what the server keeps reachable without the operator.
- **Safe alone:** it reads, and restores through the normal push.
- **Gate:** browser tests for restore (as new, and onto the id) and for the proposal list.

**Step 7: one engine** (phase 3, later, ships alone)
- **What:**
  - `SYNC_V2=all`;
  - after 30 days in which no account saw an old page (the server logs each account's `oldSeen` at start), `SYNC_OLD=closed`;
  - then P1 leaves the page: `core/sync-v1.js`, the `p1…` functions, and the v1 writes in `core/local.js`.
  - The import (M0 to M7) and `legacyHash` stay, for devices that come back after months.
- **Closes:** nothing. It is cleanup.
- **Safe alone:**
  - Each part can be undone by the variable it sets.
  - A page without P1 still imports v1 keys.
- **Gate:**
  - 9.8 on a copy of real data;
  - U7 with a device whose data is older than step 4.

**Later** (phase 3, each ships alone when it comes):
- **the data key**: one random key wrapped by the passphrase key, so that a passphrase change does not seal every record again;
- **attachments stored once by hash**, outside the chat records;
- **project files** as records in the store;
- **the model per device**;
- **anthropic-hardwired-proxy** (finding 11 of the review): it is fixed in the providers and installer package, not here.

### 10.2 What phase 1 already does, so later phases are possible

| later need | already done in phase 1 |
|---|---|
| version 2 cursors (H7) | `idx.rev` per account, and `now` is a revision (step 1) |
| adoption and restore (5.4) | `wid` and `hist` in every head, and `hist` sent to P1 (step 1); `sleutel.dev` exists (step 2) |
| the import (7.2) | P1's notes `pv`, `rev`, `del`, `sig`, `stale`, `legacyDone`, read as they are; `legacyHash` pinned (steps 0 and 2) |
| one place for the lock (H5) | the lock only in `settings.json` `data.lock`; `k` on every sealed record, on the wire and in the heads (steps 1 and 2) |
| proposals and the trash UI (step 6) | `legacy/`, `trash/` with `by` and `at`, tombstones kept for good (step 1) |
| moving accounts to version 2 | `/api/me.sync`; P1 understands 409 `sync2` (steps 1 and 2) |
| pure rules shared by both engines | `core/sync-rules.js`, `api/lib/sync-rules.js` (steps 1 and 2) |
| the data key (later) | records name their lock (`k`), and the device keeps `bk` and `oldKeys` from step 5; a data key is one more kind of `k` |
| the status line in version 2 | `statusOf` with every row (step 2) |

### 10.3 Order of work inside Release 1

Release 1 is the largest step, so it is built in this order, each part with its tests green before the next:
1. `api/lib/sync-rules.js` and its unit tests (9.2).
2. `accounts.change`, the durable writes and `repairPlan`.
3. The routes: first P0 (proposals), then P1. `sync-v1.test.js` turns green part by part.
4. `core/sync-rules.js`: merges, schemas, `statusOf` and the P1 functions, with their unit tests (9.1) and the probes (9.4).
5. The P1 engine, then the lock in P1, then sign-out and first sign-in.
6. The UI: asides, the status line, the notices.
7. The browser tests (9.6) drop their `todo` one by one, then U1, U3, U7, U11 and U12.

---

## 11. What was not done, the limits, and the risks

### 11.1 Not chosen, or later

| what | why not, or not now | what phase 1 already does for it |
|---|---|---|
| a CRDT or an operation log | A dependency or a large new module, and the chats' real conflicts are few. Versions of a message and asides cover them with code that is already there (`chat/versions.js`). | — |
| merging on the server | With a lock the server cannot read content, so merging would have two homes. Every merge happens on a device; the server only compares revisions. | — |
| a push channel (server-sent events) | The pull without content every 30 seconds is cheap. A channel adds a connection to keep alive behind Cloudflare. | — |
| the data key (a random key wrapped by the passphrase key) | Changing the passphrase would not need every record sealed again. But older pages could not open such records, so it needs its own upgrade rule (7.7). Later. | every record names its lock (`k`); the device keeps `bk` and `oldKeys` (10.2) |
| attachments stored once, by hash | Smaller uploads and stores. A new record kind and route. Later. | `maxChat` holds a chat that is too big, and `unslim` keeps each attachment's place and name |
| project files in the store | They now travel inside the projects record. Later, as their own records. | projects merge per item (`PROJECTS_SCHEMA`) |
| the model per device | It belongs to the model menu. `chooseModel` never saves, so the stored choice only changes when the person picks one. | schema kind `device` exists; `_auto` is device-only |
| sealing the readable settings (theme, model, instructions, skills, prompts) under a lock | Today they stay readable so the page can be painted before unlocking. Guarantee 4 names chats, keys, connectors and memory, and those are sealed. | `pub` and `box` are apart in the store (4.2) |
| a live view of the same chat in two tabs while a reply streams | The other tab gets the result when the reply ends (BroadcastChannel after `apply`). | — |
| a restore UI for deleted chats | Step 6. Until then the operator can copy a file back from `trash/`. | tombstones kept for good; `trash/` with `by` and `at` |
| anthropic-hardwired-proxy (finding 11 of the review) | It is not about sync and loses no data. It belongs to the providers and installer package. | — |

### 11.2 Stated limits

1. **Old pages cannot be told the truth.**
   - With `p0` open, today's page sees no other device's changes after Release 1 and still paints "Synced at *HH:MM*". What it uploads is safe as proposals.
   - With `p0` closed, it alternates between "Your session ended" and "Synced at".
   - The newer pages show the `oldSeen` notice "reload it there" (7.3). A tab left open for days sees nothing new for days.
2. **Memory-only work in an old tab can be lost.** This is work that today's page could not store because its storage was full. It is lost when that tab is closed after a lock change made it get 401, or after its proposals passed `PROPOSALS_MAX_MB` (507). A lock change first warns about old pages seen in the last 10 minutes (6.3 row 27). An old page that starts empty (loaded offline, then online) shows nothing until it is reloaded.
3. **P1 lives inside localStorage** (about 5 MB) until step 4 moves the account:
   - big chats are stored as slim copies, which keep their text but not attachments, run output or long blocks;
   - a write that fails marks the notes `stale`, shows the toast, and makes the tab warn before closing.
4. **Two P1 tabs of one browser share one copy** in localStorage, as today's tabs do. Offline work in a tab that is closed before it syncs can be overwritten by the other tab's next write. Online, both tabs send with bases, so nothing is lost on the server. Version 2 (step 4) closes this.
5. **Merges without a base** (P1, the import, proposals) may set aside a value that was not a real conflict (`why: 'no-base'`), and may bring back a label that was removed (sets take the union). One **Dismiss** removes such an aside. Version 2 merges with a base.
6. **Settings switches and picks** (kind `value`: theme, model, toggles) are not kept aside. The server's value stands, and the other one is only noted in the sync log (5.3 rule 11).
7. **A restore when more than 32 writes came after this device's version.** `descends` then takes the server's copy as grown from it (5.4). This matters only after the server was put back from a backup.
8. **A restore under a running server** is noticed only at a device's next start, or by `reset` if nobody wrote in between. The README says to stop the server for a restore, and the restart changes `boot`.
9. **A chat that the server lost, while this device kept only its marks** (its body was evicted), cannot be restored from this device. The status line names it (`lost-on-server`, 5.4).
10. **A chat over 32 MB** stays on its device, held `too-big`, until attachments are stored apart (later). Today's page retries a 413 every 20 seconds; only a chat between 40 and 95 MB makes it do so.
11. **One API process per data folder.** Two would interleave their account steps (3.1).
12. **During step 4**, an account in `SYNC_V2` cannot turn encryption on. Encryption on version 2 comes with step 5.
13. **A server that is itself hostile** is not defended against: it serves the page. The lock protects against a server that stores and reads, not against one that changes the code.
14. **The status line of today's page** cannot be explained, because it is old code. Guarantee 6 holds for P1 and version 2.

### 11.3 Risks

| risk | what reduces it |
|---|---|
| Two engines in the page from step 4 to step 7 | Both engines use the same pure rules (`sync-rules.js`). P1 is frozen after Release 1 except for fixes, and step 7 removes it. The browser tests run on both engines. |
| Release 1 is large: server and page change together | Tests come first (step 0), with a model of today's page; the work has a fixed order (10.3); today's server is tested on a Release 1 folder, so going back is tested. |
| The real browser is not the model: IndexedDB differs between browsers (Safari removes script-written storage of sites not visited for 7 days; private windows; quota estimates) | The store tests also run on `idbBackend` in a real browser. `navigator.storage.persist()` is asked for. Clean records come back from the server at the start check. Dirty records are the exposure: the status line counts them and **Download** saves them. |
| A conversion is cut off (tab closed, storage full, offline) | It works record by record, each in its own store step. The old key stays sealed in `oldKeys` until no record needs it (6.3 row 29). The status line says "Encrypting *n* chats…" (row 12) or names the waiting chats (row 14). |
| The trash and proposals grow | `TRASH_DAYS`, `TRASH_MAX_MB` and `PROPOSALS_MAX_MB`; proposals are deduplicated by content, and stale copies that a record already had are dropped (3.5). |
| Assumptions about the service worker | A test pins that page loads go to the network first (step 0). If that ever changed, old pages would live longer, and proposals keep them harmless. |
| Hashing large chats on every save (`changedChats`), and the server hashing each version (`shas`) | `saveChats(id)` hashes only that chat; signatures are cached per chat object; the server hashes text it already holds; the digest is kept per account in memory. |
| Merge noise: versions and asides the person did not expect | Real conflicts need two devices changing the same chat before either syncs. Merges without a base, the noisy kind, end with step 4 for chats and step 7 for proposals. Asides have **Use** and **Dismiss**. |
| The sim checks the model, not the real engine (the judges' remark) | From step 4 the same random histories drive the real `core/sync.js` on `memBackend` (9.5). |

---

## 12. Every finding: the rule that closes it, the test that proves it

Ids are those of `fix/SYNC.md` (24) and `fix/VAULT.md` (6). The twelve of the review "state-sync" carry their
number (#1 to #12). "Step 1+2" is Release 1. The browser test files are in `test/ui/` (9.6); the API tests are in
`api/test/` (9.3); the unit tests are named by function (9.1, 9.2). Every browser test fails on today's code and
passes from Release 1, on P1, and from step 4 on version 2 as well.

| finding | step | the rule that closes it | the test that proves it |
|---|---|---|---|
| stale-cache-deletes (#2) | 1+2 | H1: a delete leaves a device only from `meta.del` (`p1Delete`) or a tomb (`delete` op). The server applies a delete only with a base (`applyDelete`), and an old page's delete is a `del` proposal (3.5). A failed local write sets `stale`, and `p1Start` then compares with the list and never infers a delete (5.12). Version 2: Q1 to Q5 (4.4). | `sync-storage`: full storage, three new chats, an old one continued, reload (`1/t4-quota.js`); units `p1Start`, `p1Tombstone`, `planPull` rows 5 to 7; API: a P0 delete becomes a proposal |
| settings-last-writer-wins (#4) | 1+2 | `merge3` by `SETTINGS_SCHEMA` and `PROJECTS_SCHEMA`: lists by id with `_gone`, counters, texts to the asides (5.3). P1 sends `base: meta.setRev` and merges without a base on 409 `conflict`; version 2 merges with the stored base (5.12, 5.4). | `sync-settings` (`1/t6-settings.js`, `1/t6b-startrace.js`, `1/t15-projects.js`); unit `merge3` (counters, lists, `_gone`, texts) |
| chat-overwrite-two-devices (#5) | 1+2 | Every upload names its base (H3, `applyPut` → conflict). The device merges with `mergeChat`: different tails become versions (`fork`), and text fields go to the asides (5.2). P1: `p1Incoming` row 6; version 2: `decideIncoming` row 7. | `sync-conflict` (`1/t12-conflict.js`, with the pin variant); unit `mergeChat` message and field cases |
| slim-copy-overwrites-edits (#6) | 1+2 | A slim copy that changed here is merged, never replaced: `p1Incoming` row 6 with `unslim` (5.12). Version 2 stores no slim copies (Q1). | `sync-storage` (`1/t10-slim.js`); unit `unslim` |
| local-copy-dropped-unsynced (#7) | 1+2 | `signOutPlan` asks while anything is unsent, and only **Sign out and remove them** removes it (5.9); `switchPlan` keeps another account's unsent data. Lock: `p1Lock` has no wipe branch (6.6), and `lockStep` changes nothing in LOCKED or an ASK state unless the person confirms (rows 14, 16). | `sync-signout` (`1/t8-signout.js`, `1/t7-lockother.js`); units `signOutPlan`, `switchPlan`, `p1Lock`, `lockStep` |
| server-index-lost-update (#8) | 1 | `accounts.change(dir, fn)`: read the index, change it and write it in one synchronous step, only after the whole body was read (3.2); `writeJsonDurable`. | API `sync-v1.test.js`: two batches at once, one with a slow body (`1/t9-indexrace.js`) |
| own-push-echo (#9) | 1+2 | P1: a record this page load uploaded comes back as `same`, without data (3.3, `p1Incoming` row 2); an equal copy is not redrawn (row 4). Version 2: the pull carries marks only, and a known revision does nothing (`planPull` row 8). | `sync-echo`: send, then count the bytes of the next sync; an edit box survives a round (`1/t3-echo.js`, `1/t14-traffic.js`) |
| first-signin-reload-loop (#12) | 2 | `p1FirstSignIn`: remove the local key first, put it back on failure, write `sleutel.account` only when all moved, and reload at most once in 60 seconds (5.12). Version 2: `moveAccount` without a reload (5.9). | `sync-account` (`1/t5-firstsignin.js`); unit `p1FirstSignIn` |
| lock-dropped-by-stale-device (#3) | 1+2 | Server: `lockGuardP0` (401 on any lock change or plain secrets under a lock), `lockGuardP1` (lock words, compare-and-set), `envelopeOk` on every put (3.3). Page: `p1Lock` before anything is applied or sent (6.6). Version 2: every push names its lock (409 `lock`), and `lockStep` (6.3). | `sync-lock`: A turns encryption on, B comes back with a change (`1/t13-lockoff.js`); units `lockGuardP0`, `lockGuardP1`, `p1Lock`, `lockStep`; API: 401 and 409 |
| lock-resets-model (#10) | 2 | `chooseModel` never saves; the fallback is the device-only `S._auto`; Lock now keeps the model lists (5.10, 6.4). | `sync-lock` (`1/t2-lockmodel.js`, `1/t2b-locknow.js`); unit `chooseModel` |
| anthropic-hardwired-proxy (#11) | other package | Not about sync and loses no data. It is fixed in the providers and installer package (11.1). | that package's tests |
| sync-echo-redraw | 2 | No echo (`same`, row 4); `renderAll` only after a take, a merge or a removal; settings applied path by path; open editors make a chat busy (5.7, 5.12). | `sync-echo`: an edit box and a selection survive 30 seconds (`3/t5-editbox.js`, `3/t6-scroll.js`) |
| pictures-fill-storage | 1+2 | As stale-cache-deletes. In addition, P1's slim copy also drops picture data, attachments in versions and run output (`p1WriteLocal`), and the toast shows with sync on. Version 2 stores in IndexedDB (step 4). | `sync-storage` (`25/t14-quota-sync.js`, `25/t14b-quota-sync.js`) |
| chat-store-overflow-deletes-on-server | 1+2 | As stale-cache-deletes and pictures-fill-storage. | `sync-storage` (`26/t-quota2.js`, `26/t-quota3.js`) |
| task-result-lost-while-chat-answers | 1+2 | A task writes through `change` and adds to `hist` (3.6). A busy chat is skipped and the cursor stays below it (`p1Cursor`), or deferred (`decideIncoming` row 2). The merge appends task messages after this device's (5.2, task row). | `sync-conflict` (`26/t-tasks.js`); API: a task writes during an upload of the same chat |
| index-race | 1 | `now` and the cursor are revisions from `nextRev`, never clock readings (H7, 3.3). The task's read and write happen in one `change`. | API: the same-millisecond test (step 0 `todo`, passes with P1 requests); `1/t9-indexrace.js` |
| stale-upload-overwrites | 1+2 | Base per upload (`applyPut` → conflict); an old page's upload is a proposal (3.5). The device merges on conflict. | `sync-conflict`: a task adds its answer, the phone sends a follow-up from its older copy; API: a P1 put on an old base gets a conflict |
| first-sync-oom | 1 | P1 pulls are paged (`pageOf`, 16 MB) and built from the file texts; old pages' pulls carry no content (3.5); version 2 fetches by id in pages (5.8). | API: an 80 MB account's first P1 sync comes in pages within a measured memory bound (`29/big.js`) |
| big-chat-upload-oom | 1 | `MAX_BODY` 40 MB, read by counting and keeping nothing past it; `maxChat` 32 MB (`refused: too-big`); the device holds a chat that is too big (5.8); the container memory limit (INSTALL package). | API: 413 over 40 MB within a measured memory bound, and a 33 MB chat refused (`29/big.js`) |
| settings-form-overwrites-synced | 2 | `formChanges(filled, current)`: Done writes only the paths the person changed (5.3). | `sync-settings` (`28/r5-stale-form.js`); unit `formChanges` |
| storage-full-deletes-chats | 1+2 | As stale-cache-deletes; P1's slim copy also drops text blocks over 256 KB. | `sync-storage`: a 6 MB attachment, more chats, reload |
| editor-edits-lost-after-sync | 2 | Open editors make the chat busy; whatever arrives for it waits (`p1Incoming` row 1, `decideIncoming` row 2); code looks the chat up by id after each `await` (5.7). | `sync-echo` (`2/e12-misc2.js`) |
| sync-deletes-when-store-full | 1+2 | As stale-cache-deletes. | `sync-storage`: 400 chats in a new browser, reload (`31/t2-many.js`, `31/t3-grow.js`) |
| own-sync-echo-replaces-chat | 2 | No echo (`same`, row 4), no redraw without change; `startCompare` and `nameChat` look the chat up by id after each `await` (5.7). | `sync-echo` (`31/t6-echo.js`) |
| full-download-every-start | 2 | P1 drops "`since = 0` when any chat is slim"; `p1Start` uses the content-free list and fetches only what does not match (5.12). Version 2 pulls marks and fetches by id (5.4). | `sync-storage`: 20 chats with a 2 MB picture each, two reloads, bytes counted (`31/t5b.js`) |
| seal-b64-limit (#1) | 2 | `b64` in pieces of 32,768 bytes. `enableLock` writes the vault, reads it back and compares before the route, and removes plain keys only after the route accepted (6.6). A lock without a vault resets the notes, so nothing is taken for deleted. Version 2 seals record by record (6.5). | `sync-lock`: a 300 KB chat, encryption on, reload, unlock (`1/t1-lock.js`, `1/t1b-vault.js`); unit `seal` and `b64` at 3 MB |
| vault-seal-size-limit | 2 | `b64` in pieces (6.6). | `sync-lock` (`28/r16-vault-limit.js`); unit `seal` at 3 MB |
| seal-fails-above-125kb | 2 | `b64` in pieces; P1 sends sealed chats with `k` (6.6). | `sync-lock` (`26/t-lock.js`) |
| enable-lock-half-on | 2 | The order of `enableLock`: everything sealed, written, read back and counted before the route; any failure removes the new vault and says "nothing was changed" (6.6). Version 2: route first, then `sealStore` record by record (6.3 rows 19 and 20). | `sync-lock`: encryption on with the storage almost full (`28/r14-lock-quota.js`) |
| unlock-dialog-escapable | 2 | The dialog cannot be closed while locked, and nothing is written while locked (`showUnlock`, 6.6). Version 2: a LOCKED store is read-only (6.3 row 30). | `sync-lock`: Esc twice, then type (`28/r20-unlock-variants.js`) |
| passphrase-trimmed-on-set | 2 | The passphrase is used as typed. Unlocking tries it as typed, then trimmed, for passphrases saved by today's code (6.1, 6.6). | `sync-lock`: set `' secret '`, reload, unlock (`28/r4-passphrase-trim.js`); unit `seal` |

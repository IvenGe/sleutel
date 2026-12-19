# SERVER-FILES (item 2a): design of the three steps

Made by the design agent of workflow wf_f6e58d6b-4c0 (19 Dec 2026). Step 1 (API store) is built: see the README part
"Files on the server" and api/lib/{file-rules,file-store,chat-files}.js. Steps 2 and 3 follow this design, plus the
additions at the end (what the build, the checks and the repairs learned).

## step1-api

STEP 1 - The API keeps files per account and per chat (api/ only; no web/, no install.sh). Build exactly contract1. Base: ef61b08 (worktree pkg/server-files).

WHAT TO BUILD
1. api/lib/file-rules.js (new, pure, no disk, no clock): FID = /^[A-Za-z0-9_-]{16,64}$/ and isFid; the constants (PART_MIN 65536, MAX_PARTS 10000, MAX_FILES 10000 per account, PARALLEL 4 parts at once per account, WAIT_MS 7 days, UPLOAD_MS 24 h); partsOf(size, part), want(size, part, n); checkCreate({size, part}, limits) -> null or [status, body]; parseRange(header, size) -> {start, end} | 'unsatisfiable' | null; fileFate({state, deletedAt, at, done}, now, graceMs) -> {due: ms|null} with the table of contract1 section 6; limitsOf(config.files) for the GET /files answer.
2. api/lib/file-store.js (new, the only part that knows how the bytes lie on disk; built with {files, now, pid}): paths of files/<chat>/<fid>(.up); readMeta, writeMeta (files.writeJsonDurable at create and done, files.writeJson for 'at' after a part); makeUpload (the only mkdir, 0700); present(folder) -> part numbers; writePart(folder, n, req, {want, sha}) as contract1 section 5 (tmp with 'wx' 0600, for-await chunks with hashing, fsync, check, rename, folder fsync; any failure removes the tmp; never mkdir); finish(.up -> final, fsync of the chat folder); stream(folder, meta, start, end, res) part by part with backpressure; remove(folder) (rmSync recursive, then the chat folder when empty); listing of chats and fids; leftover .tmp names; free(dir) via fs.statfsSync (bavail x bsize).
3. api/lib/chat-files.js (new): createChatFiles({store, files, accountAt, dirs, limits, now, log, defer = setImmediate}) -> {routes, chatDeleted(a, id), settle(dir, chat), sweep()}. The seven routes of contract1 section 1 (the bytes route registered as [method, path, handler, {bytes: true}]); with limits.quota === 0, routes = []. Every handler does all its checks and writes in one synchronous step after the body (or before the stream); the in-memory busy map (parts and dones under way, per account/chat/fid, and the per-account count for 429). chatState(dir, chat) reads chats/<chat>.json existence, index.json (accountAt(dir).idx), trash/ names (<chat>@<rev>.json) and, only when needed, legacy/ proposal heads (files.readHead: kind 'chat', id). settle(dir, chat) is synchronous: state, fate per file, removes what is due and not busy, logs by folder hash and chat id. chatDeleted(a, id) = defer(() => settle(a.dir, id)) inside try/catch (log, never throw). sweep(): async over dirs(), one account per turn (await setImmediate between accounts), per chat synchronous: due files, unfinished uploads past 24 h, leftover .tmp not under way, .up whose meta says done (finished), empty chat folders; names that are not ids left alone and logged once.
4. api/lib/http.js: router.add(method, path, handler, opts = {}); find() unchanged; router.takesBytes(method, path) -> true when the route found was added with {bytes: true}.
5. api/lib/app.js: createApp({..., takesBytes = () => false}); the guard: X-Sleutel as now; content type /^application\/json/ as now, except when takesBytes(req.method, p): then /^application\/octet-stream\s*(;|$)/ and JSON refused (same 403 body). The order who -> guard -> account -> route stays (takesBytes is a pure lookup, separate from findRoute). The handler context gains req (after res).
6. api/lib/config.js: config.files = {maxFile, part, quota, minFree, graceMs} from FILES_MAX_MB (256, >=1), FILES_PART_MB (8, 1..64), FILES_QUOTA_MB (2048, 0 = off), FILES_MIN_FREE_MB (2048, >=0), FILES_GRACE_DAYS (7, 0..3650); no number or out of range -> default or bound; maxFile = min(maxFile, quota) when quota > 0.
7. api/server.js: build the store and chatFiles; chatFiles in the list of parts whose routes are added; createApp gets takesBytes: router.takesBytes; storage's chatDeleted becomes (a, id) => { shares.dropChat(a, id); chatFiles.chatDeleted(a, id); }; after listen: chatFiles.sweep() once, then setInterval hourly (failures logged). storage.js, sync-rules.js, revisions.js, accounts.js and files.js are NOT changed.
8. README.md: a short part 'Files on the server' by the Environment paragraph: what is kept (encrypted bytes per chat, no names), where (users/<hash>/files/), the five variables, when files go (the table in words), that FILES_QUOTA_MB=0 turns it off, that install.sh backups copy them too (they make each backup larger), how to remove them by hand (API stopped: rm -r users/*/files).

FILES IT MAY CHANGE: see filesStep1.

TESTS THAT MUST FAIL FIRST (write them, run them on ef61b08 and see them fail: module not found or 404, then build):
- api/test/unit/file-rules.test.js: the fate table row by row (live, trash, proposal never; deleted at d with at <= d -> d + grace, grace 0 -> d; at > d -> at + 7 d; waiting -> at + 7 d; an upload -> min(at + 24 h, the row)); partsOf/want at the edges (size = k x part, size < part, 10000 parts, 10001 refused); checkCreate statuses; parseRange (a-b, a-, -n, past the end 416, several ranges and junk -> whole); isFid (15 and 65 chars, '.', '/', '%').
- api/test/unit/file-store.test.js (a temp folder, like files.test.js): a part is stored only whole and with the right sha; a cut-off stream, a short body, a long body and a wrong sha each leave no part and no tmp; modes 0700/0600; a part never makes a folder that was removed; finish renames .up and the file reads back whole and by every range across part edges; remove takes the folder and an empty chat folder.
- api/test/unit/chat-files.test.js (fake store and fake accounts from api/test/unit/fakes.js): every route of contract1 with each status and answer shape; two accounts never see each other's files; a file is reachable only through its own chat id; create, quota, count and disk checks are one step (two creates cannot pass the quota together); busy 409 and 429; settle after chatDeleted runs after the request (deferred) and keeps live, trash, proposal and waiting files; the sweep skips busy files, removes stale uploads and leftovers, finishes .up with done, leaves unknown names; FILES_QUOTA_MB=0 gives no routes.
- api/test/unit/app.test.js: 'a route that takes bytes needs X-Sleutel and application/octet-stream; JSON is refused there and octet-stream everywhere else' (new); the handler-context keys test now lists req (changed on purpose).
- api/test/unit/http.test.js: router options and takesBytes. api/test/unit/config.test.js: the defaults object, every variable read, the 'only these variables' list, clamps.
- api/test/files.test.js (new, real API processes via test/helpers/api-proc.js, env FILES_MIN_FREE_MB=0): a 20 MiB file in 1 MiB and in 8 MiB parts up, down whole and by ranges, byte-equal; resume after a part whose connection was cut (no part kept, server up); download headers (octet-stream, attachment, nosniff, CSP sandbox, no-store, accept-ranges); the guard (a part sent as JSON, a JSON route sent as octet-stream: 403); memory: peakDuring a 64 MiB upload grows less than 32 MiB (skip when canMeasure is false); the server's own delete (POST /batch del) with FILES_GRACE_DAYS=0 -> the file is 404 right after, and with the default it stays (state 'deleted', due = d + 7 d) and is gone after a restart with the clock 8 days on (makeClock); a chat put again within the grace keeps its files; a chat never pushed keeps its files 6 days and loses them at 8; a chat in the trash and a chat with a waiting proposal (test/helpers/data-folder.js release1) keep them after 30 days; an upload with a part missing is gone after 25 h; leftover tmp parts are gone after a restart; FILES_QUOTA_MB=0 -> every /files route 404; on disk: folders 0700, files 0600, nothing outside users/<hash>/files; rollback: an API from before (test/helpers/old-server.js, main and solid; skipped when the commit is missing) serves a folder that holds files/ and leaves it as it is.
- api/test/api.test.js: ROUTES gets the /files routes (the sign-in and guard tests then cover them), the JSON-object test gets the JSON /files routes, BLANK gets the FILES_* names.

CHECKS: NO_INSTALL=1 bash /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/check-all.sh <worktree> (no browser set). Expect lint 0 errors 4 warnings, arch 10, unit 308 (1 todo), runner 445 unchanged; api 617 + the new tests, 3 skipped (+ memory/rollback skips if any), 43 todo unchanged (never turn those on). node --test api/test/sync-v1.test.js must still exit 0 (its line-988 test needs the FILES_* names in test/helpers/api-proc.js BLANK). Never start a runner, never touch Docker or install.sh, never call api.anthropic.com; stop only processes you started. No e-mail address, server address, key or password in the repository (example.com addresses in tests only).

STANDS ON ITS OWN: no page calls /api/files yet; nothing is written to files/ until a create; the sweep only reads accounts and finds nothing. FILES_QUOTA_MB=0 removes the routes. Going back: an older API never reads files/ (shown by the rollback test); the folder stays until removed by hand. Lines for the merge: contract1 section 8.

## step2-page

STEP 2 - The page puts large attachments on the server, keeps a reference in the chat, and fetches the bytes when a request, a preview, a download, the privacy mask or the computer needs them. Needs step 1 on the server. web/ plus one line of install.sh.

WHAT TO BUILD
1. web/app/core/stored-rules.js (new, pure, unit-tested in Node): INLINE_MAX = 256 KiB (bytes a block keeps inline); shouldStore(block, {account, private, limits}); part maths (plain part P = part - 16; stored part = part); ivOf(n) = 4 zero bytes + n as uint64 big-endian; the reference block and its stand-in line; isStored(b); sizeOfStored(b) for fitRequest.
2. web/app/core/stored.js (new, core layer): storeOf() asks GET /api/files once per page load (and after sign-in) and gives the limits, or null (404, no account, file: page, offline) = keep files as today. upload(chat, bytes, meta, signal): fid = 16 random bytes base64url (22 chars); a new AES-GCM-256 key per file (WebCrypto), exported raw, base64url; part = min(limits.partMax, 8 MiB), smaller (1 MiB) when the last part took long (each part must arrive within the server's 300 s); every part encrypted with ivOf(n), x-sha256 of the ciphertext (crypto.subtle.digest), PUT .../<n> as application/octet-stream with X-Sleutel; 2 parts at once; retries with back-off; resume through PUT create (have); POST done; cancel; progress events. bytesOf(ref): a memory LRU (100 MB, as keptBytes today), else GET with Range part by part, each decrypted (GCM checks it), joined; errors 'gone' (404), 'uploading' (409), 'offline', 'locked'. remove(chat, fid) and removeChat(chat) for step 3. sha-256 of the plain bytes kept in the reference.
3. web/app/core/server.js: apiBytes(method, path, {body, headers, range, signal}) beside api(): bytes out with application/octet-stream + X-Sleutel, bytes in (arrayBuffer), the same signed-out and no-API errors.
4. The reference stays a TEXT block, so older pages see a line and nothing breaks: {type:'text', fileName, text:'<file name="..." type="..." size="...">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>', stored:{v:1, chat, fid, kind:'image'|'document'|'text'|'binary', media_type, size, part, key, sha, thumb?: a JPEG data URL of at most 16 KB for pictures, how?: the office-text note}}. The text matches today's STAND_IN pattern of features/python.js, so an older page lists the file as missing instead of sending something wrong.
5. When: ui/attachments.js reads files as today. chat/send.js, once the chat has its id, is not private and storeOf() gives limits, queues every block over INLINE_MAX (a picture after fitImage, a PDF, a text, a binary file up to min(MAX_FILE, limits.maxFile)) for upload. The block stays as it is (base64 or text inline; a binary's bytes in memory) until the server has the file; then, when the chat and the block (found by an upId set at attach) are still there, the block is replaced by the reference and the chat saved: from then on localStorage, the vault and the sync carry only the reference. A failed upload leaves the block as it was (as today) and is tried again while the page is open; step 3 moves what is left. The chat's updatedAt does not change for the swap.
6. Where the bytes are needed (materialize(block) in stored.js; never written back into the chat): the request (before fitRequest the sent messages' stored blocks become what they were: image/document base64, text with its text, a binary's stand-in; fitRequest weighs a stored block by stored.size without fetching, and only what stays in the request is fetched; a file of the message being sent that cannot be fetched stops the send with an error note and Retry, one of an earlier message is left out with fitRequest's 'left out' wording); features/mask.js (pdfText, reading attachments for names); ui/message-parts.js previews (the thumb at once, the picture or PDF when opened, a download button that fetches and saves through files/save.js); features/python.js runFiles and sandbox/tool.js (a stored block gives {name, size, sig, load()}; tool.js awaits the loads of a batch before it sends; FILES_MAX 20 MB stays the limit of the computer; sig from stored.sha); ui/backup.js export writes stored blocks back as the blocks they were (an export stands alone), and import puts blocks over INLINE_MAX on the server when the store is there.
7. core/local.js withoutFiles leaves stored blocks as they are.
8. Unchanged on purpose: no account, a file: page, a private chat (never written anywhere, so never uploaded), an API without the store (404) or with FILES_QUOTA_MB=0: files are kept exactly as today. Lock: the key is inside the chat, which is sealed with the lock like any chat, so turning the lock on, off or changing it needs no work on the files; while LOCKED nothing is uploaded or fetched.
9. install.sh copy_data: tar --exclude='./users/*/files/*/*.up' (an upload under way is worth nothing in a backup and makes tar fail); the main session runs test/install.

FILES IT MAY CHANGE: web/app/core/stored.js (new), web/app/core/stored-rules.js (new), web/app/core/server.js, web/app/core/local.js, web/app/ui/attachments.js, web/app/ui/message-parts.js, web/app/ui/backup.js, web/app/chat/send.js, web/app/chat/formats/shared.js (only if a block has to be built there), web/app/sandbox/fit.js, web/app/sandbox/tool.js, web/app/features/python.js, web/app/features/mask.js, web/app/main.js (wiring), install.sh (the one exclude), test/unit/stored-rules.test.js (new), test/ui/server-files.test.js (new), test/ui/attached-bytes.test.js and test/ui/fit.test.js (only where the store changes what they pin), the install test of the backup. Layering core -> chat -> ui/files -> features/sandbox -> main (test/arch.test.js).

TESTS THAT MUST FAIL FIRST: unit: part maths, ivOf, an encrypt/decrypt round trip with WebCrypto in Node, the reference shape and its STAND_IN match, shouldStore for each case. Browser (test/ui/server-files.test.js, stack({env: {FILES_MIN_FREE_MB: '0'}})): a 1 MB picture sent -> the pretend model got its base64, then localStorage and the server's chat record hold no base64 of it and GET /api/files lists it; after a reload it shows (thumb, then the full picture) and the next message sends it again; a second device sees it and sends it; a 30 MB binary goes up in parts and after a reload a 15 MB one reaches the computer (/api/sandbox/run files); the bytes in the data folder are not the file's bytes (no plain pattern found); without an account, in a private chat, and with FILES_QUOTA_MB=0 the block is inline as today; the store unreachable while sending -> error note with Retry; export holds the bytes, import into a new account uploads them; a chat whose upload failed keeps its block inline after a reload.

STANDS ON ITS OWN: with step 1 deployed. Against an older API (404) the page keeps files as before. An older page (cached, another device, a way back by the updater) reads a reference as a text line and keeps it untouched in the chat, so nothing is lost and a newer page uses it again.

## step3-delete-and-move

STEP 3 - Deleting a chat anywhere removes its files on the server, existing large base64 attachments move out of localStorage to the server, and Settings shows what the server keeps. Needs steps 1 and 2. web/ (and, only if SYNC parts B/C are merged by then, the calls of contract1 section 8 in their files).

WHAT TO BUILD
1. Delete.
   - A delete the person makes (ui/chat-menu.js deleteChat, 'Delete all chats') is put on LSK('files.v1').gone. After the push that carried that chat's delete was answered (one call at the end of core/sync.js sendChats), the page calls DELETE /api/files/<chat> for it and takes it off the list; while it is on the list, every later push tries again. The dialog's 'This can't be undone' then holds for the files too.
   - Deletes the page infers (deletedHere for a chat that is not on the list) and deletes made on other devices remove no file from here: the server's grace, trash and wait rules (step 1) decide, so a delete no person made never takes a file at once.
   - Any delete, here or pulled ('chats-deleted'): the uploads of that chat are cancelled and its bytes leave the memory cache.
   - An attachment taken off a pending message (chip removed after its upload began), a message or a version deleted: when no block of the chat refers to that fid any more, DELETE /api/files/<chat>/<fid> (the page can read its chats; the server never can).
   - If SYNC parts B/C are merged: wire the calls of contract1 section 8 (settle after a trash entry goes for good; chatDeleted after each applied delete). When SYNC's restore from the trash ships (its step 6), that package stops this step's DELETE for chats that go to the trash, so a restored chat keeps its files.
2. Move. A queue in core/stored.js, started from main.js after the first pull: every chat this device holds (not private; readable: unlocked; a _slim chat only after its full copy came back), every image, document or text block over INLINE_MAX without stored: upload as in step 2 and swap the block for the reference (same upId rule, same thumb), one file at a time, the chat saved after each. Skipped while the chat is being answered or has an editor open. A block whose plain sha is already stored in this chat reuses that fid (no second copy after a sync brought the inline version back). Only with the store, online and unlocked. Progress in LSK('files.v1').moved, so a reload goes on. updatedAt does not change. The server's copies of the chats shrink with the pushes that follow; under a lock the vault is written again, sealed.
3. Settings > Storage (features/storage-page.js): a section 'On the server' from GET /api/files: used of quota (meterEl), the chats with files, largest first (the title from this device's chats; 'A deleted chat', 'A chat this device does not have'), their size and number of files, 'Uploading' for unfinished ones, and for files that go 'Removed on <date>' (due). Buttons: Remove (DELETE /api/files/<chat>, confirmDialog danger), 'Remove files no chat uses' (only when every chat is readable and this device has synced: SYNC.fresh(); never a file made less than a day ago, which may belong to a chat still being made elsewhere), and the state of the move ('Moving attachments to the server: n of m', or why it waits). Without the store: 'This server keeps no files: attachments stay in this browser.'

FILES IT MAY CHANGE: web/app/core/stored.js, web/app/core/stored-rules.js, web/app/core/sync.js (the one call after a push), web/app/ui/chat-menu.js, web/app/features/storage-page.js, web/app/chat/versions.js and web/app/ui/composer.js (where an attachment or a version goes), web/app/main.js, test/unit/stored-rules.test.js, test/ui/server-files-delete.test.js (new), test/ui/server-files-move.test.js (new), the storage page's existing tests where the new section changes what they pin; with SYNC B/C merged also the lines of contract1 section 8 in api/lib/storage.js or api/lib/sync-v2.js and their tests.

TESTS THAT MUST FAIL FIRST: deleting a chat with a stored picture -> after the push, GET of the file is 404 and GET /api/files no longer lists it; offline delete -> the file goes once the page is online and the push went; a delete the page inferred and a delete pulled from another device leave the file (state 'deleted', due shown); deleting during an upload cancels it and leaves nothing; removing the only block that refers to a fid removes that file, a fid still referred to stays; 'Delete all chats' removes all; a chat with three large inline pictures from before step 2 is moved: localStorage shrinks below the size of one picture, the server's chat record holds references, the pictures still show and still go to the model, a reload in the middle goes on without a second copy; nothing moves for a private chat, a locked app or without the store; the Storage page shows used/quota, a deleted chat's 'Removed on' date, Remove works, 'Remove files no chat uses' removes an orphan and spares a file younger than a day.

STANDS ON ITS OWN: after step 2. Without it the server's own rules still remove the files of deleted chats (after the grace); this step makes the person's delete immediate, frees the browser of what step 2 did not move, and makes the server's share visible. An older page ignores LSK('files.v1').

## contract1

CONTRACT OF STEP 1: the file store of the API (SERVER-FILES, item 2a). Base ef61b08.

0. WHAT IT IS
Per account and per chat, the server keeps opaque bytes. It never sees a file name, a type or a key: the page (step 2) encrypts every file with a key of its own that lives only in the chat's reference, so under a lock the key is sealed with the chat. The server checks ids, sizes, quota, free disk and the integrity of each part, and decides when files go from the state of their chat, never from what a chat refers to (it cannot read sealed chats).

1. IDS AND ROUTES
- chat: isId of api/lib/ids.js, /^[A-Za-z0-9_-]{4,64}$/ (a chat's own id).
- fid: /^[A-Za-z0-9_-]{16,64}$/ (file-rules.js FID, isFid), made by the page (16 random bytes, base64url, 22 chars). A fid is a file of one chat: files/<chat>/<fid>; the same fid under another chat is another file.
- n: /^(0|[1-9][0-9]{0,3})$/ and n < parts.
Routes (paths as the router sees them, /api stripped by app.js; all need sign-in; every method but GET needs X-Sleutel: 1 and the content type named):
  1. GET    /files[?chat=<chat>]
  2. PUT    /files/<chat>/<fid>          application/json        create or resume an upload
  3. PUT    /files/<chat>/<fid>/<n>      application/octet-stream one part (router option {bytes: true})
  4. POST   /files/<chat>/<fid>/done     application/json        finish
  5. GET    /files/<chat>/<fid>          the bytes, Range
  6. DELETE /files/<chat>/<fid>          application/json ({})
  7. DELETE /files/<chat>                application/json ({})
A path that fits none of these patterns (a bad id, an extra segment, a %-escape) is 404 {error: 'Not found'} like any unknown route. With FILES_QUOTA_MB=0 no /files route is registered: every one answers 404, and the page keeps files as today (that is also how the page tells an older API).

2. TRANSPORT (app.js, http.js)
router.add(method, path, handler, opts = {}); router.takesBytes(method, path) is true when the route that fits was added with {bytes: true}. createApp gets takesBytes (default () => false). The guard keeps its place (who -> guard -> account -> route): X-Sleutel: 1 for every method but GET, else 403 {error: 'Missing X-Sleutel header'}; content type /^application\/json/ for every route except a bytes route, which needs /^application\/octet-stream\s*(;|$)/ and refuses JSON with the same 403 (both forms need a CORS preflight, which the API never grants, so other websites still cannot send them). The handler context gains req (the request as a stream). Bytes routes never call body().

3. REQUESTS, ANSWERS, STATUSES (errors are JSON {error: <word>, ...})
1. GET /files -> 200 {limits: {maxFile, partMin: 65536, partMax, quota, graceDays, waitDays: 7, uploadHours: 24, parallel: 4}, used, count, files: [{chat, fid, size, part, parts, made, at, done, have?, state, due}]}.
   used: the sum of size of every file and upload of the account (what the quota counts); count: how many. Sorted by chat, then made. ?chat=<chat> gives that chat's only; a bad id -> 400 {error: 'chat'}. have (uploads only, done 0): how many parts are there. state: the chat as the server sees it (section 6): 'live' | 'trash' | 'proposal' | 'deleted' | 'waiting'. due: when a sweep removes it (ms), null when it stays.
2. PUT /files/<chat>/<fid> body {size, part} (other keys ignored) ->
   201 {chat, fid, size, part, parts, have: [], done: 0}: a new upload.
   200 the same shape when this fid is in this chat with the same size and part: an upload (have: the part numbers there, ascending; its at is refreshed) or a finished file (have: all, done: ms). Asking again after a lost answer is safe.
   400 {error: 'size'}: size not an integer >= 1. 413 {error: 'too large', maxFile}: size > maxFile.
   400 {error: 'part', min: 65536, max: partMax}: part not an integer in [65536, partMax], or ceil(size / part) > 10000.
   409 {error: 'exists', size, part, done}: this fid is in this chat with another size or part.
   507 {error: 'quota', used, quota}: used + size > quota. 507 {error: 'count', max: 10000}: the account has 10000 files and uploads. 507 {error: 'disk'}: free space of the data disk - size < FILES_MIN_FREE_MB.
   After the body is in, the checks, the count of what the account uses and the write of meta.json are one synchronous step: two creates never pass the quota together.
3. PUT /files/<chat>/<fid>/<n>, raw bytes; headers content-type: application/octet-stream, x-sleutel: 1, x-sha256: 64 lowercase hex of this part, content-length (chunked is counted). want = n < parts - 1 ? part : size - part x (parts - 1).
   200 {n, left}: the part is stored (left: parts still missing).
   404 {error: 'Not found'}: no upload of this fid in this chat. 409 {error: 'done'}: finished already (parts never change after done).
   400 {error: 'part'}: n >= parts. 400 {error: 'sha'}: the header is missing or no 64 hex, or the bytes do not match it. 400 {error: 'length', want}: content-length is not want, or the body ends short or runs over.
   409 {error: 'busy'}: this part of this file is coming in through another request. 429 {error: 'many', parallel: 4}: 4 parts of the account are coming in already.
   507 {error: 'disk'}: free space - want < FILES_MIN_FREE_MB, or ENOSPC while writing.
   409 {error: 'gone'}: the upload was removed while the part came in; its folder is not made again.
   A refused body is read to its end without being kept and then answered (as createBodyReader does), so the caller hears why. A caller that leaves mid-part gets no answer and nothing of the part counts. A part sent again before done replaces the one there.
4. POST /files/<chat>/<fid>/done body {} -> 200 {chat, fid, size, part, parts, done}; 200 the same when it is done already; 404; 409 {error: 'parts', missing: [the first 100 numbers], left}; 409 {error: 'busy'} while a part comes in.
5. GET /files/<chat>/<fid> -> 200 the bytes with content-type: application/octet-stream, content-length, accept-ranges: bytes, cache-control: no-store, x-content-type-options: nosniff, content-disposition: attachment, content-security-policy: default-src 'none'; sandbox. One range bytes=a-b, bytes=a- or bytes=-k -> 206 with content-range: bytes a-b/size; a range that starts at or past size (or a suffix of 0) -> 416 {error: 'range', size} with content-range: bytes */size; several ranges, or a header that is no byte range -> 200 whole. 404 when not there; 409 {error: 'uploading', left} when not finished. Streamed part by part with backpressure (never more than a chunk in memory); a part that vanishes mid-answer breaks the connection.
6. DELETE /files/<chat>/<fid> -> 200 {removed: true|false}; 409 {error: 'busy'} while a part or a done of it is under way.
7. DELETE /files/<chat> -> 200 {removed: n, busy: n}: every file and upload of the chat goes, whatever the chat's state, except those with a part or a done under way (counted in busy).

4. A FILE LARGER THAN ONE REQUEST
A file of up to FILES_MAX_MB (default 256 MiB) goes in parts of `part` bytes, chosen by the page at create: 64 KiB <= part <= FILES_PART_MB (default 8 MiB), at most 10000 parts, every part but the last exactly `part`. Each part is one request, far under nginx's client_max_body_size 100m, Cloudflare's 100 MB and the JSON body limit (parts never go through the JSON body reader, so SYNC's MAX_BODY_MB of 40 changes nothing here). Parts may come in any order, up to 4 at once per account. Resume: PUT create again gives have; send what is missing; POST done. Read back whole or part by part with Range (the page decrypts per part). Parts are never joined into one file.

5. ON DISK
Inside the account folder (users/<first 32 hex of sha256(email)>, accounts.js), nothing anywhere else:
  files/<chat>/<fid>.up/meta.json                  an upload under way
  files/<chat>/<fid>.up/p<n>                       a part that arrived whole (want bytes, sha checked)
  files/<chat>/<fid>.up/p<n>.<pid>.<ms>.tmp        a part coming in (files.js's temporary-name pattern)
  files/<chat>/<fid>/meta.json, p0 ... p<parts-1>  a finished file: never written again, only removed
meta.json {"v":1,"chat","fid","size","part","parts","made","at","done"}: made = create; at = the last create, resume, part or done (the API's clock); done = ms or 0.
- Folders 0700, files 0600, owned by the API's user. Only create makes folders (mkdir -p files/<chat>/<fid>.up); a part, a done or a delete never makes one, so a removed folder (a deleted account) never comes back in part.
- A part: open the tmp with 'wx', write chunk by chunk while hashing (for await over req, so memory holds one chunk), fsync, close, check length and sha, rename to p<n>, fsync the folder, then write meta.at (files.writeJson). Any failure: the tmp goes, nothing counts.
- Create and done write meta.json with files.writeJsonDurable. done: stat every part (exact sizes), write meta with done, rename <fid>.up to <fid>, fsync files/<chat>. A crash in between leaves a .up whose meta says done: the next sweep (or a repeated done) finishes it.
- Free space: fs.statfsSync on the account folder, bavail x bsize.
- Busy (parts and dones under way, per account, chat and fid, and the count per account for 429) is kept in memory: one API process per data folder (README).

6. HOW A FILE IS TIED TO A CHAT, AND WHEN IT GOES
The tie is the path: account folder / files / chat id / fid. A file goes only by the rule fileFate (file-rules.js, pure), applied by settle(dir, chat), which reads the chat's state and removes in ONE synchronous step (no await between reading and removing, so no request of the account comes in between), and never removes a file that is busy. The chat's state:
- live: chats/<chat>.json exists, or index.json chats lists it;
- trash: trash/ holds <chat>@<rev>.json (any rev): it can still come back;
- proposal: legacy/ holds a waiting proposal of kind 'chat' for this id (heads read with files.readHead, only when the chat is neither live nor in the trash and legacy/ is not empty);
- deleted at d: index.json deleted[chat] = d (a revision, never below the clock of the delete);
- waiting: none of these: a chat still being made (its files went up before its first push) or one the server lost.
Due (removed at the first settle or sweep at or after it):
  upload (done 0), any chat      -> min(at + 24 h, the row below)
  live, trash or proposal        -> never
  deleted at d, at <= d          -> d + FILES_GRACE_DAYS (default 7, 0 = at once)
  deleted at d, at > d           -> at + 7 days (it came after the delete: a device that had not heard of it, being made)
  waiting                        -> at + 7 days
Who removes:
- The server's own delete of a chat (POST /api/batch del, today's storage.js): it already calls chatDeleted(a, id); server.js passes that to shares.dropChat and chatFiles.chatDeleted, which settles that chat right after the request (setImmediate: the index is saved by then). With FILES_GRACE_DAYS=0 the files go there; otherwise they wait out the grace (old pages can still delete chats nobody deleted, and a stale device can bring a chat back with today's routes).
- A tombstone the sync writes (repairPlan, applyDelete of SYNC parts B/C): the settle of chatDeleted when the SYNC keeps calling it, and in any case the hourly sweep. While the chat's trash entry exists (SYNC trash, TRASH_DAYS) its files stay; when the entry goes (expiry, drop, the plain entries removed when the lock goes on) the files are due at d + grace, normally at once.
- A deleted account: everything of it is inside its folder, so removing users/<hash> (by hand, with the API stopped, or by a later route) removes its files; the sweep only walks existing account folders and nothing makes a folder but a create of a signed-in person.
- The orphan sweep: once after listen, then every hour (server.js). Per account (yielding between accounts), per chat synchronously: due files, uploads unfinished for 24 h, leftover .tmp parts not under way, .up folders whose meta says done (finished, not removed), empty chat folders. A chat still being made keeps its files for 7 days after their last upload; names in files/ that are no ids are left alone (logged once). It logs the folder hash and chat id, never an e-mail address.
- The person, through the page: DELETE of one file or of a chat's files (step 3).

7. LIMITS, QUOTA, CONFIG (config.js -> config.files, bytes and ms; server.js hands it over)
FILES_MAX_MB 256 (>= 1; at most the quota), FILES_PART_MB 8 (1..64), FILES_QUOTA_MB 2048 per account (0: the store is off, no routes), FILES_MIN_FREE_MB 2048 (>= 0; tests set 0), FILES_GRACE_DAYS 7 (0..3650). No number or out of range -> the default or the bound. Constants (file-rules.js, not settings): part >= 64 KiB, 10000 parts per file, 10000 files per account, 4 parts at once per account, 7 days wait for a chat being made, 24 h for an unfinished upload.

8. LINES FOR THE MERGE (files the SYNC package also changes, or will)
- api/server.js: require file-store and chat-files; const fileStore = createFileStore({ files, now, pid: process.pid }); const chatFiles = createChatFiles({ store: fileStore, files, accountAt: accounts.at, dirs: accounts.dirs, limits: config.files, now, log }); storage's chatDeleted: (a, id) => { shares.dropChat(a, id); chatFiles.chatDeleted(a, id); }; chatFiles in the list of parts whose routes are added; createApp({..., takesBytes: router.takesBytes}); after listen: chatFiles.sweep().catch(log) and setInterval(() => chatFiles.sweep().catch(log), 3600e3).
- api/lib/config.js and api/test/unit/config.test.js: the files object and the five FILES_* names next to SYNC's MAX_CHAT_MB, PAGE_MB, TRASH_*, PROPOSALS_MAX_MB and its MAX_BODY_MB of 40; both kept.
- test/helpers/api-proc.js BLANK (SYNC's helper): FILES_MAX_MB, FILES_PART_MB, FILES_QUOTA_MB, FILES_MIN_FREE_MB, FILES_GRACE_DAYS: '' (sync-v1's line-988 test requires every config variable to be blanked).
- README.md: the part 'Files on the server' by the Environment paragraph SYNC also extends.
- For SYNC parts B/C (their package, later): storage.js keeps calling chatDeleted(a, id) after every delete it applies (trash move included); wherever a trash entry is removed for good (POST /v2/trash/drop, the trashDue clean-up, the plain entries removed when the lock goes on) call chatFiles.settle(a.dir, id) after the change is written. Without these calls the hourly sweep does the same within the hour. /api/me needs no field. The P1 merge (mergeChat) treats a block's stored object as one value.
- api/test/api.test.js: ROUTES and BLANK get the /files routes and FILES_* names.

## decisions

1. Files live inside the account folder, one folder per chat: users/<hash>/files/<chat>/<fid>. The path is the tie to account and chat. A chat's files go by removing one folder, an account's files go with the account folder, and nothing of an account is kept elsewhere.
2. The server decides removal from the state of the chat (live, in the trash, a waiting proposal, deleted at d, not known yet) through one pure rule (fileFate), never from references. It cannot read sealed chats, so it cannot count references.
3. Removal works by reconciliation, not by trusting hooks. settle(dir, chat) reads the state and removes in one synchronous step. It runs right after the server's own delete (the existing chatDeleted hook, fanned out in server.js), at start and every hour. Hooks only make it prompt, so every delete path is covered: today's unlink, the SYNC trash, repairPlan, trash expiry, and an account folder removed by hand. storage.js and the other SYNC files are not touched.
4. A grace period after a delete (FILES_GRACE_DAYS, default 7, 0 allowed). Today's pages can still delete chats nobody deleted (the SYNC findings), and a stale device can bring a deleted chat back on today's routes. A person's own delete removes the files at once through the page (step 3), so the dialog's "can't be undone" holds. The trash and waiting proposals keep files, because those chats can come back.
5. "A chat still being made": the files of a chat the server does not know yet, and files uploaded after a chat's delete, wait 7 days after their last upload. Unfinished uploads go after 24 h.
6. The page encrypts every stored file with a key of its own (AES-GCM, one IV per part), and the key lives only in the chat's reference. The server holds only ciphertext, with no name, type or key. Under a lock the key is sealed with the chat, so turning the lock on, off or changing it needs no work on the files. "With a lock nothing readable is stored" holds without the server checking a k per file.
7. Uploads go in raw parts (application/octet-stream), not base64 JSON. Each part has a fixed size declared at create (64 KiB to FILES_PART_MB, default 8 MiB), is checked by exact length and x-sha256, and is written to a temp file, fsynced and renamed. Parts stay as separate files and are never joined (no second big write). Range reads span the parts.
8. Uploads under way live in <fid>.up and are renamed at done. A finished file never changes again, which keeps backups and readers simple, and lets install.sh exclude uploads under way (step 2).
9. The page makes the file ids (16 to 64 chars). Create is idempotent and doubles as resume (it returns have).
10. app.js accepts application/octet-stream only on routes that declare bytes (router option), so the CSRF guard keeps its strength. The handler context gains req, and the who -> guard -> account -> route order is kept.
11. The quota counts declared sizes, reserved at create. There are also a count limit (10000), a free-disk guard (FILES_MIN_FREE_MB) and 4 parts at once per account. FILES_QUOTA_MB=0 removes the routes, which is the off switch and also how the page sees "no store" (GET /api/files 404). No new field goes in SYNC's /api/me.
12. No dedupe across chats: each chat owns its copy, so deletion stays per chat. This replaces SYNC's "later: attachments stored once by hash".
13. Step 2's reference is a text block with a stand-in line that matches today's STAND_IN, plus a stored object. Older pages then see a line and keep the block, instead of breaking. A block keeps its inline bytes until the upload is done, so a failed upload loses nothing compared with today.
14. The computer keeps FILES_MAX at 20 MB: the page fetches the bytes and sends them as today. A server-side hand-over of larger files is left for later.
15. Downloads are served only when done, as attachment with nosniff, CSP sandbox and no-store. The page keeps an in-memory cache.
16. The new code is split as the API is: file-rules.js (pure), file-store.js (the disk), chat-files.js (routes, settle, sweep). The ids pattern goes in file-rules.js, so ids.js stays as it is.

## risks

1. Backups. install.sh tars the whole data volume on every update and keeps five copies whole, so stored files multiply disk use about six times. tar also fails when a file changes during the copy. The .up folders plus step 2's tar exclusion of uploads under way remove most of this. A removal by the sweep during a copy can still fail one try (it retries three times, and a failed update changes nothing). README must say that backups grow with the files.
2. A full disk. Files share the data disk with the chats' durable writes and the runner's workspaces. Mitigated by FILES_MIN_FREE_MB, the quota and 507 on ENOSPC with the temp file removed. Test environments must set FILES_MIN_FREE_MB=0, or creates answer 507.
3. Losing the key loses the file. The key lives only in the chat. A merge or edit that drops or splits the stored object (old page edits, the later P1 mergeChat) makes the file unreadable. stored must be treated as one value (merge line for SYNC). Old pages keep unknown fields on text blocks, but a message rebuilt by an old editor could drop the block.
4. The server cannot verify that the bytes are encrypted. A buggy page could upload plain bytes. Step 2 must prove ciphertext by reading the data folder in its tests.
5. Grace versus the person's expectation. Without step 3, or for deletes no person made, a deleted chat's files stay up to FILES_GRACE_DAYS, and longer while the chat is in the SYNC trash (60 days). Settings shows the due dates (step 3).
6. Clocks. Due times use the API's clock and revisions, which are never below the clock, so revisions only make removal later. But a server clock that jumps forward by days removes "being made" and grace files early. Backups still hold them.
7. Slow uplinks. Node's 300 s requestTimeout and Cloudflare limits apply per part. An 8 MiB part needs about 28 kB/s, so the page must drop to smaller parts on slow links (step 2).
8. Memory. The API container has --memory 384m, so only streaming is allowed. The integration test measures the peak of a 64 MiB upload. A builder who buffers a part, or uses readBody on bytes, breaks this.
9. Merge conflicts with SYNC parts B/C in server.js, config.js and config.test.js, test/helpers/api-proc.js BLANK and README (lines named in contract1 section 8). If SYNC changes how storage.js reports deletes, the hourly sweep still covers it, up to an hour late.
10. Concurrency relies on one API process per data folder (busy map in memory). Two processes on one folder could remove a file during a part upload. This is already a stated rule of the README.
11. Space never reclaimed inside a live chat. A file no message refers to any more stays until the chat is deleted or Settings runs "Remove files no chat uses" (step 3). Migration duplicates are guarded by the plain sha in the reference.
12. Proposal checks read legacy heads whole, once the SYNC writes proposals. They are only read for chats that are otherwise gone, but a big legacy/ makes those sweeps slower.
13. Quota by declared size: abandoned uploads hold quota for 24 h unless deleted.
14. Downloads of up to 256 MiB through Cloudflare Access rely on streaming. The page should read part by part with Range (step 2) rather than one long response.
15. app.test.js's context-keys test and config.test.js's exact objects change on purpose. A reviewer must not read those as regressions.

## filesStep1

New:
- api/lib/file-rules.js (pure rules: ids, part maths, range, fileFate, limits)
- api/lib/file-store.js (the disk: parts, meta, finish, stream, remove, free space)
- api/lib/chat-files.js (the routes, settle, sweep, chatDeleted)
- api/test/unit/file-rules.test.js
- api/test/unit/file-store.test.js
- api/test/unit/chat-files.test.js
- api/test/files.test.js (real API processes through test/helpers/api-proc.js)

Changed:
- api/lib/http.js (router options, takesBytes)
- api/lib/app.js (bytes guard, req in the context)
- api/lib/config.js (config.files and FILES_MAX_MB, FILES_PART_MB, FILES_QUOTA_MB, FILES_MIN_FREE_MB, FILES_GRACE_DAYS)
- api/server.js (wiring, the chatDeleted fan-out, sweep at start and hourly; merge line)
- api/test/unit/app.test.js, api/test/unit/http.test.js, api/test/unit/config.test.js
- api/test/unit/fakes.js (call() passes req; a fake store if shared)
- api/test/api.test.js (ROUTES, the JSON-object route list, BLANK)
- test/helpers/api-proc.js (BLANK gets the FILES_* names; merge line, SYNC's helper)
- README.md ("Files on the server"; merge line)

Not changed: anything under web/, install.sh, and api/lib/storage.js, sync-rules.js, revisions.js, accounts.js, files.js, ids.js, auth.js. The SYNC hooks stay calls into chat-files.js, wired in server.js.

## What step 2 must know (from the build report)

Step 1 is built and committed on pkg-server-files (3 commits), and every check is green. Each new test was seen failing on ef61b08 before the code existed (module not found, 404 'Not found', no req in the handler context, no config.files).

Where it differs from the contract (the smallest sound thing, said here):
1. Room checks are a separate pure function: checkRoom(size, limits, {used, count, free}) next to checkCreate.
2. fileFate returns {due, go} rather than {due}. go is now >= due.
3. A deleted[chat] that is not a number counts as 'waiting', so nothing goes earlier because of it.
4. The 416 answer is written by chat-files itself, to add content-range; http.send is unchanged.
5. With FILES_QUOTA_MB=0, a part sent as octet-stream gets 403, because no route takes bytes and the guard comes first. Every route sent with JSON gets 404, and GET /api/files is 404 too, which is how the page tells there is no store.
6. A create on a <fid>.up folder that has no readable meta removes that folder first (a create that stopped before its meta was written), unless it is busy.
7. The sweep and settle keep running when the store is off, so files of deleted chats still go.

Memory test: a fresh API grows by about 30 MiB at its first large upload whatever it does with the bytes, so the measured 64 MiB upload was within 1 MiB of the 32 MiB bound. The test now sends one 16 MiB upload first. A scratch copy of the store that holds each part in memory then grew 45–48 MiB (78–83 MiB without the warm-up), while the real store grows 20–24 MiB. So the bound tells the two apart. A probe also showed a 256 MiB upload growing only 0.9 MiB once the process is warm.

What step 2 must know:
- Ask GET /api/files first. 404 means no store (switched off, or an older API): keep files as today.
- Make the fid in the page (16 random bytes, base64url, 22 characters). PUT {size, part} is idempotent and is also the resume: it returns have.
- Send each part as application/octet-stream with x-sleutel: 1 and x-sha256 (lowercase hex of that part's bytes, i.e. the ciphertext). Content-length must equal want; at most 4 parts at once per account (429 many).
- A 409 busy on a part comes back if a retry arrives before the server has noticed a cut connection; wait briefly and retry.
- POST done with {}; 409 parts gives missing (the first 100) and left.
- Downloads are attachment, no-store, nosniff, CSP sandbox, and only once done (409 uploading before). Use single Range requests, part-aligned, for decryption per part.
- 507 has three answers: quota (with used and quota), count, and disk.
- One part per AES-GCM IV; drop to smaller parts (64 KiB minimum) on slow links, since each part must finish within Node's 300 s request timeout.
- Deleting one file or a chat's files: DELETE with body {}. DELETE /files/<chat> answers {removed, busy}; retry while busy > 0.
- Step 2's tests must read the data folder and prove the stored bytes are ciphertext, because the server cannot tell (risk 4).
- install.sh should leave users/*/files/*/*.up out of the backup tar. Finished folders never change, so a backup copy of them is consistent.

Known limits, for later:
- Each create counts what the account uses by reading every meta.json, so it gets slower as an account nears 10000 files.
- Proposal heads are read whole, and only for chats that are neither live nor in the trash (risk 12).
- Busy state lives in memory, which relies on one API process per data folder, as the README already says.
- The page sees file states but not when the next sweep runs; the API checks right after a delete, at start and every hour.

Key files:
- New: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/server-files/api/lib/file-rules.js, file-store.js and chat-files.js in the same folder.
- New tests: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/pkg/server-files/api/test/files.test.js, and file-rules, file-store and chat-files tests in api/test/unit/.
- Changed: http.js, app.js, config.js, server.js, fakes.js (fakeStore, and call() passes req), api.test.js, test/helpers/api-proc.js, README.md.

## Merge lines (build)

Files SYNC also changes (contract1 section 8). Keep both sides at every conflict.

- api/server.js:
    const createFileStore = require('./lib/file-store');
    const createChatFiles = require('./lib/chat-files');
    const fileStore = createFileStore({ files, now, pid: process.pid });
    const chatFiles = createChatFiles({ store: fileStore, files, accountAt: accounts.at, dirs: accounts.dirs, limits: config.files, now, log });
    createStorage({ ..., chatDeleted: (a, id) => { shares.dropChat(a, id); chatFiles.chatDeleted(a, id); }, ... })
    for (const part of [auth, storage, kb, pages, tasks, spend, shares, audit, sandbox, chatFiles]) ...
    createApp({ ..., publicPages: [shares.publicPage], takesBytes: router.takesBytes })
    listen callback: console.log(...); chatFiles.sweep().catch(e => log(e)); setInterval(() => chatFiles.sweep().catch(e => log(e)), 3600e3);
  If SYNC builds createStorage with more hooks, keep its hooks and fan chatDeleted out the same way.
- api/lib/config.js: the helpers `const MB = 1024 * 1024, DAY = 86400e3;` and `whole(v, d, lo, hi)` above readConfig; `const quota = ..., maxFile = ...` at the top of readConfig; and `files: { maxFile: quota > 0 ? Math.min(maxFile, quota) : maxFile, part: whole(env.FILES_PART_MB, 8, 1, 64) * MB, quota, minFree: whole(env.FILES_MIN_FREE_MB, 2048, 0) * MB, graceMs: whole(env.FILES_GRACE_DAYS, 7, 0, 3650) * DAY }` as the last key of config. SYNC's MAX_CHAT_MB, PAGE_MB, TRASH_*, PROPOSALS_MAX_MB and its MAX_BODY_MB of 40 sit beside it. If SYNC defines its own MB constant, keep one.
- api/test/unit/config.test.js: `files: { maxFile: 256 * MB, part: 8 * MB, quota: 2048 * MB, minFree: 2048 * MB, graceMs: 7 * DAY }` in the defaults object; `FILES_MAX_MB: '100', FILES_PART_MB: '4', FILES_QUOTA_MB: '500', FILES_MIN_FREE_MB: '0', FILES_GRACE_DAYS: '0'` with `files: { maxFile: 100 * MB, part: 4 * MB, quota: 500 * MB, minFree: 0, graceMs: 0 }` in 'every variable is read'; the five names 'FILES_GRACE_DAYS', 'FILES_MAX_MB', 'FILES_MIN_FREE_MB', 'FILES_PART_MB', 'FILES_QUOTA_MB' in the sorted 'only these variables' list (sorted between DEV_EMAIL and MAX_BODY_MB, merged with SYNC's names); the new clamps test; `const MB = 1024 * 1024, DAY = 86400e3;` at the top.
- test/helpers/api-proc.js BLANK: FILES_MAX_MB: '', FILES_PART_MB: '', FILES_QUOTA_MB: '', FILES_MIN_FREE_MB: '', FILES_GRACE_DAYS: '' (sync-v1's line-988 test needs them).
- api/test/api.test.js: BLANK gets the same five names; `const FILE = '/files/chat-0001/' + 'F'.repeat(22);` before ROUTES; ROUTES gets ['GET', '/files'], ['PUT', FILE], ['PUT', FILE + '/0'], ['POST', FILE + '/done'], ['GET', FILE], ['DELETE', FILE], ['DELETE', '/files/chat-0001'] before ['GET', '/nothing']; the JSON-object list gets ['PUT', FILE], ['POST', FILE + '/done'], ['DELETE', FILE], ['DELETE', '/files/chat-0001'].
- README.md: the '### Files on the server' part, placed after the 'Run one API process per data folder' paragraph of the API section (SYNC extends the Environment paragraph above it).
- For SYNC parts B/C (their package, later): storage.js keeps calling chatDeleted(a, id) after every delete it applies, the trash move included. Wherever a trash entry is removed for good (POST /v2/trash/drop, the trashDue clean-up, the plain entries removed when the lock goes on), call chatFiles.settle(a.dir, id) after the change is written; hand it to storage as one more hook, e.g. trashGone: (a, id) => chatFiles.settle(a.dir, id). Without these calls the hourly sweep does the same within the hour. /api/me needs no field. The P1 merge (mergeChat) treats a block's stored object as one value.
- Reviewers: app.test.js's context-keys test (now lists 'req') and config.test.js's exact objects change on purpose.

## Merge lines and step-2 rule (repair)

This round changed none of the SYNC package's files (api/lib/sync-rules.js, revisions.js, storage.js, the sync routes, test/helpers/api-proc.js, api/test/api.test.js, api/server.js, api/lib/config.js). The merge lines of contract section 8 stand as they were. Additions:
- README.md 'Files on the server' (next to the Environment paragraph SYNC also extends) grew by two paragraphs: the copy route (PUT /api/files/:chat/:fid with {"from": {chat, fid}}, hard links, counted in the quota), and the reworded 'When files go' (files still being sent after a delete go 7 days after they were last sent, also with FILES_GRACE_DAYS=0; what a stop cut short goes at the next start). Keep both when merging.
- Step-2 contract (page, later package): branchChat (web/app/ui/thread.js, via chat/versions.js branchOf), duplicate and import must, for every server file reference in the new chat, pick a new fid and call PUT /api/files/<newChat>/<newFid> {from: {chat: <old chat>, fid: <old fid>}} before the new chat is pushed. The reference keeps the same key. 201 or 200 means done; 404 {error:'from'} means the source is no finished file (keep the old reference or upload again); 507 quota/count/disk means it does not fit. The store's ids are unchanged, so no other page change follows from this.
- For SYNC parts B/C, as before: storage.js keeps calling chatDeleted(a, id) after every delete it applies, and calls chatFiles.settle(a.dir, id) wherever a trash entry is removed for good. chatFiles' public members are unchanged ({routes, chatDeleted, settle, sweep}).

## Later: removal batching (main session, 3775357)

store.removeAll(folders): every rename first, one fsync per chat folder, then rmSync; chat-files dropAll(dir, folders) used by settle, removeChat and removeOne. 2000 files: ~300 ms (was 700-1400 ms).

# Triage of the review findings (W1 family). Print a run with: node $S/wf/results.js <run id> --full
# Runs: wf_75e8b6cc-35c (state-sync, sidebar-markdown, thread-sending, composer-mask-agents-plan),
#       wf_c82e6ba7-c56 (visuals-voice-canvas-memory, runner, product), wf_d48514e0-792 (menus-events-html, api),
#       wf_d7c7be7b-b1e (settings-sandbox, kb-tasks-shares)

## Package SYNC (after solid-core and solid-api are merged; repro scripts of the reviewer in $S/agents/1/*.js)
> UPDATE (17:36): five more reviews have since reported sync and storage defects with the same roots and a few new ones
> (a failed local write of any cause followed by "absent = deleted"; pictures and attachments that fill the store; a
> scheduled task result lost while its chat answers; the server building a whole first sync in memory; a 55 MB chat
> killing the API; the Settings form overwriting synced settings; editors holding objects that sync replaces).
> THE COMPLETE LIST with scenario, evidence and proposed fix for all 21 findings is /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix/SYNC.md : read it, and
> make the specification close every one of them (page side and server side), not only the twelve of the first review.
All reproduced by the reviewer (state-sync):
- [high] seal-b64-limit: b64() spreads the whole ciphertext -> RangeError above ~125 KB; enableLock leaves S.lock set;
  unlock without a vault pushes an empty list -> server chats deleted. Fix: chunked base64; set lock only after the
  vault is stored; after an unlock that finds no vault reset since/sig instead of pushing.
- [high] stale-cache-deletes: deletes are inferred from "in meta.sig but not in memory". Fix: explicit list of
  deletions (filled by deleteChat / delete all), never from absence; when writing chats/vault fails mark meta.stale
  and tell the user; a stale cache at start resets since=0, sig={}.
- [high] lock-dropped-by-stale-device: device with dirty settings uploads settings without the lock. Fix: handle the
  lock apart from other settings and before the dirty test; server refuses settings built on an older rev (409);
  an unlocked device that sees the lock disappear asks first.
- [high] settings-last-writer-wins: settings and projects are one blob each. Fix: keep last synced copy as base,
  3-way merge per top-level key; lists with ids per item (+ deleted list); spend.days per day; automatic changes
  (S.models, default model) are not edits.
- [high] chat-overwrite-two-devices: Fix: per chat keep the rev the server returned, send it as base, server refuses
  an older one; merge: prefix -> longer wins, else keep the server version as a separate chat; do not move
  meta.since past a record skipped while streaming.
- [high] slim-copy-overwrites-edits: slim copies always replaced by the server copy and never pushed.
- [med] local-copy-dropped-unsynced: signOut ignores push result; lock change on another device empties storage.
- [med] server-index-lost-update (api/server.js): account(email) reads index.json before await body(req).
- [med] own-push-echo: own records come back on the next pull; whole view rebuilt; edit box lost.
- [med] lock-resets-model: ensureModel while locked falls back to Haiku and saves it.
- [med] anthropic-hardwired-proxy: vhost of install.sh has no /anthropic/ route; own key also goes to /anthropic/v1.
- [low] first-signin-reload-loop: switchAccount copies before removing; reload even when the account was not stored.
- test hook: __sl.chats and __sl.shares are snapshots (Object.assign copies the getter's value).
Ideas: trash for deleted chats (M), IndexedDB store per chat (L), upload only what changed (L), sync status you can
act on (M), model per device + default model setting (S).

## Package RENDER (ui/markdown.js, index.html head, features/visuals.js preview) -- review sidebar-markdown, repro in $S/agents/2/
- [high/sec] md-id-clobbering: DOMPurify default keeps id/style/class/form controls -> a reply can rewrite project
  and environment settings on Save (getElementById finds the reply's elements), block the composer, cover the app.
  Fix: USE_PROFILES {html:true}; FORBID_TAGS style, form, input, button, textarea, select, option, label, dialog,
  video, audio; FORBID_ATTR style, id, name, for; class only language-* on code; task checkboxes as text.
  Also (design D): openEditor should keep its own nodes instead of document-wide ids.
- [high/sec] remote-pictures-leak: <img>/CSS urls fetched at once. Fix: CSP meta first in head: img-src 'self' data:
  blob:; media-src 'self' data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; and turn a remote img
  into a link / "Load picture from <host>" button.
- [med/sec] preview-reaches-outside: preview frame can navigate / WebRTC. Fix: frame-src 'none' in page CSP (srcdoc
  still draws); start html/svg previews with sandbox="allow-same-origin" (no scripts) and switch to allow-scripts
  only on "Run scripts".
- [med/bug] fence-lang-crash: ```constructor / ```__proto__ fence makes the chat impossible to draw (EXT[lang],
  KIND_OF[lang], KINDS[kind] on plain objects; messageEl try/finally without catch). Fix: own-property lookups /
  Object.create(null); messageEl catch that shows raw text.
- [med/perf] rerender-cost: every redraw parses+sanitizes+highlights the whole chat (330-420 ms at 80 messages);
  streaming re-renders the whole reply each frame. Fix: cache highlighted/sanitized HTML (bounded Map) or reuse
  message nodes; no highlightAuto without a language; throttle paint to ~3x last paint cost.
- [low/sec] old-sanitizer-no-sri: DOMPurify 3.0.6 (bypasses before 3.1.3), no integrity hashes on CDN scripts.
## Package EXPORT (files/*)
- [med] pdf-missing-glyphs: pdfmake embeds only Roboto -> boxes for arrows, emoji, CJK; code not monospaced; &nbsp;
  &mdash; &euro; literal in PDF and Word (unesc knows five entities). Fix: print via hidden srcdoc frame, or stopgap.
- [med] chat-export-open-fence: a reply that stopped inside a fence turns the rest of the exported chat into code.
- [low] xlsx-equals-formula: every cell starting with '=' becomes a formula.
- (design L) saveAll has no catch; canDocx blocks PDF/PPTX when JSZip is missing; one convert() contract.
## Package SIDEBAR
- [med/sec] delete-leaves-share: deleting a shared chat leaves /share/<id> working (client: unshare first; server:
  batch del removes shares of a deleted chat).
- [med/a11y] chat-menu-keyboard: .chat-more is display:none -> not reachable by keyboard. Fix: opacity instead.
- [low] rename-lost-on-redraw: renderList during a rename saves the half name.
Ideas: formulas as math via KaTeX (M), render only what changed while streaming (M), copy/download any table (S),
undo for delete and archive (M), keyboard and right-click on sidebar rows (S).

# 17:35 added from reviews api + menus-events-html (run wf_d48514e0-792, repro $S/agents/28 and the api agent's folder)
#        and settings-sandbox + kb-tasks-shares (run wf_d7c7be7b-b1e, repro $S/agents/26 and the other's folder)
# Full text of any finding: node $S/wf/results.js <run id> --full | less ; compact: node $S/wf/brief.js <run id> [part]

## Package SYNC (additions)
- chat-store-overflow-deletes-on-server (high): localStorage full -> silent -> next load deletes newer chats on server. (same root: delete-by-absence)
- task-result-lost-while-chat-answers (med): pull skips streaming chat but moves since past it; push overwrites the task message.
- late-results-written-to-replaced-chat (med): pull replaces chat objects by identical server copy -> compare/python late callbacks write to a dead object. Fix: skip equal copies; look up by id; leftover busy -> Stopped.
- env-stale-after-sync (high, root in SYNC): own push echo re-applies settings -> object identity of S.envs changes -> editEnv saves a dead copy. Fix both: editEnv by id + skip own rev.
- settings-form-overwrites-synced (high): 'Done' writes all form fields; write only changed ones (snapshot at open).
- API index-race (med): account() reads index.json before await body(req) -> lost update. stale-upload-overwrites (med): server never compares revs -> base revs + conflicts.
- first-sync-oom (high): /sync builds everything in memory; page asks since=0 at every load when chats were shortened -> paginate (more: true).
- big-chat-upload-oom (high): 55 MB chat kills the API (384m container, 95 MB page limit); retry loop every 20 s -> limits agree; blobs apart (idea L).

## Package VAULT (encryption / lock)
- vault-seal-size-limit = seal-b64-limit = seal-fails-above-125kb (high): b64 spread. Chunked conversion. kbUpload/saveVault must report a failed seal.
- enable-lock-half-on (high): failed enable leaves S.lock set / vaultKey; next unlock wipes. Do everything on locals, assign last.
- unlock-dialog-escapable (high): Esc twice closes unlock dialog -> Settings can wipe. close handler re-opens; guards in turnLockOff/setPassphrase/enableLock.
- passphrase-trimmed-on-set (med): trim on unlock too (existing vaults were sealed with the trimmed value).
- turnLockOff writes an open private chat to storage in plain text (from summary; confirm in full text).
- lock-dropped-by-stale-device, lock-resets-model (already under SYNC).
- API encryption-leaves-readable-text (low): audit log cmd, task runs after lock on; forget cached lock state on PUT /settings.

## Package API-ROBUST (api/*, after solid-api is merged)
- crash-on-malformed-path (high/security): one unauthenticated request stops the process (new URL throw before try; e.code text). 
- fetch-redirect-crash (high): bad Location / cut-off gzip stops process or never answers; add total deadline.
- tasks-outlive-access (med): tick() runs tasks for users no longer in ALLOWED.
- access-keys-refresh (low): failed JWKS download signs everybody out; unknown kid -> download each time.
- share-outlives-deleted-chat (med, server + page): delete loop of /batch must remove shares of that chat; page says so.
- cost: task runs never counted (server keeps per-user spend for tasks; GET /tasks returns it).

## Package INSTALLER (install.sh, web/sw.js)
- installer-removes-first (med): removes running API/runner before knowing the new ones start -> preflight; rename-old/start-new/health/remove.
- installer-silent-backup (low): failed backup hidden, backups kept for ever, always 'Done' -> fail loudly, keep 5, wait for health, exit 1.
- sw-offline-copy (med): offline copy only on outright network failure -> timeout 4 s / 5xx -> cache; only text/html under '/'; waitUntil.
- anthropic-hardwired-proxy (already listed): vhost lacks /anthropic/ ; idea: /api/anthropic/* with budget per person.

## Package RENDER/SECURITY (additions)
- dompurify-outdated-no-sri (med): DOMPurify 3.0.6 -> current 3.x + SRI on the 4 cdnjs tags. (CDN reachable from here? check; SRI hash needs the file.)
- python-worker-has-page-origin (high): Run executes model-written Python with the page's origin (cookies, /api). -> worker inside sandboxed iframe (opaque origin) + CSP.
- import-accepts-any-messages (med): importChats normalise shapes.

## Package SANDBOX (sandbox/*)
- env-stale-after-sync (high) editEnv by id (see SYNC).
- mask-files-reach-sandbox (med/security): with mask on, held-back files still go to the sandbox; hint not masked.
- attachments-never-arrive (med): >30 files or one >20 MB -> silently none; batch + report.
- import-turns-asking-off (med/security): imported env carries approve -> drop on import (or only stricter).
- stopped-command-shown-as-ran (med): mark skipped/Stopped; print exit only when != null.
- approval-prompt-hides-start (med): asking step scrolled to end; lift height; role=alert.
- terminal-enter-stops (med): Enter while running clicks Stop.
- binary-attachment-fake-file (med): notice text written as the file; skip + tell.
- attachments-decoded-every-command (perf): signature per block, decode only what is sent.
- private-chat-traces-on-server (low): dropPrivate should stop+wipe its sandboxes; private: true -> audit leaves cmd out.
- risk-patterns-miss-common-forms (low): git -c x push, curl --json, joined flags, rsync/scp with host.
- stop-all-removes-chat-sandboxes (low): confirm + say what goes.
- (summary) turning Computer off with its pill does not stop the commands of a running reply.

## Package FEATURE-BUGS
- cost-undercount-rounds-and-tasks (med): onResponses/onChat assign usage per request instead of adding; nameChat not counted.
- python-runs-mixed-and-vanish (med): one shared worker, handlers replaced; paintRun isConnected test.
- task-edit-lost-after-list-reload (med): editTask by id; confirm before delete.
- reader-drops-form-content (low): htmlToText removes <form>.
- delete-leaves-share, share-outlives-deleted-chat (see API-ROBUST).

## Package UX/A11Y
- plus-menu-opens-scrolled (med): focus first item; 'Add a key' links -> openSettingsTab('models').
- esc-in-slash-list-stops-reply (med): stopPropagation; Ctrl+Shift+O behind dialog (&& !dlg).
- keyboard-and-screen-reader-reach (med): side.inert when closed; .chat-item:focus-within .chat-more; aria-live off #thread + hidden role=status once per reply; menuitemcheckbox; Settings label.
- toast-hidden-and-360px-breaks (med): toast as popover=manual; code-head wrap; user-name block.
- appearance-keyboard-focus-lost (low): keep focus; aria-pressed; role=group.
- chat-menu-keyboard, rename-lost-on-redraw (already under SIDEBAR).
- (summary of menus review, confirm in full text) Delete in editor dialogs asks no confirmation; window drop handler blocks dragging text into the message box; low contrast of --faint; Enter does not save in editor dialogs.

## Package PERF
- search-scans-everything-per-key / full-scans-on-main-thread: debounce 150 ms, folded text cached per chat (WeakMap by updatedAt); kb index word -> passages.
- rerender-cost (already under RENDER).

## Ideas worth building (candidates; decide after the fixes)
S: keep unsent drafts per chat; "Allow this host" button on a refused connection; show whether Anthropic is included; share_target in manifest;
   activity log read-back; copy/download any table; undo toast for deletes.
M: trash for deleted chats (30 days); backup/restore everything; command palette on Ctrl+K; search that jumps to the hit + find in chat;
   shares that expire + update link; task editor with model picker/day checkboxes + retry + run history; approvals that last (prefixes per env);
   real files in the sandbox + upload in terminal; costs closer to the invoice (cached tokens, per chat/project); KaTeX math; SSE push instead of 30 s poll.
L: blobs apart from chats (PUT/GET /api/blob/<sha256>); IndexedDB store per chat; output while a command runs.

# 17:45 added from reviews thread-sending (W1 wf_75e8b6cc-35c, repro $S/agents/3 t1..t12) and visuals-voice-canvas-memory (wf_c82e6ba7-c56, repro $S/agents/25 t1..t15)

## Package SEND (chat/send.js + formats, after solid-send is merged)
- lost-on-reload (high): a sent message is saved only when the reply ends -> save right after the push, and every ~10 s while streaming; at load mark interrupted replies (error + Retry).
- retry-loses-versions = retry-versions-in-closure (high): attach versions to the pending message before awaiting.
- tool-round-usage = cost-undercount (med): add up usage per round for responses/chat formats.
- busy-mid-tools (med): 429/503/529 during a tool session -> wait and repeat only that round; reset drops per completed round.
- responses-truncated (med): a cut-off Responses stream is saved as finished -> ended flag.
- never-reached-error (med): fetch failure before any response -> at most one quick retry, proper explain().
- plan-step-fail (med): Continue after a failed step sends it twice; Retry leaves it failed.
- stale-brief (med): chat.brief not cleared on edit/version switch -> delete in setTail (+ fingerprint).
- pause-after-tools (low): pause_turn counter shared with tool rounds.
- think-steps-merged (low): close thinkNow at round end.
- (summary) Send button keeps showing Stop after leaving a streaming private chat.

## Package SYNC (more)
- sync-echo-redraw (med): own echo redraws thread (edit box + selection lost) -> skip identical copies; settings changed only when sig differs.
- pictures-fill-storage (high): generated pictures inside chats fill localStorage; slim copy must drop m.images data + attachments in versions; on failed write: flag -> pull-all before push.

## Package RENDER/SECURITY (more)
- preview-escape (high): preview can navigate (exfiltrate) and switch its CSP off -> page CSP frame-src 'none'... (check: does that block srcdoc? reviewer says srcdoc still loads), policy first in visDoc.
- memory-planted (high): ```memory blocks stored without asking -> only at end of reply, max ~5 lines; when the turn used outside content: show with a 'Remember' button; present as notes about the user.
- memory-forget-substring (med): forget by whole words; skip empty; name what was forgotten; Undo.

## Package CANVAS/VISUALS
- canvas-typing-lost (high): re-render recreates textarea from last saved version -> canvasFlush() before paint/ask/copy/download/version; restore focus+selection.
- canvas-wrong-chat (med): canvasSave(chat, ...) ; busy per chat; askOnce returns stop reason; refuse to save a cut-off rewrite.
- canvas-replaced (med): openCanvas over an existing canvas with versions -> confirm or add as new version.
- picture-twice (med): makeImage writes into replaced message object; imageCard delete without images; auto-create only for last message.
- rerender-everything (perf): keep message elements whose signature is unchanged; previews reload.
- preview-creeps-taller (med/ux): measure body box; apply height only when > 2px different.
- dictation-after-send (low): stop dictation in submit; aria-pressed on #mic.

# 17:35 composer-mask-agents-plan (W1, last result; W1 stopped). Packages now live in $S/fix/packages.json -> $S/fix/<PACKAGE>.md (node $S/wf/pack.js)
- New packages MASK, PLAN, COMPOSER. storage-full-deletes-chats + editor-edits-lost-after-sync also in SYNC.
- Still to come: runner, product (wf_c82e6ba7-c56).

# 17:56 runner review in (wf_c82e6ba7-c56): 12 findings -> package RUNNER (after solid-runner is finished). Only the product review is still out.

# 17:58 product review in: ALL 11 REVIEWS READ. 130 findings in 16 packages (/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix/packages.json). All feature ideas in full: /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad/fix/IDEAS.md

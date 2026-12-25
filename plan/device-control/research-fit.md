# Device control: how a person's own device fits into Sleutel as it is

Read-only research. Page code read on `pkg-mc-page` (686da91), API, sync and install.sh on `pkg-sync-page` (1a058cd).
Paths below: `web/app/...` is the page (mc-page), `api/...`, `install.sh` and `web/app/core/sync-rules.js` are sync-page.
Nothing was run. "Device" below means a computer or phone of the person, running a Sleutel client that lets Sleutel
run commands, see the screen and type/click there, on terms the person at that device set.

---------------------------------------------------------------------------------------------------------------------

## 1. How the model is offered a computer today, and what happens to a call

### 1.1 The tool and the text
- `web/app/sandbox/hint.js:8-9` `RUN_TOOL`: one function tool, `run_command { command: string, timeout_seconds?: int }`,
  described as "your isolated Linux sandbox", working folder `/workspace`.
- `hint.js:108-116` `toolFor(names)`: with 2+ computers the same tool gets `computer: { enum: names }`; without it a call
  runs on the main (last) one.
- `hint.js:15-25` `factsOf` builds per-computer facts from the environment (image, net, hosts, packages, idle, memory,
  disk, workdir, secret names). `hint.js:28-30` `netLine` knows only `open | limited | none`.
- `hint.js:55-66` `oneHint`, `hint.js:71-92` `manyHint`: the instructions. Both say literally "It/They cannot see the
  user's own computer or the server" (`hint.js:61`, `hint.js:81`). `hint.js:80` tells the model that output is data and
  that a move to a computer that reaches more of the network asks first.
- `hint.js:97-106` `namesFor`: names as the model knows them (masked under the privacy mask, made unique).
- `hint.js:124-137` `offerText(list, ctx)` → `{ names, tool, hint }`. One tool, singular.

### 1.2 The offer and the reply loop
- `web/app/sandbox/tool.js:44-53` `offerNow`: `offerOf(chatComputers(chat), k => !!envOfKey(k), perUser)` → keys, main,
  tool, hint, names, shown, envs, several, multi. `tool.js:58` `sandboxHint`, `tool.js:61-64` `sandboxOffer` (waits up to
  2.5 s for `/status` the first time).
- `web/app/chat/send.js:230` `computer = sandboxReady(chat, prov) && !opts.noTools`; `sandbox/api.js:8` `sandboxReady`
  needs `S.sandbox.on`, `SYNC.on()` (page served by the Sleutel server), not paused, and a computer switched on.
- `send.js:265-266` the offer's hint is appended to the system text; `msg.computers = offer.keys` when multi.
- `send.js:270` `const tools = offer ? [offer.tool] : []` — exactly one page-run tool exists today.
- `send.js:325-336` the loop: `wire.calls()` → `sandboxCalls(chat, prov, calls, offer, signal, queue, msg, { limit })`
  → `wire.answer(calls, results, text)`; `tool.js:22` `SANDBOX_MAX_ROUNDS = 30` rounds per reply.

### 1.3 Routing a call to a computer
- `tool.js:68-78` `computerFor`: no `computer` → main; else exact name, then unmasked, then case-insensitive; ambiguous or
  unknown → `null` → `tool.js:237-241` `noComputer` refuses and lists the names. Never guesses.
- `tool.js:200-234` `sandboxCalls`: groups calls by computer; same computer in order (`st.queued`), different computers in
  parallel (`Promise.allSettled`); a non-abort failure stops the round; Stop waits for all of them.
- `tool.js:251-448` `runOn`: `tool.js:253` any tool name other than `run_command` → "Unknown tool". Then: pin (`pinOf`),
  env still exists, server new enough, approval (§1.5), secrets (`runEnv`), attached files in batches, the request
  `tool.js:357` `sbxCall('run', { session, command, timeout, internet, ...spec, files, gen, has })`, setup polling, notes,
  privacy-mask reading of the output (`tool.js:395-409`), result text (`tool.js:447`), always a **string**.

### 1.4 Steps and their labels
- Formats turn every page-run tool call into a `cmd` step: `chat/formats/shared.js:8` `commandStep()`,
  `anthropic.js:51`, `completions.js:41`, `responses.js:47`. So a device tool call would be drawn as "Ran a command" unless
  a new kind is added.
- `web/app/ui/steps.js:46-66` `drawCommand`: labels "Wants to run a command", "Setting up …", "Waiting to run a command",
  "Command not run", "Command stopped", "Command failed", "Ran a command", " on “X”" with several computers.
- `ui/steps.js:92-101` `KINDS` table (one line per step kind: draw, parallel, stop) — the seam for a new kind.
- `web/app/ui/step-lines.js:11-20` `commands` summary ("Ran 3 commands on 2 computers"), `:23-27` live, `:30-36` hold
  ("Waiting for your OK…"), `:112-120` `LINES` table — the second half of the seam for a new kind.
- `ui/steps.js:15` `setCommandAsk`, wired in `main.js:228` to `sandboxAskEl`.

### 1.5 Approval questions, modes, Run all, the reach question
- Modes: `sandbox/settings.js:52-53` `never | risky | always`; global `S.sandbox.approve`, per environment `e.approve`.
  `tool.js:273` `mode = (e && e.approve) || S.sandbox.approve || 'never'` — **the default is "never ask"**.
- `sandbox/risk.js:7-19` `riskOf`: regex list (git push, curl with data, ssh/scp/nc, publish, rm -rf of workspace,
  git reset --hard, drop table); "out" risks only count when the env has a network.
- `tool.js:102-134` `sandboxAskEl`: the question under the step, with where it runs (`runsIn`, `tool.js:90-91`), a note
  when it runs with placeholders, Run / Skip / Run all / "When to ask…"; re-checks the "where" line before acting.
- `tool.js:79-82` Run all: per reply and per computer, in memory (`WeakMap` on the message), never stored.
- `tool.js:85-87` waits per chat mark the chat in the sidebar; `features/notify.js:59` `notifyWaiting` (only when hidden).
- Reach question: `tool.js:175-193` `askReach` — once per reply and computer, asked in every mode and after Run all, when a
  command goes to a computer that `reachesMore` than one whose output this reply already read in an earlier round
  (`tool.js:231` the round's outputs become "seen" only after the round). `core/computers.js:77-98` `reachesMore`:
  `NETS = ['none','limited','open']` (`:77`), `netOf` = index, **unknown `net` counts as `none`** (`:78`).

### 1.6 Stop
- Send button / Esc / `ui/steps.js:127-161` Stop → the reply's `AbortController`; `tool.js:214-215` one controller for the
  round; `tool.js:288` an open question rejects on abort; `tool.js:385` a request in flight marks `st.stopped` ("may have
  run in part"). Server side: `api/lib/sandbox.js:58-59` the API aborts its runner request when the browser's request
  closes, so the runner kills the command.

### 1.7 Files from a computer
- `tool.js:445,454-467` `keepBox`/`keepFiles`: the runner's `files` in `/workspace/out` are listed under the reply,
  per computer in `msg.computerOut`. `tool.js:623-633` `sandboxDownload` → `POST /api/sandbox/file { box, path }`; a text
  file under the mask gets its real values back (`realFile`, `tool.js:608-619`). `tool.js:638-649` the reply part.

### 1.8 The terminal
- `web/app/sandbox/terminal.js:24` computers of a chat; `:29-40` one or a choice; `:45-133` `openTerminal(e, chat)`;
  `:91` it calls `sbxCall('run', …)` directly — **no approval question** (the person types the command), secrets hidden.

---------------------------------------------------------------------------------------------------------------------

## 2. How the page reaches the runner

- Page: `web/app/sandbox/api.js:10-15` `sbxCall(route, body, signal)` = `fetch('/api/sandbox/' + route, POST, JSON,
  credentials same-origin, header x-sleutel: 1)`. `api.js:18-24` `sbxLoad` → `status` (cached 1 min). `api.js:29`
  `sbxPerUser` (default 3).
- API: `api/lib/sandbox.js:19-46` kinds `run | file | log | stop | status`; `:22-28` run refuses without a chat id, when
  the per-user limiter says no (429), or an env over 64 KB; `:29-30` fields cut to size; `:48-74` one route
  `POST /sandbox/(run|file|log|stop|status)`: `owner = basename(account.dir)` (a hash, not the e-mail), relay with
  `x-runner-token`, timeout 110 s, the whole answer buffered (`arrayBuffer`) and passed back as is.
- Rate limit: `api/server.js:78` `createLimiter({ max: 120 })` per e-mail per minute; `api/lib/limiter.js:15`.
- Audit log: `api/lib/audit.js:12-23` `ENTRIES` only for `run` and `stop` (`:38` other kinds are not logged); `:31` with
  encryption on (settings `lock`) the command text is left out; `:44` above 1 MB the older half goes; `:67-75`
  `GET/DELETE /sandbox/audit`; shown in Settings › Computer (`sandbox/settings.js:297-306`).
- Streaming: **none for the sandbox**. Every call is one POST that waits for the whole answer; the page polls while the
  setup runs (`tool.js:374-380`). The only streaming in the API is the Claude route (SSE pass-through with
  `x-accel-buffering: no`, `api/lib/claude-route.js:59`). No WebSocket anywhere (searched `api/`, `runner/`, `web/app`).
- nginx: `install.sh:684-691` one `location /api/` → `sleutel_api:8787`, HTTP/1.1, `client_max_body_size 100m`,
  `proxy_read_timeout 300s`; **no `Upgrade`/`Connection` headers**, so WebSocket would not pass. `install.sh:668-670`
  an existing vhost is kept unless `--nginx`, so a vhost change does not reach existing installs by itself
  (`install.sh:119-121` `vhost_notes` only warns). Runner: internal network only, shared token
  (`runner/lib/http.js:72`, `install.sh:621`).

---------------------------------------------------------------------------------------------------------------------

## 3. Environments: definition, storage, sync, menus; where a device would appear

- Definition: `web/app/sandbox/envs.js:21-23` `S.sandbox.envs` (list of objects with `id`, `name`, …); `:65-67` `envSpec`
  (what the runner gets); `:152` `ENV_KEYS` (export/import); `:156-157` an imported env can only make asking stricter;
  `:51` `envNet` (Default follows `S.sandbox.internet`); `:114-137` the seeded ARTEX env.
- Sync: settings rows `web/app/core/sync-rules.js:548` `sandbox` object, `sandbox.envs` list by id,
  `sandbox.*` value. `:512-513`: `test/unit/sync-merge3.test.js` fails on a settings key without a row. Chat fields:
  `:107-136` `KINDS`; `:124` `computers` is a set, `:120` `envId` derived; `:100` `test/unit/sync-rules.test.js` fails on
  an unknown chat key. Settings are on the server readable unless encryption (lock) is on.
- Keys: `core/computers.js:9-11` a computer key is an env id (`'e'+uid`, `'artex'`, `''` Default), at most 64 chars,
  `'#'` reserved (`envKey`); `:21-29` `computersOf`, `:35-38` `switched`, `:44-49` `offerOf(list, available, limit)`
  (keeps the last `limit`, the server's sandboxes-per-person), `:55-58` `pinOf`, `:62-68` `usedIn`.
- The page's lookups all go through the environment list: `sandbox/envs.js:31-35` `chatComputers`, `computerEnv`,
  `computerGone` (`!!envKey(k) && !envById(envKey(k))`), `tool.js:28` `envOfKey`. A key that is not an env id reads as
  "environment gone": greyed pill (`sandbox/menu.js:63-81`), "An environment that was deleted" line (`menu.js:93-94`),
  refused command (`tool.js:265-266`).
- Menus: `sandbox/menu.js:87-115` + › Computer: Computer switch, Terminal, Settings link, heading "Computers for your next
  message", one switch line per env (`:107-108`), New environment. `menu.js:38-51` `setComputer` refuses more than
  `sbxPerUser()` computers. Pills `menu.js:63-81`. Settings › Computer `sandbox/settings.js:26-39` (sections: switch and
  when to ask, environments, running now with the log).

Where a device plugs in: a computer key of its own kind, e.g. `dv-<id>` (no `#`, ≤64 chars). Every lookup above needs a
kind switch (one small registry "what is this key": sandbox env or device), or devices are treated as gone. `offerOf`'s
limit must count sandboxes only. `reachesMore` must rank a device above `open` (today an unknown `net` falls to `none`).

---------------------------------------------------------------------------------------------------------------------

## 4. Providers, tool declarations, images in tool results

- `web/app/core/providers.js:47-80`: anthropic (format `anthropic`), openai (`chat`, server tools via `responses`),
  deepseek (`chat`), gemini (`chat`, OpenAI-compatible address, `:65-72`), openrouter (`chat`, `:75-79`), own services
  added by address (`chat`, `:108-120`), local (`chat`, `onDevice`, `:86-88`). `chat/formats/index.js:60-62` `formatFor`.
- Tool declaration: `anthropic.js:26` `{ name, description, input_schema }`; `completions.js:26`
  `{ type: 'function', function: {…} }`; `responses.js:25` `{ type: 'function', name, … }`.
- Tool results today: always a string. `anthropic.js:84` `tool_result.content = results[k]`; `completions.js:59`
  `{ role: 'tool', content: results[k] }`; `responses.js:68` `function_call_output.output = results[k]`.
- Images today only in user messages: `anthropic.js:7` (`source`), `completions.js:10` (`image_url` data URL),
  `responses.js:10` (`input_image`).
- What the services accept (outside this code; check current docs before building): Anthropic tool_result content may be a
  list of text and image blocks, and Anthropic also has a built-in computer-use tool type (beta header). The Responses API
  is reported to take content parts in `function_call_output`. Chat Completions tool messages are text only (the usual
  workaround: text in the tool message, the picture in a following user message). Gemini through its OpenAI address,
  OpenRouter, DeepSeek and local servers: text tool results; pictures only via a user message and only on vision models;
  DeepSeek has no vision. So a screenshot tool needs a per-format answer path, and a "this service cannot see pictures"
  fallback.
- The mock model (`test/mock/server.js:110-146`) emits tool calls in every format; its rules only read text of tool
  results (`textOf`, `:59`).

---------------------------------------------------------------------------------------------------------------------

## 5. The privacy mask and tool outputs

- `features/mask.js:457` `maskOn = S.mask.on && prov !== 'local' && chat` (the local model gets real values).
- Tool outputs are masked by the tool itself, not by the format: formats mask only the conversation at start
  (`anthropic.js:29`, `completions.js:25`), `answer()` pushes results as given. `tool.js:395-409` `maskedNow`:
  `readForNames` (local model reads the output for names, `mask.js:262`), then `maskText`; failure holds the reply
  (`heldStep`, `mask.js:211`). Commands run with placeholders (`tool.js:168-171`), the step shows real values.
- `mask.js:462` `maskMessages` masks every string but **skips `data`, `image_url`, `file_data`, `source`**: a picture in a
  request is passed through untouched. Attached pictures are held back under the mask by `maskFiles`
  (`mask.js:110`: "images can't be masked").
- `tool.js:481-491` `hideRun` hides sandbox secrets (from Settings › Passwords & keys) in outputs; it knows nothing of
  secrets that live on a device.
- Steps are stored in the chat (`tool.js:443` `st.output` clipped to 8000 chars) and chats sync to the server, readable
  there unless encryption is on. Tool results are not replayed in later messages (`anthropic.js:6-8` keeps only text,
  image, document blocks), so a screenshot would live only in the rounds of one reply unless a step stores it.

---------------------------------------------------------------------------------------------------------------------

## 6. Accounts, auth, what an outside client could use, audit

- `api/lib/app.js:152-174` order: health; public GET pages (shares); `whoIs(headers)`; non-GET needs `x-sleutel: 1` and
  JSON (`:162-166`, CSRF guard); `openAccount(email)`; route.
- `api/lib/auth.js:42-60` `verifyJwt` of `Cf-Access-Jwt-Assertion` (RS256, team keys, iss, aud, exp); **`:58` a token
  without `email` is refused**; `:65-70` `whoIs` (allow-list); `:66` `DEV_EMAIL` takes every request as that user
  (tests; `install.sh:187-188` warns). No API-issued sessions or tokens exist: Cloudflare Access is the session.
- Accounts: `api/lib/accounts.js:146` folder = first 32 hex of sha256(e-mail); `:184-190` `open(email)`; `:166-182`
  `at(dir)` opens by folder (used by tasks); `:275` `meta.json` keeps the e-mail; `:299-305` `activeDirs` re-checks
  `mayEnter(meta.email)` for work done without a sign-in (`auth.js:73`).
- What an outside client (a device) could use:
  1. A Cloudflare Access service token (client id + secret headers): Cloudflare lets it through, but the JWT it gives the
     origin has no e-mail, so `auth.js:58` refuses it. Needs an auth branch that maps the token's identity to a paired
     device; and per-device Zero Trust setup by hand.
  2. A Cloudflare Access Bypass for one path (as for `/share/`, README line about the Bypass rule) plus Sleutel's own
     device token, checked before `whoIs` (a branch in `app.js` like `publicPages`, but for POST), the account opened by
     folder (`accounts.at`) with `mayEnter(meta.email)` checked on every request.
  3. A user login on the device (Cloudflare's browser login) gives a user JWT that expires with the Access session: poor
     for a background client, awkward on Android.
- Audit: see §2; nothing today records who approved a command or from which device.

---------------------------------------------------------------------------------------------------------------------

## 7. Test harness

- `test/ui/lib.js:32-60` `stack()`: own API process (`DEV_EMAIL`, own data folder, `RUNNER_URL/TOKEN` from
  `SLEUTEL_RUNNER_*`), the mock model and page server (`test/mock/server.js`), Playwright Chromium (`lib.js:115`);
  a second `open(app)` is a second device of the same person.
- `test/mock/server.js:18-31` text rules (`run:`, `run2:`, `answer: <json>` passes a tool input as is, e.g. a `computer`
  field), `:34-38` `script(fn)` returns `{ tools: [{ name, input }] }` for any tool name; `:82-84` `run:` only when the
  request offers `run_command`.
- API unit pattern: `api/test/unit/sandbox.test.js:11-25` builds `createSandbox` with a made-up `fetch`, limiter and
  `record`; `api/test/unit/fakes.js:12-15` `fakeClock`, `fakeFiles`, `fakeRes`, `call`. Page pure rules have Node tests:
  `test/unit/computers.test.js`, `test/unit/sandbox-hint.test.js`, `test/unit/step-lines.test.js`.
- Pretend runner for the installer check: `test/install/fake-docker.js:144`.
- `web/app/testhook.js:32-37` `window.__sl` (with `localStorage sleutel.test`), which exposes `sandboxOffer`, `openTerminal`.
- What a device needs: a fake device (a Node process speaking the device protocol to the stack's API, answering scripted
  results and recording what it was asked) for browser tests; the real Linux client under `xvfb-run` (X11) for an end to
  end test, with a test-only way to answer the device's own consent prompt that is compiled out of release builds.

---------------------------------------------------------------------------------------------------------------------

## 8. Seams, what must be new, risks

### Seams (existing places a device plugs into)
1. Computer key and registry: `core/computers.js` keys + `sandbox/envs.js` lookups → add a device kind.
2. Offer: `tool.js:44-53` + `hint.js:124-137` → device facts, device tools, a device section in the text.
3. Tools: `send.js:270` one tool → a list; `tool.js:253` dispatch by tool name.
4. Steps: `ui/steps.js:92-101` and `ui/step-lines.js:112-120` tables → a `device` step kind (click, type, screen).
5. Approval: `tool.js:273-297` → device defaults to asking; the device's own consent is the authority.
6. Reach: `core/computers.js:77-98` → device ranks highest, plus a reverse "private data" rule.
7. Mask: `tool.js:395-409` reuse for device text; screenshots held back under the mask (as `mask.js:110`).
8. Formats: `answer()` in the three formats → results with pictures, per format.
9. API: a new part like `api/lib/sandbox.js`, added in `api/server.js:94`; auth branch in `app.js:153-157`; audit
   `ENTRIES` (`audit.js:12`).
10. Settings › Computer (`sandbox/settings.js:26`) and + › Computer (`menu.js:87`) → "Your devices", pairing, switches.

### Must be new
- API `devices` part: pairing (code made by the signed-in page, redeemed by the device, short-lived, rate limited),
  device records per account (outside the synced settings; token stored hashed), a hub (device long-polls for work and
  posts results; page relay routes run/screen/input/stop/list/forget; cancel queued to the device), per-device limiter,
  audit entries (typed text never logged, only its length; commands left out under encryption).
- Transport: long-poll over the existing `/api/` vhost (fits `proxy_read_timeout 300s`, no dependency, no vhost change)
  rather than WebSocket (needs Upgrade headers and a hand-written frame parser in a no-dependency API).
- Device clients: Linux/Windows/macOS (one Go code base: shell, screen, input; macOS needs cgo on a macOS runner) and an
  Android app (Kotlin: foreground service, MediaProjection, AccessibilityService); each with local terms, a local
  consent prompt, a local log, a visible "being controlled" indicator, a local Stop, and a dead-man timer.
- Page: device kind in menus and pills, device hint text, device tools, step kind, image results, mask rule for pictures.

### Risks
- Default approval is "never" (`tool.js:273`); a synced setting from another device could lower asking: the device itself
  must decide, and the page question is only an extra.
- `reachesMore` reads an unknown net as `none` (`computers.js:78`): a device record without the right rank would never
  trigger the reach question. Also the reverse path: device output → model → a sandbox with internet is an exfiltration
  path that the current one-way rule does not ask about.
- `maskMessages` passes pictures through (`mask.js:462`): a screenshot in a tool result would reach a cloud model under
  the mask unless held back explicitly.
- Auth: service tokens fail at `auth.js:58`; a Bypass path removes Cloudflare from in front of it, so the device token,
  pairing and rate limits carry all the weight.
- The hint says "cannot see the user's own computer" (`hint.js:61,81`): wrong once a device is offered.
- Steps with device output sync to the server readable unless encryption is on (`tool.js:443`).
- Screen content can carry instructions (prompt injection): only the device's per-action or per-session consent stops it.
- `SANDBOX_MAX_ROUNDS = 30` and `offerOf`'s limit of 3 sandboxes do not fit computer use; screenshots cost many tokens.
- The terminal runs without a question (`terminal.js:91`); a terminal on a device must still pass the device's consent.
- Platform limits: Wayland blocks synthetic input and capture without a portal; Windows UIPI blocks input into elevated
  windows and unsigned binaries meet SmartScreen; macOS needs Screen Recording and Accessibility grants and notarization
  (a paid identity); Android needs a consent dialog per capture session, an accessibility service for input, and runs
  shell commands only inside the app's own sandbox.

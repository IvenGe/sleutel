# Working on Sleutel in this machine: notes for agents

Sleutel is a self-hosted AI chat web app (a PWA) with a small Node API behind it and a "sandbox computer": the
model can run shell commands in locked-down Docker containers on the server. Read `/home/user/sleutel/README.md`
first; it explains the parts, the API routes, the sandbox safeguards and what the project deliberately does not do.

## The repository
`/home/user/sleutel` is the main checkout; most tasks give you a git worktree of your own under the scratchpad
instead, and then every path below is relative to that worktree. Two layouts exist at the moment:

**The old layout** (what `/home/user/sleutel` still shows while tests are being written against it):
- `index.html`: the whole front end, HTML and CSS in lines 1-726 and one script after that. `api/server.js`: the
  API in one file. `runner/runner.js`: the runner in one file.

**The new layout** (the restructuring branch and every worktree made from it; this is where all new work goes):
- `index.html`: HTML and CSS only; it loads `web/app/main.js` as an ES module and preloads every module.
- `web/app/`: the front end as native ES modules in layers (`core/` < `chat/` < `ui/`, `files/` < `features/`,
  `sandbox/` < `main.js`). `SOLID-DESIGN.md` in the scratchpad explains the layers and how features plug into the
  general parts; `test/arch.test.js` enforces them. `web/app/testhook.js` is the test hook (`window.__sl`).
- `api/server.js` puts the API together from the parts in `api/lib/` (one file per job, each handed what it needs).
- `runner/runner.js` and `runner/lib/` likewise for the sandbox runner (when your worktree has it), `runner/egress.js`
  the allowlist proxy. `sandbox/`: the sandbox images. `install.sh`: installer for the VPS. `web/`: manifest,
  service worker, icons.
- Tests: `test/arch.test.js` (layers), `test/unit/*.test.js` (front-end logic under Node), `test/ui/*.test.js`
  (browser), `test/mock/server.js` (pretend models), `api/test/api.test.js` (the API from outside) and
  `api/test/unit/*.test.js`, `runner/test/*.test.js` and `runner/test/unit/*.test.js`.
- This Node (22) does not take a folder after `node --test`: name the files or use a glob (`node --test test/ui/*.test.js`).

## House rules of the code
- No dependencies and no build step, in the back end or the front end. Do not propose or add frameworks,
  bundlers, TypeScript or npm packages to the product.
- Comments are plain English sentences that say why, not what. Text the user sees is English, short and concrete.
- Model calls go straight from the browser to the provider with the user's own keys; that is by design.
  Sign-in is done by Cloudflare Access in front of the server; the API checks its token. `DEV_EMAIL` is a
  test-only switch.

## Hard rules for you
- Stay inside what your task allows. If it says read-only, change nothing in `/home/user/sleutel`.
- Never `git push`, never open a pull request, never switch the branch of `/home/user/sleutel`.
- Your own scratch files go in the folder your task names (under the scratchpad), not in the repository, unless
  the task tells you to add files to the repository.
- Do not stop, remove or rebuild Docker containers, images, volumes or networks you did not create yourself. Do
  not rebuild the sandbox images and do not run `install.sh`.
- `/home/user/baarai/artex` (if present) is an untrusted third-party checkout: do not run anything from it.
- Never disable TLS verification and never unset the proxy variables of this machine.

## Trying things out
- Unit tests of the runner: `node --test runner/test/spec.test.js runner/test/egress.test.js` (never the end-to-end test `runner/test/e2e.test.js` unless your task says so: it needs this machine's Docker to itself)
- A private stack (API + page + pretend models) on ports of your own, with an account of your own:
  `bash <scratchpad>/agent-stack.sh <your number> [repo dir]` prints the page address. Stop it when you are done:
  `bash <scratchpad>/agent-stack.sh <your number> stop`. Only use the number your task gives you.
  The sandbox runner on port 18790 is shared and already running; sandbox features work in every stack.
- The pretend models (`test/mock/server.js`; read the comment at its top) answer by what the last user message
  says: `run: <command>` asks for that command through the run_command tool, `run2: a ;; b` for two, `say: <text>`
  answers with that text, `slow: <text>` streams it slowly, `think: <text>` thinks first, `search: <query>` does a
  web search (when the request offers one), `fail: <status> <message>` answers with an HTTP error, anything else
  gets a short fixed answer. After a tool result it answers `Result: <the result>`. Every provider has its own
  path and request format: `/anthropic/v1` (the page uses it out of the box), `/openai/v1` (chat completions and
  the Responses API), `/deepseek`, `/local/v1` (set it as the "local model" address in Settings).
- Browser tests of the repository: `test/ui/*.test.js`, run with `node --test test/ui/<file>`. `test/ui/lib.js`
  (read the comment at its top) starts a Sleutel of its own per test file on free ports (`stack()`), opens the
  page in Chromium (`open(app)`), and gives `ui.say`, `ui.reply`, `ui.use(provider, model)`, `ui.sl(fn)`.
  `app.model.requests` holds every request the page (or the API) sent to a pretend model and
  `app.model.script(fn)` lets a test decide the answers itself. Examples: `test/ui/chat.test.js`,
  `test/ui/providers.test.js`, `test/ui/sandbox.test.js`. Tests of the sandbox computer need
  `SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test` and are skipped without them.
- A browser: `const { chromium } = require('playwright')` works from any folder, `chromium.launch()` needs no
  options. Do not install Playwright or browsers. Before the page loads, run
  `localStorage.setItem('sleutel.test', '1')` (use `page.addInitScript`): the page then exposes `window.__sl`
  with its settings object `S` and a number of its functions (`web/app/testhook.js`; in the old layout search for `__sl` in index.html). On the first
  visit the page signs in and reloads once; wait a few seconds before driving it. Examples of scripts that
  drive the page: `<scratchpad>/uitest/t1.js`, `t2.js`, `t3.js` (they use an older page server; start your own
  stack instead and use its address).
- This machine: 4 processors, no IPv6, and outgoing HTTPS is intercepted by a gateway. Node programs started here
  do not trust that gateway, so `/api/fetch` of an https page fails with a certificate error (plain http works).
  That is this machine, not a bug of Sleutel.

The scratchpad is /tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad

// node make-pkg.js <id> <plan.json> <part> <base> <stepKeys,comma> <lensKeys,comma|-> [earlier.json]
// Writes wf-pkg-<id>-<part>.js: wf-pkg.js with the arguments of one small, deployable part of a backlog package built
// in. Each part ends with a check through few lenses so that one run uses little; the main session merges it into
// solid, runs check-all with the browser set and test/install, and puts it on main as an update for the server.
const fs = require('fs')
const S = '/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad'
const [id, planFile, part, base, stepList, lensList, earlierFile] = process.argv.slice(2)
const p = JSON.parse(fs.readFileSync(planFile, 'utf8'))
const keys = stepList.split(',')
const steps = keys.map(k => { const s = p.steps.find(x => x.key === k); if (!s) throw new Error('no step ' + k); return s })
const lensKeys = lensList === '-' ? [] : lensList.split(',')
const lenses = lensKeys.map(k => { const l = p.lenses.find(x => x.key === k); if (!l) throw new Error('no lens ' + k); return { key: l.key, text: l.text } })
// Agents never run test/install: every check-all runs with NO_INSTALL=1.
const noInstall = t => t.replace(/(NO_INSTALL=1 )?bash \$S\/check-all\.sh/g, 'NO_INSTALL=1 bash $S/check-all.sh').replace(/(NO_INSTALL=1 )?bash (\/tmp\/claude-0\/[^ ]*\/scratchpad)\/check-all\.sh/g, 'NO_INSTALL=1 bash $2/check-all.sh')
const BASE = `Your base ${base} is solid with security-render part 1 (on main as faef64c) and the robust-waits package merged (two lock races fixed: lock.js turnLockOff and enableLock compare the lock's salt, install.js openWhenThere takes the unlock in first; version.test.js waits for the page's own look). Full run of faef64c (check-all with the browser set at concurrency 2): lint 0 errors and 4 warnings; arch 10 pass; unit 353 pass, 1 todo; api 711 pass, 3 skipped, 43 todo; runner 445 pass; install 123 pass; browser set 1120 tests: 1117 pass, 1 fail, 1 skipped, 1 todo. The fail was notify.test.js 'a chat named in the address of a locked Sleutel opens once it is unlocked', the turnLockOff race now fixed in your base: never count it as yours. The todo is look's light-theme contrast test ('in the light theme the labels of the selected chat reach 4.5:1 on its fill'). Where the plan's text names bae6b0b as the base or gives its counts, read ${base} and these counts instead. Part 1 changed the page policy (index.html meta: img-src 'self' data: blob:; media-src 'self' data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'), files/libs.js (HASHES, loadScript with integrity, checkedText), ui/markdown.js and features/visuals.js (still previews, Run scripts, mermaid frames with a nonce policy): read them as they are now.`
const common = `Sleutel is a self-hosted AI chat PWA with a sandbox computer: browser -> nginx -> sleutel_api (api/) -> sleutel_runner (runner/) -> Docker sandboxes. The page is ES modules in web/app, layered core -> chat -> ui/files -> features/sandbox -> main.js (test/arch.test.js enforces it); its CSS is in index.html under /* ==== id ==== */ markers.
The package: ${p.package}
This run builds one small part of it (${part}: ${keys.join(', ')}). The owner sends each part to the server as an update as soon as it is merged, so the part must stand on its own: after your step every function of Sleutel works, nothing waits for a later step to be safe, and the checks pass. A later step of the plan that is not in this run is built in a later run; do not start it.
The files the package may change: ${p.files.join(', ')}.
${p.overlaps ? 'Other packages (settled): ' + p.overlaps + '\n' : ''}Plan notes (decisions and the design's gaps, already settled; follow them):
${p.notes || ''}
Rules for every agent of this package: never start a runner of your own, never touch Docker or /var/run/docker.sock, never run install.sh or test/install (the main session runs it at the merge). Run check-all as NO_INSTALL=1 bash ${S}/check-all.sh <your worktree>. Browser tests use only the shared runner: SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test, one file at a time with --test-concurrency=1, only the files your step names and the ones next to what you changed, never the whole browser set. Never call the real api.anthropic.com from a test and never put a real key anywhere.
${BASE}`
const earlier = earlierFile ? JSON.parse(fs.readFileSync(earlierFile, 'utf8')) : []
const args = { id, worktree: `${S}/pkg/${id}`, branch: `pkg-${id}`, base, common,
  steps: steps.map(s => ({ key: s.key, text: noInstall(s.text) })), lenses, report: `${S}/ux/build/${id}`,
  earlier, offset: p.steps.findIndex(s => s.key === keys[0]), total: p.steps.length }
const src = fs.readFileSync(`${S}/wf-pkg.js`, 'utf8')
if (!src.includes('const A = args\n')) throw new Error('no const A = args')
const out = src.replace('while (open.length && round < 2)', 'while (open.length && round < 1)').replace("name: 'pkg-backlog'", `name: 'pkg-${id}-${part}'`).replace('const A = args\n', 'const A = ' + JSON.stringify(args) + '\n')
fs.writeFileSync(`${S}/wf-pkg-${id}-${part}.js`, out)
console.log(`wf-pkg-${id}-${part}.js: steps ${keys.join(' ')}; lenses ${lensKeys.join(' ') || 'none'}; earlier ${earlier.length}; offset ${args.offset}; common ${common.length} chars`)

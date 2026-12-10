export const meta = {
  name: 'pkg-backlog',
  description: 'One backlog fix package: built test-first in steps in its own worktree, checked through several lenses that try to break it, repaired, and checked again',
  phases: [
    { title: 'Build', detail: 'the steps of the package, one after the other, failing tests first' },
    { title: 'Check', detail: 'each lens tries to break the package in its own detached worktree' },
    { title: 'Repair', detail: 'close what the lenses confirmed, failing tests first' },
    { title: 'Recheck', detail: 'the confirmed findings are closed and nothing else broke' },
  ],
}
// args: { id, worktree, branch, base, common, steps: [{ key, text }], lenses: [{ key, text }], report, earlier?, offset?, total? }
// earlier: [{ key, result }] of steps an earlier run of this package built (a package split over several runs);
// offset and total number the steps across those runs.
// common: what every agent of the package reads first (the product, the package, its files, the rules, the checks with
// their baselines); report: the folder of REPORT.md and the checkers' notes (ux/build/<id>).
const A = args
const S = '/tmp/claude-0/-home-user-sleutel/dfc5f678-5af5-5022-b951-ec85671c999b/scratchpad'
const W = A.worktree, R = A.report
const SIGN = `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_014bbyztD6LN11VWVZzMCcm8`
const RESULT = { type: 'object', properties: {
  commits: { type: 'array', items: { type: 'string' } },
  done: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, tests: { type: 'string' }, failedBefore: { type: 'boolean' }, how: { type: 'string' } }, required: ['item', 'tests', 'failedBefore', 'how'] } },
  notDone: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, why: { type: 'string' } }, required: ['item', 'why'] } },
  linesForMerge: { type: 'string' },
  checks: { type: 'string' }, report: { type: 'string' },
}, required: ['commits', 'done', 'notDone', 'linesForMerge', 'checks', 'report'] }
const ISSUES = { type: 'object', properties: {
  findings: { type: 'array', items: { type: 'object', properties: {
    severity: { type: 'string', enum: ['must', 'should', 'nit'] }, confirmed: { type: 'boolean' },
    where: { type: 'string' }, what: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' },
  }, required: ['severity', 'confirmed', 'where', 'what', 'evidence', 'fix'] } },
  checked: { type: 'string' },
}, required: ['findings', 'checked'] }
const VERDICT = { type: 'object', properties: {
  closed: { type: 'array', items: { type: 'object', properties: { finding: { type: 'string' }, closed: { type: 'boolean' }, evidence: { type: 'string' } }, required: ['finding', 'closed', 'evidence'] } },
  newProblems: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['must', 'should', 'nit'] }, where: { type: 'string' }, what: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' } }, required: ['severity', 'where', 'what', 'evidence', 'fix'] } },
  checks: { type: 'string' },
}, required: ['closed', 'newProblems', 'checks'] }
// Agents may not write report files: what each step, lens and repair did travels in their results, and the main
// session writes ${R}/REPORT.md from the journal afterwards (save-reports.js). Notes and probes may go to files under ${R}.
const told = (r, key) => r ? `--- ${key} ---\nCommits: ${(r.commits || []).join(', ') || 'none'}\nDone: ${JSON.stringify(r.done || [])}\nNot done: ${JSON.stringify(r.notDone || [])}\nLines for the merge: ${r.linesForMerge || 'none'}\nChecks: ${r.checks || ''}\nReport: ${r.report || ''}` : `--- ${key} --- returned nothing`
const OWN = `Work only in the worktree ${W} (branch ${A.branch}, made for this package from ${A.base}; it is the package's alone). Do not push, do not merge, and do not touch any other worktree (never ${S}/wt, ${S}/wt-check, ${S}/gui/*, ${S}/fix-* or another package's). Commit on ${A.branch}, each message in plain English saying what a person using Sleutel notices, ending with these two lines:
${SIGN}`

phase('Build')
const built = []
const prior = (A.earlier || []).map(e => told(e.result, e.key))
const toldAll = () => [...prior, ...built.map((b, j) => told(b, A.steps[j].key))].join('\n')
for (const [i, step] of A.steps.entries()) {
  const before = (prior.length || built.length) ? `Earlier steps of this package are committed on ${A.branch} already (git -C ${W} log --oneline ${A.base}..${A.branch}). What they returned:\n${toldAll()}\nBuild on them and keep what they do.` : `You are the first step of this package.`
  const r = await agent(`${A.common}
${OWN}
${before}
Your step (${(A.offset || 0) + i + 1} of ${A.total || A.steps.length}, ${step.key}): ${step.text}
For each item of your step: first a test that fails on the code as it is (say how it failed), then the smallest cure that keeps every function, then the test passes. Run the checks the package names; nothing that passed on ${A.base} may fail. Do not write report files: return in report what you built, the tests and whether they failed before, the checks with counts, and anything a later step or package must know (notes and probes may go to files under ${R}/${step.key}/). A change your step needs in a file the package does not own is returned, exactly, in linesForMerge. Return what you did.`, { label: `build:${A.id}:${step.key}`, phase: 'Build', schema: RESULT })
  built.push(r)
  if (!r) { log(`step ${step.key} returned nothing: the later steps are not run`); break }
}
const allBuilt = built.length === A.steps.length && built.every(Boolean)

phase('Check')
const lensRuns = allBuilt ? await parallel(A.lenses.map((lens, i) => () => agent(`${A.common}
You check the package on branch ${A.branch} (git -C ${W} log --oneline ${A.base}..${A.branch}). What its builders returned:\n${toldAll()}\n Your lens: ${lens.text}
Your job is adversarial: make your own detached worktree (git -C ${W} worktree add --detach ${S}/check-${A.id}-${lens.key} ${A.branch}; remove it at the end with git -C ${W} worktree remove --force ${S}/check-${A.id}-${lens.key}); never edit anything in ${W}. Try to break what the package claims, and look for what it broke that worked on ${A.base}, with your own tests and probes (browser probes with the test harness in test/ui/lib.js). Report each problem with confirmed = true only when your test or probe shows it, with the exact fix. Your notes and probes go under ${R}/check-${lens.key}/ (outside the worktrees).`, { label: `check:${A.id}:${lens.key}`, phase: 'Check', schema: ISSUES }))) : []
const confirmed = lensRuns.filter(Boolean).flatMap((r, i) => r.findings.filter(f => f.confirmed).map(f => ({ lens: A.lenses[i].key, ...f })))
log(`${confirmed.length} confirmed finding(s) from ${lensRuns.filter(Boolean).length} lens(es)`)

let repaired = null, rechecked = null, round = 0, open = confirmed
while (open.length && round < 2) {
  round++
  phase('Repair')
  repaired = await agent(`${A.common}
${OWN}
You close what the checkers confirmed on ${A.branch}${round > 1 ? ' (second round: the recheck found these still open or new)' : ''}. The findings: ${JSON.stringify(open)}. The checkers' notes and probes are under ${R}/check-*/. For each: a test that fails first, then the cure, then it passes; run the checks the package names. Do not write report files: return what you did (report, checks, linesForMerge).`, { label: `repair:${A.id}:${round}`, phase: 'Repair', schema: RESULT })
  phase('Recheck')
  rechecked = repaired ? await agent(`${A.common}
You recheck the repair on branch ${A.branch}. What the repair returned:\n${told(repaired, 'repair ' + round)}\n The findings it was to close: ${JSON.stringify(open)}. Make your own detached worktree (git -C ${W} worktree add --detach ${S}/recheck-${A.id} ${A.branch}; remove it at the end with git -C ${W} worktree remove --force ${S}/recheck-${A.id}); never edit anything in ${W}. For each finding, run the checker's probe or your own and say whether it is closed, with the evidence. Then look at the repair's diff for anything it broke, and run the checks the package names. Notes under ${R}/recheck-${round}/.`, { label: `recheck:${A.id}:${round}`, phase: 'Recheck', schema: VERDICT }) : null
  if (!rechecked) break
  open = [...rechecked.closed.filter(c => !c.closed).map(c => ({ finding: c.finding, evidence: c.evidence })),
    ...rechecked.newProblems.filter(p => p.severity !== 'nit')]
}
if (open.length) log(`${open.length} finding(s) still open after ${round} repair round(s): see the result`)
return { built, confirmed, repaired, rechecked, open, lenses: lensRuns }

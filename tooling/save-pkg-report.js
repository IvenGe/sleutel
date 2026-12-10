// Writes ux/build/<id>/REPORT.md from the journal of a wf-pkg.js run (build steps, lenses, repairs, rechecks).
//   node save-pkg-report.js <journal.jsonl> <id>
const fs = require('fs'), path = require('path');
const S = __dirname, [journal, id] = process.argv.slice(2);
const rows = fs.readFileSync(journal, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const label = new Map(rows.filter(r => r.type === 'started').map(r => [r.key, r.label]));
const out = [`# ${id}`];
const j = x => typeof x === 'string' ? x : JSON.stringify(x);
for (const r of rows) {
  if (r.type !== 'result') continue;
  const [stage, , part] = (label.get(r.key) || '?:?:?').split(':'), x = r.result || {};
  if (stage === 'build' || stage === 'repair') {
    out.push(`## ${stage === 'build' ? 'Build step' : 'Repair round'} ${part}`, `Commits: ${(x.commits || []).join(', ') || 'none'}`,
      '### Done', (x.done || []).map(d => `- ${d.item} (tests: ${d.tests}; failed before: ${d.failedBefore}): ${d.how}`).join('\n') || '- none',
      '### Not done', (x.notDone || []).map(d => `- ${d.item}: ${d.why}`).join('\n') || '- none',
      '### Lines for the merge', x.linesForMerge || 'none', '### Checks', '```', x.checks || '', '```', '### Report', x.report || '');
  } else if (stage === 'check') {
    out.push(`## Check: ${part}`, (x.findings || []).map(f => `- **${f.severity}**${f.confirmed ? ' (confirmed)' : ''} ${f.where}\n  ${f.what}\n  Evidence: ${f.evidence}\n  Fix: ${f.fix}`).join('\n') || '- none', '### Checked', x.checked || '');
  } else if (stage === 'recheck') {
    out.push(`## Recheck ${part}`, (x.closed || []).map(c => `- ${c.closed ? 'closed' : 'OPEN'}: ${j(c.finding)}: ${c.evidence}`).join('\n') || '- none',
      '### New problems', (x.newProblems || []).map(p => `- **${p.severity}** ${p.where}: ${p.what} (fix: ${p.fix})`).join('\n') || '- none', '### Checks', x.checks || '');
  }
}
const dir = path.join(S, 'ux/build', id); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'REPORT.md'), out.join('\n\n') + '\n'); console.log('->', path.join(dir, 'REPORT.md'));

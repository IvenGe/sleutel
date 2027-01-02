'use strict';
// What the server spent on models for a user. The page counts the tokens of a chat itself, while it reads the
// answer; a scheduled task runs on the server with no page open, so the server has to keep count of those. Here:
// a small ledger per user (per day, per service and model: tokens in, tokens out and the number of answers),
// adding an answer to it, and the routes /spend with which the page reads the ledger and clears it.
// Not here: prices and budgets (the page has those), and running the tasks (tasks.js).
const path = require('path');

const DAY = /^\d{4}-\d{2}-\d{2}$/;      // a calendar day, written as 2026-03-27
const tokens = n => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

// keepDays: how many days the ledger goes back; older days are dropped when a new answer is added.
module.exports = function createSpend({ files, keepDays = 400 }) {
  const fileOf = dir => path.join(dir, 'spend.json');
  // The ledger of a user: days is what was paid with a key of their own, siteDays what the key of the site paid
  // for them. Both hold, per day, per "service::model": { in, out, n }. The page keeps its own count in that form.
  // A ledger that is not there, or is damaged (no JSON), is an empty one. A read the disk refuses for a moment (EMFILE,
  // EIO) throws: add writes nothing (the days counted before are never written over with the one answer added to
  // nothing), and GET /spend fails (500) rather than showing no costs.
  function read(dir) {
    let kept = null;
    try { kept = files.readJsonIfThere(fileOf(dir)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    return { days: isObject(kept) && isObject(kept.days) ? kept.days : {}, siteDays: isObject(kept) && isObject(kept.siteDays) ? kept.siteDays : {} };
  }
  function forgetOld(days) { const all = Object.keys(days).sort(); for (const day of all.slice(0, Math.max(0, all.length - keepDays))) delete days[day]; }
  // Adds one answer of a model to the ledger of the user in dir. day: the calendar day where the user lives.
  // usage: { in, out }, the tokens the service counted. site: the key of the site paid, not a key of the user.
  // An answer for which no tokens were counted is not written down.
  function add(dir, { day, provider, model, usage, site }) {
    const used = { in: tokens(usage && usage.in), out: tokens(usage && usage.out) };
    if (typeof day !== 'string' || !DAY.test(day) || !provider || (!used.in && !used.out)) return;
    const ledger = read(dir), days = site ? ledger.siteDays : ledger.days, key = `${provider}::${model || '?'}`;
    const rows = isObject(days[day]) ? days[day] : (days[day] = {}), row = isObject(rows[key]) ? rows[key] : {};
    rows[key] = { in: tokens(row.in) + used.in, out: tokens(row.out) + used.out, n: tokens(row.n) + 1 };
    forgetOld(ledger.days); forgetOld(ledger.siteDays);
    files.writeJson(fileOf(dir), ledger);
  }

  const routes = [
    ['GET', '/spend', ({ account: a, reply }) => reply(200, read(a.dir))],
    // "Reset" on the costs page: the count starts again, here as well as on the devices.
    ['DELETE', '/spend', ({ account: a, reply }) => { files.remove(fileOf(a.dir)); return reply(200, { ok: true }); }],
  ];
  return { add, read, routes };
};

'use strict';
// The settings of the API. They come from the environment and are read here once, into one plain object; this is
// the only file that knows the names of the variables and what counts when one is not set. server.js hands the
// environment in and gives every part the values it needs.
const { addressOf } = require('./auth');

const MB = 1024 * 1024, DAY = 86400e3;
// A whole number from a variable, kept between lo and hi; d when it is not set or no number.
const whole = (v, d, lo, hi = Infinity) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

// SYNC_OLD: what the server does with today's page, which sends no label (SYNC-DESIGN 3.5, 3.7): 'auto' serves it as
// 3.5 says (its uploads become proposals); 'closed' answers it 401 everywhere. Any other value is a mistake that would
// leave old pages served while their owner meant to close them: the server refuses to start.
function syncOld(v) {
  const word = String(v || 'auto').trim().toLowerCase();
  if (word !== 'auto' && word !== 'closed') throw new Error(`SYNC_OLD is auto or closed, not "${v}".`);
  return word;
}

// SITE_ANTHROPIC_LIMIT: what each person may spend a month on the site's key (lib/ledger.js createMeter), in micro-dollars
// from dollars with at most two decimals; null for no limit (not set or empty). Anything else is a mistake that would
// leave the key without the limit its owner meant (20,5 or $20 read as no limit, or 1e3 as a thousand): the server
// refuses to start, as for SYNC_OLD, and the value is not repeated.
function siteLimit(v) {
  const t = String(v == null ? '' : v).trim();
  if (!t) return null;
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) throw new Error('SITE_ANTHROPIC_LIMIT is dollars per person per month, as 20 or 7.50, or empty for no limit.');
  return Math.min(Number.MAX_SAFE_INTEGER, Number(m[1]) * 1e6 + Number((m[2] || '').padEnd(2, '0')) * 1e4);
}

// An address of the settings, read the way the sign-in reads one (auth.js addressOf): in lower case. One with a character
// that looks like another (as U+212A KELVIN SIGN for K) would name the plain address lower case or NFKC makes of it, which
// is someone else: the server refuses to start, and the words do not repeat the value, as it is an address and the log is
// read by more than the owner. They name a capital outside A to Z as well: to the owner U+00C5 or U+00C9 is a plain
// letter, and such a capital started the API before. what: how the words name the setting.
function plainAddress(t, what) {
  const a = addressOf(t);
  if (a === null) throw new Error(`${what} holds characters that look like others (as the Kelvin sign for K, a fullwidth letter, a ligature or a capital outside A to Z, such as \u00C9). Write it in plain letters, and such a capital in lower case.`);
  return a;
}

// OWNER_EMAIL: the one address that sees the people of the site and a check of the server (lib/owner.js), trimmed and in
// lower case as the sign-in gives addresses; null for no owner (not set or empty). A value that is not one address would
// name nobody, or someone else (a list, a typo, a look-alike): the server refuses to start, and the value is not repeated,
// as it is an address and the log is read by more than the owner.
function ownerEmail(v) {
  const t = String(v == null ? '' : v).trim();
  if (!t) return null;
  const a = plainAddress(t, 'OWNER_EMAIL');
  if (!/^[^\s@,;]+@[^\s@,;]+$/.test(a)) throw new Error('OWNER_EMAIL is one e-mail address, as owner@example.test, or empty for no owner.');
  return a;
}

// ALLOWED_EMAILS: the addresses that may come in, comma-separated, each trimmed and in lower case ([] for everyone
// Cloudflare lets through). One that looks like others would let in the plain address it folds to: the start stops, and
// the words name it by its place in the list. DEV_EMAIL (for testing on your own computer only) as it is, in lower case.
const allowedEmails = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean).map((s, i) => plainAddress(s, `Address ${i + 1} of ALLOWED_EMAILS`));
const devEmail = v => (v ? plainAddress(String(v), 'DEV_EMAIL') : '');

module.exports = function readConfig(env) {
  // The files a person keeps on the server (lib/chat-files.js), in bytes and ms: the largest file (never more than
  // the quota), the largest part, the quota per account (0: the store is off, no routes), the free space the data
  // disk keeps, and how long the files of a chat the server deleted wait.
  const quota = whole(env.FILES_QUOTA_MB, 2048, 0) * MB, maxFile = whole(env.FILES_MAX_MB, 256, 1) * MB;
  const config = {
    port: parseInt(env.PORT || '8787', 10),
    dataDir: env.DATA_DIR || '/data',
    team: (env.CF_TEAM_DOMAIN || '').replace(/\/+$/, ''),          // https://dailysurvival.cloudflareaccess.com
    auds: (env.CF_ACCESS_AUD || '').split(',').map(s => s.trim()).filter(Boolean),
    allowed: allowedEmails(env.ALLOWED_EMAILS),
    devEmail: devEmail(env.DEV_EMAIL),                           // local testing only
    runnerUrl: (env.RUNNER_URL || '').replace(/\/+$/, ''), runnerToken: env.RUNNER_TOKEN || '',
    // The most a request's body may hold (lib/http.js reads no more, and answers 413 once it ended): 40 MB, also for
    // the route to Claude and the knowledge files. A chat is at most MAX_CHAT_MB (sync below), so a batch of chats is
    // cut at this size (SYNC-DESIGN 3.3 Limits). MAX_BODY_MB that is not set or does not begin with a whole number means
    // 40 (taken as it is, it left the API with no limit on bodies at all); of any other only the whole number it begins
    // with counts (12.5 is 12, 1e3 is 1, as README says), and the least is 1 (0 refused every body with a byte in it).
    maxBody: whole(env.MAX_BODY_MB, 40, 1) * MB,
    // Where the model services are that scheduled tasks can use. One line here adds a service.
    bases: { anthropic: env.BASE_ANTHROPIC || 'https://api.anthropic.com/v1', openai: env.BASE_OPENAI || 'https://api.openai.com/v1', deepseek: env.BASE_DEEPSEEK || 'https://api.deepseek.com' },
    // Keys of the site itself: a scheduled task uses one when the user saved no key for that service.
    siteKeys: { anthropic: env.SITE_ANTHROPIC_KEY },
    // Messages to Claude a minute per person with the key of the site (lib/claude-route.js); at least one.
    anthropicPerMinute: Math.max(1, parseInt(env.SITE_ANTHROPIC_PER_MINUTE, 10) || 60),
    // What each person may spend a month on the key of the site, in micro-dollars (null: no limit), and the file that
    // gives some addresses a limit of their own (SITE_ANTHROPIC_LIMITS_FILE, '' for none; install.sh mounts /owner/limits).
    siteLimit: siteLimit(env.SITE_ANTHROPIC_LIMIT), limitsFile: env.SITE_ANTHROPIC_LIMITS_FILE || '',
    // The owner of the site (OWNER_EMAIL, null for none), who alone gets GET /owner/people and /owner/health.
    ownerEmail: ownerEmail(env.OWNER_EMAIL),
    scheduler: !env.NO_SCHEDULER,
    files: { maxFile: quota > 0 ? Math.min(maxFile, quota) : maxFile, part: whole(env.FILES_PART_MB, 8, 1, 64) * MB, quota,
      minFree: whole(env.FILES_MIN_FREE_MB, 2048, 0) * MB, graceMs: whole(env.FILES_GRACE_DAYS, 7, 0, 3650) * DAY },
    // Sync (lib/storage.js, SYNC-DESIGN 3.7), in bytes: today's page served or closed (SYNC_OLD), the largest chat
    // (MAX_CHAT_MB, at least 1), what the proposals of old pages may hold per account (PROPOSALS_MAX_MB, at least 1),
    // and what one answer of a pull holds at most (PAGE_MB, at least 1; a record larger than that comes alone).
    sync: { old: syncOld(env.SYNC_OLD), maxChat: whole(env.MAX_CHAT_MB, 32, 1) * MB, maxProposals: whole(env.PROPOSALS_MAX_MB, 256, 1) * MB,
      page: whole(env.PAGE_MB, 16, 1) * MB },
    // The trash of deleted chats (lib/trash.js, SYNC-DESIGN 3.4 Clean-up, 3.7): how many days an entry is kept
    // (TRASH_DAYS, at least 1) and how much an account's trash keeps in bytes (TRASH_MAX_MB, at least 1); past that the
    // oldest go first.
    trash: { days: whole(env.TRASH_DAYS, 60, 1), maxBytes: whole(env.TRASH_MAX_MB, 1024, 1) * MB },
    // The nightly copy of the data folder (lib/backup.js): the folder of the copies (BACKUP_DIR; '' for none, and then no
    // copy is made: install.sh gives /backups, a volume of its own), how many stay (BACKUP_KEEP, 0 to 365; 0 turns them
    // off) and from which hour of the day in UTC (BACKUP_HOUR, 0 to 23; 2 is 03:00 in Brussels in winter).
    backup: { dir: env.BACKUP_DIR || '', keep: whole(env.BACKUP_KEEP, 14, 0, 365), hour: whole(env.BACKUP_HOUR, 2, 0, 23) },
  };
  if (!config.devEmail && (!config.team || !config.auds.length)) throw new Error('CF_TEAM_DOMAIN and CF_ACCESS_AUD are required (or DEV_EMAIL for local testing).');
  return config;
};

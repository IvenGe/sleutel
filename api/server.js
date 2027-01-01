'use strict';
// Sleutel sync API: stores chats, projects and settings per Cloudflare Access user (e-mail).
// No dependencies. Every request must carry a valid Cloudflare Access JWT (Cf-Access-Jwt-Assertion).
//
// This file only puts the server together: it reads the settings, builds every part with the things that part
// needs, and starts listening. What the parts do is in lib/, one file per job; none of them reads the environment,
// the clock or the network by itself, so each can be built on its own with stand-ins (see test/unit).

const http = require('http');
const https = require('https');
const dns = require('dns');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const readConfig = require('./lib/config');
const { createBodyReader, createRouter, listener } = require('./lib/http');
const createApp = require('./lib/app');
const createFiles = require('./lib/files');
const createRevisions = require('./lib/revisions');
const createAccounts = require('./lib/accounts');
const createAuth = require('./lib/auth');
const createLimiter = require('./lib/limiter');
const createStorage = require('./lib/storage');
const createKb = require('./lib/kb');
const { privateIp, createSafeLookup } = require('./lib/addresses');
const createPageReader = require('./lib/fetchpage');
const createModels = require('./lib/models');
const createSpend = require('./lib/spend');
const createTasks = require('./lib/tasks');
const createShares = require('./lib/shares');
const createAudit = require('./lib/audit');
const createSandbox = require('./lib/sandbox');
const createClaudeRoute = require('./lib/claude-route');
const { createLedger, createLimits, createMeter } = require('./lib/ledger');
const createFileStore = require('./lib/file-store');
const createChatFiles = require('./lib/chat-files');
const createTrash = require('./lib/trash');
const createPaired = require('./lib/paired');
const { createOwner, ownerCheck } = require('./lib/owner');
const { createBackup } = require('./lib/backup');

let config;
try { config = readConfig(process.env); } catch (e) { console.error(e.message); process.exit(1); }
if (config.devEmail) console.warn(`DEV MODE: every request is treated as ${config.devEmail}. Never use this in production.`);

// The world outside, as the parts get it. The clock and fetch are looked up at the moment they are used.
const now = () => Date.now();
const webFetch = (url, options) => fetch(url, options);
const log = (...a) => console.error(...a);

const started = now();      // when this process started: a pull tells the page (boot), and the repair tells its own temporary files by it
const files = createFiles({ now, pid: process.pid });
// The revisions of the knowledge files: one counter for the process. The records of an account (chats, settings,
// projects) count their revisions in the account itself (its index, through accounts.change: SYNC-DESIGN 3.2).
const revisions = createRevisions({ now });
const auth = createAuth({ team: config.team, auds: config.auds, allowed: config.allowed, devEmail: config.devEmail, fetch: webFetch, now, log });
const accounts = createAccounts({ dir: path.join(config.dataDir, 'users'), files, now, mayEnter: auth.mayEnter, log, pid: process.pid, started });
// Shared links keep the floor of sync, as chats and settings do (fileStore is made below; it is asked only at a request).
const shares = createShares({ dir: path.join(config.dataDir, 'shares'), files, now, log, dirs: accounts.dirs, at: accounts.at, free: dir => fileStore.free(dir), minFree: config.files.minFree });
const audit = createAudit({ settingsOf: accounts.settingsOf, now, log });
// The files a person keeps on the server, per account and per chat (FILES_*; FILES_QUOTA_MB=0 turns it off).
const fileStore = createFileStore({ files, now, pid: process.pid });
const chatFiles = createChatFiles({ store: fileStore, files, accountAt: accounts.at, dirs: accounts.dirs, limits: config.files, now, log });
// A deleted chat takes its public links with it (also one an old page deleted, which is kept aside as a proposal); it goes to the trash, which keeps its files while it can come back
// (chat-files.js settles them right after the delete, and the hourly sweep once its trash entry is gone); settings with
// encryption on take the commands out of the sandbox log. Every change goes through the account's change. Today's page
// (unlabelled) is served as SYNC_OLD says, its uploads kept aside as proposals up to PROPOSALS_MAX_MB per account, and a
// chat over MAX_CHAT_MB it sends is skipped and logged. A pull of the page of Release 1 says when this process started,
// and comes in pages of PAGE_MB (config.sync.page). GET /me tells the page the largest body (MAX_BODY_MB) and chat. A
// trash entry removed for good (the plain ones, when the lock is turned on) no longer keeps the files of its chat:
// they are settled as after a delete (chat-files.js: what is due goes, the rest at its time). /me tells the owner of the
// site (OWNER_EMAIL) that they are, and nobody else. Sync never writes the disk full: a batch, the settings and the
// projects are refused once the disk is down to its last 64 MB, or to FILES_MIN_FREE_MB if that is lower.
const storage = createStorage({ files, now, boot: started, maxBody: config.maxBody, log, sync: config.sync, chatDeleted: (a, id) => { shares.dropChat(a, id); chatFiles.chatDeleted(a, id); },
  settingsSaved: audit.settingsSaved, trashGone: (a, id) => chatFiles.chatDeleted(a, id), oldDeleted: (a, id) => shares.dropChat(a, id), isOwner: ownerCheck(config.ownerEmail),
  free: fileStore.free, minFree: config.files.minFree });
// The trash of deleted chats, for the page's Trash: listed, fetched to restore one, deleted for good (/api/v2/trash, served
// to every account although version 2 is not: SYNC-DESIGN 3.4, design gap a). What was deleted TRASH_DAYS ago goes, and
// past TRASH_MAX_MB the oldest (config.trash); the files of a chat whose entry went are settled as after its delete.
const trash = createTrash({ files, accountAt: accounts.at, dirs: accounts.dirs, now, days: config.trash.days, maxBytes: config.trash.maxBytes, page: config.sync.page, log,
  trashGone: (a, id) => chatFiles.chatDeleted(a, id) });
// Project files keep the free space of the disk as the server files do (FILES_MIN_FREE_MB), and at most FILES_QUOTA_MB of
// them per account (2,048 MB when the file store is off) and 1,000 files; the two are counted apart.
const kb = createKb({ files, nextRev: revisions.next, free: fileStore.free, minFree: config.files.minFree, quota: config.files.quota || 2048 * 1024 * 1024 });
const pages = createPageReader({ http, https, privateIp, lookup: createSafeLookup(dns), allowed: createLimiter({ max: 60, now }) });   // per user: at most 60 pages a minute
const models = createModels({ fetch: webFetch, bases: config.bases, siteKeys: config.siteKeys, log });
const spend = createSpend({ files });   // what tasks cost: counted here, because no page is open when they run
// What each person spends on the site's Claude key, for the owner of the site: every answer that passes the road to Claude
// (the meter, below) and every task on that key, in a file per account written at most every five seconds (lib/ledger.js).
const ledger = createLedger({ files, now, later: (fn, ms) => setTimeout(fn, ms), cancel: t => clearTimeout(t), log });
// What each person may spend on that key a month: SITE_ANTHROPIC_LIMIT, or their line of the file of limits (read again
// within five seconds of a save). Over it the road answers 429 and their tasks on that key do not ask (the meter).
const limits = createLimits({ file: config.limitsFile, siteLimit: config.siteLimit, statFile: f => fs.statSync(f), readFile: f => fs.readFileSync(f, 'utf8'), now, log });
const meter = createMeter({ ledger, limitOf: limits.limitOf, now });
// A task's answer goes to the ledger first when the site's key paid for it with Claude: that only adds in memory and
// never throws, while spend.add writes spend.json and throws when the disk refuses, which tasks.js catches and logs.
const spent = (dir, e) => { if (e.site && e.provider === 'anthropic') ledger.add(dir, { model: e.model, usage: e.usage }); spend.add(dir, e); };
// A task on the site's key of Claude (Anthropic, no key of the person's own, a key of the site) asks the meter first,
// with the address its folder was made for: over the limit it does not ask; else it holds the most it may cost.
const mayUse = (dir, keys, service, ask) => (service === 'anthropic' && !(keys && keys.anthropic) && config.siteKeys.anthropic ? meter.task(dir, accounts.emailOf(dir), ask) : null);
const tasks = createTasks({ files, userDirs: accounts.activeDirs, accountAt: accounts.at, settingsOf: accounts.settingsOf, ask: models.ask, services: models.services, now, log, spent, mayUse,
  free: fileStore.free, minFree: config.files.minFree });   // a run writes through the account's change
const sandbox = createSandbox({ runnerUrl: config.runnerUrl, runnerToken: config.runnerToken, fetch: webFetch, allowed: createLimiter({ max: 120, now }), record: audit.record });   // per user: at most 120 commands a minute
// Paired devices (DESIGN device-control): computers and phones whose Sleutel client asks this server for jobs at
// /api/client/ (no sign-in there: each request is signed by the device's key) and that the page uses through
// /api/paired/. The version of the client that this checkout names is clients/VERSION next to the API (in the image of
// install.sh, /clients/VERSION, which api/Dockerfile writes from the build argument CLIENT_VERSION), and none where
// there is no such file or it names no version. The limits: pairing codes per
// account an hour, acts per device and per account a minute, pairing tries and failed signatures a minute for the whole
// server (the guard) and per caller address (a help: an address can be made up by whoever reaches the server directly).
const clientVersion = (() => {
  try { const v = fs.readFileSync(path.join(__dirname, '..', 'clients', 'VERSION'), 'utf8').trim(); return /^(none|\d+\.\d+\.\d+)$/.test(v) ? v : 'none'; } catch { return 'none'; }
})();
const paired = createPaired({ dataDir: config.dataDir, files, mayEnter: auth.mayEnter, record: audit.record, now, random: n => crypto.randomBytes(n), log,
  later: (fn, ms) => setTimeout(fn, ms), cancelLater: t => clearTimeout(t), clientVersion,
  limits: createPaired.limitsOf(createLimiter, now) });
// The nightly copy of the data folder into BACKUP_DIR (lib/backup.js; install.sh gives /backups, a volume of its own):
// BACKUP_KEEP copies, from BACKUP_HOUR (UTC) on, never taking the disk under what the file store keeps free and a gigabyte.
const backup = createBackup({ dataDir: config.dataDir, ...config.backup, reserve: config.files.minFree + 1024 ** 3, free: fileStore.free, now, log });
// The owner of the site (OWNER_EMAIL): the people, with what each spent on the site's Claude key this month, and a check
// of the server with the nightly copy (lib/owner.js), for the owner alone. It asks the runner what runs for each account
// as sandbox.js asks it (with the runner's token), and waits five seconds at most: a runner that does not answer leaves
// the counts out.
const runnerStatus = config.runnerUrl ? async folder => {
  try {
    const r = await webFetch(config.runnerUrl + '/status', { method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-token': config.runnerToken },
      body: JSON.stringify({ owner: folder }), signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
} : null;
const owner = createOwner({ ownerEmail: config.ownerEmail, dirs: accounts.dirs, emailOf: accounts.emailOf, metaOf: accounts.metaOf, ledger, limitOf: limits.limitOf,
  siteKey: !!config.siteKeys.anthropic, siteLimit: config.siteLimit, limitsInfo: () => ({ ...limits.info(), badLines: limits.badLines() }), runnerStatus,
  dataDir: config.dataDir, statfs: dir => fs.promises.statfs(dir), minFree: config.files.minFree, started, clientVersion, backupState: backup.state, now, log });

// The garbage a large body leaves (its bytes, its text, what was parsed and written of it: several times its size) is
// collected as soon as it was handled (http.js createBodyReader: collect). V8 sizes its heap by the memory of the
// machine, not by what the container allows (Node 22 in a 384 MB container: a heap of 8 GB), so it would still hold
// what one large body left when the next one comes, and three of them at once ended the API in such a container.
// With node --expose-gc that is the collector; else V8's flag is set now and the collector taken from a new context;
// where neither works, nothing is collected by hand (NODE_OPTIONS=--max-old-space-size helps from outside as well).
const collect = (() => {
  if (typeof global.gc === 'function') return global.gc;
  try { require('v8').setFlagsFromString('--expose-gc'); const gc = require('vm').runInNewContext('gc'); return typeof gc === 'function' ? gc : null; } catch { return null; }
})();
if (!collect) log('the garbage of large bodies is left to the collector of garbage: this Node gives no way to call it (start it with --expose-gc)');

// Every part brings its own routes. A new part is one more name in this list.
const router = createRouter();
for (const part of [auth, storage, trash, kb, pages, tasks, spend, shares, audit, sandbox, chatFiles, paired, owner]) for (const route of part.routes) router.add(...route);
// What is answered without signing in is decided here, in plain sight: the pages of shared chats, and the requests of
// paired devices (/api/client/, each signed by the device's own key), nothing else.
const handle = createApp({ whoIs: auth.whoIs, openAccount: accounts.open, readBody: createBodyReader(config.maxBody, { collect }), findRoute: router.find, publicPages: [shares.publicPage],
  takesBytes: router.takesBytes, clientGate: paired.clientGate });
// Claude for everyone who can sign in, with the key of the site when it has one (SITE_ANTHROPIC_KEY): a part like the
// others, behind the same sign-in and guard. Per user at most SITE_ANTHROPIC_PER_MINUTE messages a minute (default
// 60), and 30 lists of models, which the page asks for when it loads. Each message is counted by the meter. What the
// road last heard of Anthropic (a 2xx, an error of key, limit or load, no connection) goes to the owner's check of the
// server with its moment (owner.seen): never a body, a header or the key.
const claude = createClaudeRoute({ http, https, key: config.siteKeys.anthropic, upstream: config.bases.anthropic, maxBody: config.maxBody, log,
  allowed: createLimiter({ max: config.anthropicPerMinute, now }), listings: createLimiter({ max: 30, now }), meter, seen: owner.seen });
for (const route of claude.routes) router.add(...route);

// Links of chats that were deleted while a delete did not take its links along yet (older servers) are taken back
// at the start, before anyone can open them: who deleted a chat meant it to be gone, also for those with a link.
const tookBack = shares.dropDeleted(accounts.dirs(), accounts.at);
if (tookBack) log(`took back ${tookBack} shared link${tookBack === 1 ? '' : 's'} of chats that were deleted before`);
// The clean-up of the trash: once now, before anyone can list it; then from the interval below.
trash.cleanUp();
// The count of paired devices that the server's updater reads (update.sh), as the index of paired devices says.
paired.start();
// Every half minute: a round of the scheduled tasks (not with NO_SCHEDULER), the clean-up of the trash once its hour
// has come (also with NO_SCHEDULER: that stops the tasks, not the trash), the shared links a delete could not take
// back yet (shares.retry), the sweep of shared links that ended once its ten minutes have come (shares.tick, also
// with NO_SCHEDULER; the first tick after a start sweeps), and the nightly copy once its hour has come (also with
// NO_SCHEDULER: a copy of the data is no task of a person).
setInterval(() => { if (config.scheduler) tasks.tick().catch(e => log(e)); trash.tick(); shares.retry(); shares.tick(); backup.tick().catch(e => log(e)); }, 30000);
// A stop (docker stop, the updater's install, Ctrl+C) first keeps what is only in memory and must outlive the process:
// what the answers in flight have cost so far (meter.endAll counts each as cut off) and what the ledger has not written
// yet, then when old pages were last seen, so that a lock change right after the start still waits for them (storage.flushSeen).
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  try { meter.endAll(); } catch (e) { log(e); }
  try { ledger.flush(); } catch (e) { log(e); }
  try { storage.flushSeen(); } catch (e) { log(e); }
  process.exit(0);
});
http.createServer(listener(handle, log)).listen(config.port, () => {
  // The owner is said to be set, never by their address: the log is read by more than the owner.
  console.log(`sleutel-api listening on ${config.port}, data in ${config.dataDir}${config.ownerEmail ? '; an owner is set (OWNER_EMAIL)' : ''}`);
  // Said once at the start: an update turns the copies on by itself on every server that updates itself.
  const b = config.backup;
  if (b.dir && b.keep > 0) console.log(`nightly copies of the data at ${String(b.hour).padStart(2, '0')}:00 UTC into ${b.dir}, ${b.keep} kept (BACKUP_KEEP=0 turns them off)`);
  // The nightly copy: now when its hour has come and today's is not there (after a restart, or the first start), then
  // from the interval above.
  backup.tick().catch(e => log(e));
  // The files whose chat is gone, uploads left unfinished and what a crash left: once now, then every hour. In the same
  // hour, paired devices unseen for 180 days are unpaired (paired.sweep).
  chatFiles.sweep().catch(e => log(e));
  paired.sweep();
  setInterval(() => { chatFiles.sweep().catch(e => log(e)); paired.sweep(); }, 3600e3);
});

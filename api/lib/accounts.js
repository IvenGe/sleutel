'use strict';
// Where the records of a user are: one folder per e-mail address (named after a hash of the address, so that no
// address shows in a path), with an index of the chats in it.
// Not here: what is kept in the folder and when (the routes do that), and the revision numbers (revisions.js).
const path = require('path');
const crypto = require('crypto');

// dir: the folder that holds the folders of all users. mayEnter(email): could this address still sign in, as far
// as the server can tell? awayDays: after so many days without a visit, the server does no more work for someone.
// log(...): where a failure is written down that does not stop the request.
module.exports = function createAccounts({ dir: usersDir, files, now, mayEnter = () => true, awayDays = 30, log = () => {} }) {
  const userDir = email => path.join(usersDir, crypto.createHash('sha256').update(email).digest('hex').slice(0, 32));
  const metaFile = dir => path.join(dir, 'meta.json');
  const day = ms => new Date(ms).toISOString().slice(0, 10);      // the day of a moment, in UTC: 2026-03-27
  // The folders whose visit was written down today, or tried: once a day is enough, also when the write fails.
  let noted = { day: '', dirs: new Set() };

  // The account in a folder: the index of its chats (as it is now) and where its records are.
  function at(dir) {
    const idxFile = path.join(dir, 'index.json');
    const idx = files.readJson(idxFile, { chats: {}, deleted: {} });
    return {
      dir, idx,
      saveIdx: () => files.writeJson(idxFile, idx),
      chatFile: id => path.join(dir, 'chats', id + '.json'),
      blob: name => path.join(dir, name + '.json'),
    };
  }
  // The account of someone who is signed in. It is made the first time they are seen, and it keeps the day they
  // were seen last (written once a day at most), so the server knows for whom it still has to do work.
  function open(email) {
    const dir = userDir(email), today = day(now());
    if (noted.day !== today) noted = { day: today, dirs: new Set() };
    if (!noted.dirs.has(dir)) { noted.dirs.add(dir); noteVisit(dir, email, today); }
    return at(dir);
  }
  // That note is bookkeeping for the scheduler. A disk that refuses it (full, or broken) must not keep anyone from
  // their chats: the failure is logged, and the request goes on. It is tried again the next day.
  function noteVisit(dir, email, today) {
    try {
      const meta = files.readJson(metaFile(dir), null);
      if (!meta) files.writeJson(metaFile(dir), { email, createdAt: new Date(now()).toISOString(), seenAt: today });
      else if (meta.seenAt !== today) files.writeJson(metaFile(dir), { ...meta, seenAt: today });
    } catch (e) { log('the day of a visit could not be written down in', metaFile(dir) + ':', e.message); }
  }
  // The folders of all users.
  const dirs = () => files.names(usersDir).map(u => path.join(usersDir, u));
  // The folders of the users the server still works for while they are not there (the scheduler): people who
  // could still sign in and who came by in the last awayDays days. Without this, the tasks of someone who left
  // would run for good, on the key of the site, with nobody who can see or stop them.
  function activeDirs() {
    return dirs().filter(dir => {
      const meta = files.readJson(metaFile(dir), null);
      if (!meta || typeof meta.email !== 'string' || !mayEnter(meta.email)) return false;
      // A folder from before the day was kept: it counts from now, so nobody's tasks stop at an upgrade.
      if (meta.seenAt === undefined) { files.writeJson(metaFile(dir), { ...meta, seenAt: day(now()) }); return true; }
      return now() - Date.parse(meta.seenAt) < (awayDays + 1) * 86400e3;      // the day is kept, not the hour: the day itself still counts
    });
  }
  // The settings the user saved in the app; nothing when there are none.
  const settingsOf = dir => (files.readJson(path.join(dir, 'settings.json'), null) || {}).data || {};

  return { open, at, dirs, activeDirs, settingsOf };
};

'use strict';
// Where the records of a user are: one folder per e-mail address (named after a hash of the address, so that no
// address shows in a path), with an index of the chats in it.
// Not here: what is kept in the folder and when (the routes do that), and the revision numbers (revisions.js).
const path = require('path');
const crypto = require('crypto');

// dir: the folder that holds the folders of all users.
module.exports = function createAccounts({ dir: usersDir, files, now }) {
  const userDir = email => path.join(usersDir, crypto.createHash('sha256').update(email).digest('hex').slice(0, 32));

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
  // The account of someone who is signed in. It is made the first time they are seen.
  function open(email) {
    const dir = userDir(email);
    if (!files.exists(path.join(dir, 'meta.json'))) files.writeJson(path.join(dir, 'meta.json'), { email, createdAt: new Date(now()).toISOString() });
    return at(dir);
  }
  // The folders of all users, for work that is not done for someone who is signed in (the scheduler).
  const dirs = () => files.names(usersDir).map(u => path.join(usersDir, u));
  // The settings the user saved in the app; nothing when there are none.
  const settingsOf = dir => (files.readJson(path.join(dir, 'settings.json'), null) || {}).data || {};

  return { open, at, dirs, settingsOf };
};

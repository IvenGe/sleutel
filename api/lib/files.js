'use strict';
// How records are kept on disk: one JSON file per record, readable by the server's own user only. A record is
// written to a temporary file that then takes the place of the old one, so that stopping halfway never leaves
// half a record. This is the only file that knows this; it does not know what a record means or where it belongs.
const fs = require('fs');
const path = require('path');

module.exports = function createFiles({ now, pid }) {
  // d: what to give when the file is not there or cannot be read as JSON.
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  function writeJson(f, v) {
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
    const tmp = `${f}.${pid}.${now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 });
    fs.renameSync(tmp, f);
  }
  const exists = f => fs.existsSync(f);
  const remove = f => { try { fs.unlinkSync(f); } catch {} };                         // a file that is not there is fine
  const names = dir => { try { return fs.readdirSync(dir); } catch { return []; } };  // a folder that is not there holds nothing
  const modified = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };   // when a file or folder last changed; 0 when it is not there
  return { readJson, writeJson, exists, remove, names, modified };
};

'use strict';
// The export files of other password managers as the import reads them, the files the export writes, and the keys of
// AI services among the items (web/app/features/vault-formats.js), checked without a browser.
//   node --test test/unit/vault-formats.test.js
// The files in fixtures/vault/ are small made-up exports: example.com, alice and bob, passwords with "fake", the public
// test TOTP secret. Keys of AI services are built here in code and never written to a file, because files with values
// of their shape are stopped by secret scanners, fake or not.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'features', 'vault-formats.js'), DIR = path.join(__dirname, 'fixtures', 'vault');
const formats = () => import(pathToFileURL(FILE).href);          // Node loads the modules of the app as ES modules
const fixture = name => new Uint8Array(fs.readFileSync(path.join(DIR, name)));
const text = s => new Uint8Array(Buffer.from(s, 'utf8'));
const TOTP = 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example';

// What the browser gives the import, for Node: window.JSZip (from a CDN in the app) with the part of its interface
// that the import uses, and a DOMParser for XML. A zip is read through its central directory, as JSZip does.
const JSZip = {
  async loadAsync(bytes) {
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    let end = b.length - 22;
    while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw new Error('End of data reached (data length = 0)');
    const files = {};
    for (let i = 0, at = b.readUInt32LE(end + 16); i < b.readUInt16LE(end + 10); i++) {
      if (b.readUInt32LE(at) !== 0x02014b50) throw new Error('Corrupted zip');
      const method = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), nameLength = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42);
      const name = b.toString('utf8', at + 46, at + 46 + nameLength), start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      const raw = b.subarray(start, start + size);
      files[name] = { name, dir: name.endsWith('/'), async: async () => new Uint8Array(method === 8 ? zlib.inflateRawSync(raw) : raw) };
      at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    }
    return { files, file: name => files[name] || null };
  },
};
class XmlElement {
  constructor(tagName, attributes = {}) { this.tagName = tagName; this.attributes = attributes; this.nodes = []; }
  get children() { return this.nodes.filter(n => typeof n !== 'string'); }
  get textContent() { return this.nodes.map(n => typeof n === 'string' ? n : n.textContent).join(''); }
  getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
  getElementsByTagName(tag) { return this.children.flatMap(c => [...(c.tagName === tag ? [c] : []), ...c.getElementsByTagName(tag)]); }
}
const unescapeXml = t => t.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e) => e[0] !== '#' ? { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e]
  : String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
class DOMParser {
  parseFromString(xml) {
    const doc = new XmlElement('#document'), stack = [doc];
    const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m, at = 0, bad = false;
    while (!bad && (m = token.exec(xml))) {
      const top = stack[stack.length - 1];
      if (m.index !== at) bad = true;                                 // something that is no XML was skipped
      else if (m[1] !== undefined) top.nodes.push(m[1]);
      else if (m[2]) { if (top.tagName === m[2]) stack.pop(); else bad = true; }
      else if (m[3]) {
        const el = new XmlElement(m[3], Object.fromEntries([...m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(a => [a[1], unescapeXml(a[2] ?? a[3])])));
        top.nodes.push(el);
        if (!m[5]) stack.push(el);
      } else if (m[6] !== undefined) { if (stack.length > 1) top.nodes.push(unescapeXml(m[6])); else if (m[6].trim()) bad = true; }
      at = token.lastIndex;
    }
    if (bad || at !== xml.length || stack.length !== 1 || doc.children.length !== 1) {
      const failed = new XmlElement('#document');
      failed.nodes.push(new XmlElement('parsererror'));
      failed.documentElement = failed.children[0];
      return failed;
    }
    doc.documentElement = doc.children[0];
    return doc;
  }
}
// A zip with stored entries, for the zips that are made here and not kept as fixtures.
function storedZip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), d = Buffer.from(data), crc = zlib.crc32(d);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc, 14); head.writeUInt32LE(d.length, 18); head.writeUInt32LE(d.length, 22);
    head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(d.length, 20);
    dir.writeUInt32LE(d.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(head, n, d); central.push(dir, n);
    offset += 30 + n.length + d.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...central, end]));
}

const read = async (file, opts = {}) => (await formats()).readExport(typeof file === 'string' ? fixture(file) : file, { JSZip, DOMParser, ...opts });
// A reading in short: the items as 'kind: name', the left-out ones as 'reason: name'.
const names = r => r.items.map(x => `${x.kind}: ${x.name}`);
const left = r => r.skipped.map(x => `${x.reason}: ${x.name}`);
const item = (r, name) => r.items.find(x => x.name === name);
const NOTE = { kind: 'note', name: 'Two-line note', note: 'Line one\nLine two' };

test('Bitwarden JSON and CSV', async () => {
  const json = await read('bitwarden.json');
  assert.deepStrictEqual([json.source, json.format], ['bitwarden', 'bitwarden-json']);
  assert.deepStrictEqual(names(json), ['login: Example', 'note: Two-line note']);
  assert.deepStrictEqual(item(json, 'Example'), { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-1',
    note: 'Shared with Bob.\n\nWebsite: https://shop.example.com\nPIN: 1234', totp: 'JBSWY3DPEHPK3PXP' }, 'more websites and fields go to the note; a linked field holds no value');
  assert.deepStrictEqual(item(json, 'Two-line note'), NOTE);
  assert.deepStrictEqual(left(json), ['card: Fake Visa', 'identity: Alice', 'deleted: Old account']);
  assert.deepStrictEqual(json.said, { passkeys: 1 }, 'a passkey cannot be moved, which is said once');

  const csv = await read('bitwarden.csv');
  assert.deepStrictEqual([csv.source, csv.format], ['bitwarden', 'bitwarden-csv']);
  assert.deepStrictEqual(names(csv), ['login: Example', 'note: Two-line note', 'login: Old router'], 'an archived item is imported');
  assert.deepStrictEqual(item(csv, 'Example'), item(json, 'Example'), 'the same login as in the JSON');
  assert.deepStrictEqual(item(csv, 'Two-line note'), NOTE);
  assert.deepStrictEqual(item(csv, 'Old router'), { kind: 'login', name: 'Old router', url: 'https://router.example.net', user: 'admin', pass: 'fake,pass "quoted"' });
  assert.deepStrictEqual(csv.skipped, [], 'a row with only a folder is no item');

  // A zip with attachments holds the same JSON.
  const zip = await read(storedZip([['attachments/', ''], ['attachments/Example/manual.txt', 'made up'], ['data.json', fs.readFileSync(path.join(DIR, 'bitwarden.json'))]]));
  assert.deepStrictEqual([zip.format, zip.items, zip.said], ['bitwarden-zip', json.items, { passkeys: 1, attachments: 1 }]);
  assert.ok([...json.items, ...csv.items].every(x => !('id' in x)), 'no item carries an id of the file');
});

test('1Password CSV and .1pux', async () => {
  const csv = await read('1password.csv');
  assert.deepStrictEqual([csv.source, csv.format], ['1password', '1password-csv']);
  assert.deepStrictEqual(csv.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/', user: 'alice', pass: 'fake-Passw0rd-2', note: 'Shared with Bob.', totp: TOTP },
    { kind: 'login', name: 'Wi-Fi router', pass: 'fake-router-pass' },
  ], 'an archived Password item is a login with only a password');
  assert.deepStrictEqual(csv.skipped, [], 'an empty row is no item');

  const pux = await read('1password.1pux');
  assert.deepStrictEqual([pux.source, pux.format], ['1password', '1password-1pux']);
  assert.deepStrictEqual(names(pux), ['login: Example', 'note: Two-line note', 'login: Wi-Fi router']);
  assert.deepStrictEqual(item(pux, 'Example'), { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-3',
    note: 'Shared with Bob.\n\nWebsite: https://shop.example.com\nPIN: 1234', totp: TOTP });
  assert.deepStrictEqual(item(pux, 'Two-line note'), NOTE);
  assert.deepStrictEqual(left(pux), ['card: Fake Visa', 'deleted: Old account', 'identity: Alice'], 'every vault of every account is read');
  assert.deepStrictEqual(pux.said, { attachments: 1 }, 'an attachment, not a vault picture');

  // export.data taken out of the zip, and an old vault folder, which is no export
  const data = await read(storedZip([['export.data', '{"accounts":[]}']]));
  assert.deepStrictEqual([data.format, data.items], ['1password-1pux', []]);
  assert.match((await read(text('var profile={"uuid":"FAKE"};'))).refused, /^This is a file from a 1Password vault, not an export\./);
});

test('KeePassXC CSV', async () => {
  const r = await read('keepassxc.csv');
  assert.deepStrictEqual([r.source, r.format], ['keepassxc', 'keepassxc-csv']);
  assert.deepStrictEqual(r.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-4', note: 'Shared with Bob.',
      totp: 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&period=30&digits=6&issuer=Example' },
    NOTE,
  ]);
  assert.deepStrictEqual(left(r), ['deleted: Old account', 'empty: Only a name'], 'what is in the Recycle Bin is deleted');
  // The printable HTML page of KeePassXC is no export.
  assert.match((await read(text('<!DOCTYPE html><html><head><meta name="generator" content="KeePassXC"></head><body><table><caption>Root</caption></table></body></html>')))
    .refused, /^This is KeePassXC's printable HTML page\./);
});

test('KeePass 2 CSV and XML', async () => {
  const csv = await read('keepass.csv');
  assert.deepStrictEqual([csv.source, csv.format], ['keepass', 'keepass-csv']);
  assert.deepStrictEqual(csv.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-"Passw0rd"-5\\', note: 'Line one\nLine two' },
    { kind: 'login', name: 'Old account', url: 'https://old.example.org', user: 'bob', pass: 'fake-old' },
  ], "KeePass's backslash escapes, and a CRLF inside a value");
  assert.deepStrictEqual(csv.said, { deletedUnknown: 1 }, 'deleted entries cannot be told apart in this file, which is said');

  const xml = await read('keepass.xml');
  assert.deepStrictEqual([xml.source, xml.format], ['keepass', 'keepass-xml']);
  assert.deepStrictEqual(xml.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-<Passw0rd>-6',
      note: 'Shared with Bob.\n\nWebsite: https://shop.example.com\nPIN: 1234', totp: 'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP&digits=6&period=30&algorithm=SHA1' },
    NOTE,
  ], 'no history versions and no templates');
  assert.deepStrictEqual(left(xml), ['deleted: Old account']);
  assert.deepStrictEqual(xml.said, { attachments: 1 });

  // KeePassXC's XML says so in its Generator. A value that the export left encrypted cannot be read, which is said.
  const source = fs.readFileSync(path.join(DIR, 'keepass.xml'), 'utf8');
  const xc = await read(text(source.replace('<Generator>KeePass<', '<Generator>KeePassXC<').replace('<Value ProtectInMemory="True">1234<', '<Value Protected="True">ZmFrZQ==<')
    .replace(/<String><Key>TimeOtp-Secret-Base32[^\n]*/, '<String><Key>otp</Key><Value>key=JBSWY3DPEHPK3PXP&amp;size=8&amp;step=60</Value></String>')));
  assert.deepStrictEqual([xc.source, xc.format], ['keepassxc', 'keepassxc-xml']);
  assert.deepStrictEqual([item(xc, 'Example').note, item(xc, 'Example').totp], ['Shared with Bob.\n\nWebsite: https://shop.example.com',
    'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP&digits=8&period=60'], 'the KeeOTP form becomes an address');
  assert.deepStrictEqual(xc.said, { unreadable: 1, attachments: 1 });
  assert.match((await read(text('<?xml version="1.0"?><KeePassFile><Root></KeePassFile>'))).refused, /damaged/);
  assert.match((await read(text('<?xml version="1.0"?><rss></rss>'))).refused, /^Sleutel does not know this XML file\./);
});

test('Chrome and Edge CSV', async () => {
  const r = await read('chrome.csv');
  assert.deepStrictEqual([r.source, r.format], ['chrome', 'chrome-csv']);
  assert.deepStrictEqual(r.items, [
    { kind: 'login', name: 'example.com', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-7', note: 'Shared with Bob.' },
    { kind: 'login', name: 'shop.example.com', url: 'https://shop.example.com/', user: 'alice', pass: 'fake,Passw0rd-8' },
    { kind: 'login', name: 'Example App', url: 'android://ZmFrZS1oYXNo@com.example.app/', user: 'alice', pass: 'fake-app-pass' },
  ], 'an app keeps its address');
  assert.deepStrictEqual(left(r), ['no password: passkey.example.org'], 'a passkey or a sign-in through another site cannot be moved');
  const old = await read('chrome-old.csv');
  assert.deepStrictEqual([old.format, names(old)], ['chrome-csv', ['login: example.com']], 'the header without note of older versions');
});

test('Firefox CSV', async () => {
  const r = await read('firefox.csv');
  assert.deepStrictEqual([r.source, r.format], ['firefox', 'firefox-csv']);
  assert.deepStrictEqual(r.items, [
    { kind: 'login', name: 'example.com', url: 'https://www.example.com', user: 'alice', pass: 'fake-Passw0rd-9' },
    { kind: 'login', name: 'intranet.example.org', url: 'https://intranet.example.org', user: 'bob', pass: 'fake-"realm"-pass', note: 'HTTP authentication realm: Staff only' },
  ]);
  assert.deepStrictEqual(r.skipped, [], "the browser's own sign-in is no item and is not counted");
});

test('Safari and Apple Passwords CSV', async () => {
  const r = await read('apple.csv');
  assert.deepStrictEqual([r.source, r.format], ['apple', 'apple-csv']);
  assert.deepStrictEqual(r.items, [
    { kind: 'login', name: 'example.com', url: 'https://example.com/', user: 'alice', pass: 'fake-Passw0rd-10', note: 'Shared with Bob.', totp: TOTP },
    { kind: 'login', name: 'Shop', url: 'https://shop.example.com/', user: 'alice', pass: 'fake-Passw0rd-11' },
    NOTE,
  ], 'a title made of the host and the user name gives the host');
  const zip = await read('safari.zip');
  assert.deepStrictEqual([zip.source, zip.format, zip.items], ['apple', 'safari-zip', r.items]);
  assert.deepStrictEqual(left(zip), ['card: Fake Visa'], 'bookmarks and what a Mac adds are no items');
});

test('LastPass CSV', async () => {
  const r = await read('lastpass.csv');
  assert.deepStrictEqual([r.source, r.format], ['lastpass', 'lastpass-csv']);
  assert.deepStrictEqual(r.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-12', note: 'Shared with Bob.', totp: 'JBSWY3DPEHPK3PXP' },
    NOTE,
    { kind: 'login', name: 'No website', user: 'bob', pass: 'fake-no-url' },
  ]);
  assert.deepStrictEqual(left(r), ['card: Fake Visa', 'damaged row: '], 'a typed note of a card, and a row with a field too many; a folder row is no item');

  // The page LastPass shows, saved as HTML, holds the same CSV.
  const page = fs.readFileSync(path.join(DIR, 'lastpass.csv'), 'utf8').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = await read(text(`<html><head><title>LastPass</title></head><body><pre>\n${page}</pre></body></html>`));
  assert.deepStrictEqual([html.format, html.items, html.skipped], ['lastpass-html', r.items, r.skipped]);
  assert.match((await read(text('profilename,profilelanguage,firstname,lastname\nHome,en-US,Alice,Example\n'))).refused, /^This is LastPass's form fill export/);
  assert.match((await read(text('!' + 'ZmFrZQ'.repeat(4) + '|ZmFrZQ==\n'))).refused, /^This is LastPass's encrypted export\./);
});

test('Proton Pass CSV and zip', async () => {
  const csv = await read('proton.csv');
  assert.deepStrictEqual([csv.source, csv.format], ['proton', 'proton-csv']);
  assert.deepStrictEqual(csv.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-13', note: 'Shared with Bob.\n\nWebsite: https://shop.example.com', totp: TOTP },
    NOTE,
  ]);
  assert.deepStrictEqual(left(csv), ['card: Fake Visa', 'alias: Alias']);
  assert.deepStrictEqual(csv.said, { deletedUnknown: 1 }, 'the trash cannot be told apart in the CSV');

  const zip = await read('proton.zip');
  assert.deepStrictEqual([zip.source, zip.format], ['proton', 'proton-zip']);
  assert.deepStrictEqual(zip.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-14',
      note: 'Shared with Bob.\n\nWebsite: https://shop.example.com\nE-mail: alice@example.com\nPIN: 1234', totp: TOTP },
    NOTE,
  ], 'the user name, with the e-mail address and the extra fields in the note');
  assert.deepStrictEqual(left(zip), ['deleted: Old account', 'identity: Alice']);
  assert.deepStrictEqual(zip.said, { passkeys: 1, attachments: 1 });
  assert.match((await read(storedZip([['Proton Pass/data.pgp', '-----BEGIN PGP MESSAGE-----\n\nZmFrZQ==\n-----END PGP MESSAGE-----\n']]))).refused,
    /^This Proton Pass export is encrypted with your passphrase\./);
  assert.match((await read(text('-----BEGIN PGP MESSAGE-----\n\nZmFrZQ==\n-----END PGP MESSAGE-----\n'))).refused, /^This Proton Pass export is encrypted/);
});

test('Dashlane CSV and zip', async () => {
  const csv = await read('dashlane-credentials.csv');
  assert.deepStrictEqual([csv.source, csv.format], ['dashlane', 'dashlane-csv']);
  assert.deepStrictEqual(csv.items, [{ kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: 'fake-Passw0rd-15',
    note: 'Shared with Bob.\n\nOther username: alice.work@example.com', totp: 'otpauth://totp/?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30&lock=false' }]);

  const zip = await read('dashlane.zip');
  assert.deepStrictEqual([zip.source, zip.format, zip.items], ['dashlane', 'dashlane-zip', [...csv.items, NOTE]]);
  assert.deepStrictEqual(left(zip), ['card: Fake Visa', 'ID document: Alice Example', 'identity: Alice']);

  // The phone apps write files of their own, with other column names and null for a missing value: several files
  // are read as one.
  const { together } = await formats();
  const phone = together([
    await read(text('user_name,user_name_2,user_name_3,title,password,note,url,category,otp\nbob,,,Example,fake-pass,,https://example.com,,null\n')),
    await read(text('title,note,category\nTwo-line note,"Line one\nLine two",\n')),
    await read(text('ssid,passphrase,name,note,hidden,encription_type\nfake-net,fake-wifi-pass,Home,,false,wpa2\n')),
  ]);
  assert.deepStrictEqual(phone.items, [{ kind: 'login', name: 'Example', url: 'https://example.com', user: 'bob', pass: 'fake-pass' }, NOTE]);
  assert.deepStrictEqual(left(phone), ['Wi-Fi network: Home']);
  assert.match((await read(text('-------------------- Dashlane Secured Export ----------------------\nZmFrZQ==\n'))).refused, /\(\.dash\)/);
});

test('another CSV with a column mapping', async () => {
  const r = await read('other.csv');
  assert.deepStrictEqual([r.source, r.format], ['other', 'other-csv']);
  assert.deepStrictEqual(r.columns, ['Title', 'Website', 'Login', 'Passwd', 'Comments', 'TOTP', 'Group']);
  assert.deepStrictEqual(r.mapping, { name: 0, url: 1, user: 2, pass: 3, note: 4, totp: 5 }, 'mapped by the names exports use, with semicolons');
  assert.deepStrictEqual(r.items, [
    { kind: 'login', name: 'Example', url: 'https://example.com', user: 'alice', pass: 'fake-Passw0rd-16', note: 'Shared with Bob.\n\nGroup: Work', totp: 'JBSWY3DPEHPK3PXP' },
    { kind: 'note', name: 'Shopping list', note: 'Milk\nBread\n\nGroup: Home' },
  ], 'a column that is not mapped goes to the note');
  assert.deepStrictEqual(left(r), ['empty: Old card'], 'a name alone is no item; an empty row is not counted');

  // The person says which column is what: no user name, and Group as the note.
  const mapped = await read('other.csv', { mapping: { user: -1, note: 6 } });
  assert.deepStrictEqual(mapped.items[0], { kind: 'login', name: 'Example', url: 'https://example.com', pass: 'fake-Passw0rd-16',
    note: 'Work\n\nLogin: alice\nComments: Shared with Bob.', totp: 'JBSWY3DPEHPK3PXP' });

  // Columns with names no export uses: nothing is guessed and everything is kept in a note, until a mapping says more.
  const unknown = text('Site name,Address,Who,Secret\nExample,example.com,alice,fake-pass\n');
  const plain = await read(unknown);
  assert.deepStrictEqual(plain.mapping, { name: -1, url: -1, user: -1, pass: -1, note: -1, totp: -1 });
  assert.deepStrictEqual(plain.items, [{ kind: 'note', note: 'Site name: Example\nAddress: example.com\nWho: alice\nSecret: fake-pass' }]);
  const given = await read(unknown, { mapping: { name: 0, url: 1, user: 2, pass: 3 } });
  assert.deepStrictEqual(given.items, [{ kind: 'login', name: 'Example', url: 'https://example.com', user: 'alice', pass: 'fake-pass' }]);

  // No column with a name, a website, a user name or a password: a file that is no export of passwords (a bank
  // statement). Its rows are notes, and the reading says that it found no such column (mapped), until a mapping names one.
  assert.strictEqual(r.mapped, true);
  const bank = text('date,amount,description\n2026-01-01,12.50,coffee\n2026-01-02,30.00,books\n');
  const statement = await read(bank);
  assert.deepStrictEqual([statement.format, statement.mapped, statement.items.map(x => x.kind)], ['other-csv', false, ['note', 'note']]);
  assert.deepStrictEqual([(await read(bank, { mapping: { note: 2 } })).mapped, (await read(bank, { mapping: { pass: 1 } })).mapped], [false, true]);
  assert.deepStrictEqual([plain.mapped, given.mapped], [false, true]);

  // A known export, read as another CSV when the person picks that; and a spreadsheet's file that is not UTF-8.
  const chrome = await read('chrome.csv', { as: 'other' });
  assert.deepStrictEqual([chrome.format, chrome.mapping], ['other-csv', { name: 0, url: 1, user: 2, pass: 3, note: 4, totp: -1 }]);
  const ansi = await read(new Uint8Array([...Buffer.from('Name\tPassword\tNote\nCaf'), 0xE9, ...Buffer.from('\tfake-pass\t\n')]));
  assert.deepStrictEqual([ansi.items, ansi.said], [[{ kind: 'login', name: 'Café', pass: 'fake-pass' }], { ansi: 1 }], 'read as Windows text, with tabs, and said');
});

test('an encrypted Bitwarden export and a KeePass database are refused with what to do', async () => {
  assert.deepStrictEqual(await read('bitwarden-encrypted.json'),
    { refused: 'This is an encrypted export. Export again as unencrypted .json or .csv, then delete that file after importing.', source: 'bitwarden' });
  assert.deepStrictEqual(await read('keepass.kdbx'), { refused: 'This is a KeePass database file. In KeePass or KeePassXC, export it as CSV or XML first.', source: 'keepass' });
  // The export that only the account can open is told by its flag alone, as Bitwarden does.
  const account = { encrypted: true, encKeyValidation_DO_NOT_EDIT: '2.ZmFrZQ==|ZmFrZQ==|ZmFrZQ==', folders: [], items: [{ type: 1, name: '2.ZmFrZQ==|ZmFrZQ==|ZmFrZQ==' }] };
  assert.match((await read(text(JSON.stringify(account)))).refused, /^This is an encrypted export\./);
  // Proton's JSON says encrypted too, and is no Bitwarden export.
  assert.strictEqual((await read(text(JSON.stringify({ encrypted: false, vaults: {} })))).format, 'proton-json');
  // Other files that are no export, each with what to do instead.
  const cases = [
    [new Uint8Array([0x03, 0xD9, 0xA2, 0x9A, 0x65, 0xFB, 0x4B, 0xB5, 0, 0]), /^This is a KeePass 1 database file\. In KeePass 1\.x choose File › Export › CSV File…/],
    [new Uint8Array([0x03, 0xD9, 0xA2, 0x9A, 0x66, 0xFB, 0x4B, 0xB5, 0, 0]), /^This is a KeePass database file\./],
    [text('SQLite format 3\0' + 'FAKE'), /^This is a database file, not an export\./],
    [fixture('empty.csv'), /^This file is empty\.$/],
    [text('\n  \n'), /^This file is empty\.$/],
    [text('{"items": ['), /^This file is damaged: it is not complete JSON\.$/],
    [text('{"something": 1}'), /^Sleutel does not know this JSON file\.$/],
    [storedZip([['readme.txt', 'made up']]), /^Sleutel does not know this \.zip\.$/],
    [new Uint8Array([0x50, 0x4B, 0x03, 0x04, 1, 2, 3]), /^This \.zip is damaged/],
  ];
  for (const [file, said] of cases) assert.match((await read(file)).refused, said);
  const noTool = await (await formats()).readExport(fixture('proton.zip'), {});
  assert.match(noTool.refused, /^This \.zip cannot be opened here: the zip tool did not load\./, 'without JSZip');
});

test('AI keys are recognised by pattern and host', async () => {
  const { keyIn, keysIn } = await formats();
  const ant = kind => ['sk', 'ant', kind, ''].join('-');                   // made up, and put together here: no file holds a key-shaped literal
  const anthropic = ant('api03') + 'Ab1_'.repeat(23) + 'x' + 'AA', openrouter = 'sk-or-v1-' + '0123456789abcdef'.repeat(4);
  const project = 'sk-proj-' + 'Ab1-'.repeat(10), legacy = 'sk-' + 'a'.repeat(20) + 'T3BlbkFJ' + 'b'.repeat(20), deepseek = 'sk-' + '0a'.repeat(16);
  const google = 'AIza' + 'Sy' + 'x1'.repeat(16) + 'z', studio = 'AQ.' + 'Ab'.repeat(20), plain = 'Ab12'.repeat(8);
  const service = (value, hints) => { const k = keyIn(value, hints); return k && k.service + (k.admin ? ' admin' : '') + (k.maybe ? ' maybe' : ''); };
  const cases = [
    [anthropic, {}, 'anthropic'], [openrouter, {}, 'openrouter'], [project, {}, 'openai'], [legacy, {}, 'openai'],
    ['sk-' + 'c'.repeat(48), {}, 'openai maybe'], [deepseek, {}, 'deepseek maybe'],
    [deepseek, { host: 'platform.deepseek.com' }, 'deepseek'], [deepseek, { host: 'www.deepseek.com' }, 'deepseek'], [deepseek, { host: 'platform.openai.com' }, 'openai'],
    [deepseek, { host: 'chat.deepseek.com' }, 'deepseek maybe'], [deepseek, { name: 'DEEPSEEK_API_KEY' }, 'deepseek'],
    ['sk-' + 'Zz9'.repeat(10), {}, null], ['sk-' + 'Zz9'.repeat(10), { host: 'api.openai.com' }, 'openai'],
    [google, {}, 'gemini maybe'], [google, { host: 'aistudio.google.com' }, 'gemini'], [studio, { name: 'GEMINI_API_KEY' }, 'gemini'], [studio, {}, 'gemini maybe'],
    [ant('admin01') + 'x'.repeat(40), {}, 'anthropic admin'], [ant('oat01') + 'x'.repeat(40), {}, 'anthropic admin'], ['sk-admin-' + 'x'.repeat(40), {}, 'openai admin'],
    ['gsk_' + 'a1'.repeat(26), {}, 'groq'], ['xai-' + 'a'.repeat(80), {}, 'xai'], ['hf_' + 'a1'.repeat(17), {}, 'huggingface'], ['pplx-' + 'a'.repeat(48), {}, 'perplexity'],
    ['fw_' + 'a'.repeat(30), {}, 'fireworks'],
    // A key without a shape of its own counts only next to its host and without a user name, or by its variable.
    [plain, {}, null], [plain, { host: 'console.mistral.ai' }, 'mistral'], [plain, { host: 'console.mistral.ai', user: 'alice' }, null],
    [plain, { host: 'chat.mistral.ai' }, null], [plain, { name: 'MISTRAL_API_KEY' }, 'mistral'], [plain, { host: 'api.together.ai' }, 'together'],
    // The whole value only, without quotes or Bearer: a password that holds a key, or is the account's own, is none.
    [`"${openrouter}"`, {}, 'openrouter'], ['Bearer ' + openrouter, {}, 'openrouter'], [' ' + openrouter + '\n', {}, 'openrouter'],
    ['x' + openrouter, {}, null], [openrouter + ' and more', {}, null], ['fake-Passw0rd-1', { host: 'platform.openai.com' }, null], ['', {}, null],
  ];
  for (const [value, hints, want] of cases) assert.strictEqual(service(value, hints), want, `${value.slice(0, 12)}… ${JSON.stringify(hints)}`);

  // Where they are looked for: the password, the name of a sandbox secret, lines of a note, and the mark of Sleutel's
  // own export. Each key once.
  const note = ['Keys for the test:', `OPENAI_API_KEY=${project}`, `export DEEPSEEK_API_KEY="${deepseek}"`, `OpenRouter: ${openrouter}`,
    `A sentence with ${anthropic} inside.`, `Again: ${project}`].join('\n');
  const found = keysIn({ kind: 'note', name: 'Dev keys', note });
  assert.deepStrictEqual(found.map(k => [k.service, k.key, k.maybe]), [['openai', project, false], ['deepseek', deepseek, false], ['openrouter', openrouter, false]]);
  assert.deepStrictEqual(keysIn({ kind: 'login', name: 'OpenRouter', url: 'https://openrouter.ai/keys', user: 'alice', pass: openrouter }).map(k => k.service), ['openrouter']);
  assert.deepStrictEqual(keysIn({ kind: 'secret', name: 'GEMINI_API_KEY', pass: studio }).map(k => [k.service, k.maybe]), [['gemini', false]]);
  assert.deepStrictEqual(keysIn({ kind: 'login', name: 'Mistral', url: 'console.mistral.ai', pass: plain }).map(k => k.service), ['mistral'], 'a host without a scheme');
  assert.deepStrictEqual(keysIn({ kind: 'login', name: 'Example', url: 'https://example.com', user: 'alice', pass: 'fake-Passw0rd-1', note: 'PIN: 1234' }), []);
  assert.deepStrictEqual(keysIn({ kind: 'login', name: 'Key', pass: plain, key: 'together' }).map(k => k.service), ['together'], 'the mark of Sleutel’s export');

  // A key in an imported file: in a password, and in a custom field that went to the note.
  const r = await read(text(`name,url,username,password,note\nopenrouter.ai,https://openrouter.ai/keys,,${openrouter},\n`));
  assert.deepStrictEqual(keysIn(r.items[0]).map(k => k.key), [openrouter]);
  const json = await read(text(JSON.stringify({ encrypted: false, items: [{ type: 2, name: 'Dev', notes: 'Keys', fields: [{ name: 'GEMINI_API_KEY', value: google, type: 1 }],
    secureNote: { type: 0 } }] })));
  assert.deepStrictEqual(keysIn(json.items[0]).map(k => [k.service, k.key, k.maybe]), [['gemini', google, false]]);
});

test('an export read back gives the same items', async () => {
  const { toBitwardenJson, toBitwardenCsv, toBrowserCsv, exportName, matchItems } = await formats();
  const key = 'sk-or-v1-' + 'f'.repeat(64);
  const items = [
    { kind: 'login', name: 'Example', url: 'https://example.com/login', user: 'alice', pass: ' fake, "quoted"\tPassw0rd ', note: 'Line one\nLine two', totp: 'JBSWY3DPEHPK3PXP' },
    { kind: 'login', name: 'Router', url: 'https://router.example.net/', user: 'admin', pass: 'fake-router' },
    NOTE,
    { kind: 'secret', name: 'EXAMPLE_TOKEN', pass: 'fake-token-1', env: 'work' },
    { kind: 'secret', name: 'EVERY_TOKEN', pass: 'fake-token-2', env: '*' },
    { kind: 'secret', name: 'NEW_TOKEN', pass: 'fake-token-3' },
    { kind: 'note', note: 'A note without a name' },
    { kind: 'login', user: 'bob', pass: 'fake-bob' },
  ];
  // The keys Sleutel uses: of an AI service (marked, so that the import offers it as that service's key again), of the
  // local model and of a connector, each a login named as Passwords & keys names it.
  const keys = [{ service: 'openrouter', name: 'OpenRouter', key, url: 'https://openrouter.ai/keys' },
    { service: 'local', title: 'Local model key', key: 'fake-local-key', url: 'http://localhost:11434/v1' },
    { service: 'connector', title: 'Example connector token', key: 'fake-connector-token', url: 'https://mcp.example.com/' }];
  // Read back, an item without a name has the one the export gave it, for the managers that need one.
  const named = items.map(x => x.name ? x : { ...x, name: x.kind === 'note' ? 'Untitled note' : 'Untitled' });
  const withKey = [...named, { kind: 'login', name: 'OpenRouter API key', url: 'https://openrouter.ai/keys', pass: key, key: 'openrouter' },
    { kind: 'login', name: 'Local model key', url: 'http://localhost:11434/v1', pass: 'fake-local-key', key: 'local' },
    { kind: 'login', name: 'Example connector token', url: 'https://mcp.example.com/', pass: 'fake-connector-token', key: 'connector' }];

  const json = toBitwardenJson(items, keys), doc = JSON.parse(json);
  assert.deepStrictEqual([doc.encrypted, doc.folders, doc.items.length], [false, [], 11]);
  assert.deepStrictEqual(Object.keys(doc.items[0]), ['type', 'name', 'notes', 'favorite', 'reprompt', 'folderId', 'organizationId', 'collectionIds', 'fields', 'login'],
    'the keys of an item, as Bitwarden reads them');
  assert.deepStrictEqual(doc.items[2].secureNote, { type: 0 });
  assert.deepStrictEqual(doc.items[3].fields.map(f => `${f.name}: ${f.value}`), ['sleutel:kind: secret', 'sleutel:env: work'], 'what a secret was is kept');
  const csv = toBitwardenCsv(items, keys);
  assert.ok(csv.startsWith('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\r\n'), 'Bitwarden’s header');
  assert.ok(!csv.endsWith('\r\n'), 'no line break after the last row, as Bitwarden writes it');
  // Next to the items it was made of, everything it read back is the same item (Already here in the import), those
  // without a name too; the keys are not kept as items.
  const kept = items.map((x, i) => ({ id: 'id' + i, ...x }));
  for (const file of [json, csv]) {
    const back = await read(text(file));
    assert.deepStrictEqual([back.source, back.items, back.skipped], ['bitwarden', withKey, []], file.slice(0, 20));
    assert.deepStrictEqual(matchItems(back.items, kept).map(r => [r.state, r.was && r.was.id]),
      [...kept.map(x => ['here', x.id]), ['new', null], ['new', null], ['new', null]], file.slice(0, 20));
  }

  // A sandbox secret whose name or value a sandbox cannot take (Letters, digits and _, not starting with a digit; at
  // most 8000 characters) stays a login, which is said.
  const mark = [{ name: 'sleutel:kind', value: 'secret', type: 0 }, { name: 'sleutel:env', value: '*', type: 0 }];
  const odd = await read(text(JSON.stringify({ encrypted: false, items: [{ type: 1, name: 'my token=1 2', fields: mark, login: { password: 'fake-token' } },
    { type: 1, name: 'LONG_TOKEN', fields: mark, login: { password: 'v'.repeat(8001) } }, { type: 1, name: '1ST_TOKEN', fields: mark, login: { password: 'fake-1' } },
    { type: 1, name: 'GOOD_TOKEN', fields: mark, login: { password: 'v'.repeat(8000) } }] })));
  assert.deepStrictEqual(odd.items.map(x => `${x.kind}: ${x.name}`), ['login: my token=1 2', 'login: LONG_TOKEN', 'login: 1ST_TOKEN', 'secret: GOOD_TOKEN']);
  assert.deepStrictEqual(odd.said, { notSecret: 3 });

  // A browser takes only logins with a website, and its one-time code as an address.
  const browser = toBrowserCsv(items);
  assert.deepStrictEqual([browser.files.length, browser.left, browser.cut], [1, 6, 0], 'a note and the secrets are no logins, nor a login without a website');
  assert.ok(browser.files[0].startsWith('Title,URL,Username,Password,Notes,OTPAuth\n'));
  const back = await read(text(browser.files[0]));
  assert.deepStrictEqual([back.format, back.items], ['apple-csv', [
    { ...items[0], totp: 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA1&digits=6&period=30' }, items[1]]]);
  // What a browser would refuse: a note longer than 1000 bytes is cut, a longer password is left out, and more than
  // 3000 rows go into more files.
  const many = Array.from({ length: 3001 }, (v, i) => ({ kind: 'login', name: `Site ${i}`, url: `https://s${i}.example.com/`, user: 'alice', pass: 'fake-' + i }));
  const big = toBrowserCsv([...many, { kind: 'login', url: 'https://long.example.com/', pass: 'fake-pass', note: 'é'.repeat(600) },
    { kind: 'login', url: 'https://longer.example.com/', pass: 'x'.repeat(1001) }]);
  assert.deepStrictEqual([big.files.length, big.left, big.cut], [2, 1, 1]);
  assert.deepStrictEqual(big.files.map(f => f.trimEnd().split('\n').length - 1), [3000, 2]);
  assert.strictEqual((await read(text(big.files[1]))).items[1].note, 'é'.repeat(500), 'cut at 1000 bytes, never inside a character');
  // A character of three bytes is not cut in two either, and a long note is cut at once: the browser's file of a vault
  // with a note of 200,000 characters is made in a moment (a cut that took a character at a time took seconds).
  const euro = toBrowserCsv([{ kind: 'login', url: 'https://euro.example.com/', pass: 'fake-pass', note: '€'.repeat(400) }]);
  assert.deepStrictEqual([euro.cut, (await read(text(euro.files[0]))).items[0].note], [1, '€'.repeat(333)]);
  const started = Date.now();
  const long = toBrowserCsv([{ kind: 'login', url: 'https://long.example.com/', pass: 'fake-pass', note: 'n'.repeat(200000) }]);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  assert.strictEqual(long.cut, 1);
  // Whether an item goes into a browser's file, as the export decides it, without making the file.
  const { forBrowser } = await formats();
  assert.deepStrictEqual([...items, ...many.slice(0, 1)].map(forBrowser), [true, true, false, false, false, false, false, false, true]);

  assert.strictEqual(exportName('bitwarden-json', new Date(2026, 11, 9, 23, 30)), 'sleutel-passwords-2026-12-09.json');
  assert.strictEqual(exportName('browser-csv', new Date(2026, 0, 5)), 'sleutel-passwords-2026-01-05.csv');
  assert.strictEqual(exportName('bitwarden-csv', new Date(2026, 0, 5), 2), 'sleutel-passwords-2026-01-05-2.csv');
});

test('the items of a file are matched with the kept ones, each kept one once', async () => {
  const { matchItems } = await formats();
  const kept = [
    { id: 'a', kind: 'login', name: 'Example', url: 'https://example.com', user: 'alice', pass: 'fake-current', totp: 'JBSWY3DPEHPK3PXP' },
    { id: 'n', kind: 'note', note: 'Recovery codes' },
    { id: 'm', kind: 'note', name: 'Shopping', note: 'Milk' },
    { id: 'r', kind: 'login', name: 'Router', user: 'admin', pass: 'fake-router' },
  ];
  const states = rows => rows.map(r => [r.state, r.was ? r.was.id : null, r.changes.join()]);
  const login = (name, url, pass, more) => ({ kind: 'login', name, url, user: 'alice', pass, ...more });
  // Two entries of a file for one website and user name: the one that holds what Sleutel keeps is Already here, and
  // the other one is the same login twice in the file, also when it comes first. It never takes the place of the kept
  // login.
  assert.deepStrictEqual(states(matchItems([login('Example admin', 'https://example.com/admin', 'fake-admin'), login('Example', 'https://example.com/', 'fake-current')], kept)),
    [['twice', null, ''], ['here', 'a', '']]);
  // Without one that holds the same, the first is Changed (only in what the file has a value for: a one-time code
  // written as an address is the same code) and the next one is there twice.
  assert.deepStrictEqual(states(matchItems([login('Example', 'https://example.com', 'fake-new', { totp: 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example' }),
    login('Example old', 'https://example.com/old', 'fake-old')], kept)), [['changed', 'a', 'pass'], ['twice', null, '']]);
  // A login Sleutel does not keep, twice in the file: the first is new, the second is there twice.
  assert.deepStrictEqual(states(matchItems([login('Forum', 'https://forum.example.org', 'fake-1'), login('Forum', 'https://forum.example.org/login', 'fake-2')], kept)),
    [['new', null, ''], ['twice', null, '']]);
  // The same entry twice is Already here twice.
  assert.deepStrictEqual(states(matchItems([login('Example', 'https://example.com', 'fake-current'), login('Example', 'https://example.com', 'fake-current')], kept)),
    [['here', 'a', ''], ['here', 'a', '']]);
  // A note without a name is the same as a kept one only when it holds the same text: another text is a new note, never
  // one that replaces the text of a note without a name. The names the export gives an item without one (Untitled note,
  // Untitled) stand for no name.
  assert.deepStrictEqual(states(matchItems([{ kind: 'note', name: 'Untitled note', note: 'Recovery codes' }, { kind: 'note', note: 'Other text' },
    { kind: 'note', name: 'Shopping', note: 'Bread' }, { kind: 'login', name: 'Untitled', user: 'bob', pass: 'fake-bob' }], kept)),
    [['here', 'n', ''], ['new', null, ''], ['changed', 'm', 'note'], ['new', null, '']]);
  // A login without a website is the same one by its name and user name.
  assert.deepStrictEqual(states(matchItems([{ kind: 'login', name: 'router', user: 'Admin', pass: 'fake-router-2' }], kept)), [['changed', 'r', 'pass']]);
});

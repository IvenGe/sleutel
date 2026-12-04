'use strict';
// Fixed facts about a sandbox that several parts must agree on: what it is called, who works in it and where its
// folders are. No settings of the server, nothing that is remembered, nothing that talks to Docker.
const { hash } = require('./util');

const USER = '1000:1000';                        // every command runs as this user, never as root
const MAX_OUT = 512 * 1024;                      // what is kept of the output of one program, per stream
const BASE_ENV = ['HOME=/home/sandbox', 'LANG=C.UTF-8', 'PYTHONUNBUFFERED=1', 'PIP_USER=1', 'MPLBACKEND=Agg'];
// Where the programs the runner starts in a sandbox are looked up: only the folders of the system, which the user
// cannot write to. The image puts the user's own folders (~/.local/bin) first on its PATH, so a program of the user
// called sh or du would otherwise run in place of the runner's, and could lie to it about the size of the workspace.
const SYSTEM_PATH = 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

// How long a command may run, in seconds: what its request asks, 60 when it asks nothing, at most ten minutes.
const commandSec = b => Math.max(1, Math.min(+b.timeout || 60, 600));

// The name says whose sandbox it is and for which environment and chat, without giving any of that away.
const BOX = /^sbx-[a-f0-9]{20}$/;
const boxName = (owner, spec, session) => 'sbx-' + hash(`${owner}:${spec.id}:${spec.scope === 'shared' ? '@shared' : session}`).slice(0, 20);
const nameOf = c => c.Names[0].slice(1);        // of a container, as Docker lists it
// A workspace on disk is two Docker volumes, named after the sandbox.
const VOLS = ['ws', 'home'], volBox = v => v.Name.replace(/-(ws|home)$/, '');

// Where the runner keeps its own files in a sandbox: TMP is emptied at every start of the container, KEEP is part
// of the home folder and so stays with a workspace on disk.
const TMP = '/tmp/.sleutel', KEEP = '/home/sandbox/.sleutel';
// With a workspace on disk, temporary files go to the disk as well: /tmp is a small RAM disk. They get a volume of
// their own at /var/tmp, which lives as long as the sandbox's container and counts towards the disk limit. It is a
// real folder with a short name on purpose: a long TMPDIR breaks programs that make unix sockets in it, and one
// that is a link breaks programs that compare paths.
const DISK_TMP = '/var/tmp';
// Images with the extra software of environments are tags of this one name.
const BUILT = 'sleutel-sandbox-built';

module.exports = { USER, MAX_OUT, BASE_ENV, SYSTEM_PATH, commandSec, BOX, boxName, nameOf, VOLS, volBox, TMP, KEEP, DISK_TMP, BUILT };

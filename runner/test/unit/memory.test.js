'use strict';
// How much memory sandboxes may have (lib/memory.js): one sandbox and all of them together, from the settings of
// the server or else from the memory the server has.
const test = require('node:test');
const assert = require('node:assert/strict');
const createMemory = require('../../lib/memory');
const { fakeDocker, dockerError } = require('./fakes');

// A server with so many MB of memory. MEM: what a sandbox gets by default.
function setup({ hostMb = 16000, MEM = 1024, MAX_MEM = null, TOTAL_MEM = null } = {}) {
  const docker = fakeDocker(); docker.memTotal = hostMb * 1048576;
  return { docker, memLimits: createMemory({ docker, MEM, MAX_MEM, TOTAL_MEM }) };
}
const limits = how => setup(how).memLimits();

test('without settings: one sandbox gets at most half the memory of the server and never more than 4 GB, all together six tenths', async () => {
  assert.deepEqual(await limits({ hostMb: 16000 }), { one: 4096, total: 9600 });
  assert.deepEqual(await limits({ hostMb: 6000 }), { one: 3000, total: 3600 });
  assert.deepEqual(await limits({ hostMb: 3999.9 }), { one: 1999, total: 2399 });
});

test('a sandbox can always get what it gets by default, however small the server is', async () => {
  assert.deepEqual(await limits({ hostMb: 2000 }), { one: 1024, total: 1200 });
  assert.deepEqual(await limits({ hostMb: 300 }), { one: 1024, total: 1024 });
  assert.deepEqual(await limits({ hostMb: 16000, MEM: 6000 }), { one: 6000, total: 9600 });
});

test('the settings of the server go before its memory', async () => {
  assert.deepEqual(await limits({ MAX_MEM: 8192 }), { one: 8192, total: 9600 });
  assert.deepEqual(await limits({ TOTAL_MEM: 3000 }), { one: 4096, total: 4096 }, 'all together is never less than one sandbox');
  assert.deepEqual(await limits({ MAX_MEM: 2048, TOTAL_MEM: 5000 }), { one: 2048, total: 5000 });
  assert.deepEqual(await limits({ MAX_MEM: 0, TOTAL_MEM: 0 }), { one: 1024, total: 1024 }, 'a zero is a setting too');
  assert.deepEqual(await limits({ MAX_MEM: 512 }), { one: 1024, total: 9600 });
});

test('Docker is asked for the memory of the server once', async () => {
  const r = setup();
  await r.memLimits(); await r.memLimits(); r.docker.memTotal = 1; await r.memLimits();
  assert.deepEqual(r.docker.asked(), ['GET /info']);
  assert.deepEqual(await r.memLimits(), { one: 4096, total: 9600 });
});

// A first question that failed used to be remembered as "unknown" for as long as the runner ran: one sandbox could
// then get 4 GB and there was no limit for all together.
test('when Docker cannot say how much memory the server has, no sandbox is started, and it is asked again next time', async () => {
  const r = setup(), text = 'The server cannot tell how much memory it has right now, so no sandbox can be started. Try again in a minute.';
  r.docker.answer('GET', '/info', dockerError(500, 'Docker is starting'), 1);
  await assert.rejects(r.memLimits(), { status: 500, message: 'docker: 500 Docker is starting' }, 'what Docker said, as with any request to it');
  assert.deepEqual(await r.memLimits(), { one: 4096, total: 9600 }, 'asked again, and now it knows');
  assert.deepEqual(r.docker.asked(), ['GET /info', 'GET /info']);
  const silent = setup(); silent.docker.answer('GET', '/info', {}, 1);
  await assert.rejects(silent.memLimits(), e => e.code === 503 && e.message === text, 'no memory at all is no answer either');
  assert.deepEqual(await silent.memLimits(), { one: 4096, total: 9600 });
  const set = setup({ MAX_MEM: 2048, TOTAL_MEM: 4096 }); set.docker.answer('GET', '/info', dockerError(500));
  assert.deepEqual(await set.memLimits(), { one: 2048, total: 4096 });
  assert.deepEqual(set.docker.asked(), [], 'with both settings Docker is not asked');
});

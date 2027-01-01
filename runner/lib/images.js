'use strict';
// The sandbox images this server offers: the configured base image, plus every local image that carries the label
// sleutel.sandbox.image=<key>. Asked from Docker and remembered for half a minute.
// What tells one image from another here is what is in it (its layers and its configuration), not its ID: Docker's
// containerd image store gives an image that was built again without any change a new ID.
// Images with the extra software of environments are not in this list (see software.js).
const { hash } = require('./util');

// docker: one request to Docker. IMAGE: the name of the base image. clock(): the time now, in milliseconds.
// Returns images(): a Map of key -> { key, ref, id, print, title, about, hint, missing }.
module.exports = function createImages({ docker, IMAGE, clock }) {
  const imagePrint = info => info && info.RootFS && Array.isArray(info.RootFS.Layers)
    ? hash(JSON.stringify([info.RootFS.Layers, info.Config || null, info.Architecture || '', info.Os || ''])).slice(0, 32) : (info && info.Id) || '';
  let imageCache = { at: 0, map: null };
  // A Docker that did not answer in time (docker.js: status 504) is not an image that is missing: the time-out goes on, and nothing is kept.
  const late = e => { if (e && e.status === 504) throw e; };
  return async function images() {
    if (imageCache.map && clock() - imageCache.at < 30000) return imageCache.map;
    const map = new Map(), text = (L, k) => String((L || {})[k] || '').slice(0, 2000);
    const base = await docker('GET', `/images/${IMAGE.split('/').map(encodeURIComponent).join('/')}/json`).catch(e => { late(e); return null; });
    const bl = base && base.Config && base.Config.Labels;
    map.set('base', { key: 'base', ref: IMAGE, id: base ? base.Id : '', print: imagePrint(base), title: text(bl, 'sleutel.sandbox.title') || 'Base', about: text(bl, 'sleutel.sandbox.about'), hint: text(bl, 'sleutel.sandbox.hint'), missing: !base });
    const f = encodeURIComponent(JSON.stringify({ label: ['sleutel.sandbox.image'] }));
    const all = await docker('GET', `/images/json?filters=${f}`).catch(e => { late(e); return []; });
    for (const im of all.sort((x, y) => x.Created - y.Created)) {            // of two images with one key, the newest wins
      const key = text(im.Labels, 'sleutel.sandbox.image'), ref = (im.RepoTags || []).find(t => t && !t.startsWith('<none>'));
      if (!/^[a-z0-9][a-z0-9_-]{0,30}$/.test(key) || key === 'base' || !ref) continue;
      const info = await docker('GET', `/images/${im.Id}/json`).catch(e => { late(e); return null; });
      map.set(key, { key, ref, id: im.Id, print: imagePrint(info) || im.Id, title: text(im.Labels, 'sleutel.sandbox.title') || key, about: text(im.Labels, 'sleutel.sandbox.about'), hint: text(im.Labels, 'sleutel.sandbox.hint') });
    }
    imageCache = { at: clock(), map };
    return map;
  };
};

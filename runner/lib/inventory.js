'use strict';
// Which sandboxes and workspaces on disk there are, and whose they are. Docker keeps that list (by the labels the
// runner gives its containers and volumes); this part only reads it and changes nothing.
const { gone } = require('./docker');
const { BOX } = require('./sandbox');
const { fail } = require('./util');

// docker: one request to Docker (see docker.js). Returns { list, volumes, owned }.
module.exports = function createInventory({ docker }) {
  const labelFilter = owner => encodeURIComponent(JSON.stringify({ label: ['sleutel.sandbox=1', ...(owner ? [`sleutel.owner=${owner}`] : [])] }));
  // The containers and the volumes of one user, or of everybody when no owner is given.
  const list = owner => docker('GET', `/containers/json?all=1&filters=${labelFilter(owner)}`);
  const volumes = async owner => (await docker('GET', `/volumes?filters=${labelFilter(owner)}`)).Volumes || [];
  // The container of a sandbox of this user (running or not), or a 404. A workspace that is stored without a
  // container has nothing to ask: its files and its log are reached through a sandbox that uses it.
  async function owned(owner, box) {
    if (!BOX.test(box || '')) throw fail(400, 'box');
    const info = await docker('GET', `/containers/${box}/json`).catch(gone);
    if (info && info.Config.Labels['sleutel.owner'] === owner) return info;
    throw fail(404, 'not found');
  }
  return { list, volumes, owned };
};

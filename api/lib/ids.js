'use strict';
// What the id of a chat, a file, a task or a session may look like. Ids come from the browser and end up in file
// names, so anything else is turned away: no dots, no slashes, not too short and not too long.

module.exports = { ID: /^[A-Za-z0-9_-]{4,64}$/ };

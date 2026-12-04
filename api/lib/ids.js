'use strict';
// What the id of a chat, a file, a task or a session may look like. Ids come from the browser and end up in file
// names, so anything else is turned away: no dots, no slashes, not too short and not too long.

const ID = /^[A-Za-z0-9_-]{4,64}$/;
// Is this value an id? Only a text can be one. The pattern alone would let a number or a list through, because it
// reads whatever it gets as text: 12345 would be stored as a number, and no later request could name it.
const isId = v => typeof v === 'string' && ID.test(v);

module.exports = { ID, isId };

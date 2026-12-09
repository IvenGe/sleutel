// Notifications (Settings › Notifications): messages from Sleutel while it is open in another tab or window, set per
// device. What the page shows comes later; until then it has only its intro.
export const notifySettings = { box: 'setNotify' };
// Told by main.js when a reply has ended (with the id of its chat) and when the data changed (a scheduled task may
// have brought its results); notifyWaiting is for a reply that waits for an answer of the person. wireNotify sets up
// what the notifications need when the page starts. They do nothing until the notifications come.
export function notifyReplyDone(_chatId) {}
export function notifyTaskResults() {}
export function notifyWaiting(_chatId) {}
export function wireNotify() {}

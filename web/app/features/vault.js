// Passwords & keys (Settings): the keys Sleutel uses, and the passwords it keeps encrypted with your passphrase. What
// the page shows comes later; until then its sections are left out. holds names the rows the boxes will draw, so that
// a way to one of them finds this page.
export const vaultSettings = { box: 'setVault', holds: [/^vault-key-/, 'vaultSearch'] };
export const passwordsSettings = { box: 'setPasswords', holds: [/^vault-item-/] };

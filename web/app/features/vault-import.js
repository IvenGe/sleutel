// Moving passwords from and to other password managers (Settings › Passwords & keys): Import… and Export…, which read
// and write their files (features/vault-formats.js). What the section shows, and the two dialogs, come later; until
// then the section is left out and the dialogs do not open.
import './vault-formats.js';

export const vaultMoveSettings = { box: 'setVaultMove', holds: ['vaultImport', 'vaultExport'] };
export function openImport() {}
export function openExport() {}

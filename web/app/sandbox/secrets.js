// Sandbox secrets (Settings › Passwords & keys): keys and passwords that commands in a sandbox may read, kept encrypted
// with your passphrase. What the section shows comes later; until then it is left out. holds names the rows it will
// draw, so that a way to one of them finds the page.
export const secretsSettings = { box: 'setSecrets', holds: [/^secret-/] };

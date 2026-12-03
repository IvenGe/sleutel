// Connectors: remote MCP servers that give the model tools.
import { I } from '../core/icons.js';
import { uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { hostOf } from '../ui/steps.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';

function editConnector(c) {
  openEditor({ title: c ? 'Edit connector' : 'Add a connector', saveLabel: c ? 'Save connector' : 'Add connector', values: c || {},
    fields: [{ id: 'name', label: 'Name', placeholder: 'For example: github' },
      { id: 'url', label: 'Address of the MCP server', type: 'url', placeholder: 'https://mcp.example.com/mcp', help: 'Anthropic or OpenAI connects to this address from their own servers, so it has to be a public https address. A server on your own computer will not work.' },
      { id: 'token', label: 'Access token, if the server needs one', type: 'password', placeholder: 'Optional' }],
    onDelete: c ? () => { S.connectors = S.connectors.filter(x => x !== c); saveSettings(); renderModes(); toast('Connector deleted'); } : null,
    onSave: v => {
      v.name = v.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!v.name) return 'Give the connector a short name.'; if (!/^https:\/\/\S+$/i.test(v.url)) return 'Fill in an address that starts with https://';
      if (S.connectors.some(x => x !== c && x.name === v.name)) return 'Another connector already has this name.';
      if (c) Object.assign(c, v); else S.connectors.push({ id: uid(), on: true, ...v }); saveSettings(); renderModes(); toast('Connector saved'); } });
}
export function openConnectorsMenu() {
  subMenu([
    ...S.connectors.map(k => ({ label: k.name, sub: hostOf(k.url), icon: I.plug, checked: !!k.on, run: () => { k.on = !k.on; saveSettings(); renderModes(); openConnectorsMenu(); } })),
    { heading: 'Manage' },
    { label: 'Add a connector', icon: I.plus, run: () => editConnector(null) },
    ...(S.connectors.length ? [{ label: 'Edit a connector', icon: I.pen, right: ' ', run: () => subMenu(S.connectors.map(k => ({ label: k.name, icon: I.pen, run: () => editConnector(k) }))) }] : []),
  ], { note: 'Connectors are remote MCP servers that give the model tools, such as your own data or services. They work with Claude and OpenAI models.' });
}

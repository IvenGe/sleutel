# MASK-AFTER part 3: lines that wait for the SYNC page merge (main.js, send.js are SYNC's)

A (main.js; mask.js):
- A1 mask.js before `export function maskCount(chat) {`:
  // The line of a chat's menu (main.js setChatMenu) that opens the panel of what the chat hides.
  export const maskPanelEntry = c => ({ label: 'Hidden values', icon: I.shield, dialog: true, run: () => openMaskPanel(c) });
- A2 main.js: import { maskEntry, maskPanelEntry, maskPill, maskSettings } from './features/mask.js';
- A3 setChatMenu([pinEntry, renameEntry, labelsEntry, archiveEntry, shareEntries, downloadEntries, maskPanelEntry, c => deleteEntry(c, linksNote(c.id))]);
- A4 setBranchFields({ keep: ['projectId', 'private', 'labels', 'maskMap', 'maskWords', 'maskKeep', 'namesSeen'], drop: ['compare'] });
  comment: A branch of a chat keeps its project, privacy, labels, the values the privacy mask hid and those it sends as they are, and the names the local model found (with what it read of what goes along with the messages); the copied messages lose the answers of Compare models.
- A5 mask-panel.test.js: remove `{ todo: 'needs the main.js lines of linesForMerge' }, ` from 'the panel opens from the menu of a chat' and 'a branch of a chat sends as it is what its chat sends as it is'.
B (SYNC fieldKind): maskKeep is a set (mergeSet), like maskWords.
D (send.js):
- D1 import { heldStep, MASK_HINT, maskCount, maskFiles, maskLabel, maskMessages, maskOn, maskText, noteSent, readAll, readForNames, unmaskText } from '../features/mask.js';
- D2 startWire: mask: part => { if (maskOn(chat, prov)) noteSent(chat, sys); return maskMessages(chat, prov, part); },  (2-line comment: what the model received is noted for the panel)
- D3 remove todo from 'the instructions of a reply are shown once the send.js line is merged'.
E (SYNC T0): mask-forget.test.js:61 and mask-panel.test.js:52 server() helpers need the same change SYNC makes in mask-plan-agents/mask-leaks; window.__sl.sync.push()/pull() follow testhook renames.
P (on main since 8711368, keep): send.js hadFiles PDF rule, st.label = maskLabel(now, note); sys with maskText(chat, sandboxHint(chat, prov)); plan.js maskLabel line; python.js runFiles raw names.
C done on main (5110dbf).

// The name of the chosen model and of the effort, on the button below the message box.
import { $ } from '../core/dom.js';
import { EFFORTS } from '../core/providers.js';
import { S } from '../core/settings.js';
import { modelName } from '../chat/models.js';

export function paintModel() {
  $('modelName').textContent = S.model ? modelName(S.provider, S.model) : 'No model found';
  $('effortName').textContent = (EFFORTS.find(e => e.id === S.effort) || EFFORTS[1]).label;
}

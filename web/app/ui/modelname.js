// The name of the chosen model and of the effort, on the button below the message box.
import { $ } from '../core/dom.js';
import { EFFORTS, PROVIDERS } from '../core/providers.js';
import { S } from '../core/settings.js';
import { modelName } from '../chat/models.js';

export function paintModel() {
  const name = S.model ? modelName(S.provider, S.model) : 'No model found', effort = (EFFORTS.find(e => e.id === S.effort) || EFFORTS[1]).label;
  $('modelName').textContent = name;
  $('effortName').textContent = effort;
  // The button shows the model and the effort; read out, it also says which service runs the model and what it does.
  const service = S.model && PROVIDERS[S.provider] ? ` (${PROVIDERS[S.provider].name})` : '';
  $('modelBtn').setAttribute('aria-label', `Model: ${name}${service}, effort ${effort}. Change model`);
}

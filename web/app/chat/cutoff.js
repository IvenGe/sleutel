// A reply that did not get to its end, and Continue, which asks the model to go on with it. Continue asks in a question
// of its own (chat/send.js continueReply): the reply so far goes as the model's turn, these words after it as the
// person's, and the model writes on in a reply of its own; nothing is put in the model's mouth. Nothing here touches the
// page, so Node can load and test it.
import { answerOf } from '../core/message.js';

export const CONTINUE_TEXT = 'Continue your reply from exactly where it stopped. Do not repeat what you already wrote.';

// Why a reply stopped before its end, or null when it ended (a refusal ended too: there is nothing to go on with):
//   'stopped'  the person stopped it
//   'closed'   the page was closed or loaded again while it was written (chat/send.js keeps what there was of it)
//   'length'   it reached the length limit
//   'pause'    the service paused it again after Sleutel had asked it to go on as often as it does (chat/stream.js
//              PATIENCE.pauses)
//   'error'    it ended with an error, after what it wrote
export function cutOffOf(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.stopped) return 'stopped';
  if (m.unfinished && !m.pending) return 'closed';
  if (m.stopReason === 'max_tokens') return 'length';
  if (m.stopReason === 'pause_turn') return 'pause';
  if (m.error) return 'error';
  return null;
}
// Whether Continue stands under message i of the chat: the last message, a reply that is written (not still under way),
// cut off, with words to go on from, and not the reply to a step of a work plan, which goes on with the plan's own
// Continue (features/plan.js).
export function canContinue(chat, i) {
  const list = chat && Array.isArray(chat.messages) ? chat.messages : [], m = list[i];
  if (!m || i !== list.length - 1 || m.role !== 'assistant' || m.pending || !cutOffOf(m) || !answerOf(m).trim()) return false;
  const q = list.slice(0, i).reverse().find(x => x && x.role === 'user');
  return !(q && q.planStep);
}

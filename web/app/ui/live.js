// The reply that is being written, painted while it comes in. The send loop (chat/send.js) only tells this view what
// happened to a reply; how and when it shows on the screen is decided here.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { answerOf } from '../core/chats.js';
import { renderProse } from './markdown.js';
import { stepsEl } from './steps.js';
import { renderList } from './sidebar.js';
import { nearBottom, paintTop, toBottom } from './thread.js';
import { renderAll } from './navigation.js';

const frames = new WeakMap();   // a reply -> the animation frame in which it is painted next

// The last message of the open chat shows the reply so far: its steps, its text and the caret at the end of it.
function paint(turn) {
  frames.delete(turn);
  const { chat, msg } = turn;
  if (app.currentId !== chat.id) return;
  const node = $('thread').lastElementChild; if (!node || !node._prose) return;
  const stick = nearBottom();
  const fresh = stepsEl(msg, true); node._steps.replaceWith(fresh); node._steps = fresh;
  const shown = answerOf(msg);
  if (shown) {
    renderProse(node._prose, turn.reveal(shown), false);
    const lastBlock = node._prose.lastElementChild;
    if (lastBlock && !lastBlock.classList.contains('code')) (lastBlock.tagName === 'UL' || lastBlock.tagName === 'OL' ? lastBlock.lastElementChild || lastBlock : lastBlock).insertAdjacentHTML('beforeend', ' <span class="caret"></span>');
  }
  if (stick) toBottom();
}

export const liveView = {
  start() { renderAll(); toBottom(); },
  // Many changes come in between two frames of the screen: the reply is painted once per frame.
  changed(turn) { if (!frames.has(turn)) frames.set(turn, requestAnimationFrame(() => paint(turn))); },
  done(turn) {
    if (frames.has(turn)) { cancelAnimationFrame(frames.get(turn)); frames.delete(turn); }
    const stick = nearBottom();
    if (app.chats.includes(turn.chat)) { renderAll(); if (stick) toBottom(); }
  },
  versioned() { renderAll(); },
};

// A chat got its name (chat/title.js): the list of chats and the top bar show it.
export function paintName() { renderList(); paintTop(); }

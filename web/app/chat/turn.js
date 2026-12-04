// One reply as a run of steps: what a turn is, and the order in which its steps are taken. Nothing here touches the
// screen, the settings or what is stored, so Node can run a turn with steps of its own (test/unit/turn.test.js).
//
// A turn is one reply. chat/send.js makes it; the steps that main.js lists read it and fill it in.
//   chat             the conversation; msg, the reply being written, is its last message
//   options          how the reply was asked for: { forceFrontier, planNote, noCouncil, noCompare, noTools }, each optional
//   history          the messages the reply answers (a copy of the list, made before msg joined it)
//   latest           the plain words of the last of them
//   signal           aborts when the person stops the reply
//   provider, model  who answers; the router may change them, and then sets routed (true), level (1 to 3) and routeWeb
//   sendChat         the conversation as it is sent: chat, or a shortened or masked copy of it
//   lean             the conversation was shortened to save tokens, and the answer is to be short too
//   web, connectors  whether the service may search the web, and the tool servers it may call itself
//   planNote         the step of a work plan this reply carries out ('' for none)
//   notes            what a step prepared for the system text, by the name of the feature: { council }
//   system           the system text, once the system steps have written it
//   tools            the tools the page runs that this reply offers the model (chat/tools.js)
//   step(st) -> st   shows a new step of the reply; queue() says the reply changed and is painted again soon
//   hide(text, provider), hideRequest(part), reveal(text)   the privacy of the chat: hide what leaves this device
//                    (for the provider of the reply unless another is named), reveal what comes back
//
// The steps, in the order they are taken:
//   prepare    step(turn): reads links, routes, shortens, masks, holds a council; may return a promise
//   system     step(turn, text) -> text: each adds to the system text so far; may return a promise of the text
//   send       talks to the model until the reply is written
//   failed     (turn, error): the reply was stopped or failed
//   finish     step(turn): always, after the reply was written, stopped or failed
//   after      step(turn): once the reply is kept; whatever they start goes on without being waited for

export const waits = v => !!v && typeof v.then === 'function';

// A step that has nothing to wait for is not waited for: what a step starts (the comparing models) and what the
// next steps do (masking the system text, the start of the request) keep the order in which they were written.
export async function runTurn(turn, { prepare, system, send, failed, finish, after }) {
  try {
    for (const step of prepare) { const r = step(turn); if (waits(r)) await r; }
    let text = '';
    for (const step of system) { const r = step(turn, text); text = waits(r) ? await r : r; }
    turn.system = text;
    await send(turn);
  } catch (e) { failed(turn, e); }
  finally { for (const step of finish) step(turn); }
  for (const step of after) step(turn);
}

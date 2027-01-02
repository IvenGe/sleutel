// Voice: dictation, reading aloud, and talking hands-free (what was said goes after a pause, the reply is read aloud, and
// Sleutel listens again).
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { on } from '../core/events.js';
import { app } from '../core/app.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { LSK, read } from '../core/storage.js';
import { answerOf, current } from '../core/chats.js';
import { toast, toastAction } from '../ui/toast.js';
import { apiError, explain, modelGone, withoutRetry } from '../chat/api.js';
import { submit } from '../chat/send.js';
import { actButton } from '../ui/message.js';
import { renderThread } from '../ui/thread.js';
import { autosize, enterSends, readingHere } from '../ui/composer.js';
import { refreshPart } from '../ui/settings-pages.js';
import { moreFold, selectEl, settingRow, settingSection, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';

if (!S.voice || typeof S.voice !== 'object') S.voice = { autoRead: false, lang: '', rate: 1, engine: 'auto' };
const LANGS = [['', 'Automatic'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['nl-BE', 'Dutch (Belgium)'], ['nl-NL', 'Dutch (Netherlands)'], ['fr-BE', 'French (Belgium)'], ['fr-FR', 'French (France)'], ['de-DE', 'German'], ['es-ES', 'Spanish']];
const guessLang = t => { const w = (t.toLowerCase().match(/\p{L}+/gu) || []).slice(0, 300), n = x => w.filter(v => x.includes(v)).length;
  const s = { nl: n(['de', 'het', 'een', 'en', 'van', 'ik', 'je', 'niet', 'dat', 'is', 'zijn', 'wat', 'voor', 'met', 'ook']), en: n(['the', 'and', 'of', 'to', 'is', 'you', 'that', 'it', 'for', 'with', 'not']), fr: n(['le', 'la', 'les', 'et', 'est', 'une', 'des', 'pas', 'que', 'pour']), de: n(['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'mit', 'für']) };
  const best = Object.entries(s).sort((a, b) => b[1] - a[1])[0]; return best[1] ? { nl: 'nl-BE', en: 'en-US', fr: 'fr-BE', de: 'de-DE' }[best[0]] : (navigator.language || 'nl-BE'); };
export let speaking = null;
// The voice is chosen per device, as each device has voices of its own: per value of Language ('' for Automatic), in
// this browser's storage (not in the settings, which every device shares). A choice that this device no longer has, or
// one in another language than the reply, gives way to the best voice there is.
const VOICES = () => LSK('voice.v1');
const chosen = () => { const c = read(VOICES(), {}); return c && typeof c === 'object' ? c : {}; };
// The browser's speech synthesis, when it has one that can read (a browser may have the name without it).
const synth = () => (window.speechSynthesis && typeof window.speechSynthesis.speak === 'function' ? window.speechSynthesis : null);
const allVoices = () => synth() ? synth().getVoices() : [];
const tagOf = v => v.lang.replace('_', '-');
const sameLang = (v, lang) => tagOf(v).toLowerCase().startsWith(lang.slice(0, 2).toLowerCase());
const ownVoice = () => { const uri = chosen()[S.voice.lang || '']; return uri ? allVoices().find(v => v.voiceURI === uri) || null : null; };
// The voice that reads lang: the one chosen, else the best one this device has. Some voices of a browser send the text to
// a service to be spoken (in Chrome the Google voices do): under the privacy mask only a voice on this device reads.
function pickVoice(lang) {
  const voices = allVoices().filter(v => sameLang(v, lang) && (!S.mask.on || v.localService)), own = ownVoice();
  return (own && voices.includes(own) && own) || voices.find(v => tagOf(v) === lang && /natural|neural|premium|enhanced|google|siri/i.test(v.name)) || voices.find(v => tagOf(v) === lang)
    || voices.find(v => /natural|neural|premium|enhanced|google/i.test(v.name)) || voices[0];
}
const MASKED = 'Under the privacy mask a reply is read aloud only by a voice on this device, and this browser has none for this language.';
const speechText = m => answerOf(m).replace(/```[\s\S]*?```/g, ' (code) ').replace(/`([^`]+)`/g, '$1').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#*_>|~]/g, ' ').replace(/\s+/g, ' ').trim();
// The reading that is going on: { m, chatId, phase: 'wait' (it waits for the voices to read m) or 'read', at, seen,
// idle, wait }. Every call of speak ends in exactly one endRead(r, how), which hands-free hears: 'done' (read to the end,
// or the watch below found it over), 'stopped' (Stop reading, a new reading, another chat, Stop in the voice bar),
// 'masked' (under the privacy mask no voice on this device can read it) or 'none' (nothing to read). Each reading is a
// record of its own, its token: the end of an earlier one (a late onend after cancel(), of the same reply read again too)
// ends nothing.
let reader = null;
function endRead(r, how) {
  if (!r || reader !== r) return;
  reader = null;
  if (r.wait) { clearTimeout(r.wait.late); const s = synth(); if (s) s.removeEventListener('voiceschanged', r.wait.go); r.wait = null; }
  if (speaking === r.m) { speaking = null; renderThread(); }
  paintBar(); heardRead(r.m, how); watchOff();
}
// What is read and what waits to be read stop at once.
function stopReading() {
  const r = reader; if (!r) return;
  r.stopping = true;
  const s = synth(); if (s) try { s.cancel(); } catch { /* a browser that cannot cancel stops at the end of the piece */ }
  endRead(r, 'stopped');
}
export function speak(m, auto, waited) {
  const s = synth();
  if (!s || typeof window.SpeechSynthesisUtterance !== 'function') { toast('This browser cannot read aloud.'); heardRead(m, 'none'); return; }
  const was = reader;
  if (was) stopReading(); else s.cancel();
  if (was && was.m === m && was.phase === 'read' && !auto) return;               // Stop reading, on the reply that is read
  const r = reader = { m, chatId: app.currentId, phase: 'wait', at: 0, seen: false, idle: 0, wait: null };
  const text = speechText(m); if (!text) { endRead(r, 'none'); return; }
  // Some voices of a browser send the text to a service to be spoken (in Chrome the Google voices do). Under the privacy
  // mask a reply is read aloud only by a voice on this device, and not at all when there is none.
  const lang = S.voice.lang || guessLang(text), voice = pickVoice(lang);
  // Chrome and Edge know their voices only once they have loaded them, which they start when the page first asks for
  // them: under the mask, where a voice on this device is needed, the first Read aloud waits for them (a moment at most).
  // The reading goes on as a reading of its own, so this one ends without a word: the next one ends for both.
  if (S.mask.on && !voice && !waited && !s.getVoices().length) {
    const go = () => { if (reader !== r) return; clearTimeout(r.wait.late); s.removeEventListener('voiceschanged', go); r.wait = null; reader = null; speak(m, auto, true); };
    r.wait = { go, late: setTimeout(go, 1500) };
    s.addEventListener('voiceschanged', go);
    holdListening(m); paintBar(); watchOn(); return;
  }
  // A reading that came by itself (hands-free, Read replies aloud automatically) says nothing while a delete waits for its
  // Undo: another toast would make the delete at once. One the person asked for says why.
  if (S.mask.on && !voice) { if (!(auto && undoShows())) toast(MASKED); endRead(r, 'masked'); return; }
  const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];                       // short pieces: long texts stop halfway in some browsers
  r.phase = 'read'; r.at = Date.now(); speaking = m; holdListening(m); renderThread(); paintBar(); watchOn();
  parts.forEach((p, k) => {
    const u = new SpeechSynthesisUtterance(p); u.lang = lang; if (voice) u.voice = voice; u.rate = S.voice.rate || 1;
    if (k === parts.length - 1) u.onend = u.onerror = () => { if (!r.stopping) endRead(r, 'done'); };
    s.speak(u);
  });
}
// A browser can leave out the onend of a reading (or of its last piece): once it was seen speaking, a second of silence
// with nothing waiting ends the reading; one never seen speaking ends 1.5 s after it began.
function watchReading(r) {
  const s = synth(); if (!s || r.phase !== 'read') return;
  const now = Date.now();
  if (s.speaking || s.pending) { if (s.speaking) r.seen = true; r.idle = 0; return; }
  if (r.seen) { if (!r.idle) r.idle = now; else if (now - r.idle >= 1000) endRead(r, 'done'); }
  else if (now - r.at >= 1500) endRead(r, 'done');
}
// A reading belongs to the chat it began in: another chat, a new chat, the chat deleted or Sleutel locked stops it.
const lockAsked = () => { const u = $('unlock'); return !!u && u.open; };
const readerGone = r => lockAsked() || app.currentId !== r.chatId || !app.chats.some(c => c.id === r.chatId);
// For the row under a reply (a list that main.js gives to ui/message.js): read the reply aloud, or stop reading it.
export const speakButton = ({ m, text }) => text && actButton({ icon: I.speaker, on: speaking === m, title: speaking === m ? 'Stop reading' : 'Read aloud',
  label: speaking === m ? 'Stop reading' : 'Read aloud', run: () => speak(m) });
let dictation = null;
// The microphone says whether it listens: in its colour, and to a screen reader as a button that is pressed.
const micOn = on => { const b = $('mic'); if (!b) return; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
export function toggleDictation() {
  if (hands) { endHands('user'); return; }               // a tap on the microphone while hands-free is on only ends it
  if (dictation) { dictation.stop(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, inp = $('input');
  const useOpenAI = S.voice.engine === 'openai' || (!SR && S.voice.engine !== 'browser');
  if (!useOpenAI && SR) {
    const r = new SR(), start = inp.value ? inp.value.replace(/\s*$/, ' ') : '';
    r.lang = S.voice.lang || navigator.language || 'nl-BE'; r.interimResults = true; r.continuous = true;
    // What dictation wrote in the box last. Once the box holds something else (the message was sent, or the person
    // typed in it), a late result writes nothing: dictation into that message is over, and stops.
    let done = '', wrote = inp.value;
    r.onresult = e => {
      if (inp.value !== wrote) { r.onresult = null; if (dictation === r) { dictation = null; micOn(false); } try { r.stop(); } catch {} return; }
      let live = ''; for (let k = e.resultIndex; k < e.results.length; k++) { const t = e.results[k][0].transcript; if (e.results[k].isFinal) done += t; else live += t; }
      inp.value = wrote = start + done + live; inp.dataset.dictated = 'browser'; autosize();
    };
    r.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast(speechWhy(e.error)); };
    r.onend = () => { if (dictation === r) { dictation = null; micOn(false); } inp.focus(); };
    try { r.start(); dictation = r; micOn(true); toast('Listening… tap the microphone again to stop'); } catch { toast('Speech recognition could not start.'); }
    return;
  }
  if (!ready('openai')) { toast('Speaking needs a browser with speech recognition (Chrome, Edge, Safari) or an OpenAI key.'); return; }
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    // A recorder that cannot be made (no MediaRecorder for this sound) or cannot start lets the microphone go at once:
    // the browser would show it recording until the tab closes, while the microphone here shows it does not listen.
    let rec;
    const bits = [];
    try {
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => bits.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach(t => t.stop()); dictation = null; micOn(false);
        held = { blob: new Blob(bits, { type: rec.mimeType || 'audio/webm' }), lang: S.voice.lang ? S.voice.lang.slice(0, 2) : '' };
        transcribe(held);
      };
      letGo();                                    // a new recording: the one kept for Try again goes
      rec.start();
    } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }
    dictation = rec; micOn(true); toast('Recording… tap the microphone again to stop');
  }).catch(e => toast(speechWhy(e && e.name)));
}
// What went wrong with the microphone or the speech recognition of the browser, in words a person can act on: the code
// of the browser (onerror of a recognizer: network, audio-capture, ...) or the name of the error of getUserMedia
// (NotFoundError, ...), never shown itself. tap: what to tap to try again (the microphone, or hands-free).
const SPEECH_WHY = {
  'network': tap => `Speech recognition needs an internet connection. Check it, then tap ${tap} again.`,
  'audio-capture': () => 'No microphone was found on this device.', NotFoundError: () => 'No microphone was found on this device.',
  NotReadableError: () => 'The microphone is in use by another app.',
  'language-not-supported': () => 'Speech recognition does not know the language set in Settings › Voice.',
  'not-allowed': () => ENDS.mic, 'service-not-allowed': () => ENDS.mic, NotAllowedError: () => ENDS.mic, SecurityError: () => ENDS.mic,
};
const speechWhy = (code, tap = 'the microphone') => (Object.hasOwn(SPEECH_WHY, code) ? SPEECH_WHY[code] : t => `Speech recognition stopped. Tap ${t} to try again.`)(tap);
// The recording of the last dictation through OpenAI, from the moment it stopped until it became text (held): one that
// could not be turned into text is kept for Try again, in the memory of this page only (never stored), while the toast
// that offers it shows (ui/toast.js toastAction: two minutes, longer while it is held; closed or replaced, nothing can
// send it again), and at most until a new recording starts, Sleutel locks, or KEEP_MS have passed since it first failed;
// the toast goes with it. A recording let go of (gone) drops its bytes at once, and is not kept again when a request of
// it that was on its way fails.
const KEEP_MS = 10 * 60 * 1000;
let held = null;                                  // { blob, lang, gone, timer, note }
function letGo(rec = held) {
  if (!rec) return;
  rec.gone = true; rec.blob = null; clearTimeout(rec.timer);
  const note = rec.note; rec.note = null;
  if (note) note.close();
  if (held === rec) held = null;
}
// The recording through the speech-to-text models of OpenAI in turn: only a model the account does not have (a 404, or
// a 400 whose error names the model) gives way to the next, so a recording goes once unless a model is not there. Any
// other answer ends it with OpenAI's own words (notTurned). The text that comes goes at the end of the message box.
const MODELS = ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1'];
const notThere = e => e.status === 404 || (e.status === 400 && (modelGone(e) || e.param === 'model' || /\bInvalid model\b/i.test(e.message || '')));
async function transcribe(rec) {
  const inp = $('input');
  const fd = new FormData(); fd.append('file', rec.blob, 'speech.webm'); if (rec.lang) fd.append('language', rec.lang);
  toast('Turning your speech into text…');
  for (const model of MODELS) {
    fd.set('model', model);
    try { const res = await fetch(baseOf('openai') + '/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + keyOf('openai') }, body: fd });
      if (!res.ok) { const e = await apiError(res, 'openai'); if (notThere(e)) continue; throw e; }
      const j = await res.json(); letGo(rec);
      inp.value = (inp.value ? inp.value.replace(/\s*$/, ' ') : '') + (j.text || '').trim(); inp.dataset.dictated = 'openai'; autosize(); inp.focus(); return;
    } catch (e) { notTurned(rec, e); return; }
  }
  letGo(rec);                                     // nothing to try again
  toast('No speech-to-text model is available on your OpenAI account.');
}
// A transcription that failed says why, without the Retry of a reply, and offers Try again with the recording kept. A
// recording OpenAI refused for its length says what to do instead, and is let go: sending it again cannot help. Another
// 400 about the recording itself (a file it cannot read) says OpenAI's own words: explain() speaks of a message and its
// attachments, which a recording is not. A 400 of the key keeps the words explain() gives it.
const TOO_LONG = 'Your recording could not be turned into text: it is too long for OpenAI (at most 25 MB). Record it in shorter parts.';
const TOO_SHORT = 'Your recording was too short to turn into text. Tap the microphone and speak a little longer.';
const saidOf = e => { const t = String(e.message || '').trim(); return !t || /^Request failed \(\d+\)$/.test(t) ? '' : t; };
function turnedWhy(e) {
  const said = saidOf(e);
  if (e && e.status === 400 && !/api.?key/i.test(said)) return `OpenAI refused it (error 400)${said ? `: ${said}${/[.!?]$/.test(said) ? '' : '.'}` : '.'}`;
  return withoutRetry(explain(e, 'openai'));
}
function notTurned(rec, e) {
  const short = !!e && e.status === 400 && (e.code === 'audio_too_short' || /\btoo short\b/i.test(e.message || ''));
  if (e && (e.status === 413 || short)) { letGo(rec); toast(short ? TOO_SHORT : TOO_LONG); return; }
  const why = 'Your recording could not be turned into text. ' + turnedWhy(e || {});
  if (rec.gone) { toast(why); return; }
  if (!rec.timer) rec.timer = setTimeout(() => letGo(rec), KEEP_MS);
  rec.note = toastAction(why + ' Choose Try again while this message shows: the recording is kept until then.', 'Try again',
    () => { if (held === rec && !rec.gone) transcribe(rec); }, () => letGo(rec));
}
// The dictation that runs stops without a word: hands-free takes over the box.
function stopDictation() {
  const d = dictation; if (!d) return;
  dictation = null; micOn(false);
  d.onresult = null; d.onend = null;
  try { d.stop(); } catch { /* it ended already */ }
}
export function wireMic() {
  const mic = $('mic');
  mic.addEventListener('click', toggleDictation); micOn(false);
  const b = el('button', 'icon-btn', I.talk);
  b.id = 'handsFree'; b.type = 'button'; b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-label', 'Talk hands-free'); b.title = 'Talk hands-free: Sleutel listens, answers aloud and listens again';
  b.addEventListener('click', tapHandsFree);
  mic.after(b);
  // A change of the box while it listens (typing, or a Quote of ui/quote.js, which writes as typing does) takes the box
  // back; the words say the box was changed, as nobody may have typed. While the reply is read no recognizer writes in
  // it: what is typed then stays, and Send or Enter sends it by the round (byHand).
  $('input').addEventListener('input', () => { if (hands && (hands.phase === 'listening' || hands.phase === 'stopping')) endHands('typed'); });
  on('reply-done', replyDone);
  on('settings-replaced', paintHandsFree);
  on('chat-opened', check);
  on('leaving', () => { endHands('left'); stopReading(); });
  // Sleutel locks (the passphrase is asked): a recording kept for Try again goes.
  const u = $('unlock'); if (u) new MutationObserver(() => { if (u.open) letGo(); }).observe(u, { attributes: true, attributeFilter: ['open'] });
  followDialogs();
  paintHandsFree();
}

/* ---- Hands-free ---- */
// A conversation by voice: Sleutel listens, sends what was said once the person pauses (PAUSE after the last word), reads
// the reply aloud and listens again, until Stop, the button again, or a minute without speech (QUIET). Send or Enter while
// it listens sends at once, the same way. It sends through submit() of chat/send.js, the path of Send, so that a dictated
// message goes the way of a typed one (the privacy mask, the questions before a send). No recognizer runs while it sends,
// waits for the reply or reads it: it would hear the reading. It needs the browser's speech recognition and speech
// synthesis both; whoever chose OpenAI for speech to text does not want the browser to listen. Nothing of it is stored: it
// ends with the page.
const PAUSE = 2000, QUIET = 60000, STOP_WAIT = 1500, AGAIN = 400, TICK = 250;
const START = 'Hands-free: speak, then pause. Sleutel answers aloud and listens again.';
const ENDS = { user: 'Hands-free ended.', quiet: 'Hands-free ended after a minute without speech.', chat: 'Hands-free ended: another chat was opened.',
  typed: 'Hands-free ended: the message box was changed.', notSent: 'Hands-free ended: the message was not sent.', error: 'Hands-free ended: the reply did not come.',
  stopped: 'Hands-free ended: the reply was stopped.', lock: 'Hands-free ended: Sleutel locked.', mic: 'Allow the microphone for this site to speak.',
  restart: 'Speech recognition could not start again. Tap hands-free to go on.', plan: 'Hands-free cannot run while Plan mode is on.', left: '', masked: '' };
const recognition = () => window.SpeechRecognition || window.webkitSpeechRecognition;
const canTalk = () => !!recognition() && !!synth() && typeof window.SpeechSynthesisUtterance === 'function' && S.voice.engine !== 'openai';
// hands, while it is on: { chatId (null: the new chat its first send makes), phase, words (what the bar says), rec, base
// (what the box held when this listening began), start, done, wrote, talking, held (the words wait: for a reply that is
// being written, or a file that is still being read), now (Send or Enter was pressed: what the box holds goes as it is),
// sentAt, sent, round, replied, m, and its timers }. phase: 'listening', 'stopping' (the recognizer ends, so that its last
// words are in), 'sending', 'answering', 'reading' and 'waiting' (the moment before it listens again).
let hands = null;
const pressedOn = on => { const b = $('handsFree'); if (!b) return; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
// Shown where both can be used, at every width.
function paintHandsFree() {
  const b = $('handsFree'); if (!b) return;
  const can = canTalk();
  b.hidden = !can;
  if (!can && hands) endHands('user');
}
// A delete that waits for its Undo (the open chat, or anything else) would be made at once by another toast
// (ui/toast.js toast ends it): an end of hands-free then says nothing.
const undoShows = () => { const t = $('toast'); return !!t && t.classList.contains('is-on') && t.classList.contains('is-undo'); };
const say = words => { if (hands) { hands.words = words; paintBar(); } };
const quiet = r => { if (!r) return; r.onresult = r.onend = r.onerror = r.onspeechstart = r.onspeechend = null; try { r.abort(); } catch { /* it ended already */ } };
// The words of the box beyond what it held when this listening began.
const beyond = h => { const now = $('input').value.trim(); return !!now && now !== h.base.trim(); };
// The chat of the round is the one that is open: a round begun without a chat goes on in the chat its send made.
const sameChat = h => h.chatId === app.currentId;

function tapHandsFree() {
  if (hands) { endHands('user'); return; }
  if (!canTalk()) return;
  if (S.planMode) { toast(ENDS.plan); return; }
  stopDictation();
  stopReading();
  // Safari on an iPhone reads aloud later only once a tap began a reading: an empty one, inside the tap.
  try { synth().speak(new SpeechSynthesisUtterance('')); } catch { /* then it reads as it can */ }
  hands = { chatId: app.currentId, phase: '', words: '', rec: null, base: '', talking: false, held: false, now: false, round: 0 };
  pressedOn(true); watchOn(); wireByHand();
  if (!undoShows()) toast(START);
  listenOn(true);
}
// Send or Enter while it listens (Enter where it sends on this device, else Ctrl+Enter): what the box holds goes now, the
// way of the round, so that the recognizer stops first
// and the reply is read aloud; while the recognizer stops, the round's own send is on its way. A message that went past
// the round left it listening through the reply, which was not read, and nothing more was written or sent. Send or Enter
// after typing while the reply is read aloud goes by the round too: past it the old reply was read on over the new one,
// the new one was not read, and a recognizer could listen while it was written. A reply that is
// being written keeps Send as its Stop, and a file still being read keeps Enter waiting (ui/events.js); with Plan mode
// turned on meanwhile hands-free ends, and the message goes as a plan. These come before the send of ui/events.js, and
// are wired at the first tap, so after the Enter of the / list (features/prompts.js): a line chosen there still runs (it
// prevents the default).
let byHandOn = false;
function wireByHand() {
  if (byHandOn) return;
  byHandOn = true;
  $('send').addEventListener('click', byHand, true);
  // Enter goes by the round only where Enter sends on this device (ui/composer.js enterSends), or with Ctrl or Cmd; on a
  // phone, where Enter makes a new line, it makes a new line while it listens too.
  $('input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && (enterSends() || e.ctrlKey || e.metaKey)) byHand(e); }, true);
}
function byHand(e) {
  const h = hands, between = !!h && (h.phase === 'reading' || h.phase === 'waiting');
  if (!h || (h.phase !== 'listening' && h.phase !== 'stopping' && !between) || e.defaultPrevented || app.streaming || readingHere()) return;
  if (h.phase !== 'stopping' && !$('input').value.trim() && !app.pendingFiles.length) return;
  if (S.planMode) { endHands('plan'); return; }
  e.preventDefault(); e.stopImmediatePropagation();
  // Typed while the reply is read aloud (or the moment after it): the reading stops and the box goes by the round. The
  // phase is 'stopping' before the reading ends, so that its end starts no listening of its own.
  if (between) { clearTimeout(h.againT); h.phase = 'stopping'; stopReading(); h.now = true; send(h); return; }
  if (h.phase !== 'listening') return;
  clearTimeout(h.pauseT); h.talking = false; h.now = true;
  pauseOver(h);
}
// A new recognizer listens; it writes into the box as dictation does (what the box held, then what was heard) and never
// moves the focus. fresh: a new listening (the box as it is now is its start, and the quiet minute begins); else one
// that ended by itself is started again within the same listening. After a reading that came in between (held), the
// words heard before it still count as new, and go after the pause.
function listenOn(fresh) {
  const h = hands; if (!h) return;
  const inp = $('input'), r = new (recognition())();
  r.lang = S.voice.lang || navigator.language || 'nl-BE'; r.continuous = true; r.interimResults = true;
  if (fresh) { if (!h.resume) h.base = inp.value; quietOn(h); }
  h.rec = r; h.start = inp.value ? inp.value.replace(/\s*$/, ' ') : ''; h.done = ''; h.wrote = inp.value; h.talking = false;
  r.onresult = e => heard(h, r, e);
  r.onspeechstart = () => { if (hands === h && h.rec === r) { h.talking = true; pauseAgain(h); } };
  r.onspeechend = () => { if (hands === h && h.rec === r) { h.talking = false; pauseAgain(h); } };
  r.onerror = e => {
    if (hands !== h || h.rec !== r || e.error === 'no-speech' || e.error === 'aborted') return;
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') endHands('mic'); else endHands('other', speechWhy(e.error, 'hands-free'));
  };
  r.onend = () => { if (hands !== h || h.rec !== r) return; if (h.phase === 'stopping') send(h); else if (h.phase === 'listening') listenOn(false); };
  try { r.start(); } catch { h.rec = null; endHands('restart'); return; }
  h.phase = 'listening';
  if (fresh) say('Listening…');
  // A recognizer started again within the same listening heard nothing: a pause that runs goes on (Chrome on Android ends
  // one more often than every two seconds), and one starts only when none runs.
  if (beyond(h) && (h.resume || (!fresh && !h.pauseT))) pauseAgain(h);
  h.resume = false;
}
function heard(h, r, e) {
  if (hands !== h || h.rec !== r || (h.phase !== 'listening' && h.phase !== 'stopping') || !sameChat(h)) return;
  const inp = $('input'); if (inp.value !== h.wrote) return;
  let live = '';
  for (let k = e.resultIndex; k < e.results.length; k++) { const t = e.results[k][0].transcript; if (e.results[k].isFinal) h.done += t; else live += t; }
  inp.value = h.wrote = h.start + h.done + live; inp.dataset.dictated = 'browser'; autosize();
  if ((h.done + live).trim()) quietOn(h);
  if (h.phase === 'listening') pauseAgain(h);
}
// The quiet minute, from the start of a listening or the last words heard. Words that wait to go (for a reply that is
// being written, or a file still being read) are no silence: the person spoke, and the minute begins again.
const quietOn = h => { clearTimeout(h.quietT); h.quietT = setTimeout(() => { if (hands !== h || h.phase !== 'listening') return; if (h.held) quietOn(h); else endHands('quiet'); }, QUIET); };
// Each result and each start or end of speech starts the pause again: nothing goes while the person speaks.
const pauseAgain = h => { clearTimeout(h.pauseT); h.pauseT = setTimeout(() => pauseOver(h), PAUSE); };
function pauseOver(h) {
  if (hands !== h || h.phase !== 'listening') return;
  h.pauseT = 0;
  // Send or Enter makes the box go as it is, but not while the person speaks: a send held after the press (a reply began,
  // a file is still being read) would otherwise go mid-sentence, and the rest of the sentence become a message of its own.
  // byHand ends the talking at the press itself.
  if (h.talking || (!h.now && !beyond(h))) return;
  // A reply that is being written (in any chat, a Retry too) would be stopped by a send, and a file still being read would
  // be left out (Send and Enter wait for it too): it waits, listening, and the tick looks again.
  if (app.streaming || readingHere()) { h.held = true; return; }
  if (S.planMode) { endHands('plan'); return; }
  h.held = false; h.phase = 'stopping';
  const r = h.rec;
  try { r.stop(); } catch { /* it ended already: its onend sends */ }
  h.stopT = setTimeout(() => { if (hands === h && h.rec === r && h.phase === 'stopping') send(h); }, STOP_WAIT);
}
function send(h) {
  clearTimeout(h.stopT); quiet(h.rec); h.rec = null;
  if (!sameChat(h)) return;                                    // the tick ends it
  if (app.streaming || readingHere()) { h.held = true; listenOn(false); return; }  // a reply began meanwhile: it listens on, and waits
  if (S.planMode) { endHands('plan'); return; }
  if (!h.now && !beyond(h)) { listenOn(false); return; }
  h.now = false; h.phase = 'sending'; h.sentAt = Date.now(); h.sent = $('input').value.trim(); h.replied = false;
  const round = ++h.round;
  say('Sending…');
  let going; try { going = submit(); } catch (e) { going = Promise.reject(e); }
  if (app.streaming) answering(h);
  // submit() ends once the reply is done; when it ended without a reply and the words are still in the box, they did
  // not go (no key, a question answered Cancel, the budget).
  Promise.resolve(going).catch(() => {}).then(() => {
    if (hands !== h || h.round !== round || h.replied || (h.phase !== 'sending' && h.phase !== 'answering')) return;
    if ($('input').value.trim() === h.sent) endHands('notSent');
  });
}
function answering(h) {
  const st = app.streaming; if (!st || h.phase !== 'sending') return;
  if (h.chatId == null) { const c = app.chats.find(x => x.id === st.chatId); if (!c || !(c.createdAt >= h.sentAt)) return; h.chatId = c.id; }
  if (st.chatId !== h.chatId) return;
  h.phase = 'answering'; say('Sleutel is answering…');
}
// The end of a reply ('reply-done', chat/send.js): a tick later, once the page has drawn it, the reply is read aloud.
function replyDone(id) {
  const h = hands; if (!h || (h.phase !== 'sending' && h.phase !== 'answering')) return;
  if (h.chatId == null ? id !== app.currentId : id !== h.chatId) return;
  h.chatId = id; h.replied = true;
  setTimeout(() => {
    if (hands !== h) return;
    if (app.streaming && app.streaming.chatId === id) { h.replied = false; h.phase = 'answering'; return; }
    const c = app.chats.find(x => x.id === id), m = c && c.messages[c.messages.length - 1];
    if (!c) { endHands('chat'); return; }
    if (!m || m.role !== 'assistant' || m.error) { endHands('error'); return; }
    if (m.stopped) { endHands('stopped'); return; }
    h.phase = 'reading'; h.m = m; say('Reading the reply…');
    // Read replies aloud automatically began it (chat/send.js), or it waits for the voices: it is not read twice.
    if (!(reader && reader.m === m)) speak(m, true);
  }, 0);
}
// A reading that begins while it listens (Read aloud on a reply) is waited for, with the recognizer off.
function holdListening(m) {
  const h = hands; if (!h) return;
  if (h.phase === 'listening' || h.phase === 'stopping') { clearTimeout(h.pauseT); clearTimeout(h.stopT); quiet(h.rec); h.rec = null; h.resume = true; }
  else if (h.phase === 'waiting') clearTimeout(h.againT);
  else if (h.phase !== 'reading') return;
  h.phase = 'reading'; h.m = m; say('Reading the reply…');
}
// The end of a reading: under the mask with no voice on this device it ends (speak said why); any other end, a reply
// with nothing to read too, listens again a moment later. Stop reading on the reply skips the reading.
function heardRead(m, how) {
  const h = hands; if (!h || h.phase !== 'reading' || h.m !== m) return;
  if (how === 'masked') { endHands('masked'); return; }
  h.phase = 'waiting'; h.m = null;
  h.againT = setTimeout(() => { if (hands === h && h.phase === 'waiting' && sameChat(h)) listenOn(true); }, AGAIN);
}
function endHands(why, words = ENDS[why]) {
  const h = hands; if (!h) return;
  hands = null;
  for (const t of [h.pauseT, h.quietT, h.stopT, h.againT]) clearTimeout(t);
  quiet(h.rec); h.rec = null;
  stopReading();
  pressedOn(false); paintBar(); watchOff();
  if (words && !undoShows()) toast(words);
}
// Which end the open chat gives a round: another chat, a new chat, the chat deleted, Sleutel locked ('' while it is
// still the chat of the round). A round begun without a chat takes the chat its send made.
function chatEnd(h) {
  if (lockAsked()) return 'lock';
  if (h.chatId == null) {
    if (app.currentId == null) return '';
    const c = current();
    if (h.sentAt && c && c.createdAt >= h.sentAt) { h.chatId = c.id; return ''; }
    return 'chat';
  }
  return app.currentId === h.chatId && app.chats.some(c => c.id === h.chatId) ? '' : 'chat';
}
// Every 250 ms while hands-free is on or something is read, and when a chat opens: the chat (a reading and a round stop
// when another one opens), the end of a reading, a reply that began, and a send that waited for another reply.
function check() {
  if (hands) { const why = chatEnd(hands); if (why) endHands(why); }
  if (reader && readerGone(reader)) stopReading();
}
function tick() {
  check();
  if (reader) watchReading(reader);
  const h = hands;
  if (h && h.phase === 'sending' && app.streaming) answering(h);
  if (h && h.phase === 'listening' && h.held && !app.streaming && !readingHere() && !h.pauseT) pauseOver(h);
  watchOff();
}
let ticker = 0;
function watchOn() { if (!ticker) ticker = setInterval(tick, TICK); }
function watchOff() { if (ticker && !hands && !reader) { clearInterval(ticker); ticker = 0; } }

/* ---- The voice bar ---- */
// While hands-free is on or anything is read aloud, a bar at the top of the screen says what goes on and has a Stop that
// is in reach from anywhere: over the list of chats and the canvas, and in the dialog that is open (Settings, a question,
// the unlock), which makes the rest of the page inert, as the toast does (ui/toast.js place). Its state is said once as
// each phase begins. The bar never takes the focus; when it goes while the focus is in it, the focus goes back to where
// it came into the bar from, else to the hands-free button, else on a computer to the message box (a phone would open
// its keyboard).
let bar = null, barFrom = null;
const opened = [];
const isModal = d => { try { return d.matches(':modal'); } catch { return true; } };
const topDialog = () => { for (let i = opened.length - 1; i >= 0; i--) if (opened[i].isConnected && opened[i].open && isModal(opened[i])) return opened[i]; return null; };
const usable = n => { const d = topDialog(); return !!n && n !== document.body && n.isConnected && n.getClientRects().length > 0 && !n.closest('[inert], dialog:not([open])') && (!d || d.contains(n)); };
const placeBar = () => { const home = topDialog() || document.body; if (bar && bar.parentNode !== home) { home.appendChild(bar); watchMenus(); } };
// Menus stand over the bar (ui/menu.js, z-index 50 to its 47), so that no line of a menu is ever under it; and no menu
// lies over Stop either. A long menu reaches up to the top of the window (the + menu, and on a phone the menu of a chat
// in the list), and one that opens under a button at the top starts where the bar is (on a phone the menu of the chat's
// title): while the bar shows, such a menu starts under the bar. One that opened under its button moves down whole where
// the window has room for it; any other keeps its foot where it was, next to its button, and scrolls. A room too small
// for one line (LINE, a line of a phone's menu with its padding) leaves it where ui/menu.js put it, as that does with a
// menu over its button. A floor of two lines or more left a menu over Stop in a short window (a phone on its side with
// the browser's bars shown, about 280 px high), where a menu one line high still reaches all of its lines by scrolling,
// with the focused line in sight. The list of what a merge
// kept aside (ui/asides.js), under its chip next to the title, moves down whole where the window has room for it; it is
// placed anew each time it opens. ui/menu.js places a menu as it opens and again when its button moves, and the bar
// comes, moves into a dialog and grows with its words: each time they are looked at again.
const GAP = 6, EDGE = 8, LINE = 48;
let menuWatch = null;
const keptAside = () => { const p = bar && bar.parentNode === document.body ? $('asidePop') : null; return p && !p.hidden ? [p] : []; };
function clearOfBar() {
  if (!bar || !bar.parentNode) return;
  const b = bar.getBoundingClientRect(), top = Math.ceil(b.bottom) + GAP;
  for (const m of [...bar.parentNode.querySelectorAll(':scope > .menu'), ...keptAside()]) {
    const r = m.getBoundingClientRect();
    if (!r.height || r.top >= b.bottom || r.bottom <= b.top || r.right <= b.left || r.left >= b.right) continue;
    if (!m.classList.contains('menu')) { if (top + r.height <= innerHeight - EDGE) m.style.top = top + 'px'; continue; }
    const button = document.querySelector('[aria-haspopup="menu"][aria-expanded="true"]');
    const under = !!button && button.getBoundingClientRect().bottom <= r.top + 1;
    const room = (under ? Math.min(innerHeight - EDGE, top + r.height) : Math.floor(r.bottom)) - top;
    if (room < r.height && room < LINE) continue;
    m.style.top = top + 'px';
    if (room < r.height) m.style.maxHeight = room + 'px';
    // The line that has the focus stays in sight, and the menu's soft edge says again whether more lines are below
    // (ui/menu.js draws it as the menu scrolls).
    const f = m.contains(document.activeElement) ? document.activeElement : null;
    if (f && f.offsetTop + f.offsetHeight > m.scrollTop + m.clientHeight) m.scrollTop = f.offsetTop + f.offsetHeight - m.clientHeight;
    m.dispatchEvent(new Event('scroll'));
  }
}
// While the bar shows: a menu that comes into the box the bar is in (the page, or the dialog it stands in), each time
// such a menu is placed again (its style), and the list kept aside as it opens and is placed.
function watchMenus() {
  if (menuWatch) menuWatch.disconnect();
  menuWatch = null;
  const home = bar && bar.parentNode; if (!home) return;
  const watch = m => menuWatch.observe(m, { attributes: true, attributeFilter: ['style', 'hidden'] });
  menuWatch = new MutationObserver(records => {
    for (const r of records) for (const n of r.addedNodes || []) if (n.nodeType === 1 && n.classList.contains('menu')) watch(n);
    clearOfBar();
  });
  menuWatch.observe(home, { childList: true });
  home.querySelectorAll(':scope > .menu').forEach(watch);
  if (home === document.body && $('asidePop')) watch($('asidePop'));
  clearOfBar();
}
function followDialogs() {
  opened.push(...document.querySelectorAll('dialog[open]'));
  new MutationObserver(records => {
    for (const r of records) {
      const d = r.target; if (d.tagName !== 'DIALOG') continue;
      const at = opened.indexOf(d); if (at >= 0) opened.splice(at, 1);
      if (d.open) opened.push(d);
    }
    placeBar();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  // A dialog taken out of the page with the bar in it gives the bar back.
  new MutationObserver(placeBar).observe(document.body, { childList: true });
}
function paintBar() {
  if (!hands && !reader) { if (bar) dropBar(); return; }
  const words = hands ? hands.words : 'Reading aloud…', name = hands ? 'Stop hands-free' : 'Stop reading';
  if (!bar) {
    const b = bar = el('div', 'voice-bar'), state = el('span', 'voice-state'), stop = el('button', 'btn btn-small');
    b.id = 'voiceBar'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Voice');
    state.setAttribute('role', 'status');
    stop.type = 'button'; stop.textContent = 'Stop';
    stop.addEventListener('click', () => { if (hands) endHands('user'); else stopReading(); });
    b.addEventListener('focusin', e => { if (!b.contains(e.relatedTarget)) barFrom = e.relatedTarget; });
    b.append(state, stop); placeBar();
    // A live region is read when its text changes: the words come a frame after the bar is in the page.
    b.dataset.fresh = '1';
    requestAnimationFrame(() => { if (bar !== b) return; delete b.dataset.fresh; state.textContent = hands ? hands.words : 'Reading aloud…'; clearOfBar(); });
  }
  placeBar();
  const stop = bar.querySelector('button'), state = bar.querySelector('[role="status"]');
  stop.setAttribute('aria-label', name); stop.title = name;
  if (!bar.dataset.fresh && state.textContent !== words) { state.textContent = words; clearOfBar(); }
}
function dropBar() {
  const b = bar; bar = null;
  if (menuWatch) { menuWatch.disconnect(); menuWatch = null; }
  const had = b.contains(document.activeElement), from = barFrom;
  b.remove(); barFrom = null;
  if (!had) return;
  const button = $('handsFree');
  if (usable(from)) from.focus();
  else if (usable(button)) button.focus();
  else if (!isSmall() && !topDialog()) $('input').focus();
}

/* ---- Settings › Voice ---- */
// What this feature has in Settings: the Voice page, which fillVoice draws in two sections, Reading aloud and Speech
// to text. Each control saves when it changes (ui/settings-save.js); the voice is saved on this device only.
export const voiceSettings = { box: 'setVoice', holds: [/^voice/], fill: fillVoice };
const AUTO = { label: 'Read replies aloud automatically', el: { id: 'voiceAuto' }, get: () => !!S.voice.autoRead, set: v => { S.voice.autoRead = v; } };
const LANG = { label: 'Language', el: { id: 'voiceLang' }, get: () => S.voice.lang || '', set: v => { S.voice.lang = v; } };
const RATE = { label: 'Reading speed', el: { id: 'voiceRate' }, get: () => S.voice.rate || 1, set: v => { S.voice.rate = +v || 1; } };
const ENGINE = { label: 'Speech to text', el: { id: 'voiceEngine' }, get: () => S.voice.engine || 'auto', set: v => { S.voice.engine = v; } };
const VOICE = { label: 'Voice', el: { id: 'voiceName' }, get: () => chosen()[S.voice.lang || ''] || '',
  set: v => { const c = chosen(), k = S.voice.lang || ''; if (v) c[k] = v; else delete c[k]; try { localStorage.setItem(VOICES(), JSON.stringify(c)); } catch { /* this browser keeps nothing: the best voice reads */ } } };
const RATES = [[0.8, 'Slow'], [1, 'Normal'], [1.15, 'A bit faster'], [1.3, 'Fast'], [1.5, 'Very fast']];
const ENGINES = [['auto', 'Automatic'], ['browser', 'Browser'], ['openai', 'OpenAI (your key)']];
const HELP = 'Tap the microphone next to + to speak. Browser speech recognition is free, but Chrome and Edge send the audio to Google or Microsoft; "OpenAI" uses your own key. Reading aloud uses the voices of your browser, and some of them send the text to a service (in Chrome the Google voices do); under the privacy mask only a voice on this device reads aloud. The hands-free button next to the microphone, where the browser can both listen and read aloud, lets you talk: Sleutel sends what you said after a pause of two seconds, reads the reply aloud and listens again, until you press Stop or say nothing for a minute.';
// A line that Listen reads in the language it is set to.
const SAMPLE = { en: 'This is how replies are read aloud.', nl: 'Zo worden antwoorden voorgelezen.', fr: 'Voici comment les réponses sont lues à voix haute.', de: 'So werden Antworten vorgelesen.', es: 'Así se leen las respuestas en voz alta.' };
function listen() {
  const s = synth();
  if (!s) { toast('This browser cannot read aloud.'); return; }
  const own = ownVoice(), lang = S.voice.lang || (own ? tagOf(own) : navigator.language || 'en-US'), voice = pickVoice(lang);
  if (S.mask.on && !voice) { toast(MASKED); return; }
  if (hands) endHands('user');                    // its recognizer would hear the sample, and send it after the pause
  if (reader) stopReading(); else s.cancel();
  const u = new SpeechSynthesisUtterance(SAMPLE[lang.slice(0, 2).toLowerCase()] || SAMPLE.en); u.lang = voice ? tagOf(voice) : lang; if (voice) u.voice = voice; u.rate = S.voice.rate || 1;
  s.speak(u);
}
// The voices of this device for the language that is set (all of them for Automatic, with their language). A voice that
// sends the text to a service says so.
function voiceOptions() {
  const lang = S.voice.lang || '', list = allVoices().filter(v => !lang || sameLang(v, lang));
  return [['', 'Best available'], ...list.map(v => [v.voiceURI, `${v.name}${lang ? '' : ` (${tagOf(v)})`}${v.localService ? '' : ' · online'}`])];
}
let waiting = false;
export function fillVoice(box) {
  box.textContent = '';
  const can = !!synth(), options = voiceOptions(), mine = VOICE.get();
  // Chrome and Edge know their voices only once they have loaded them: the page is drawn again when they are there.
  if (can && options.length < 2 && !waiting) { waiting = true; synth().addEventListener('voiceschanged', () => { waiting = false; refreshPart('setVoice'); }, { once: true }); }
  const row = o => settingRow(o).row;
  const reading = settingSection({ id: 'voiceRead', title: 'Reading aloud' });
  const pick = selectEl({ id: 'voiceName', value: options.some(([v]) => v === mine) ? mine : '', options, onChange: v => saveSetting(VOICE, v) });
  pick.querySelector('select').disabled = !can;
  reading.append(
    row({ name: 'Read replies aloud automatically', desc: 'Each reply is read aloud when it is done.', control: switchEl({ id: 'voiceAuto', checked: AUTO.get(), onChange: v => saveSetting(AUTO, v) }) }),
    row({ name: 'Language', desc: 'For reading aloud and for speech to text. Automatic follows the text.',
      control: selectEl({ id: 'voiceLang', value: LANG.get(), options: LANGS, onChange: v => { saveSetting(LANG, v); fillVoice(box); $('voiceLang').focus(); } }) }),
    row({ name: 'Voice', desc: can ? 'The voices this device offers for the language.' : 'This browser cannot read aloud.', id: 'voiceName',
      control: [pick, { label: 'Listen', id: 'voiceListen', disabled: !can, run: listen }] }),
    row({ name: 'Reading speed', desc: 'How fast replies are read aloud.', control: selectEl({ id: 'voiceRate', value: RATE.get(), options: RATES, onChange: v => saveSetting(RATE, v) }) }));
  const speech = settingSection({ id: 'voiceSpeech', title: 'Speech to text' });
  speech.append(
    row({ name: 'Speech to text', desc: 'Browser: your browser turns speech into text. OpenAI: the recording goes to OpenAI with your key.',
      control: selectEl({ id: 'voiceEngine', value: ENGINE.get(), options: ENGINES, onChange: v => { saveSetting(ENGINE, v); paintHandsFree(); } }) }),
    moreFold(HELP));
  box.append(reading, speech);
}

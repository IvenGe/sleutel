// Voice: dictation and reading aloud.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { LSK, read } from '../core/storage.js';
import { answerOf } from '../core/chats.js';
import { toast } from '../ui/toast.js';
import { apiError, explain } from '../chat/api.js';
import { actButton } from '../ui/message.js';
import { renderThread } from '../ui/thread.js';
import { autosize } from '../ui/composer.js';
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
const allVoices = () => 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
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
export function speak(m, auto, waited) {
  if (!('speechSynthesis' in window)) { toast('This browser cannot read aloud.'); return; }
  speechSynthesis.cancel();
  if (speaking === m && !auto) { speaking = null; renderThread(); return; }
  const text = speechText(m); if (!text) return;
  // Some voices of a browser send the text to a service to be spoken (in Chrome the Google voices do). Under the privacy
  // mask a reply is read aloud only by a voice on this device, and not at all when there is none.
  const lang = S.voice.lang || guessLang(text), voice = pickVoice(lang);
  // Chrome and Edge know their voices only once they have loaded them, which they start when the page first asks for
  // them: under the mask, where a voice on this device is needed, the first Read aloud waits for them (a moment at most).
  if (S.mask.on && !voice && !waited && !speechSynthesis.getVoices().length) {
    const go = () => { clearTimeout(late); speechSynthesis.removeEventListener('voiceschanged', go); speak(m, auto, true); }, late = setTimeout(go, 1500);
    speechSynthesis.addEventListener('voiceschanged', go); return;
  }
  if (S.mask.on && !voice) { toast(MASKED); return; }
  const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];                       // short pieces: long texts stop halfway in some browsers
  speaking = m; renderThread();
  parts.forEach((p, k) => { const u = new SpeechSynthesisUtterance(p); u.lang = lang; if (voice) u.voice = voice; u.rate = S.voice.rate || 1; if (k === parts.length - 1) u.onend = () => { if (speaking === m) { speaking = null; renderThread(); } }; speechSynthesis.speak(u); });
}
// For the row under a reply (a list that main.js gives to ui/message.js): read the reply aloud, or stop reading it.
export const speakButton = ({ m, text }) => text && actButton({ icon: I.speaker, on: speaking === m, title: speaking === m ? 'Stop reading' : 'Read aloud',
  label: speaking === m ? 'Stop reading' : 'Read aloud', run: () => speak(m) });
let dictation = null;
// The microphone says whether it listens: in its colour, and to a screen reader as a button that is pressed.
const micOn = on => { const b = $('mic'); if (!b) return; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
export function toggleDictation() {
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
    r.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast(e.error === 'not-allowed' ? 'Allow the microphone for this site to speak.' : `Speech recognition stopped (${e.error}).`); };
    r.onend = () => { if (dictation === r) { dictation = null; micOn(false); } inp.focus(); };
    try { r.start(); dictation = r; micOn(true); toast('Listening… tap the microphone again to stop'); } catch { toast('Speech recognition could not start.'); }
    return;
  }
  if (!ready('openai')) { toast('Speaking needs a browser with speech recognition (Chrome, Edge, Safari) or an OpenAI key.'); return; }
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    const rec = new MediaRecorder(stream), bits = [];
    rec.ondataavailable = e => bits.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop()); dictation = null; micOn(false);
      const fd = new FormData(); fd.append('file', new Blob(bits, { type: rec.mimeType || 'audio/webm' }), 'speech.webm'); if (S.voice.lang) fd.append('language', S.voice.lang.slice(0, 2));
      toast('Turning your speech into text…');
      for (const model of ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'whisper-1']) {
        fd.set('model', model);
        try { const res = await fetch(baseOf('openai') + '/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + keyOf('openai') }, body: fd });
          if (!res.ok) { if (res.status === 404 || res.status === 400) continue; throw await apiError(res, 'openai'); }
          const j = await res.json(); inp.value = (inp.value ? inp.value.replace(/\s*$/, ' ') : '') + (j.text || '').trim(); inp.dataset.dictated = 'openai'; autosize(); inp.focus(); return;
        } catch (e) { toast(explain(e, 'openai')); return; }
      }
      toast('No speech-to-text model is available on your OpenAI account.');
    };
    rec.start(); dictation = rec; micOn(true); toast('Recording… tap the microphone again to stop');
  }).catch(() => toast('Allow the microphone for this site to speak.'));
}
export function wireMic() { $('mic').addEventListener('click', toggleDictation); micOn(false); }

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
const HELP = 'Tap the microphone next to + to speak. Browser speech recognition is free, but Chrome and Edge send the audio to Google or Microsoft; "OpenAI" uses your own key. Reading aloud uses the voices of your browser, and some of them send the text to a service (in Chrome the Google voices do); under the privacy mask only a voice on this device reads aloud.';
// A line that Listen reads in the language it is set to.
const SAMPLE = { en: 'This is how replies are read aloud.', nl: 'Zo worden antwoorden voorgelezen.', fr: 'Voici comment les réponses sont lues à voix haute.', de: 'So werden Antworten vorgelesen.', es: 'Así se leen las respuestas en voz alta.' };
function listen() {
  if (!('speechSynthesis' in window)) { toast('This browser cannot read aloud.'); return; }
  const own = ownVoice(), lang = S.voice.lang || (own ? tagOf(own) : navigator.language || 'en-US'), voice = pickVoice(lang);
  if (S.mask.on && !voice) { toast(MASKED); return; }
  speechSynthesis.cancel(); if (speaking) { speaking = null; renderThread(); }
  const u = new SpeechSynthesisUtterance(SAMPLE[lang.slice(0, 2).toLowerCase()] || SAMPLE.en); u.lang = voice ? tagOf(voice) : lang; if (voice) u.voice = voice; u.rate = S.voice.rate || 1;
  speechSynthesis.speak(u);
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
  const can = 'speechSynthesis' in window, options = voiceOptions(), mine = VOICE.get();
  // Chrome and Edge know their voices only once they have loaded them: the page is drawn again when they are there.
  if (can && options.length < 2 && !waiting) { waiting = true; speechSynthesis.addEventListener('voiceschanged', () => { waiting = false; refreshPart('setVoice'); }, { once: true }); }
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
      control: selectEl({ id: 'voiceEngine', value: ENGINE.get(), options: ENGINES, onChange: v => saveSetting(ENGINE, v) }) }),
    moreFold(HELP));
  box.append(reading, speech);
}

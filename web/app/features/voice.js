// Voice: dictation and reading aloud.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { answerOf } from '../core/chats.js';
import { saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { apiError, explain } from '../chat/api.js';
import { actButton } from '../ui/message.js';
import { renderThread } from '../ui/thread.js';
import { autosize } from '../ui/composer.js';
import { openSettingsAt } from '../ui/settings-pages.js';

if (!S.voice || typeof S.voice !== 'object') S.voice = { autoRead: false, lang: '', rate: 1, engine: 'auto' };
const LANGS = [['', 'Automatic'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['nl-BE', 'Dutch (Belgium)'], ['nl-NL', 'Dutch (Netherlands)'], ['fr-BE', 'French (Belgium)'], ['fr-FR', 'French (France)'], ['de-DE', 'German'], ['es-ES', 'Spanish']];
const guessLang = t => { const w = (t.toLowerCase().match(/\p{L}+/gu) || []).slice(0, 300), n = x => w.filter(v => x.includes(v)).length;
  const s = { nl: n(['de', 'het', 'een', 'en', 'van', 'ik', 'je', 'niet', 'dat', 'is', 'zijn', 'wat', 'voor', 'met', 'ook']), en: n(['the', 'and', 'of', 'to', 'is', 'you', 'that', 'it', 'for', 'with', 'not']), fr: n(['le', 'la', 'les', 'et', 'est', 'une', 'des', 'pas', 'que', 'pour']), de: n(['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'mit', 'für']) };
  const best = Object.entries(s).sort((a, b) => b[1] - a[1])[0]; return best[1] ? { nl: 'nl-BE', en: 'en-US', fr: 'fr-BE', de: 'de-DE' }[best[0]] : (navigator.language || 'nl-BE'); };
export let speaking = null;
const speechText = m => answerOf(m).replace(/```[\s\S]*?```/g, ' (code) ').replace(/`([^`]+)`/g, '$1').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[#*_>|~]/g, ' ').replace(/\s+/g, ' ').trim();
export function speak(m, auto, waited) {
  if (!('speechSynthesis' in window)) { toast('This browser cannot read aloud.'); return; }
  speechSynthesis.cancel();
  if (speaking === m && !auto) { speaking = null; renderThread(); return; }
  const text = speechText(m); if (!text) return;
  // Some voices of a browser send the text to a service to be spoken (in Chrome the Google voices do). Under the privacy
  // mask a reply is read aloud only by a voice on this device, and not at all when there is none.
  const lang = S.voice.lang || guessLang(text), voices = speechSynthesis.getVoices().filter(v => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()) && (!S.mask.on || v.localService));
  const voice = voices.find(v => v.lang.replace('_', '-') === lang && /natural|neural|premium|enhanced|google|siri/i.test(v.name)) || voices.find(v => v.lang.replace('_', '-') === lang) || voices.find(v => /natural|neural|premium|enhanced|google/i.test(v.name)) || voices[0];
  // Chrome and Edge know their voices only once they have loaded them, which they start when the page first asks for
  // them: under the mask, where a voice on this device is needed, the first Read aloud waits for them (a moment at most).
  if (S.mask.on && !voice && !waited && !speechSynthesis.getVoices().length) {
    const go = () => { clearTimeout(late); speechSynthesis.removeEventListener('voiceschanged', go); speak(m, auto, true); }, late = setTimeout(go, 1500);
    speechSynthesis.addEventListener('voiceschanged', go); return;
  }
  if (S.mask.on && !voice) { toast('Under the privacy mask a reply is read aloud only by a voice on this device, and this browser has none for this language.'); return; }
  const parts = text.match(/[^.!?]+[.!?]*\s*/g) || [text];                       // short pieces: long texts stop halfway in some browsers
  speaking = m; renderThread();
  parts.forEach((p, k) => { const u = new SpeechSynthesisUtterance(p); u.lang = lang; if (voice) u.voice = voice; u.rate = S.voice.rate || 1; if (k === parts.length - 1) u.onend = () => { if (speaking === m) { speaking = null; renderThread(); } }; speechSynthesis.speak(u); });
}
// For the row under a reply (a list that main.js gives to ui/message.js): read the reply aloud, or stop reading it.
export const speakButton = ({ m, text }) => text && actButton({ icon: I.speaker, on: speaking === m, title: speaking === m ? 'Stop reading' : 'Read aloud',
  label: speaking === m ? 'Stop reading' : 'Read aloud', run: () => speak(m) });
let dictation = null;
export function toggleDictation() {
  if (dictation) { dictation.stop(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, inp = $('input');
  const useOpenAI = S.voice.engine === 'openai' || (!SR && S.voice.engine !== 'browser');
  if (!useOpenAI && SR) {
    const r = new SR(), start = inp.value ? inp.value.replace(/\s*$/, ' ') : '';
    r.lang = S.voice.lang || navigator.language || 'nl-BE'; r.interimResults = true; r.continuous = true;
    let done = '';
    r.onresult = e => { let live = ''; for (let k = e.resultIndex; k < e.results.length; k++) { const t = e.results[k][0].transcript; if (e.results[k].isFinal) done += t; else live += t; } inp.value = start + done + live; inp.dataset.dictated = 'browser'; autosize(); };
    r.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast(e.error === 'not-allowed' ? 'Allow the microphone for this site to speak.' : `Speech recognition stopped (${e.error}).`); };
    r.onend = () => { dictation = null; $('mic').classList.remove('is-on'); inp.focus(); };
    try { r.start(); dictation = r; $('mic').classList.add('is-on'); toast('Listening… tap the microphone again to stop'); } catch { toast('Speech recognition could not start.'); }
    return;
  }
  if (!ready('openai')) { toast('Speaking needs a browser with speech recognition (Chrome, Edge, Safari) or an OpenAI key.'); return; }
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    const rec = new MediaRecorder(stream), bits = [];
    rec.ondataavailable = e => bits.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop()); dictation = null; $('mic').classList.remove('is-on');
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
    rec.start(); dictation = rec; $('mic').classList.add('is-on'); toast('Recording… tap the microphone again to stop');
  }).catch(() => toast('Allow the microphone for this site to speak.'));
}
export function wireMic() { $('mic').addEventListener('click', toggleDictation); }
function openVoiceMenu() { openSettingsAt(voiceSettings.box); }
// What this feature has on the General page of Settings: a box of its own, filled by fillVoice.
export const voiceSettings = { box: 'setVoice', cls: 'field', fill: fillVoice };
export function fillVoice(box) {
  box.textContent = '';
  const lab = el('span', 'label'); lab.textContent = 'Voice'; box.appendChild(lab);
  const auto = el('label', 'checkline'), cb = el('input'); cb.type = 'checkbox'; cb.checked = !!S.voice.autoRead;
  cb.addEventListener('change', () => { S.voice.autoRead = cb.checked; saveSettings(); }); auto.append(cb, document.createTextNode(' Read replies aloud automatically')); box.appendChild(auto);
  const grid = el('div', 'voice-grid');
  const sel = (label, cur, opts, set) => { const l = el('label'); l.textContent = label; const s = el('select'); opts.forEach(([v, t]) => { const o = el('option'); o.value = v; o.textContent = t; s.appendChild(o); }); s.value = String(cur); s.addEventListener('change', () => { set(s.value); saveSettings(); }); l.appendChild(s); grid.appendChild(l); };
  sel('Language', S.voice.lang || '', LANGS, v => { S.voice.lang = v; });
  sel('Reading speed', S.voice.rate || 1, [[0.8, 'Slow'], [1, 'Normal'], [1.15, 'A bit faster'], [1.3, 'Fast'], [1.5, 'Very fast']], v => { S.voice.rate = +v; });
  sel('Speech to text', S.voice.engine || 'auto', [['auto', 'Automatic'], ['browser', 'Browser'], ['openai', 'OpenAI (your key)']], v => { S.voice.engine = v; });
  box.appendChild(grid);
  const p = el('p', 'help'); p.textContent = 'Tap the microphone next to + to speak. Browser speech recognition is free, but Chrome and Edge send the audio to Google or Microsoft; "OpenAI" uses your own key. Reading aloud uses the voices of your browser, and some of them send the text to a service (in Chrome the Google voices do); under the privacy mask only a voice on this device reads aloud.'; box.appendChild(p);
}

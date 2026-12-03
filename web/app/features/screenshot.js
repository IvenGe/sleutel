// A screenshot of another window or tab, added to the message.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { toast } from '../ui/toast.js';
import { renderChips, syncSend } from '../ui/composer.js';

// The line of the + menu. A browser that cannot share its screen does not get it.
export const screenshotEntry = () => navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && { label: 'Take a screenshot', icon: I.camera, run: takeScreenshot };
export async function takeScreenshot() {
  let stream;
  try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); } catch { return; }   // the user closed the picker
  try {
    const v = el('video'); v.srcObject = stream; v.muted = true; await v.play(); await new Promise(r => setTimeout(r, 400));
    const scale = Math.min(1, 2000 / v.videoWidth), cv = el('canvas'); cv.width = Math.round(v.videoWidth * scale); cv.height = Math.round(v.videoHeight * scale);
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
    let url = cv.toDataURL('image/png'), type = 'image/png';
    if (url.length > 6e6) { url = cv.toDataURL('image/jpeg', 0.88); type = 'image/jpeg'; }
    const name = `Screenshot ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.${type === 'image/png' ? 'png' : 'jpg'}`;
    app.pendingFiles.push({ name, preview: url, block: { type: 'image', fileName: name, source: { type: 'base64', media_type: type, data: url.split(',')[1] } } });
    renderChips(); syncSend(); $('input').focus();
  } catch { toast('The screenshot could not be taken.'); }
  finally { stream.getTracks().forEach(t => t.stop()); }
}

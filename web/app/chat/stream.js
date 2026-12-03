// Reading a reply while it is written: a stream of server-sent events, cut into frames, each handed on as JSON.
// Frames without data, frames that are no JSON and the closing "[DONE]" are skipped.
export async function readEvents(body, onEvent) {
  const handle = frame => {
    const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
    if (!data || data === '[DONE]') return;
    let ev; try { ev = JSON.parse(data); } catch { return; }
    onEvent(ev);
  };
  const reader = body.getReader(), dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    buf = (buf + dec.decode(value || new Uint8Array(), { stream: !done })).replace(/\r\n/g, '\n');
    let cut;
    while ((cut = buf.indexOf('\n\n')) > -1) { const frame = buf.slice(0, cut); buf = buf.slice(cut + 2); handle(frame); }
    if (done) { if (buf.trim()) handle(buf); break; }
  }
}

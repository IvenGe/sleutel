// The three ways a conversation is written down for a service: Anthropic Messages, OpenAI Responses, and
// OpenAI-style chat completions.
import { S } from '../core/settings.js';
import { answerOf } from '../core/chats.js';

export function toApiMessages(chat, p) {
  const live = chat.messages.filter(m => !(m.role === 'assistant' && !m.content.some(b => (b.text || '').trim())));
  if (p === 'anthropic') return live
    .map(m => ({ role: m.role, content: m.content.map(b => b.type === 'text' ? { type: 'text', text: b.text } : { type: b.type, source: b.source }).filter(b => b.type !== 'text' || b.text.trim()) }))
    .filter(m => m.content.length);
  // OpenAI-style chat completions (OpenAI, DeepSeek)
  return live.map(m => {
    if (m.role === 'assistant') return { role: 'assistant', content: answerOf(m) };
    const parts = m.content.map(b =>
      b.type === 'text' ? { type: 'text', text: b.text }
      : b.type === 'image' ? { type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } }
      : p === 'local' ? { type: 'text', text: `[The user attached the PDF "${b.fileName || 'document.pdf'}", but this local model cannot read PDF files here.]` }
      : { type: 'file', file: { filename: b.fileName || 'document.pdf', file_data: `data:${b.source.media_type};base64,${b.source.data}` } }).filter(x => x.type !== 'text' || x.text.trim());
    return { role: 'user', content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts };
  }).filter(m => m.content.length);
}
export function toResponsesInput(chat) {
  return chat.messages.filter(m => !(m.role === 'assistant' && !answerOf(m).trim())).map(m => m.role === 'assistant'
    ? { role: 'assistant', content: [{ type: 'output_text', text: answerOf(m) }] }
    : { role: 'user', content: m.content.filter(b => b.type !== 'text' || b.text.trim()).map(b => b.type === 'text' ? { type: 'input_text', text: b.text }
        : b.type === 'image' ? { type: 'input_image', image_url: `data:${b.source.media_type};base64,${b.source.data}` }
        : { type: 'input_file', filename: b.fileName || 'document.pdf', file_data: `data:${b.source.media_type};base64,${b.source.data}` }) }).filter(m => m.content.length);
}
export function effortVariants(api, effort) {
  const down = { xhigh: 'high', max: 'high' }[effort];
  if (api === 'anthropic') {
    const base = Math.max(256, +S.maxTokens || 8192), room = { low: 2000, medium: 6000, high: 16000, xhigh: 32000, max: 48000 }[effort] || 6000;
    const think = { type: 'adaptive', display: 'summarized' }, v = [{ thinking: think, output_config: { effort }, max_tokens: Math.min(64000, base + room) }];
    if (down) v.push({ thinking: think, output_config: { effort: down }, max_tokens: Math.min(64000, base + 16000) });
    v.push({ output_config: { effort: down || effort }, max_tokens: base }, { max_tokens: base });
    return v;
  }
  const e1 = effort === 'max' ? 'xhigh' : effort, e2 = e1 === 'xhigh' ? 'high' : '';
  if (api === 'responses') { const v = [{ reasoning: { effort: e1, summary: 'auto' } }, { reasoning: { effort: e1 } }]; if (e2) v.push({ reasoning: { effort: e2 } }); v.push({}); return v; }
  const v = [{ reasoning_effort: e1 }]; if (e2) v.push({ reasoning_effort: e2 }); v.push({});
  return v;
}

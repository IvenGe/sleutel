// Sending a message and receiving the reply as it is written.
import { $, uid } from '../core/dom.js';
import { capEffort, PROVIDERS, tierOf, toolsOk } from '../core/providers.js';
import { app } from '../core/app.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { answerOf, current, plainText, projectById, splitThink } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { stepsEl } from '../ui/steps.js';
import { modelList, modelName } from './models.js';
import { apiError, explain, headers } from './api.js';
import { allowedOptions, routeQuestion, routerModel, shortenHistory } from './router.js';
import { effortVariants, toApiMessages, toResponsesInput } from './formats.js';
import { systemText } from './system.js';
import { stripV, tailFrom } from './versions.js';
import { renderProse } from '../ui/markdown.js';
import { renderList } from '../ui/sidebar.js';
import { nearBottom, paintTop, toBottom } from '../ui/thread.js';
import { renderAll } from '../ui/navigation.js';
import { autosize } from '../ui/composer.js';
import { detectNames, limitSignal, MASK_HINT, maskCount, maskFiles, maskMessages, maskOn, maskText, scanAttachments, unmaskText } from '../features/mask.js';
import { runCouncil } from '../features/council.js';
import { makePlan, planNote } from '../features/plan.js';
import { speak } from '../features/voice.js';
import { canvasNote } from '../features/canvas.js';
import { MEMORY_HINT, memoryAfter } from '../features/memory.js';
import { knowledgeNote } from '../features/kb.js';
import { readLinks } from '../features/links.js';
import { startCompare } from '../features/compare.js';
import { addSpend } from '../features/costs.js';
import { sandboxReady, sbxInfo, sbxLoad } from '../sandbox/api.js';
import { RUN_TOOL, SANDBOX_MAX_ROUNDS, sandboxHint, sandboxTool } from '../sandbox/tool.js';
import { openSettings } from '../ui/settings.js';

export async function submit() {
  if (app.streaming) { app.streaming.controller.abort(); return; }
  const input = $('input'), text = input.value.trim();
  if (!text && !app.pendingFiles.length) return;
  if (!ready(S.provider)) { openSettings(); return; }
  if (!S.model) { toast('No model found on your local server. Load one there, then check the connection in Settings.'); return; }
  let chat = current();
  if (!chat) { chat = { id: uid(), title: (text || app.pendingFiles[0].name).slice(0, 48), pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [] }; if (app.privateNext) { chat.private = true; app.privateNext = false; } const pid = app.draftProject || app.filterProject; if (pid && projectById(pid)) chat.projectId = pid; app.draftProject = null; app.chats.push(chat); app.currentId = chat.id; }
  const content = app.pendingFiles.map(f => f.block);
  if (text) content.push({ type: 'text', text });
  chat.messages.push({ role: 'user', content });
  input.value = ''; autosize(); app.pendingFiles = [];
  if (S.planMode && !chat.private) await makePlan(chat); else await runAssistant(chat);
}
export async function retry(chat, opts) {
  if (app.streaming) return;
  const last = chat.messages[chat.messages.length - 1];
  let keep = null, at = -1;
  if (last && last.role === 'assistant') { at = chat.messages.length - 1; keep = last.versions ? last.versions.slice() : []; keep[last.versions ? last.vi : 0] = tailFrom(chat, at); chat.messages.pop(); }
  if (keep) {                                                                       // the new reply becomes version n+1 of this answer
    const u0 = chat.messages[chat.messages.length - 1];
    if (u0 && u0.planStep && chat.plan) opts = { ...(opts || {}), planNote: planNote(chat.plan, u0.planStep - 1) };
    await runAssistant(chat, opts);
    const nm = chat.messages[at];
    if (nm && nm.role === 'assistant') { keep.push([stripV(nm)]); chat.messages[at] = { ...stripV(nm), versions: keep, vi: keep.length - 1 }; saveChats(); renderAll(); }
    return;
  }
  const u = chat.messages[chat.messages.length - 1];
  if (u && u.planStep && chat.plan) opts = { ...(opts || {}), planNote: planNote(chat.plan, u.planStep - 1) };
  await runAssistant(chat, opts);
}
export async function runAssistant(chat, opts = {}) {
  let prov = S.provider, model = S.model, routed = false, routeWeb = false, level = 3;
  const history = chat.messages.slice();
  const msg = { role: 'assistant', content: [{ type: 'text', text: '' }], provider: prov, model, pending: true, steps: [], sources: [] };
  chat.messages.push(msg); chat.updatedAt = Date.now();
  const controller = new AbortController();
  app.streaming = { controller, chatId: chat.id };
  renderAll(); toBottom();

  let raf = 0;
  const paint = () => {
    raf = 0;
    if (app.currentId !== chat.id) return;
    const node = $('thread').lastElementChild; if (!node || !node._prose) return;
    const stick = nearBottom();
    const fresh = stepsEl(msg, true); node._steps.replaceWith(fresh); node._steps = fresh;
    const shown = answerOf(msg);
    if (shown) {
      renderProse(node._prose, unmaskText(chat, shown), false);
      const lastBlock = node._prose.lastElementChild;
      if (lastBlock && !lastBlock.classList.contains('code')) (lastBlock.tagName === 'UL' || lastBlock.tagName === 'OL' ? lastBlock.lastElementChild || lastBlock : lastBlock).insertAdjacentHTML('beforeend', ' <span class="caret"></span>');
    }
    if (stick) toBottom();
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(paint); };
  const step = st => { msg.steps.push(st); queue(); return st; };
  const addSource = c => { if (c && /^https?:/i.test(c.url || '') && !msg.sources.some(x => x.url === c.url)) msg.sources.push({ url: c.url, title: c.title || c.url }); };
  const pretty = v => { try { return JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v, null, 2).slice(0, 3000); } catch { return String(v || '').slice(0, 3000); } };

  try {
    await readLinks(chat, history, step, queue, controller.signal);
    // Save tokens: let the local model decide whether it can answer itself or the question has to go to the cloud model.
    const frontierName = modelName(prov, model);
    if (opts.forceFrontier) step({ t: 'route', label: `Sent to ${frontierName}`, reason: 'because you asked for it', done: true });
    else if (S.saveTokens && prov !== 'local' && ready('local') && routerModel()) {
      const lastUser = history[history.length - 1] || { content: [] };
      const rule = S.research ? 'research needs the cloud model' : S.connectors.some(c => c.on) ? 'connectors need the cloud model'
        : lastUser.content.some(b => b.type === 'document') ? 'the local model cannot read PDF files' : lastUser.content.some(b => b.type === 'image') ? 'the message has an image' : '';
      const options = allowedOptions(), cloud = options.filter(o => o.prov !== 'local');
      const st = step({ t: 'route', label: 'Asking your local model who should answer', reason: '' });
      let d;
      if (!cloud.length) d = { pick: { prov, model }, web: false, reason: 'no cloud models allowed, using your chosen model' };
      else if (rule) d = { pick: cloud[cloud.length - 1], web: false, reason: rule };
      else { try { d = await routeQuestion(history, controller.signal, options); } catch (e) { if (e.name === 'AbortError') throw e; d = { pick: cloud[cloud.length - 1], web: false, reason: 'the local model did not respond' }; } }
      if (d.web && S.saveWeb && !toolsOk(d.pick.prov)) { const alt = cloud.find(o => toolsOk(o.prov) && o.tier >= d.pick.tier) || cloud.find(o => toolsOk(o.prov)); if (alt) d.pick = alt; }
      routed = true;
      if (d.pick.prov === 'local') { prov = 'local'; model = routerModel(); st.label = 'Answered by your local model'; S.saved.local++; }
      else {
        prov = d.pick.prov; model = d.pick.model; level = tierOf(model);
        st.label = `Sent to ${modelName(prov, model)}${prov !== S.provider ? ` (${PROVIDERS[prov].name})` : ''}`; routeWeb = d.web && S.saveWeb && toolsOk(prov);
        if (routeWeb && !S.webSearch && !S.research) st.label += ', with web search';
        S.saved.frontier++;
      }
      st.reason = d.reason; st.done = true; msg.provider = prov; msg.model = model; msg.routed = d.pick.prov === 'local' ? 'local' : 'cloud'; saveSettings(); queue();
    }
    // Extreme saving: the local model shortens the earlier conversation, so the cloud model reads notes instead of the whole history.
    let sendChat = chat, lean = false;
    if (S.saveTokens && S.saveExtreme && prov !== 'local' && ready('local') && routerModel()) {
      lean = true;
      const st = step({ t: 'route', label: 'Shortening the conversation on your computer', reason: '' });
      try {
        const cut = await shortenHistory(chat, history, controller.signal);
        if (cut) { sendChat = { ...chat, messages: cut.messages }; st.label = 'Shortened the conversation on your computer'; st.reason = `about ${cut.before.toLocaleString()} → ${cut.after.toLocaleString()} tokens`; S.saved.trimmed = (S.saved.trimmed || 0) + Math.max(0, cut.before - cut.after); saveSettings(); }
        else { st.label = 'Sent as it is'; st.reason = 'too short to shorten'; }
      } catch (e) { if (e.name === 'AbortError') throw e; st.label = 'Sent in full'; st.reason = 'the local model could not shorten it'; }
      st.done = true; queue();
    }
    const web = toolsOk(prov) && (S.webSearch || S.research || routeWeb), conns = toolsOk(prov) ? S.connectors.filter(c => c.on && c.url) : [];
    if (!routed && !toolsOk(prov) && (S.webSearch || S.research || S.connectors.some(c => c.on))) toast('Web search and connectors work with Claude and OpenAI models. This reply is written without them.');
    // Three request formats: Anthropic Messages, OpenAI Responses (needed for OpenAI tools), and OpenAI-style chat completions.
    const api = prov === 'anthropic' ? 'anthropic' : prov === 'openai' && (web || conns.length) ? 'responses' : 'chat';
    // Privacy mask: find names with the local model, then replace private values before anything leaves this device.
    if (maskOn(chat, prov)) {
      const last = history[history.length - 1], lastText = last ? plainText(last) : '';
      const st = step({ t: 'route', label: 'Masking private values', reason: '' });
      if (S.mask.detect && ready('local') && lastText) { st.reason = 'your local model looks for names'; queue(); try { const found = await detectNames(chat, lastText, limitSignal(controller.signal, 45000)); if (found.length) chat.maskWords = [...new Set([...(chat.maskWords || []), ...found])]; } catch (e) { if (e.name === 'AbortError') throw e; } }
      const hadFiles = sendChat.messages.some(m => (m.content || []).some(b => b.type === 'document' || b.type === 'image'));
      const say = t => { st.reason = t; queue(); };
      sendChat = await maskFiles(chat, sendChat, say);
      let slowNote = ''; try { slowNote = await scanAttachments(chat, controller.signal, say); } catch (e) { if (e.name === 'AbortError') throw e; }
      const before = maskCount(chat); maskText(chat, lastText);
      sendChat.messages.forEach(m => (m.content || []).forEach(b => { if (b.type === 'text' && b.fileName) maskText(chat, b.text); }));
      const now = maskCount(chat);
      const held = sendChat.messages.reduce((n, m) => n + (m.content || []).filter(b => b.type === 'text' && /was not sent: the privacy mask/.test(b.text || '')).length, 0);
      st.label = now ? `Masked ${now} private value${now === 1 ? '' : 's'}` : 'Nothing private found to mask';
      st.reason = [now > before ? `${now - before} new` : '', hadFiles ? 'PDFs read on your device' : '', held ? `${held} file${held === 1 ? '' : 's'} not sent` : '', slowNote].filter(Boolean).join(', '); st.done = true; queue();
    }
    const councilNote = S.council.on && !opts.noCouncil ? await runCouncil(chat, sendChat, step, queue, controller.signal) : '';
    let sys = systemText(chat, lean, plainText(history[history.length - 1] || { content: [] }));
    if (councilNote) sys = [sys, councilNote].filter(Boolean).join('\n\n');
    if (opts.planNote) sys = [sys, opts.planNote].filter(Boolean).join('\n\n');
    if (chat.canvas && chat.canvas.open) sys = [sys, canvasNote(chat)].filter(Boolean).join('\n\n');
    const kbNote = await knowledgeNote(chat, history, step, queue, prov, controller.signal); if (kbNote) sys = [sys, kbNote].join('\n\n');
    if (S.memory.on && !chat.private && !opts.planNote) sys = [sys, MEMORY_HINT].join('\n\n');
    if (S.compare.on && !opts.planNote && !opts.noCompare) startCompare(chat, msg, sendChat, sys, prov, model, controller.signal);
    if (maskOn(chat, prov)) sys = [maskText(chat, sys), MASK_HINT].filter(Boolean).join('\n\n');
    const sbx = sandboxReady(chat, prov) && !opts.noTools;
    if (sbx) {
      // The hint names what the server offers; wait for that the first time, but never long.
      if (sbxInfo) sbxLoad(); else await Promise.race([sbxLoad(), new Promise(r => setTimeout(r, 2500))]);
      sys = [sys, sandboxHint(chat)].filter(Boolean).join('\n\n');
    }
    const effort = routed && prov !== 'local' ? capEffort(S.effort, level) : S.effort, okKey = `${api}:${model}:${effort}`;
    let common, url = baseOf(prov), head = headers(prov, keyOf(prov));
    if (api === 'anthropic') {
      url += '/messages';
      const tools = [];
      if (web) tools.push({ type: 'web_search_20250305', name: 'web_search', max_uses: S.research ? 20 : lean ? 3 : 5 });
      conns.forEach(c => tools.push({ type: 'mcp_toolset', mcp_server_name: c.name }));
      if (sbx) tools.push({ name: RUN_TOOL.name, description: RUN_TOOL.description, input_schema: RUN_TOOL.parameters });
      common = { model, stream: true, ...(sys ? { system: sys } : {}), ...(tools.length ? { tools } : {}) };
      if (conns.length) { common.mcp_servers = conns.map(c => ({ type: 'url', url: c.url, name: c.name, ...(c.token ? { authorization_token: c.token } : {}) })); head = { ...head, 'anthropic-beta': 'mcp-client-2025-11-20' }; }
    } else if (api === 'responses') {
      url += '/responses';
      const tools = [];
      if (web) tools.push({ type: 'web_search' });
      conns.forEach(c => tools.push({ type: 'mcp', server_label: c.name, server_url: c.url, require_approval: 'never', ...(c.token ? { authorization: c.token } : {}) }));
      if (sbx) tools.push({ type: 'function', name: RUN_TOOL.name, description: RUN_TOOL.description, parameters: RUN_TOOL.parameters });
      common = { model, stream: true, store: false, input: maskMessages(chat, prov, toResponsesInput(sendChat)), tools, ...(sys ? { instructions: sys } : {}) };
    } else {
      url += '/chat/completions';
      common = { model, stream: true, stream_options: { include_usage: true }, messages: [...(sys ? [{ role: 'system', content: sys }] : []), ...maskMessages(chat, prov, toApiMessages(sendChat, prov))] };
      if (sbx) common.tools = [{ type: 'function', function: RUN_TOOL }];
    }
    const baseMessages = api === 'anthropic' ? maskMessages(chat, prov, toApiMessages(sendChat, prov)) : null;
    // Not every model knows every effort level. Try the full request first, then simpler ones, and remember what worked.
    const tries = effortVariants(api, effort);
    let vi = Math.min(S.effortOk[okKey] || 0, tries.length - 1);
    const open = async carry => {
      for (;; vi++) {
        const body = { ...common, ...tries[vi] };
        if (api === 'anthropic') body.messages = [...baseMessages, ...extra, ...(carry.length ? [{ role: 'assistant', content: carry }] : [])];
        const res = await fetch(url, { method: 'POST', headers: head, body: JSON.stringify(body), signal: controller.signal });
        if (res.ok) return res;
        const err = await apiError(res, prov);
        if (vi >= tries.length - 1 || (res.status !== 400 && res.status !== 422) || !/effort|think|reason|output_config|max_tokens|param|support|unknown|unrecognized|extra|invalid|summary/i.test(err.message)) throw err;
      }
    };

    msg.usage = { in: 0, out: 0 };
    let outDone = 0, roundOut = 0, thinkNow = null;
    const byId = {};                                   // tool call id -> its step
    let extra = [], tcalls = [], fcalls = [], roundThink = '';   // tool use: earlier rounds (Anthropic), calls of this round (chat / responses)
    let blocks = [];                                   // Anthropic: the content blocks of this round, kept to hand back after a pause
    const onAnthropic = ev => {
      if (ev.type === 'message_start') { const u = ev.message?.usage || {}; msg.usage.in += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); roundOut = 0; }
      else if (ev.type === 'content_block_start') {
        const b = JSON.parse(JSON.stringify(ev.content_block || {})); blocks[ev.index] = b; b._json = '';
        if (b.type === 'thinking') b._step = step({ t: 'think', text: b.thinking || '' });
        else if (b.type === 'server_tool_use') b._step = byId[b.id] = step(b.name === 'web_search' ? { t: 'search', query: '', results: [] } : { t: 'tool', server: '', name: b.name, input: '' });
        else if (b.type === 'mcp_tool_use') b._step = byId[b.id] = step({ t: 'tool', server: b.server_name || '', name: b.name, input: '' });
        else if (b.type === 'tool_use') b._step = byId[b.id] = step({ t: 'cmd', command: '' });
        else if (b.type === 'web_search_tool_result') { const st = byId[b.tool_use_id]; if (st) { if (Array.isArray(b.content)) st.results = b.content.filter(r => r.type === 'web_search_result').map(r => ({ title: r.title || r.url, url: r.url })); else st.error = (b.content && b.content.error_code) || 'error'; st.done = true; } queue(); }
        else if (b.type === 'mcp_tool_result') { const st = byId[b.tool_use_id]; if (st) { st.output = (Array.isArray(b.content) ? b.content.map(c => c.text || '').join('\n') : String(b.content || '')).slice(0, 4000); st.error = b.is_error ? 'error' : ''; st.done = true; } queue(); }
        else if (b.type === 'text' && b.text) { msg.content[0].text += b.text; queue(); }
      }
      else if (ev.type === 'content_block_delta') {
        const d = ev.delta || {}, b = blocks[ev.index] || {};
        if (d.type === 'text_delta') { b.text = (b.text || '') + d.text; msg.content[0].text += d.text; queue(); }
        else if (d.type === 'thinking_delta') { b.thinking = (b.thinking || '') + (d.thinking || ''); if (b._step) b._step.text += d.thinking || ''; queue(); }
        else if (d.type === 'signature_delta') b.signature = (b.signature || '') + (d.signature || '');
        else if (d.type === 'input_json_delta') b._json += d.partial_json || '';
        else if (d.type === 'citations_delta') { (b.citations = b.citations || []).push(d.citation); addSource(d.citation); }
      }
      else if (ev.type === 'content_block_stop') {
        const b = blocks[ev.index]; if (!b) return;
        if (b._json) { try { b.input = JSON.parse(b._json); } catch {} }
        if (b._step && b._step.t === 'search') b._step.query = (b.input && b.input.query) || '';
        else if (b._step && b._step.t === 'tool') b._step.input = pretty(b.input);
        else if (b._step && b._step.t === 'cmd') { if (!b.input) b.input = {}; b._step.command = unmaskText(chat, String(b.input.command || '')); }
        if (b._step && b._step.t === 'think') b._step.done = true;
        queue();
      }
      else if (ev.type === 'message_delta') { if (ev.usage?.output_tokens != null) { roundOut = ev.usage.output_tokens; msg.usage.out = outDone + roundOut; } if (ev.delta?.stop_reason) msg.stopReason = ev.delta.stop_reason; }
      else if (ev.type === 'error') { const e = new Error(ev.error?.message || 'The reply was interrupted.'); if (ev.error?.type === 'overloaded_error') e.status = 529; throw e; }
    };
    const onResponses = ev => {
      const t = ev.type || '';
      if (t === 'response.output_text.delta' || t === 'response.refusal.delta') { msg.content[0].text += ev.delta || ''; queue(); }
      else if (t === 'response.reasoning_summary_text.delta') { const k = `${ev.item_id}:${ev.summary_index}`; (byId[k] = byId[k] || step({ t: 'think', text: '' })).text += ev.delta || ''; queue(); }
      else if (t === 'response.output_item.added' && ev.item && ev.item.type !== 'function_call') {
        if (ev.item.type === 'web_search_call') byId[ev.item.id] = step({ t: 'search', query: '', results: [] });
        if (ev.item.type === 'mcp_call') byId[ev.item.id] = step({ t: 'tool', server: ev.item.server_label || '', name: ev.item.name || '', input: '' });
      }
      else if (t === 'response.output_item.done' && ev.item && ev.item.type !== 'function_call') {
        const it = ev.item, st = byId[it.id]; if (!st) return;
        if (it.type === 'web_search_call') { const a = it.action || {}; st.query = a.query || (a.queries || []).join(', ') || a.url || ''; if (Array.isArray(a.sources)) st.results = a.sources.filter(x => x.url).map(x => ({ url: x.url, title: x.title || x.url })); }
        if (it.type === 'mcp_call') { st.input = pretty(it.arguments); st.output = String(it.output || '').slice(0, 4000); st.error = it.error ? 'error' : ''; }
        st.done = true; queue();
      }
      else if (t === 'response.output_item.added' && ev.item && ev.item.type === 'function_call') { byId[ev.item.id] = step({ t: 'cmd', command: '' }); queue(); }
      else if (t === 'response.output_item.done' && ev.item && ev.item.type === 'function_call') { fcalls.push({ call_id: ev.item.call_id, name: ev.item.name, arguments: ev.item.arguments || '{}', st: byId[ev.item.id] }); }
      else if (t === 'response.output_text.annotation.added') { if (ev.annotation && ev.annotation.type === 'url_citation') addSource(ev.annotation); }
      else if (t === 'response.completed' || t === 'response.incomplete') {
        const r = ev.response || {}, u = r.usage || {}; msg.usage.in = u.input_tokens || 0; msg.usage.out = u.output_tokens || 0;
        if (t === 'response.incomplete') msg.stopReason = (r.incomplete_details && r.incomplete_details.reason) === 'max_output_tokens' ? 'max_tokens' : 'refusal';
      }
      else if (t === 'response.failed') throw new Error(ev.response?.error?.message || 'The reply failed.');
      else if (t === 'error') throw new Error(ev.message || ev.error?.message || 'The reply was interrupted.');
    };
    const onChat = ev => {
      if (ev.error) throw new Error(ev.error.message || 'The reply was interrupted.');
      if (ev.usage) { msg.usage.in = ev.usage.prompt_tokens || 0; msg.usage.out = ev.usage.completion_tokens || 0; }
      const ch = ev.choices && ev.choices[0]; if (!ch) return;
      const d = ch.delta || {}, rc = d.reasoning_content || d.reasoning;
      if (Array.isArray(d.tool_calls)) d.tool_calls.forEach(tc => { const k = tc.index || 0, c = tcalls[k] || (tcalls[k] = { id: '', name: '', args: '', st: step({ t: 'cmd', command: '' }) }); if (tc.id) c.id = tc.id; if (tc.function) { if (tc.function.name) c.name += tc.function.name; if (tc.function.arguments) c.args += tc.function.arguments; } queue(); });
      if (typeof rc === 'string' && rc) roundThink += rc;
      if (typeof rc === 'string' && rc) { if (!thinkNow) thinkNow = step({ t: 'think', text: '' }); thinkNow.text += rc; queue(); }
      if (d.content) { if (thinkNow) { thinkNow.done = true; thinkNow = null; } msg.content[0].text += d.content; queue(); }
      if (ch.finish_reason) msg.stopReason = ch.finish_reason === 'length' ? 'max_tokens' : ch.finish_reason === 'content_filter' ? 'refusal' : ch.finish_reason;
    };
    const onEvent = api === 'anthropic' ? onAnthropic : api === 'responses' ? onResponses : onChat;
    const handle = frame => {
      const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (!data || data === '[DONE]') return;
      let ev; try { ev = JSON.parse(data); } catch { return; }
      onEvent(ev);
    };

    let carry = [], drops = 0, toolRounds = 0;
    for (let round = 0; ; round++) {
      blocks = [];
      const textBefore = msg.content[0].text, stepsBefore = msg.steps.length, t0 = Date.now();
      try {
      const res = await open(carry);
      if (round === 0) {
        if (S.effortOk[okKey] !== vi) { S.effortOk[okKey] = vi; saveSettings(); }
        const used = tries[vi]; msg.effort = (used.output_config && used.output_config.effort) || used.reasoning_effort || (used.reasoning && used.reasoning.effort) || '';
      }
      const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        buf = (buf + dec.decode(value || new Uint8Array(), { stream: !done })).replace(/\r\n/g, '\n');
        let cut;
        while ((cut = buf.indexOf('\n\n')) > -1) { const frame = buf.slice(0, cut); buf = buf.slice(cut + 2); handle(frame); }
        if (done) { if (buf.trim()) handle(buf); break; }
      }
      if ((api === 'anthropic' || (api === 'chat' && prov !== 'local' && !tcalls.length)) && !msg.stopReason && !controller.signal.aborted) throw Object.assign(new Error('The stream ended before the reply was finished.'), { name: 'TypeError' });
      } catch (e) {
        const dropped = e.name !== 'AbortError' && !e.status && !controller.signal.aborted && (e.name === 'TypeError' || /network|fetch|terminated|load failed|connection|stream|ended/i.test(e.message || ''));
        if (!dropped) throw e;
        const secs = Math.round((Date.now() - t0) / 1000);
        if (drops >= 2) { e.dropped = secs; throw e; }
        drops++; msg.content[0].text = textBefore; msg.steps.length = stepsBefore; roundOut = 0; thinkNow = null; delete msg.stopReason; tcalls = []; fcalls = []; roundThink = '';
        step({ t: 'route', label: 'The connection dropped, trying again', reason: `after ${secs} s, attempt ${drops + 1} of 3`, done: true });
        await new Promise(r => setTimeout(r, 1500 * drops));
        round--; continue;
      }
      outDone += roundOut; roundOut = 0;
      if (sbx) {
        let calls = [];
        if (api === 'anthropic' && msg.stopReason === 'tool_use') calls = blocks.filter(b => b && b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, input: b.input || {}, st: b._step }));
        else if (api === 'chat' && tcalls.length) calls = tcalls.filter(Boolean).map(c => { let input = {}; try { input = JSON.parse(c.args || '{}'); } catch {} c.st.command = unmaskText(chat, String(input.command || '')); return { id: c.id, name: c.name, input, st: c.st, args: c.args }; });
        else if (api === 'responses' && fcalls.length) calls = fcalls.map(f => { let input = {}; try { input = JSON.parse(f.arguments); } catch {} if (f.st) f.st.command = unmaskText(chat, String(input.command || '')); return { id: f.call_id, name: f.name, input, st: f.st || step({ t: 'cmd', command: '' }), args: f.arguments }; });
        if (calls.length) {
          toolRounds++;
          const limit = toolRounds > SANDBOX_MAX_ROUNDS;
          const results = [];
          for (const c of calls) results.push(limit ? `Not run: the limit of ${SANDBOX_MAX_ROUNDS} command rounds for one reply was reached. Give your answer now with what you have.` : await sandboxTool(chat, prov, c, controller.signal, queue, msg));
          const roundText = msg.content[0].text.slice(textBefore.length);
          if (api === 'anthropic') {
            extra.push({ role: 'assistant', content: carry.concat(blocks.filter(Boolean).map(({ _step, _json, ...b }) => b).filter(b => b.type !== 'text' || b.text)) }, { role: 'user', content: calls.map((c, k) => ({ type: 'tool_result', tool_use_id: c.id, content: results[k] })) });
            carry = [];
          } else if (api === 'chat') {
            common.messages.push({ role: 'assistant', content: roundText || null, tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } })), ...(prov === 'deepseek' && roundThink ? { reasoning_content: roundThink } : {}) },
              ...calls.map((c, k) => ({ role: 'tool', tool_call_id: c.id, content: results[k] })));
          } else {
            common.input.push(...(roundText ? [{ role: 'assistant', content: roundText }] : []), ...calls.map(c => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.args || '{}' })), ...calls.map((c, k) => ({ type: 'function_call_output', call_id: c.id, output: results[k] })));
          }
          tcalls = []; fcalls = []; roundThink = ''; delete msg.stopReason;
          if (msg.content[0].text && !/\n\n$/.test(msg.content[0].text)) msg.content[0].text += '\n\n';
          if (limit && toolRounds > SANDBOX_MAX_ROUNDS + 1) break;
          continue;
        }
      }
      // A long search turn can pause; hand the work so far back and let the model continue.
      if (api === 'anthropic' && msg.stopReason === 'pause_turn' && round < 6) { carry = carry.concat(blocks.filter(Boolean).map(({ _step, _json, ...b }) => b).filter(b => b.type !== 'text' || b.text)); delete msg.stopReason; continue; }
      break;
    }
  } catch (e) {
    if (e.name === 'AbortError') msg.stopped = true; else msg.error = explain(e, prov);
  } finally {
    if (raf) cancelAnimationFrame(raf);
    if (chat.maskMap) { msg.content.forEach(b => { if (b.text) b.text = unmaskText(chat, b.text); }); if (msg.reasoning) msg.reasoning = unmaskText(chat, msg.reasoning); (msg.steps || []).forEach(st => { if (st.text) st.text = unmaskText(chat, st.text); }); }
    delete msg.pending; app.streaming = null; chat.updatedAt = Date.now();
    try { memoryAfter(chat, msg); } catch {}
    msg.steps.forEach(st => { st.done = true; }); if (!msg.steps.length) delete msg.steps; if (!msg.sources.length) delete msg.sources;
    if (msg.usage && !msg.usage.in && !msg.usage.out) delete msg.usage;
    if (msg.usage) addSpend(msg.provider || prov, msg.model || model, msg.usage);
    saveChats();
    const stick = nearBottom();
    if (app.chats.includes(chat)) { renderAll(); if (stick) toBottom(); }
  }
  if (S.voice && S.voice.autoRead && !msg.error && !msg.stopped && answerOf(msg) && app.currentId === chat.id) speak(msg, true);
  if (!chat.titled && !msg.error && answerOf(msg) && app.chats.includes(chat)) nameChat(chat);
}
async function nameChat(chat) {
  chat.titled = true;
  if (!S.autoTitle) { saveChats(); return; }
  try {
    const last = chat.messages[chat.messages.length - 1], p = last.provider || S.provider, P = PROVIDERS[p];
    if (!ready(p)) return;
    const small = (modelList(p).find(m => P.small.test(m.id)) || { id: last.model }).id;
    const first = (maskOn(chat, p) ? maskText(chat, plainText(chat.messages[0])) : plainText(chat.messages[0])).slice(0, 1200) || 'A conversation about attached files';
    const reply = (maskOn(chat, p) ? maskText(chat, answerOf(last)) : answerOf(last)).slice(0, 600);
    const sys = 'You name conversations. Reply with a title of 2 to 6 words in the same language as the user message. No quotes, no final punctuation, nothing else.';
    const ask = `User message:\n${first}\n\nStart of the reply:\n${reply}\n\nTitle:`;
    const body = p === 'anthropic' ? { model: small, max_tokens: 30, system: sys, messages: [{ role: 'user', content: ask }] }
      : { model: small, messages: [{ role: 'system', content: sys }, { role: 'user', content: ask }], ...(p === 'deepseek' ? { thinking: { type: 'disabled' }, max_tokens: 40 } : {}) };
    const res = await fetch(baseOf(p) + (p === 'anthropic' ? '/messages' : '/chat/completions'), { method: 'POST', headers: headers(p, keyOf(p)), body: JSON.stringify(body) });
    if (!res.ok) return;
    const j = await res.json();
    if (j.choices) j.content = [{ text: j.choices[0]?.message?.content || '' }];
    const t = splitThink((j.content || []).map(b => b.text || '').join('')).text.trim().replace(/^["'“”]+|["'“”.]+$/g, '').split('\n')[0].slice(0, 70);
    if (t && app.chats.includes(chat)) { chat.title = unmaskText(chat, t); saveChats(); renderList(); paintTop(); }
  } catch {} finally { saveChats(); }
}

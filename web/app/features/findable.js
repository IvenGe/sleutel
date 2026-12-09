// What Models & keys in Settings (features/services.js) knows before it asks anything: the services that are added with
// one key, the model servers Detect looks for, which addresses are on this computer, and the agent programs
// ("harnesses") it knows. Data and plain functions only, so that they can be checked without a browser
// (test/unit/services.test.js).

// Services that are added under "Add a service" with one key (their name, what they bring and where a key is got are
// in core/providers.js). A service with a model adds that model to the menu: the one it comes with.
export const CARDS = [
  { id: 'gemini', service: 'gemini' },
  { id: 'openrouter', service: 'openrouter', model: { id: 'moonshotai/kimi-k3.1-pro', name: 'Kimi K3.1 Pro' } },
];

// Model servers that run on a computer of their own, at the port they use unless told otherwise. sure: nothing else
// is likely to listen there, so a server that does not let this page in is still named.
export const LOCAL_SERVERS = [
  { name: 'Ollama', port: 11434, sure: true, opening: 'Start Ollama with OLLAMA_ORIGINS=* (or the address of this page) so that it lets this page connect.' },
  { name: 'LM Studio', port: 1234, sure: true, opening: 'Turn on “Enable CORS” in the server settings of LM Studio.' },
  { name: 'Jan', port: 1337, sure: true, opening: 'Allow this page under the CORS settings of the local API server of Jan.' },
  { name: 'GPT4All', port: 4891, sure: true, opening: 'Turn on the local API server of GPT4All and allow this page to connect.' },
  { name: 'KoboldCpp', port: 5001, sure: true, opening: 'Start KoboldCpp so that it lets this page connect.' },
  { name: 'llama.cpp or LocalAI', port: 8080 }, { name: 'vLLM', port: 8000 }, { name: 'text-generation-webui', port: 5000 },
];
// Whether an address (as typed, or as core/providers.js addressOf makes it) is on this computer: localhost, 127.x.x.x,
// [::1], 0.0.0.0 or a name that ends in .local. A server there can be the local model, which is free and private.
export function onThisComputer(address) {
  const v = String(address || '').trim(); if (!v) return false;
  let host; try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : 'http://' + v).hostname.toLowerCase(); } catch { return false; }
  return host === 'localhost' || host.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(host) || host === '[::1]' || host === '0.0.0.0' || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/.test(host);
}
// The ids of the models a server lists (GET /v1/models), whatever else the answer holds.
export const modelIdsOf = j => (j && Array.isArray(j.data) ? j.data : []).map(m => m && m.id).filter(x => typeof x === 'string' && x !== '');

// Agent programs that can run on the sandbox computer: the command, and the package that brings it, as an environment
// lists its packages (Settings › Automation).
export const HARNESSES = [
  { cmd: 'claude', name: 'Claude Code', pkg: ['npm', '@anthropic-ai/claude-code'], example: 'claude -p "Say hello"' },
  { cmd: 'codex', name: 'Codex CLI', pkg: ['npm', '@openai/codex'], example: 'codex exec "Say hello"' },
  { cmd: 'gemini', name: 'Gemini CLI', pkg: ['npm', '@google/gemini-cli'], example: 'gemini -p "Say hello"' },
  { cmd: 'qwen', name: 'Qwen Code', pkg: ['npm', '@qwen-code/qwen-code'], example: 'qwen -p "Say hello"' },
  { cmd: 'opencode', name: 'OpenCode', pkg: ['npm', 'opencode-ai'], example: 'opencode run "Say hello"' },
  { cmd: 'crush', name: 'Crush', pkg: ['npm', '@charmland/crush'] },
  { cmd: 'aider', name: 'Aider', pkg: ['pip', 'aider-chat'], example: 'aider --message "Say hello"' },
  { cmd: 'kimi', name: 'Kimi CLI', pkg: ['pip', 'kimi-cli'] },
  { cmd: 'goose', name: 'Goose' },
];
// The name of a package as an environment lists it, without the version: @openai/codex@1.2 -> @openai/codex,
// aider-chat==0.86 -> aider-chat. (The @ that starts a scoped npm name stays.)
const packageName = x => String(x).trim().toLowerCase().replace(/(?<=.)[@=<>~![\s].*$/, '');
// The harnesses the environments bring by their packages: [{ harness, env }].
export const harnessesIn = envs => (Array.isArray(envs) ? envs : []).flatMap(e => HARNESSES
  .filter(h => h.pkg && e && Array.isArray(e[h.pkg[0]]) && e[h.pkg[0]].some(x => packageName(x) === h.pkg[1]))
  .map(h => ({ harness: h, env: e })));
// The command that names the harnesses a sandbox has, one "command path" per line, and what it printed: [{ harness, at }].
export const HARNESS_PROBE = `for c in ${HARNESSES.map(h => h.cmd).join(' ')}; do p=$(command -v "$c" 2>/dev/null) && echo "$c $p"; done; true`;
export const harnessesFrom = out => String(out || '').split('\n').map(l => l.trim().split(/\s+/))
  .map(([cmd, at]) => ({ harness: HARNESSES.find(h => h.cmd === cmd), at }))
  .filter((x, i, all) => x.harness && x.at && x.at.startsWith('/') && all.findIndex(y => y.harness === x.harness) === i);

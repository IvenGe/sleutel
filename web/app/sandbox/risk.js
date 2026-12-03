// Commands that deserve a second look before they run.
import { envNet } from './envs.js';

/* ---- asking before a command runs ---- */
// With "risky", Sleutel asks for commands that reach outside the sandbox or throw away work that is kept. The list
// is a help, not a guarantee: a command can do these things in ways no list can see. "Always" asks for every command.
const RISKS = [
  ['out', /\bgit\s+(push|send-email)\b/, 'pushes to a git server'],
  ['out', /\b(curl|wget|http|https|xh)\b[^|;&\n]*\s(-X\s*(POST|PUT|PATCH|DELETE)|--request[= ]\s*(POST|PUT|PATCH|DELETE)|-d\b|--data\S*|-F\b|--form\S*|-T\b|--upload-file|--post-data|--post-file|--body-data|--body-file|--method)/i, 'sends data to a website'],
  ['out', /\b(scp|sftp|rsync|ssh|nc|ncat|netcat|telnet|ftp|lftp)\s/, 'connects to another computer'],
  ['out', /\b(npm|pnpm|yarn)\s+publish\b|\btwine\s+upload\b|\bcargo\s+publish\b|\bgh\s+\w+\s+(create|merge|delete|close|edit|comment)\b/, 'publishes or changes something online'],
  ['kept', /\brm\s+(-\w+\s+)*-\w*[rR]\w*\s+(-\w+\s+)*(--\s+)?["']?(\/workspace|~|\/home\/sandbox|\$HOME|\.|\*)\/?\*?["']?(\s|;|&|$)/, 'deletes a whole workspace or home folder'],
  ['kept', /\bgit\s+(reset\s+--hard|clean\s+-\w*f)|\bdropdb\b|\bdrop\s+(database|table|schema)\b/i, 'throws work away that cannot be brought back'],
];
export function riskOf(command, e) {
  const out = envNet(e) !== 'none', kept = !!e && e.scope === 'shared';
  const hit = RISKS.find(([kind, re]) => (kind === 'out' ? out : kept) && re.test(command));
  return hit ? hit[2] : '';
}

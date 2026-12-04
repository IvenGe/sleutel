// The instructions that go along with every conversation: the person's own, the project's, the skills that are
// switched on, and hints for what Sleutel can show. The features add their own parts; main.js gives the order.
import { S } from '../core/settings.js';
import { projectById } from '../core/chats.js';

export const LIBS = { pdf: ['https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/pdfmake.min.js', 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/vfs_fonts.js'], pptx: ['https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js'] };
const FILE_HINT = 'This chat app saves files for the user. When you write a file (code, a web page, data, a document), put the complete file in one fenced code block and write the file name after the language on the opening fence, for example: ```python app.py\n\nThe app also builds real Word (.docx), PDF (.pdf), PowerPoint (.pptx) and Excel (.xlsx) files from what you write. When the user asks for one of these, never say you cannot create it and do not suggest Pandoc, copy-pasting or online converters. Write the full content in Markdown inside one fenced code block that opens with four backticks and ends with the wanted file name, for example: ````markdown report.docx or ````markdown report.pdf (four backticks keep code blocks inside the document intact). The app turns the block into that file with a Download button. Headings, lists, tables, bold, italics and links carry over.\n- For .pptx: start with one \'# \' heading for the title slide, then begin every slide with a \'## \' heading; keep to a few short bullets per slide.\n- For .xlsx: either write CSV in a block opened with ```csv name.xlsx, or for several sheets write Markdown with a \'## Sheet name\' heading followed by one table per sheet. Cells may hold formulas such as =SUM(B2:B9).\nAdd at most one short sentence outside the block.';
const RESEARCH_HINT = 'Research mode is on. Treat this request as a research task. Plan what you need to find out, run many web searches from different angles, prefer primary and recent sources, cross-check important claims between sources, and note where sources disagree or where you found nothing. Then write a well-structured report with clear headings and cite your sources. Say plainly what you could not verify.';
export const WANTS_FILE = /docx|word\b|pdf|pptx|powerpoint|presentat|excel|xlsx|spreadsheet|csv|\bfile|bestand|document|download|slides?\b|rapport|report/i;
// A part of the system text: part(chat, { lean, latest }) gives a text, a list of texts, or nothing. lean: the
// conversation was shortened to save tokens, and then a hint is given only when latest (what the person wrote last)
// asks for what it is about. The parts follow each other in the order of the list, an empty line between two.
let parts = [];
export function setSystemParts(list) { parts = list; }
export const ownInstructions = () => S.system.trim();
export function projectInstructions(chat) {
  const pr = chat && projectById(chat.projectId);
  return pr && pr.instructions && pr.instructions.trim() ? `# Project: ${pr.name}\n${pr.instructions.trim()}` : '';
}
export const skillInstructions = () => S.skills.filter(k => k.on && k.instructions.trim()).map(k => `# Skill: ${k.name}\n${k.instructions.trim()}`);
export const researchHint = () => S.research ? RESEARCH_HINT : '';
export const fileHint = (chat, { lean, latest }) => S.fileHint && (!lean || WANTS_FILE.test(latest || '')) ? FILE_HINT : '';
export const leanNote = (chat, { lean }) => lean ? 'Keep the answer as short as completeness allows. No preamble, no repeating the question, no closing offers.' : '';
export function systemText(chat, lean, latest) {
  return parts.flatMap(part => part(chat, { lean, latest })).filter(Boolean).join('\n\n');
}
// The first step of the system text of a reply (chat/turn.js): these parts, for that reply.
export const baseText = (turn, text) => [text, systemText(turn.chat, turn.lean, turn.latest)].filter(Boolean).join('\n\n');

// The instructions that go along with every conversation: the person's own, the project's, the skills that are
// switched on, and hints for what Sleutel can show.
import { S } from '../core/settings.js';
import { projectById } from '../core/chats.js';
import { VISUAL_HINT, WANTS_VISUAL } from '../features/visuals.js';
import { memoryFacts } from '../features/memory.js';
import { CODE_HINT, WANTS_PY } from '../features/python.js';

export const LIBS = { pdf: ['https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/pdfmake.min.js', 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/vfs_fonts.js'], pptx: ['https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js'] };
const FILE_HINT = 'This chat app saves files for the user. When you write a file (code, a web page, data, a document), put the complete file in one fenced code block and write the file name after the language on the opening fence, for example: ```python app.py\n\nThe app also builds real Word (.docx), PDF (.pdf), PowerPoint (.pptx) and Excel (.xlsx) files from what you write. When the user asks for one of these, never say you cannot create it and do not suggest Pandoc, copy-pasting or online converters. Write the full content in Markdown inside one fenced code block that opens with four backticks and ends with the wanted file name, for example: ````markdown report.docx or ````markdown report.pdf (four backticks keep code blocks inside the document intact). The app turns the block into that file with a Download button. Headings, lists, tables, bold, italics and links carry over.\n- For .pptx: start with one \'# \' heading for the title slide, then begin every slide with a \'## \' heading; keep to a few short bullets per slide.\n- For .xlsx: either write CSV in a block opened with ```csv name.xlsx, or for several sheets write Markdown with a \'## Sheet name\' heading followed by one table per sheet. Cells may hold formulas such as =SUM(B2:B9).\nAdd at most one short sentence outside the block.';
const RESEARCH_HINT = 'Research mode is on. Treat this request as a research task. Plan what you need to find out, run many web searches from different angles, prefer primary and recent sources, cross-check important claims between sources, and note where sources disagree or where you found nothing. Then write a well-structured report with clear headings and cite your sources. Say plainly what you could not verify.';
export const WANTS_FILE = /docx|word\b|pdf|pptx|powerpoint|presentat|excel|xlsx|spreadsheet|csv|\bfile|bestand|document|download|slides?\b|rapport|report/i;
// What of the text above the person wrote themselves, or Sleutel remembered for them, one text for each fact, the
// project and each skill. Under the privacy mask the local model reads it for names before it goes out (chat/send.js).
// The name of the project goes out also without instructions: with the passages of its files (features/kb.js).
export function ownTexts(chat) {
  const pr = chat && projectById(chat.projectId);
  return [S.system, ...(memoryFacts(chat) ? S.memory.items.map(x => x.text) : []), pr ? [pr.name, pr.instructions].filter(Boolean).join('\n') : '',
    ...S.skills.filter(k => k.on && k.instructions.trim()).map(k => `${k.name}\n${k.instructions}`)].filter(t => t && String(t).trim());
}
// The part of the instructions that the person wrote, or Sleutel remembered for them (the texts of ownTexts): their own,
// what is remembered, the project's and the skills'. The agents of a discussion get only this (features/council.js runCouncil):
// they talk the question over, and the hints below are for the final answer, which saves files, shows pictures, runs
// code and searches the web.
export function ownSystem(chat) {
  const pr = chat && projectById(chat.projectId), skills = S.skills.filter(k => k.on && k.instructions.trim());
  return [S.system.trim(), memoryFacts(chat), pr && pr.instructions && pr.instructions.trim() ? `# Project: ${pr.name}\n${pr.instructions.trim()}` : '',
    ...skills.map(k => `# Skill: ${k.name}\n${k.instructions.trim()}`)].filter(Boolean).join('\n\n');
}
export function systemText(chat, lean, latest) {
  return [ownSystem(chat), S.research ? RESEARCH_HINT : '', !lean || WANTS_PY.test(latest || '') ? CODE_HINT : '', S.fileHint && (!lean || WANTS_FILE.test(latest || '')) ? FILE_HINT : '', S.fileHint && (!lean || WANTS_VISUAL.test(latest || '')) ? VISUAL_HINT : '',
    lean ? 'Keep the answer as short as completeness allows. No preamble, no repeating the question, no closing offers.' : ''].filter(Boolean).join('\n\n');
}

// Copy for ChatGPT — the one sheet every ChatGPT export in SquadLab opens
// (Squad, Shortlists, Tags, Lineups, Development, Recruitment, Comparison, the
// player page): count line, optional follow-up question, Copy & Open ChatGPT,
// Download .txt, Close. The export data is taken when the sheet opens, from
// what the screen shows; nothing here changes filters, views, sorting, tags or
// player data.
//
// Copy & Open ChatGPT copies the whole prompt (question included) and, only once
// the copy has succeeded, opens the dedicated conversation (config.js) in a new
// window so this page stays exactly as it is. If iOS blocks that, an Open
// ChatGPT link appears in the sheet; if copying fails, nothing opens and the
// sheet stays with the question kept.

import { h, icon } from '../dom.js';
import { openSheet } from './sheet.js';
import { toast } from './feedback.js';
import { CHATGPT_CONVERSATION_URL } from '../../config.js';
import { saveFile } from './backupExport.js';
import { buildListPrompt, exportSummary, exportFileName } from '../../data/listExport.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** @param data  the export data (see buildListPrompt) */
export function openListExportSheet(data) {
  const { players, columns } = exportSummary(data);
  openTextExportSheet({ count: `${plural(players, 'player')} · ${plural(columns, 'column')}`, countData: `${players}:${columns}`,
    build: (q) => buildListPrompt(data, q), fileName: exportFileName(data) });
}

/** Legacy copy (inside the tap) for browsers without the async clipboard. */
function execCopy(text) {
  const ta = h('textarea', { readonly: true, 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;' });
  ta.value = text;
  document.body.append(ta);
  ta.focus(); ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/**
 * Copy text to the clipboard (call straight from the tap): the Clipboard API
 * where supported, else the legacy copy. Resolves true once copied.
 */
export function copyToClipboard(text) {
  const clip = navigator.clipboard;
  if (clip?.writeText) return clip.writeText(text).then(() => true, () => execCopy(text));
  return Promise.resolve(execCopy(text));
}

/** Open the ChatGPT conversation in a new window; false when the browser blocked it. */
export function openChatGpt() {
  let w = null;
  try { w = window.open(CHATGPT_CONVERSATION_URL, '_blank'); } catch { w = null; }
  if (!w) return false;
  try { w.opener = null; } catch { /* cross-origin: nothing to clear */ }
  return true;
}

/**
 * The Copy for ChatGPT sheet for any prompt.
 * @param o { count: text, countData, build(question) → prompt, fileName,
 *   extra?(setCount(text, data)) → Node: an option row under the count (e.g. Recruitment's Top N) }
 */
export function openTextExportSheet(o) {
  const question = h('textarea', {
    class: 'picker-search lx-question', id: 'lx-question', rows: '3',
    autocapitalize: 'sentences', spellcheck: 'true',
  });
  const text = () => o.build(question.value);
  const status = h('p', { class: 'lx-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const fallback = h('a', { class: 'btn btn-secondary btn-block lx-open', id: 'lx-open', href: CHATGPT_CONVERSATION_URL, target: '_blank', rel: 'noopener', hidden: true,
    onclick: () => { sheet.close(); } }, 'Open ChatGPT');
  const say = (msg, kind) => { status.textContent = msg; status.className = `lx-status${kind ? ` ${kind}` : ''}`; status.hidden = !msg; status.setAttribute('role', kind === 'error' ? 'alert' : 'status'); };

  const download = async () => {
    try {
      const outcome = await saveFile(new Blob([text()], { type: 'text/plain;charset=utf-8' }), o.fileName);
      if (outcome !== 'cancelled') toast(outcome === 'shared' ? 'Text file ready' : 'Text file downloaded');
    } catch (e) {
      toast(`Couldn’t save the file: ${e?.message || e}`, 'error');
    }
  };

  let busy = false;
  const copyAndOpen = () => {
    if (busy) return;
    busy = true;
    say('', null); fallback.hidden = true;
    let prompt;
    try { prompt = text(); } catch (e) { busy = false; say(`Couldn’t build the prompt: ${e?.message || e}`, 'error'); return; }
    copyToClipboard(prompt).then((copied) => {
      busy = false;
      if (!copied) { say('Couldn’t copy to the clipboard. Try again.', 'error'); return; }
      if (openChatGpt()) { toast('Copied — paste it into ChatGPT', 'ok', 2500); sheet.close(); return; }
      say('Copied. Open ChatGPT and paste it.', 'ok');
      fallback.hidden = false;
    });
  };

  const countEl = h('p', { class: 'ai-basis lx-count', 'data-export-count': o.countData }, o.count);
  const setCount = (t, d) => { countEl.textContent = t; countEl.dataset.exportCount = d; };
  const sheet = openSheet({
    title: 'Copy for ChatGPT',
    content: [
      countEl, o.extra ? o.extra(setCount) : null,
      h('label', { class: 'field-label lx-label', for: 'lx-question' }, 'My follow-up question'),
      question, status, fallback,
    ],
    actions: [
      { label: 'Copy & Open ChatGPT', onClick: copyAndOpen },
      { label: 'Download .txt', kind: 'secondary', onClick: () => { download(); } },
      { label: 'Close', kind: 'secondary', onClick: (close) => close() },
    ],
  });
  sheet.el.classList.add('lx-sheet');
  return sheet;
}

/**
 * Header button (left of Home). `getData()` returns the export data, or null
 * when no player matches (the button is then disabled; call `update`).
 */
export function ListExportButton(getData) {
  const btn = h('button', {
    type: 'button', class: 'icon-btn header-action lx-btn', 'aria-label': 'Copy for ChatGPT', title: 'Copy for ChatGPT',
    'aria-haspopup': 'dialog',
    onclick: () => { const d = getData(); if (d) openListExportSheet(d); },
  }, icon('share', 'lx-icon'));
  btn.update = (enabled) => { btn.disabled = !enabled; };
  return btn;
}

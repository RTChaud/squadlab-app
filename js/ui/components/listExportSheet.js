// Copy for ChatGPT on Squad, Shortlists and Tags: the header button and its
// sheet (counts, optional follow-up question, Copy for ChatGPT, Download .txt).
// The export data is taken when the sheet opens, from what the table shows;
// nothing here changes filters, views, sorting, tags or player data.

import { h, icon } from '../dom.js';
import { openSheet } from './sheet.js';
import { toast } from './feedback.js';
import { copyText } from './aiAnalysis.js';
import { saveFile } from './backupExport.js';
import { buildListPrompt, exportSummary, exportFileName } from '../../data/listExport.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** @param data  the export data (see buildListPrompt) */
export function openListExportSheet(data) {
  const { players, columns } = exportSummary(data);
  const question = h('textarea', {
    class: 'picker-search lx-question', id: 'lx-question', rows: '3',
    autocapitalize: 'sentences', spellcheck: 'true', placeholder: 'Optional',
  });
  const text = () => buildListPrompt(data, question.value);

  const download = async () => {
    try {
      const outcome = await saveFile(new Blob([text()], { type: 'text/plain;charset=utf-8' }), exportFileName(data));
      if (outcome !== 'cancelled') toast(outcome === 'shared' ? 'Text file ready' : 'Text file downloaded');
    } catch (e) {
      toast(`Couldn’t save the file: ${e?.message || e}`, 'error');
    }
  };

  openSheet({
    title: 'Copy for ChatGPT',
    content: [
      h('p', { class: 'ai-basis lx-count', 'data-export-count': `${players}:${columns}` }, `${plural(players, 'player')} · ${plural(columns, 'column')}`),
      h('label', { class: 'field-label lx-label', for: 'lx-question' }, 'My follow-up question'),
      question,
    ],
    actions: [
      { label: 'Copy for ChatGPT', onClick: () => { copyText(text()); } },
      { label: 'Download .txt', kind: 'secondary', onClick: () => { download(); } },
      { label: 'Close', kind: 'secondary', onClick: (close) => close() },
    ],
  });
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

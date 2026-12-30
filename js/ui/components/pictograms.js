// One outline pictogram set (24-unit grid, same stroke, round ends), drawn with
// currentColor so the surrounding state colours them. Used by the Filters
// overview, the View sheet and the player page's action row. Always decorative: the label names it.

const svg = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

export const PICTOGRAMS = {
  position: svg('<rect x="2.5" y="5" width="19" height="14" rx="1.6"/><path d="M12 5v14M2.5 9.2h2.6v5.6H2.5M21.5 9.2h-2.6v5.6h2.6"/><circle cx="12" cy="12" r="2.6"/>'),
  ability: svg('<rect x="2.5" y="5" width="19" height="14" rx="2"/><circle cx="8.6" cy="10.3" r="2"/><path d="M5.6 16.4c.5-1.8 1.6-2.7 3-2.7s2.5.9 3 2.7M14.2 10.6h4.8M14.2 13.6h3.6"/>'),
  nations: svg('<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M4.6 7.4h14.8M4.6 16.6h14.8M12 3v18"/>'),
  clubs: svg('<path d="M12 3l7 2.6v5.6c0 4.5-2.9 8.1-7 9.8-4.1-1.7-7-5.3-7-9.8V5.6z"/>'),
  tags: svg('<path d="M13.4 3.5h6.1a1 1 0 011 1v6.1a1 1 0 01-.3.7l-8.8 8.8a1 1 0 01-1.4 0l-6.1-6.1a1 1 0 010-1.4l8.8-8.8a1 1 0 01.7-.3z"/><circle cx="16.6" cy="7.4" r="1.4"/>'),
  lineups: svg('<circle cx="9" cy="5.8" r="1.9"/><circle cx="15" cy="5.8" r="1.9"/><circle cx="5.6" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.4" cy="12" r="1.9"/><circle cx="9" cy="18.2" r="1.9"/><circle cx="15" cy="18.2" r="1.9"/>'),
  contract: svg('<path d="M12.5 21H6a1 1 0 01-1-1V4a1 1 0 011-1h7.5L18 7.5v3"/><path d="M13.5 3v4.5H18M8 10.5h6M8 13.5h4"/><path d="M19.4 12.6l1.6 1.6-6.1 6.1-2.3.7.7-2.3z"/>'),
  attrs: svg('<path d="M12 3l8.6 6.2-3.3 10.1H6.7L3.4 9.2z"/><path d="M12 12l0-9M12 12l8.6-2.8M12 12l5.3 7.3M12 12l-5.3 7.3M12 12L3.4 9.2"/><path d="M12 7.4l4.5 3.1-2 5.4-5.3-.8-1.3-4.8z"/>'),
  technical: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 8.3l3.3 2.4-1.3 3.9H10l-1.3-3.9z"/><path d="M12 3.5v4.8M15.3 10.7l4.4-1.5M14 14.6l2.7 3.7M10 14.6l-2.7 3.7M8.7 10.7L4.3 9.2"/>'),
  mental: svg('<path d="M9.2 17.6h5.6M10.2 20.6h3.6"/><path d="M12 3.4a6.1 6.1 0 00-3.7 11c.5.4.8.9.8 1.6v1.6h5.8V16c0-.7.3-1.2.8-1.6A6.1 6.1 0 0012 3.4z"/>'),
  physical: svg('<path d="M13.4 3.2L5.6 13.4h6l-1 7.4 7.8-10.3h-6.1z"/>'),
  goalkeeping: svg('<path d="M2.8 19V6.5h18.4V19"/><path d="M2.8 6.5l2.8 3.3h12.8l2.8-3.3M5.6 9.8V19M18.4 9.8V19M9.9 9.8V19M14.1 9.8V19M5.6 14.4h12.8"/>'),
  hidden: svg('<path d="M2.6 12S6 5.6 12 5.6 21.4 12 21.4 12 18 18.4 12 18.4 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="2.9"/>'),
  grip: svg('<circle cx="9" cy="6" r="1.1"/><circle cx="15" cy="6" r="1.1"/><circle cx="9" cy="12" r="1.1"/><circle cx="15" cy="12" r="1.1"/><circle cx="9" cy="18" r="1.1"/><circle cx="15" cy="18" r="1.1"/>'),
  attributes: svg('<path d="M4 4.5v15"/><path d="M4 8h13M4 12h16M4 16h9"/>'),
  compare: svg('<path d="M7.5 4.5L4 8l3.5 3.5M4 8h13"/><path d="M16.5 12.5L20 16l-3.5 3.5M20 16H7"/>'),
  training: svg('<path d="M10 4.5h4l4.6 14h-13.2z"/><path d="M8.5 9.3h7M7 13.8h10"/><path d="M3.5 18.5h17"/>'),
  edit: svg('<path d="M4.5 19.5l1-4.4L15.6 5a2.1 2.1 0 013 3L8.5 18.1z"/><path d="M13.6 7l3.4 3.4"/>'),
  development: svg('<path d="M3.5 3.5v17h17"/><path d="M7 15.5l3.8-4.3 3.2 2.7 5.5-6.4"/><path d="M15.6 7.5h3.9v3.9"/>'),
  analysis: svg('<path d="M10 3.5l1.6 4.4a2 2 0 001.2 1.2l4.4 1.6-4.4 1.6a2 2 0 00-1.2 1.2L10 17.9l-1.6-4.4a2 2 0 00-1.2-1.2L2.8 10.7l4.4-1.6a2 2 0 001.2-1.2z"/><path d="M18 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>'),
};
PICTOGRAMS.radar = PICTOGRAMS.attrs;
// Successors: a player and the one coming after him.
PICTOGRAMS.successors = svg('<circle cx="7.5" cy="7" r="2.6"/><path d="M3 18.5c.5-3 2.2-4.7 4.5-4.7s4 1.7 4.5 4.7"/><circle cx="17" cy="9.5" r="2.2" stroke-dasharray="2 1.6"/><path d="M13.6 19c.4-2.4 1.7-3.8 3.4-3.8s3 1.4 3.4 3.8" stroke-dasharray="2 1.6"/><path d="M11.5 4.2h4.2M14 2.5l1.7 1.7L14 5.9"/>');

/** <span class="{cls}" aria-hidden> with the pictogram inside. */
export function pictogram(id, cls = 'pictogram') {
  const el = document.createElement('span');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = PICTOGRAMS[id] || '';
  return el;
}

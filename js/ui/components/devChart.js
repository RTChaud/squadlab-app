// Development graphs: plain SVG, no libraries, works offline.
//
// Rules: real observations only — no interpolation, no estimated months, no
// extrapolation. Dates are placed on a true time axis so irregular gaps stay
// irregular. A missing value (or a snapshot the player is absent from) breaks
// the line. CA and attributes never share an axis: each gets its own panel
// with a fixed scale (CA 1–200, attributes 1–20).

import { h } from '../dom.js';
import { formatGameDate } from '../../data/snapshot.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  kids.flat().forEach((c) => c && el.append(c));
  return el;
};

const dayNum = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const shortDate = (iso) => {
  const [y, m] = iso.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${String(y).slice(2)}`;
};

/** Marker shape path centred on (x, y). */
export function markerPath(shape, x, y, r = 4.5) {
  switch (shape) {
    case 'square': return `M${x - r},${y - r}h${2 * r}v${2 * r}h${-2 * r}z`;
    case 'triangle': return `M${x},${y - r * 1.15}L${x + r * 1.1},${y + r * 0.85}L${x - r * 1.1},${y + r * 0.85}z`;
    case 'diamond': return `M${x},${y - r * 1.25}L${x + r * 1.1},${y}L${x},${y + r * 1.25}L${x - r * 1.1},${y}z`;
    case 'down': return `M${x},${y + r * 1.15}L${x + r * 1.1},${y - r * 0.85}L${x - r * 1.1},${y - r * 0.85}z`;
    default: return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  }
}

/** Small inline legend swatch (line + marker) for a series. */
export function swatch(series) {
  return s('svg', { class: 'swatch', viewBox: '0 0 22 12', width: 22, height: 12, 'aria-hidden': 'true' },
    s('line', { x1: 1, y1: 6, x2: 21, y2: 6, stroke: series.color, 'stroke-width': 2 }),
    s('path', { d: markerPath(series.shape, 11, 6, 3.6), fill: series.color }));
}

/**
 * @param {object} o
 *   points   [{ gameDate, present, values: { [seriesKey]: number|null } }] (chronological)
 *   panels   [{ key, title, min, max, ticks, format?, series: [{ key, label, color, shape, format? }],
 *              refs?: [{ value, label, color, note?(values) → text for the readout }] }]
 *            series note?(value, point) → extra readout text after the value (e.g. "+12 overall")
 *            refs are horizontal dashed reference lines (e.g. the player's PA)
 *            optional format(v) → text for tick labels (panel) or readout values (series)
 *   width    px
 *   perPanel optional: each panel gets its own legend (below it) and its own
 *            readout — tapping a panel shows that date's values for that panel only
 */
/** A dashed swatch for a reference line. */
function refSwatch(r) {
  return s('svg', { class: 'swatch', width: 22, height: 12, viewBox: '0 0 22 12', 'aria-hidden': 'true' },
    s('line', { x1: 1, y1: 6, x2: 21, y2: 6, stroke: r.color, 'stroke-width': 2, 'stroke-dasharray': '4 3' }));
}

export function DevChart(o) {
  const M = { l: o.marginLeft || 34, r: 14, t: 10, b: 26 };
  const W = Math.max(280, Math.floor(o.width));
  const iw = W - M.l - M.r;
  const pts = o.points;
  const d0 = dayNum(pts[0].gameDate), d1 = dayNum(pts[pts.length - 1].gameDate);
  const span = d1 - d0;
  const xOf = (iso) => (span === 0 ? M.l + iw / 2 : M.l + ((dayNum(iso) - d0) / span) * iw);

  // Date labels at real observation dates (first, last, a couple between).
  const tickIdx = (() => {
    const idx = pts.length <= 4 ? pts.map((_, i) => i) : [0, Math.round((pts.length - 1) / 3), Math.round((2 * (pts.length - 1)) / 3), pts.length - 1];
    const out = [];
    for (const i of idx) {
      if (out.length && xOf(pts[i].gameDate) - xOf(pts[out[out.length - 1]].gameDate) < 46) {
        if (i === pts.length - 1) out[out.length - 1] = i; // always keep the last date
        continue;
      }
      out.push(i);
    }
    return out;
  })();

  let active = pts.length - 1;
  for (let i = pts.length - 1; i >= 0; i--) if (pts[i].present) { active = i; break; }

  const readout = h('div', { class: 'readout', 'aria-live': 'polite' });
  const guides = [];
  const panelReadouts = [];
  const panelEls = o.panels.map((panel, pi) => {
    const H = panel.height || 190;
    const ih = H - M.t - M.b;
    const yOf = (v) => M.t + ih - ((v - panel.min) / (panel.max - panel.min)) * ih;
    const svg = s('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `${panel.title} over time` });

    // grid + y labels
    for (const t of panel.ticks) {
      svg.append(s('line', { x1: M.l, x2: W - M.r, y1: yOf(t), y2: yOf(t), class: 'grid' }));
      svg.append(s('text', { x: M.l - 6, y: yOf(t) + 4, class: 'ylab', 'text-anchor': 'end' }, document.createTextNode(panel.format ? panel.format(t) : String(t))));
    }
    // reference lines (dashed, labelled at the right end)
    for (const r of panel.refs || []) {
      if (!Number.isFinite(r.value) || r.value < panel.min || r.value > panel.max) continue;
      const y = yOf(r.value);
      svg.append(s('line', { x1: M.l, x2: W - M.r, y1: y, y2: y, class: 'ref-line', stroke: r.color }));
      // Above the line, or just below it when it runs along the top of the plot.
      const ly = y - 5 - 11 < 0 ? y + 14 : y - 5;
      svg.append(s('text', { x: W - M.r - 2, y: ly, class: 'ref-lab', fill: r.color, 'text-anchor': 'end' }, document.createTextNode(r.label)));
    }
    // x labels
    for (const i of tickIdx) {
      const x = xOf(pts[i].gameDate);
      const anchor = x < M.l + 20 ? 'start' : x > W - M.r - 20 ? 'end' : 'middle';
      svg.append(s('text', { x, y: H - 7, class: 'xlab', 'text-anchor': anchor }, document.createTextNode(shortDate(pts[i].gameDate))));
    }

    const guide = s('line', { y1: M.t, y2: M.t + ih, class: 'guide' });
    svg.append(guide);
    guides.push(guide);

    // series: line segments broken at missing values, then markers on top
    for (const se of panel.series) {
      let seg = [];
      const segs = [];
      pts.forEach((p) => {
        const v = p.present ? p.values[se.key] : null;
        if (Number.isFinite(v)) seg.push([xOf(p.gameDate), yOf(v)]);
        else if (seg.length) { segs.push(seg); seg = []; }
      });
      if (seg.length) segs.push(seg);
      for (const sg of segs) {
        if (sg.length > 1) svg.append(s('path', { d: sg.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(''), class: 'line', stroke: se.color }));
      }
      for (const sg of segs) for (const [x, y] of sg) {
        svg.append(s('path', { d: markerPath(se.shape, x, y), fill: se.color, class: 'marker' }));
      }
    }

    // touch / pointer: nearest observation date
    const hit = s('rect', { x: 0, y: 0, width: W, height: H, class: 'hit' });
    const pick = (ev) => {
      const r = svg.getBoundingClientRect();
      const x = ((ev.clientX - r.left) / r.width) * W;
      let best = 0, bd = Infinity;
      pts.forEach((p, i) => { const dd = Math.abs(xOf(p.gameDate) - x); if (dd < bd) { bd = dd; best = i; } });
      setActive(best, pi);
    };
    hit.addEventListener('pointerdown', pick);
    hit.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' || ev.buttons) pick(ev); });
    svg.append(hit);

    if (o.perPanel) {
      guide.setAttribute('visibility', 'hidden');
      const pr = h('div', { class: 'readout panel-readout', 'aria-live': 'polite', hidden: true });
      panelReadouts.push(pr);
      return h('figure', { class: 'chart-panel', 'data-panel': panel.key },
        h('figcaption', { class: 'chart-title' }, panel.title),
        svg,
        h('div', { class: 'chart-legend' }, panel.series.map((se) => h('span', { class: 'legend-item' }, swatch(se), se.label))),
        pr);
    }
    return h('figure', { class: 'chart-panel' },
      h('figcaption', { class: 'chart-title' }, panel.title),
      svg);
  });

  const allSeries = o.panels.flatMap((p) => p.series);
  const valueText = (se, v) => (Number.isFinite(v) ? (se.format ? se.format(v) : v) : '—');
  // Reference lines in the readout: "PA 145 · 55 to go".
  const refItems = (values) => o.panels.flatMap((pn) => (pn.refs || []).filter((r) => Number.isFinite(r.value)).map((r) => {
    const note = r.note?.(values);
    return h('span', { class: 'readout-item' }, refSwatch(r), `${r.label.split(' ')[0]} `, h('strong', {}, String(r.value)), note ? h('span', { class: 'muted' }, ` · ${note}`) : null);
  }));

  function setActive(i, pi) {
    active = i;
    if (o.perPanel) {
      if (pi === undefined) return; // nothing shown until a graph is tapped
      const p = pts[i];
      const x = xOf(p.gameDate);
      guides.forEach((g, k) => { g.setAttribute('x1', x); g.setAttribute('x2', x); g.setAttribute('visibility', k === pi ? 'visible' : 'hidden'); });
      panelReadouts.forEach((r, k) => {
        r.hidden = k !== pi;
        if (k !== pi) { r.replaceChildren(); return; }
        r.replaceChildren(
          h('span', { class: 'readout-date' }, formatGameDate(p.gameDate)),
          h('span', { class: 'readout-vals' }, o.panels[pi].series.map((se) => h('span', { class: 'readout-item' }, swatch(se), `${se.label} `, h('strong', {}, valueText(se, p.values[se.key]))))));
      });
      return;
    }
    const p = pts[i];
    const x = xOf(p.gameDate);
    guides.forEach((g) => { g.setAttribute('x1', x); g.setAttribute('x2', x); });
    readout.replaceChildren(
      h('span', { class: 'readout-date' }, formatGameDate(p.gameDate)),
      p.present
        ? h('span', { class: 'readout-vals' }, allSeries.map((se) => {
            const v = p.values[se.key];
            const note = Number.isFinite(v) ? se.note?.(v, p) : null;
            return h('span', { class: 'readout-item' }, swatch(se), `${se.label} `, h('strong', {}, Number.isFinite(v) ? (se.format ? se.format(v) : v) : '—'), note ? h('span', { class: 'muted' }, ` · ${note}`) : null);
          }), refItems(p.values))
        : h('span', { class: 'readout-vals muted' }, 'Not in this snapshot'),
    );
  }
  setActive(active);

  return o.perPanel ? h('div', { class: 'devchart per-panel' }, panelEls) : h('div', { class: 'devchart' }, readout, panelEls);
}

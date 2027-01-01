// A small dependency-free SVG line chart for the dashboard: time-scaled x axis
// (real in-game dates, so irregular gaps stay irregular), a padded y axis that
// doesn't start at zero, straight segments (no smoothing), gaps where a value
// is missing, and a touch/drag tooltip with every visible series at a date.
//
// lineChart({ dates, series: [{ id, name, color, points: [{ date, value, n, of }] }],
//             format(v), dateShort(d), dateLong(d), pointNote(p) })
// Redraws itself when its width changes.

import { h } from '../dom.js';

const NS = 'http://www.w3.org/2000/svg';
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;

/** Round tick step giving about `want` intervals over `span`. */
function niceStep(span, want) {
  const raw = span / want;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * mag) return m * mag;
  return 10 * mag;
}

export function lineChart(o) {
  const H = 188, padT = 12, padB = 24, padR = 10;
  const wrap = h('div', { class: 'lc' });
  const tip = h('div', { class: 'lc-tip', hidden: true, role: 'status', 'aria-live': 'polite' });
  wrap.append(tip);
  let svg = null, geo = null, active = null;

  const values = o.series.flatMap((s) => s.points.map((p) => p.value)).filter((v) => v !== null);
  const dates = o.dates;

  function draw() {
    const W = Math.round(wrap.clientWidth);
    if (!W || !values.length) return;
    let lo = Math.min(...values), hi = Math.max(...values);
    const pad = Math.max((hi - lo) * 0.18, o.minPad ?? 1);
    lo -= pad; hi += pad;
    const step = niceStep(hi - lo, 4);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(+v.toFixed(6));
    const labelW = Math.max(...ticks.map((t) => o.format(t, true).length)) * 6.4 + 8;
    const padL = Math.max(26, Math.round(labelW));
    const d0 = dayNum(dates[0]), d1 = dayNum(dates[dates.length - 1]);
    const x = (d) => (d1 === d0 ? padL + (W - padL - padR) / 2 : padL + ((dayNum(d) - d0) / (d1 - d0)) * (W - padL - padR));
    const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
    geo = { x, y, W, padL, padR };

    let out = '';
    for (const t of ticks) {
      const yy = y(t).toFixed(1);
      out += `<line class="lc-grid" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/>`;
      out += `<text class="lc-ylab" x="${padL - 6}" y="${yy}" dy="0.32em" text-anchor="end">${esc(o.format(t, true))}</text>`;
    }
    // X labels: first and last, then evenly spaced ones that don't collide.
    const minGap = 58;
    const picks = [0];
    if (dates.length > 1) {
      const last = dates.length - 1;
      const slots = Math.max(0, Math.floor((x(dates[last]) - x(dates[0])) / minGap) - 1);
      const inner = Math.min(slots, 3);
      for (let i = 1; i <= inner; i += 1) {
        const target = x(dates[0]) + ((x(dates[last]) - x(dates[0])) * i) / (inner + 1);
        let best = 0, bd = Infinity;
        dates.forEach((d, j) => { const dd = Math.abs(x(d) - target); if (dd < bd) { bd = dd; best = j; } });
        picks.push(best);
      }
      picks.push(last);
    }
    let lastX = -Infinity;
    const placed = [];
    for (const j of [...new Set(picks)].sort((a, b) => a - b)) {
      const xx = x(dates[j]);
      if (xx - lastX < minGap && j !== dates.length - 1) continue;
      if (placed.length && xx - lastX < minGap) placed.pop();
      placed.push(j); lastX = xx;
    }
    for (const j of placed) {
      const xx = x(dates[j]);
      const anchor = xx < padL + 24 ? 'start' : xx > W - padR - 24 ? 'end' : 'middle';
      out += `<text class="lc-xlab" x="${xx.toFixed(1)}" y="${H - 6}" text-anchor="${anchor}">${esc(o.dateShort(dates[j]))}</text>`;
    }
    const dense = dates.length > 36;
    for (const s of o.series) {
      let path = '', pen = false;
      for (const p of s.points) {
        if (p.value === null) { pen = false; continue; }
        path += `${pen ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(p.value).toFixed(1)}`;
        pen = true;
      }
      out += `<path class="lc-line" d="${path}" stroke="${s.color}"/>`;
      const pts = s.points.filter((p) => p.value !== null);
      for (const [i, p] of pts.entries()) {
        // Every point when there are few; otherwise the last one and lone points.
        const prev = s.points[s.points.indexOf(p) - 1], next = s.points[s.points.indexOf(p) + 1];
        const lone = (!prev || prev.value === null) && (!next || next.value === null);
        if (dense && i !== pts.length - 1 && !lone) continue;
        out += `<circle class="lc-dot" cx="${x(p.date).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="${dense ? 2.6 : 2.4}" fill="${s.color}"/>`;
      }
    }
    out += '<g class="lc-hover"></g>';
    const next = document.createElementNS(NS, 'svg');
    next.setAttribute('class', 'lc-svg');
    next.setAttribute('viewBox', `0 0 ${W} ${H}`);
    next.setAttribute('width', W);
    next.setAttribute('height', H);
    next.setAttribute('role', 'img');
    next.setAttribute('aria-label', o.label || 'Chart');
    next.innerHTML = out;
    if (svg) svg.replaceWith(next); else wrap.prepend(next);
    svg = next;
    if (active !== null) show(active);
  }

  function show(j) {
    active = j;
    const d = dates[j];
    const g = svg.querySelector('.lc-hover');
    const xx = geo.x(d);
    let marks = `<line class="lc-cursor" x1="${xx.toFixed(1)}" x2="${xx.toFixed(1)}" y1="${padT - 4}" y2="${H - padB}"/>`;
    const lines = [];
    for (const s of o.series) {
      const p = s.points.find((q) => q.date === d);
      if (p && p.value !== null) marks += `<circle class="lc-dot-on" cx="${xx.toFixed(1)}" cy="${geo.y(p.value).toFixed(1)}" r="4.2" fill="${s.color}"/>`;
      lines.push(`<div class="lc-tip-row"><span class="lc-key" style="background:${s.color}"></span><span class="lc-tip-name">${esc(s.name)}</span><b>${p && p.value !== null ? esc(o.format(p.value)) : '—'}</b>${o.pointNote && p ? `<span class="lc-tip-n">${esc(o.pointNote(p))}</span>` : ''}</div>`);
    }
    g.innerHTML = marks;
    tip.innerHTML = `<div class="lc-tip-date">${esc(o.dateLong(d))}</div>${lines.join('')}`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const left = Math.min(Math.max(4, xx - tw / 2), geo.W - tw - 4);
    tip.style.left = `${left}px`;
  }

  function hide() {
    active = null;
    tip.hidden = true;
    svg?.querySelector('.lc-hover')?.replaceChildren();
  }

  const pick = (e) => {
    if (!geo) return;
    const r = wrap.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = null, bd = Infinity;
    dates.forEach((d, j) => {
      if (!o.series.some((s) => s.points.find((p) => p.date === d && p.value !== null))) return;
      const dd = Math.abs(geo.x(d) - px);
      if (dd < bd) { bd = dd; best = j; }
    });
    if (best !== null) show(best);
  };
  wrap.addEventListener('pointerdown', pick);
  wrap.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) pick(e); });
  wrap.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  const outside = (e) => {
    if (!wrap.isConnected) { document.removeEventListener('pointerdown', outside); return; }
    if (!wrap.contains(e.target)) hide();
  };
  document.addEventListener('pointerdown', outside);

  const ro = new ResizeObserver(() => { if (wrap.isConnected) draw(); });
  ro.observe(wrap);
  wrap.redraw = draw;
  return wrap;
}

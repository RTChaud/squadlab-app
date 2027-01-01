// Manager's Dashboard (Home, below the club banner): Squad Overview, Squad
// Development, Squad Alerts, Top Movers and Wonderkids to Watch, in the order
// and visibility chosen in Customise Dashboard. Calculations live in
// data/dashboard.js; this file only lays them out.
//
// Everything follows the snapshot chosen from the banner's date (this session;
// back to the newest after each import). Control choices are saved in the
// "dashboard" preference, which app backups include.

import { h, icon } from '../dom.js';
import { getCareerMetrics, getSnapshotModel, getHistory, getCareer, getPrefSync, setPref, listLineups, getLineupHistory, setCompareSide } from '../../store.js';
import { playerKey } from '../../data/players.js';
import { formatPositions } from '../../data/positions.js';
import { formatGameDate } from '../../data/snapshot.js';
import { linkWithFrom } from '../../router.js';
import { openSheet } from '../components/sheet.js';
import { lineChart } from '../components/lineChart.js';
import * as D from '../../data/dashboard.js';

// ---- Preferences ---------------------------------------------------------------------------

export const WIDGETS = [
  { id: 'overview', name: 'Squad Overview', icon: 'squad' },
  { id: 'development', name: 'Squad Development', icon: 'trendUp' },
  { id: 'alerts', name: 'Squad Alerts', icon: 'alert' },
  { id: 'movers', name: 'Top Movers', icon: 'barChart' },
  { id: 'wonderkids', name: 'Wonderkids to Watch', icon: 'star' },
];
const WIDGET_IDS = WIDGETS.map((w) => w.id);

const DEFAULTS = {
  order: WIDGET_IDS, hidden: [], overviewPop: 'first',
  dev: { metric: 'ca', range: '1y', hidden: [], mode: 'current' },
  movers: { dir: 'up', period: 'last', pop: 'club' },
  wonder: { age: 21, sort: 'pa' },
};

const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

export function sanitizeDashboardPrefs(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const order = Array.isArray(r.order) ? r.order.filter((id, i, a) => WIDGET_IDS.includes(id) && a.indexOf(id) === i) : [];
  for (const id of WIDGET_IDS) if (!order.includes(id)) order.push(id);
  const dev = r.dev && typeof r.dev === 'object' ? r.dev : {};
  const mv = r.movers && typeof r.movers === 'object' ? r.movers : {};
  const wk = r.wonder && typeof r.wonder === 'object' ? r.wonder : {};
  return {
    order,
    hidden: Array.isArray(r.hidden) ? r.hidden.filter((id) => WIDGET_IDS.includes(id)) : [],
    overviewPop: typeof r.overviewPop === 'string' && r.overviewPop ? r.overviewPop : DEFAULTS.overviewPop,
    dev: {
      metric: pick(dev.metric, ['ca', 'pa', 'age'], 'ca'),
      range: pick(dev.range, Object.keys(D.RANGES), '1y'),
      hidden: Array.isArray(dev.hidden) ? dev.hidden.filter((id) => D.DEV_LINEUPS.includes(id)).slice(0, 2) : [],
      mode: pick(dev.mode, ['historical', 'current'], 'current'),
    },
    movers: {
      dir: pick(mv.dir, ['up', 'down'], 'up'),
      period: pick(mv.period, D.MOVER_PERIODS.map((p) => p.id), 'last'),
      pop: pick(mv.pop, ['club', 'first', 'reserve', 'youth', 'shortlists'], 'club'),
    },
    wonder: {
      age: pick(wk.age, D.WONDER_AGES.map((a) => a.id), 21),
      sort: pick(wk.sort, D.WONDER_SORTS.map((x) => x.id), 'pa'),
    },
  };
}

const prefs = () => sanitizeDashboardPrefs(getPrefSync('dashboard', null));
const savePrefs = (next) => setPref('dashboard', next);

// ---- Selected snapshot (session) ----------------------------------------------------------

let chosen = { careerId: null, date: null, newest: null };

/** The dashboard's snapshot date: the one picked from the banner, else the newest. */
export function dashboardDate() {
  const career = getCareer();
  const dates = getHistory().map((m) => m.gameDate);
  const newest = dates[0] || null;
  // Another career, a newer import, or the picked snapshot gone: back to the newest.
  if (chosen.careerId !== career?.careerId || chosen.newest !== newest || !dates.includes(chosen.date)) {
    chosen = { careerId: career?.careerId ?? null, date: newest, newest };
  }
  return chosen.date;
}
export function setDashboardDate(date) { dashboardDate(); chosen.date = date; }

// ---- Formatting ---------------------------------------------------------------------------

const fmt1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(1));
const MINUS = '\u2212';
function signed(v, digits = 1) {
  const r = Number(v.toFixed(digits));
  if (r === 0) return digits ? (0).toFixed(digits) : '0';
  return `${r > 0 ? '+' : MINUS}${Math.abs(r).toFixed(digits)}`;
}
const shortDate = (d) => {
  const m = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, 1)).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
  return `${m} \u2019${d.slice(2, 4)}`;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** ▲/▼ change indicator; `tone` colours CA/PA changes, age and counts stay neutral. */
function delta(diff, { digits = 1, tone = false } = {}) {
  if (diff === null || diff === undefined || !Number.isFinite(diff)) return null;
  const r = Number(diff.toFixed(digits));
  const cls = r === 0 ? 'flat' : tone ? (r > 0 ? 'up' : 'down') : 'neutral';
  return h('span', { class: `dash-delta ${cls}` }, r === 0 ? '' : h('span', { class: 'dash-arrow', 'aria-hidden': 'true' }, r > 0 ? '\u25B2' : '\u25BC'), signed(diff, digits));
}

// ---- Shared pieces --------------------------------------------------------------------------

function widgetCard(w, controls, ...content) {
  return h('section', { class: `dash-card dash-${w.id}`, id: `dash-${w.id}`, 'aria-label': w.name },
    h('header', { class: 'dash-card-head' },
      h('h3', { class: 'dash-card-title' }, icon(w.icon, 'dash-card-icon'), h('span', {}, w.name), controls.badge ?? null),
      controls.right ?? null),
    ...content);
}

function seg(items, active, onPick, label, cls = '') {
  return h('div', { class: `dash-seg ${cls}`, role: 'radiogroup', 'aria-label': label },
    items.map(([id, text]) => h('button', {
      type: 'button', role: 'radio', class: `dash-seg-btn${id === active ? ' on' : ''}`, 'aria-checked': String(id === active), dataset: { id: String(id) },
      onclick: () => { if (id !== active) onPick(id); },
    }, text)));
}

function select(items, active, onPick, label, id) {
  return h('select', { class: 'select select-sm dash-select', id, 'aria-label': label, onchange: (e) => onPick(e.target.value) },
    items.map(([v, text]) => h('option', { value: String(v), selected: String(v) === String(active) }, text)));
}

const empty = (iconName, title, text, action = null, tone = '') =>
  h('div', { class: `dash-empty ${tone}` }, icon(iconName, 'dash-empty-icon'), h('div', {},
    h('p', { class: 'dash-empty-title' }, title), text ? h('p', { class: 'dash-empty-text' }, text) : null, action));

const viewAll = (n, onClick) => h('button', { type: 'button', class: 'dash-viewall', onclick: onClick }, `View all (${n})`, icon('chevron', 'dash-viewall-chev'));

// ---- Context ------------------------------------------------------------------------------

let modelCache = { metrics: null, models: new Map() };

async function loadContext(date) {
  const metrics = await getCareerMetrics();
  if (modelCache.metrics !== metrics) modelCache = { metrics, models: new Map() };
  let model = modelCache.models.get(date);
  if (!model) { model = await getSnapshotModel(date); modelCache.models.set(date, model); }
  const careerId = getCareer().careerId;
  const idx = D.historyIndex(metrics);
  const keyIndex = new Map();
  for (const p of model?.allPlayers || []) { const k = playerKey(p, careerId); if (k && !keyIndex.has(k)) keyIndex.set(k, p); }
  const shortlistKeys = [];
  const seen = new Set();
  for (const l of model?.visibleShortlists || []) for (const uid of l.playerUids) {
    const p = model.playersByUid.get(uid);
    const k = p ? playerKey(p, careerId) : null;
    if (k && !seen.has(k)) { seen.add(k); shortlistKeys.push(k); }
  }
  const lineups = listLineups();
  const current = Object.fromEntries(lineups.map((l) => [l.id, l.slots]));
  const token = D.hashKeys(lineups.flatMap((l) => Object.values(l.slots).map((k) => k || '-')));
  return { idx, date, model, careerId, keyIndex, shortlistKeys, lineups, current, history: getLineupHistory(), token, newest: getHistory()[0]?.gameDate };
}

const pidOf = (ctx, key) => key.slice(ctx.careerId.length + 1);
const playerHref = (ctx, key) => linkWithFrom(`/player/${encodeURIComponent(pidOf(ctx, key))}`, '/');
function primaryPos(ctx, key) {
  const p = ctx.keyIndex.get(key);
  const nat = Array.isArray(p?.natural_positions) ? p.natural_positions : [];
  return nat.length ? formatPositions([nat[0]]) : '—';
}
const SQUAD_NAME = { first: 'First Team', reserve: 'Reserves', youth: 'Youth', loan: 'On loan' };

// ---- 1. Squad Overview ------------------------------------------------------------------------

function overviewWidget(w, ctx, p, redraw) {
  const pops = [...D.SQUAD_POPULATIONS.map((x) => [x.id, x.label]), ...ctx.lineups.map((l) => [l.id, l.name])];
  const pop = pops.some(([id]) => id === p.overviewPop) ? p.overviewPop : 'first';
  const r = D.overview(ctx.idx, { date: ctx.date, pop, history: ctx.history, current: ctx.current });
  const prev = r.prev;
  const card = (iconName, label, value, diff, opts, id) => h('div', { class: 'dash-metric', id },
    h('div', { class: 'dash-metric-label' }, icon(iconName, 'dash-metric-icon'), label),
    h('div', { class: 'dash-metric-row' }, h('span', { class: 'dash-metric-value' }, value), prev ? delta(diff, opts) : null));
  const diff = (k) => (prev && r.cur[k] !== null && prev[k] !== null ? r.cur[k] - prev[k] : null);
  const caption = !r.prevDate ? 'No earlier snapshot to compare with'
    : `Change since ${formatGameDate(r.prevDate)}${r.mode === 'current' ? ' · current lineup, values at each date' : r.mode === 'historical' ? ' · lineup as recorded on each date' : ''}`;
  return widgetCard(w, {
    right: select(pops, pop, (v) => { savePrefs({ ...p, overviewPop: v }); redraw(); }, 'Population', 'dash-ov-pop'),
  },
  h('div', { class: 'dash-metrics' },
    card('squad', 'Squad Size', String(r.cur.size), r.cur.size - (prev?.size ?? r.cur.size), { digits: 0 }, 'dash-ov-size'),
    card('calendar', 'Average Age', fmt1(r.cur.age), diff('age'), {}, 'dash-ov-age'),
    card('gauge', 'Average CA', fmt1(r.cur.ca), diff('ca'), { tone: true }, 'dash-ov-ca'),
    card('star', 'Average PA', fmt1(r.cur.pa), diff('pa'), { tone: true }, 'dash-ov-pa')),
  h('p', { class: 'dash-caption', id: 'dash-ov-caption' }, caption));
}

// ---- 2. Squad Development ----------------------------------------------------------------------

const SERIES = [
  { id: 'first-xi', name: 'First XI', color: '#f7861e' },
  { id: 'backup-xi', name: 'Backup XI', color: '#4da3ff' },
  { id: 'future-xi', name: 'Future XI', color: '#b388ff' },
];

function developmentWidget(w, ctx, p, redraw) {
  const dev = p.dev;
  const save = (patch) => { savePrefs({ ...p, dev: { ...dev, ...patch } }); redraw(); };
  const histDates = D.historicalDates(ctx.idx, ctx.history, ctx.date);
  const canHistorical = histDates.length >= 2;
  const mode = canHistorical ? dev.mode : 'current';
  const names = Object.fromEntries(ctx.lineups.map((l) => [l.id, l.name]));
  const visible = SERIES.filter((s) => !dev.hidden.includes(s.id));
  const all = D.developmentSeries(ctx.idx, { endDate: ctx.date, range: dev.range, metric: dev.metric, mode, history: ctx.history, current: ctx.current, ids: SERIES.map((s) => s.id), token: ctx.token });
  const byId = Object.fromEntries(all.map((s) => [s.id, s]));
  const assigned = SERIES.some((s) => D.lineupKeys(ctx.current[s.id]).length) || histDates.length > 0;

  const metricSeg = seg([['ca', 'CA'], ['pa', 'PA'], ['age', 'Age']], dev.metric, (v) => save({ metric: v }), 'Metric', 'dash-seg-sm');
  const controls = h('div', { class: 'dash-controls' },
    seg([['6m', '6M'], ['1y', '1Y'], ['3y', '3Y'], ['all', 'All']], dev.range, (v) => save({ range: v }), 'Time range', 'dash-seg-sm dash-range'),
    canHistorical ? seg([['historical', 'Historical'], ['current', 'Current']], mode, (v) => save({ mode: v }), 'Lineups', 'dash-seg-sm dash-mode') : null);

  const legend = h('div', { class: 'dash-legend', role: 'group', 'aria-label': 'Series' }, SERIES.map((s) => {
    const on = !dev.hidden.includes(s.id);
    return h('button', {
      type: 'button', class: `dash-legend-btn${on ? ' on' : ''}`, 'aria-pressed': String(on), dataset: { id: s.id },
      onclick: () => {
        const hidden = on ? [...dev.hidden, s.id] : dev.hidden.filter((x) => x !== s.id);
        if (hidden.length >= SERIES.length) return; // one stays visible
        save({ hidden });
      },
    }, h('span', { class: 'dash-legend-key', style: `background:${s.color}` }), names[s.id] || s.name);
  }));

  const shown = visible.map((s) => ({ ...s, name: names[s.id] || s.name, points: byId[s.id].points }));
  const dates = [...new Set(shown.flatMap((s) => s.points.filter((q) => q.value !== null).map((q) => q.date)))].sort();
  let body;
  if (!assigned) {
    body = empty('pitch', 'No lineups yet', 'Assign players to First XI, Backup XI or Future XI to follow how they develop.',
      h('a', { class: 'dash-link', href: '#/lineups' }, 'Open Lineups'));
  } else if (dates.length < 2) {
    body = empty('trendUp', 'Not enough history', mode === 'historical'
      ? 'Historical lineups need lineups recorded on at least two snapshots in this range.'
      : 'Import at least two snapshots in this range to draw the chart.');
  } else {
    const metricFmt = (v, axis) => (axis ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : v.toFixed(1));
    body = h('div', { class: 'dash-chart-wrap' },
      lineChart({
        label: `${dev.metric.toUpperCase()} by lineup`, dates, series: shown.map((s) => ({ ...s, points: s.points.filter((q) => q.date <= ctx.date) })),
        format: metricFmt, dateShort: shortDate, dateLong: formatGameDate, minPad: dev.metric === 'age' ? 0.5 : 1,
        pointNote: (q) => (q.value !== null ? `${q.n}/${q.of}` : ''),
      }),
      h('div', { class: 'dash-dev-sum' }, shown.map((s) => {
        const x = byId[s.id];
        return h('div', { class: 'dash-dev-item', dataset: { id: s.id } },
          h('span', { class: 'dash-dev-name' }, h('span', { class: 'dash-legend-key', style: `background:${s.color}` }), s.name),
          h('span', { class: 'dash-dev-val' }, x.last ? fmt1(x.last.value) : '—'),
          x.change !== null ? delta(x.change, { tone: dev.metric !== 'age' }) : h('span', { class: 'dash-delta flat' }, '—'));
      })));
  }
  const caption = mode === 'historical' ? 'Historical lineups: each lineup as recorded on each snapshot'
    : 'Current lineup history: today\u2019s lineups, with their players\u2019 values at each snapshot';
  return widgetCard(w, { right: metricSeg }, controls, body, assigned ? legend : null, assigned ? h('p', { class: 'dash-caption', id: 'dash-dev-mode' }, caption) : null);
}

// ---- 3. Squad Alerts ----------------------------------------------------------------------

const SEV_COLOR = { red: '#ef8f86', orange: '#f5a85a', green: '#7fd892', blue: '#6fb3ff' };
const ALERT_ICON = {
  'missing-starter': 'pitch', 'missing-backup': 'depth', 'depth-gap': 'depth', ageing: 'calendar', decline: 'trendDown',
  'backup-overtaking': 'trendUp', emerging: 'sparkle', 'future-ready': 'star', 'shortlist-gain': 'trendUp',
};

function personCell(ctx, r, sub) {
  return h('a', { class: 'dash-person', href: playerHref(ctx, r.key), onclick: closeOpenSheet },
    h('span', { class: 'dash-person-name' }, r.name || '—'), sub ? h('span', { class: 'dash-person-sub' }, sub) : null);
}
let openClose = null;
function closeOpenSheet() { const c = openClose; openClose = null; c?.(); }
function sheet(title, content, actions = []) {
  const s = openSheet({ title, content, actions: [...actions, { label: 'Close', kind: 'secondary', onClick: (close) => close() }], onClose: () => { openClose = null; } });
  openClose = s.close;
}

function alertDetail(ctx, a) {
  const ca = (r) => (r && D.validCA(r.ca) !== null ? r.ca : '—');
  const pa = (r) => (r && D.validPA(r.pa) !== null ? r.pa : '—');
  let rows;
  if (a.id === 'missing-starter') {
    rows = a.items.map((x) => h('div', { class: 'dash-drow' }, h('span', { class: 'dash-slot' }, x.slot), h('span', { class: 'dash-drow-text' }, 'No starter')));
  } else if (a.id === 'missing-backup') {
    rows = a.items.map((x) => h('div', { class: 'dash-drow' }, h('span', { class: 'dash-slot' }, x.slot),
      x.same && x.player ? h('span', { class: 'dash-drow-text' }, 'Same player as the starter: ', personCell(ctx, x.player)) : h('span', { class: 'dash-drow-text' }, x.same ? 'Same player as the starter' : 'No backup')));
  } else if (['depth-gap', 'backup-overtaking', 'future-ready'].includes(a.id)) {
    const labels = a.id === 'future-ready' ? ['Future XI', 'Backup XI'] : ['First XI', 'Backup XI'];
    rows = a.items.map((x) => h('div', { class: 'dash-drow dash-drow-pair' },
      h('span', { class: 'dash-slot' }, x.slot),
      h('div', { class: 'dash-pair' },
        h('div', { class: 'dash-pair-line' }, h('span', { class: 'dash-pair-tag' }, labels[0]), personCell(ctx, x.a), h('b', {}, ca(x.a))),
        h('div', { class: 'dash-pair-line' }, h('span', { class: 'dash-pair-tag' }, labels[1]), personCell(ctx, x.b), h('b', {}, ca(x.b)))),
      h('div', { class: 'dash-pair-side' },
        h('span', { class: `dash-diff ${a.id === 'depth-gap' ? 'warn' : 'good'}` }, `${a.id === 'depth-gap' ? MINUS : '+'}${x.diff}`),
        a.id === 'backup-overtaking' ? h('button', { type: 'button', class: 'dash-mini-btn', onclick: async () => {
          closeOpenSheet();
          await setCompareSide('left', pidOf(ctx, x.a.key));
          await setCompareSide('right', pidOf(ctx, x.b.key));
          location.hash = '#/compare';
        } }, icon('compare'), 'Compare') : null)));
  } else if (a.id === 'ageing') {
    rows = a.items.map((x) => h('div', { class: 'dash-drow' }, h('span', { class: 'dash-slot' }, x.slot), personCell(ctx, x.a, `Age ${x.age}`),
      h('span', { class: 'dash-nums' }, h('span', {}, 'CA ', h('b', {}, ca(x.a))), h('span', {}, 'PA ', h('b', {}, pa(x.a))))));
  } else if (a.id === 'emerging') {
    rows = a.items.map((x) => h('div', { class: 'dash-drow' }, h('span', { class: 'dash-slot' }, primaryPos(ctx, x.a.key)), personCell(ctx, x.a, `${SQUAD_NAME[x.a.squad] || ''} · Age ${x.a.age}`),
      h('span', { class: 'dash-nums' }, h('span', {}, 'CA ', h('b', {}, ca(x.a))), h('span', {}, 'PA ', h('b', {}, pa(x.a))))));
  } else {
    rows = a.items.map((x) => h('div', { class: 'dash-drow' }, h('span', { class: 'dash-slot' }, primaryPos(ctx, x.a.key)), personCell(ctx, x.a, `CA ${x.from} \u2192 ${x.a.ca}`),
      h('span', { class: `dash-diff ${x.diff > 0 ? 'good' : 'bad'}` }, signed(x.diff, 0))));
  }
  const note = a.ref ? h('p', { class: 'dash-caption' }, `Compared with ${formatGameDate(a.ref)}`) : null;
  const actions = a.lineup ? [{ label: `Open ${a.lineup === 'first-xi' ? 'First XI' : 'Backup XI'}`, onClick: (close) => { close(); location.hash = `#/lineups/${a.lineup}`; } }] : [];
  sheet(a.text, h('div', { class: 'dash-detail', id: 'dash-alert-detail' }, note, ...rows), actions);
}

function alertRow(ctx, a) {
  return h('button', { type: 'button', class: 'dash-alert', dataset: { id: a.id, severity: a.severity }, onclick: () => alertDetail(ctx, a) },
    h('span', { class: 'dash-alert-icon', style: `color:${SEV_COLOR[a.severity]};background:${SEV_COLOR[a.severity]}1f` }, icon(ALERT_ICON[a.id] || 'alert')),
    h('span', { class: 'dash-alert-text' }, a.text),
    icon('chevron', 'dash-chev'));
}

function alertsWidget(w, ctx) {
  const r = D.squadAlerts(ctx.idx, { date: ctx.date, history: ctx.history, current: ctx.current, shortlistKeys: ctx.shortlistKeys });
  const list = r.alerts;
  const setup = r.setup ? h('a', { class: 'dash-alert dash-alert-setup', href: '#/lineups', dataset: { id: 'setup' } },
    h('span', { class: 'dash-alert-icon', style: 'color:var(--text-2);background:rgba(255,255,255,0.06)' }, icon('pitch')),
    h('span', { class: 'dash-alert-text' }, 'Set up First XI, Backup XI and Future XI to check your depth'),
    icon('chevron', 'dash-chev')) : null;
  const badge = list.length ? h('span', { class: 'dash-badge', id: 'dash-alert-count', 'aria-label': `${list.length} alert categories` }, String(list.length)) : null;
  let body;
  if (!list.length && !setup) body = empty('checkCircle', 'No issues detected', null, null, 'good');
  else {
    body = h('div', { class: 'dash-alerts' }, setup, ...list.slice(0, 4).map((a) => alertRow(ctx, a)));
  }
  const note = r.lineupMode === 'current' && ctx.date !== ctx.newest && !r.setup
    ? h('p', { class: 'dash-caption' }, 'No lineups were recorded for this snapshot: lineup checks use today\u2019s lineups.') : null;
  return widgetCard(w, { badge }, body,
    list.length > 4 ? viewAll(list.length, () => sheet('Squad Alerts', h('div', { class: 'dash-alerts', id: 'dash-alerts-all' }, ...list.map((a) => alertRow(ctx, a))))) : null,
    note);
}

// ---- 4. Top Movers -----------------------------------------------------------------------------

function moverRow(ctx, x) {
  return h('a', { class: 'dash-row', href: playerHref(ctx, x.a.key), onclick: closeOpenSheet },
    h('span', { class: 'dash-row-main' }, h('span', { class: 'dash-row-name' }, x.a.name || '—'),
      h('span', { class: 'dash-row-sub' }, [primaryPos(ctx, x.a.key), D.validAge(x.a.age) !== null ? `Age ${x.a.age}` : null].filter(Boolean).join(' · '))),
    h('span', { class: 'dash-row-ca' }, h('span', { class: 'dash-row-lab' }, 'CA'), String(x.a.ca)),
    h('span', { class: `dash-move ${x.diff > 0 ? 'up' : 'down'}` }, icon(x.diff > 0 ? 'trendUp' : 'trendDown', 'dash-move-icon'), signed(x.diff, 0)));
}

function moversWidget(w, ctx, p, redraw) {
  const m = p.movers;
  const save = (patch) => { savePrefs({ ...p, movers: { ...m, ...patch } }); redraw(); };
  const r = D.topMovers(ctx.idx, { date: ctx.date, period: m.period, pop: m.pop, dir: m.dir, shortlistKeys: ctx.shortlistKeys });
  const controls = h('div', { class: 'dash-controls dash-controls-2' },
    select(D.MOVER_PERIODS.map((x) => [x.id, x.label]), m.period, (v) => save({ period: v }), 'Period', 'dash-mv-period'),
    select([['club', 'Entire Club'], ['first', 'First Team'], ['reserve', 'Reserves'], ['youth', 'Youth'], ['shortlists', 'Shortlists']], m.pop, (v) => save({ pop: v }), 'Players', 'dash-mv-pop'));
  let body, more = null, caption = null;
  if (!r) {
    body = empty('trendUp', 'No earlier snapshot', 'Top Movers compares this snapshot with an earlier one.');
  } else if (!r.rows.length) {
    body = empty(m.dir === 'up' ? 'trendUp' : 'trendDown', m.dir === 'up' ? 'No improving players' : 'No declining players', null);
  } else {
    body = h('div', { class: 'dash-rows', id: 'dash-movers-list' }, r.rows.slice(0, 5).map((x) => moverRow(ctx, x)));
    if (r.rows.length > 5) more = viewAll(r.rows.length, () => sheet(`Top Movers · ${m.dir === 'up' ? 'Improving' : 'Declining'}`, h('div', { class: 'dash-rows', id: 'dash-movers-all' }, r.rows.map((x) => moverRow(ctx, x)))));
  }
  if (r) caption = h('p', { class: 'dash-caption', id: 'dash-mv-caption' }, r.ref ? `CA change since ${formatGameDate(r.ref)}` : 'CA change since each player\u2019s first snapshot');
  return widgetCard(w, { right: seg([['up', 'Improving'], ['down', 'Declining']], m.dir, (v) => save({ dir: v }), 'Direction', 'dash-seg-sm') },
    controls, body, more, caption);
}

// ---- 5. Wonderkids ----------------------------------------------------------------------------

function wonderRow(ctx, x) {
  const bar = D.potentialBar(x.ca, x.pa);
  return h('a', { class: 'dash-wk', href: playerHref(ctx, x.a.key), onclick: closeOpenSheet },
    h('div', { class: 'dash-wk-top' },
      h('span', { class: 'dash-row-main' }, h('span', { class: 'dash-row-name' }, x.a.name || '—'),
        h('span', { class: 'dash-row-sub' }, [`Age ${x.a.age}`, primaryPos(ctx, x.a.key), SQUAD_NAME[x.a.squad]].filter(Boolean).join(' · '))),
      h('span', { class: 'dash-wk-nums' },
        h('span', { class: 'dash-wk-ca' }, h('span', { class: 'dash-row-lab' }, 'CA'), String(x.ca)),
        h('span', { class: 'dash-wk-pa' }, h('span', { class: 'dash-row-lab' }, 'PA'), String(x.pa)),
        h('span', { class: 'dash-wk-rem' }, `+${x.remaining}`))),
    h('div', { class: 'dash-bar', role: 'img', 'aria-label': `CA ${x.ca} of PA ${x.pa}, on a 200 scale` },
      h('span', { class: 'dash-bar-ca', style: `width:${bar.ca.toFixed(2)}%` }),
      h('span', { class: 'dash-bar-rem', style: `width:${bar.remaining.toFixed(2)}%` })));
}

function wonderWidget(w, ctx, p, redraw) {
  const k = p.wonder;
  const save = (patch) => { savePrefs({ ...p, wonder: { ...k, ...patch } }); redraw(); };
  const list = D.wonderkids(ctx.idx, { date: ctx.date, maxAge: k.age, sort: k.sort });
  const controls = h('div', { class: 'dash-controls' },
    seg(D.WONDER_AGES.map((a) => [a.id, a.label]), k.age, (v) => save({ age: Number(v) }), 'Maximum age (inclusive)', 'dash-seg-sm dash-ages'),
    select(D.WONDER_SORTS.map((x) => [x.id, x.label]), k.sort, (v) => save({ sort: v }), 'Sort', 'dash-wk-sort'));
  const body = list.length
    ? h('div', { class: 'dash-wks', id: 'dash-wk-list' }, list.slice(0, 5).map((x) => wonderRow(ctx, x)))
    : empty('star', 'No qualifying players', `No club player aged ${k.age} or under with a known CA and PA.`);
  return widgetCard(w, {}, controls, body,
    list.length > 5 ? viewAll(list.length, () => sheet(`Wonderkids · U${k.age}`, h('div', { class: 'dash-wks', id: 'dash-wk-all' }, list.map((x) => wonderRow(ctx, x))))) : null,
    h('p', { class: 'dash-caption' }, `Aged ${k.age} or under · bar: CA, then potential still to come, on the 0\u2013200 scale`));
}

const RENDER = { overview: overviewWidget, development: developmentWidget, alerts: alertsWidget, movers: moversWidget, wonderkids: wonderWidget };

// ---- Customise ---------------------------------------------------------------------------------

function openCustomise(onChange) {
  let p = prefs();
  const list = h('div', { class: 'dash-cust', id: 'dash-cust-list', role: 'list' });
  const commit = (next) => { p = next; savePrefs(p); draw(); onChange(); };
  const move = (id, by) => {
    const order = [...p.order];
    const i = order.indexOf(id), j = i + by;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    commit({ ...p, order });
  };
  function draw() {
    list.replaceChildren(...p.order.map((id, i) => {
      const wdef = WIDGETS.find((x) => x.id === id);
      const on = !p.hidden.includes(id);
      const row = h('div', { class: 'dash-cust-row', role: 'listitem', dataset: { id } },
        h('span', { class: 'dash-grip', 'aria-hidden': 'true' }, icon('grip')),
        icon(wdef.icon, 'dash-cust-icon'),
        h('span', { class: 'dash-cust-name' }, wdef.name),
        h('button', { type: 'button', class: 'dash-move-btn', 'aria-label': `Move ${wdef.name} up`, disabled: i === 0, onclick: () => move(id, -1) }, icon('arrowUp')),
        h('button', { type: 'button', class: 'dash-move-btn', 'aria-label': `Move ${wdef.name} down`, disabled: i === p.order.length - 1, onclick: () => move(id, 1) }, icon('arrowDown')),
        h('button', {
          type: 'button', role: 'switch', class: `dash-switch${on ? ' on' : ''}`, 'aria-checked': String(on), 'aria-label': `Show ${wdef.name}`,
          onclick: () => commit({ ...p, hidden: on ? [...p.hidden, id] : p.hidden.filter((x) => x !== id) }),
        }, h('span', { class: 'dash-switch-knob' })));
      dragHandle(row, id);
      return row;
    }));
  }
  // Drag by the handle: the row follows the finger; dropping reorders.
  function dragHandle(row, id) {
    const grip = row.querySelector('.dash-grip');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const rows = [...list.children];
      const rects = rows.map((r) => r.getBoundingClientRect());
      const start = e.clientY;
      const from = rows.indexOf(row);
      let to = from;
      row.classList.add('dragging');
      const onMove = (ev) => {
        const dy = ev.clientY - start;
        row.style.transform = `translateY(${dy}px)`;
        const mid = rects[from].top + rects[from].height / 2 + dy;
        to = rects.reduce((best, r, i) => (Math.abs(r.top + r.height / 2 - mid) < Math.abs(rects[best].top + rects[best].height / 2 - mid) ? i : best), from);
        rows.forEach((r, i) => {
          if (r === row) return;
          const shift = from < to && i > from && i <= to ? -rects[from].height - 8 : from > to && i < from && i >= to ? rects[from].height + 8 : 0;
          r.style.transform = shift ? `translateY(${shift}px)` : '';
        });
      };
      const onUp = () => {
        grip.removeEventListener('pointermove', onMove);
        grip.removeEventListener('pointerup', onUp);
        grip.removeEventListener('pointercancel', onUp);
        rows.forEach((r) => { r.style.transform = ''; });
        row.classList.remove('dragging');
        if (to !== from) {
          const order = [...p.order];
          order.splice(to, 0, order.splice(from, 1)[0]);
          commit({ ...p, order });
        }
      };
      grip.addEventListener('pointermove', onMove);
      grip.addEventListener('pointerup', onUp);
      grip.addEventListener('pointercancel', onUp);
    });
  }
  draw();
  openSheet({
    title: 'Customise Dashboard', content: list,
    actions: [
      { label: 'Reset to Default', kind: 'secondary', onClick: () => commit({ ...p, order: [...DEFAULTS.order], hidden: [] }) },
      { label: 'Done', onClick: (close) => close() },
    ],
  });
}

// ---- Dashboard -----------------------------------------------------------------------------------

/** The dashboard section (heading + widgets), filled once the snapshot's data is loaded. */
export function Dashboard() {
  const widgetsEl = h('div', { class: 'dash-widgets', 'aria-busy': 'true' });
  const root = h('section', { class: 'dash', id: 'dashboard', 'aria-label': 'Dashboard' },
    h('div', { class: 'dash-head' },
      h('h2', { class: 'dash-title' }, 'Dashboard'),
      h('button', { type: 'button', class: 'dash-custom-btn', id: 'dash-customise', 'aria-label': 'Customise Dashboard', title: 'Customise Dashboard', onclick: () => openCustomise(redraw) }, icon('sliders'))),
    widgetsEl);
  let ctx = null;
  let seq = 0;

  function paint() {
    const p = prefs();
    const shown = p.order.filter((id) => !p.hidden.includes(id));
    if (!shown.length) {
      widgetsEl.replaceChildren(h('div', { class: 'dash-card dash-none' }, empty('sliders', 'All widgets are hidden', null,
        h('button', { type: 'button', class: 'dash-link', id: 'dash-none-customise', onclick: () => openCustomise(redraw) }, 'Customise Dashboard'))));
      return;
    }
    // Only the visible widgets are calculated.
    widgetsEl.replaceChildren(...shown.map((id) => {
      try { return RENDER[id](WIDGETS.find((x) => x.id === id), ctx, p, redraw); } catch (e) {
        console.error(e);
        return h('section', { class: 'dash-card', id: `dash-${id}` }, empty('alert', 'This widget could not be shown', null));
      }
    }));
  }
  function redraw() {
    if (!ctx) return;
    const y = window.scrollY;
    paint();
    window.scrollTo(0, y);
  }
  async function load() {
    const mine = ++seq;
    const date = dashboardDate();
    if (!date) { widgetsEl.replaceChildren(); return; }
    const next = await loadContext(date);
    if (mine !== seq) return;
    ctx = next;
    paint();
    widgetsEl.removeAttribute('aria-busy');
    window.dispatchEvent(new CustomEvent('squadlab:content'));
  }
  root.reload = load;
  load();
  return root;
}

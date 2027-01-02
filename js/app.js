// SquadLab entry point: wires the shell (header, file picker) to the views.

import * as store from './store.js';
import { currentRoute, onRouteChange } from './router.js';
import { formatGameDate } from './data/snapshot.js';
import { showError } from './ui/components/feedback.js';
import { h } from './ui/dom.js';
import { pick, wireFileInput } from './ui/dataMenu.js';
import { HomeView } from './ui/views/home.js';
import { SquadView } from './ui/views/squad.js';
import { ShortlistsView } from './ui/views/shortlists.js';
import { TagsView } from './ui/views/tags.js';
import { SuccessorsListView } from './ui/views/successorsList.js';
import { placeOf, sectionById, syncCareer, remember, BottomNav, SubTabs } from './ui/nav.js';
import { CompareView } from './ui/views/compare.js';
import { DepthView, DepthPositionView } from './ui/views/depth.js';
import { StaffView } from './ui/views/staff.js';
import { StaffProfileView } from './ui/views/staffProfile.js';
import { AtlasView } from './ui/views/atlas.js';
import { TacticView } from './ui/views/tactic.js';
import { LineupView } from './ui/views/lineup.js';
import { LineupPickerView, pickerOpenedFrom } from './ui/views/lineupPicker.js';
import { PlayerView } from './ui/views/player.js';
import { DevelopmentView } from './ui/views/development.js';
import { PlayerScreenView } from './ui/views/playerScreens.js';
import { SuccessorsView } from './ui/views/successors.js';
import { DevCentreView } from './ui/views/devCentre.js';
import { ClubView } from './ui/views/club.js';
import { CoachPlannerView } from './ui/views/planner/index.js';
import { SnapshotsView, SnapshotView, SnapshotCompareView } from './ui/views/snapshots.js';
import { CompetitionsView } from './ui/views/competitions.js';
import { CompetitionClubView } from './ui/views/competitionClub.js';

const els = {
  header: document.querySelector('.topbar'),
  view: document.getElementById('view'),
  back: document.getElementById('back-btn'),
  home: document.getElementById('home-btn'),
  brand: document.getElementById('brand'),
  title: document.getElementById('page-title'),
  titleMain: document.getElementById('page-title-main'),
  titleSub: document.getElementById('page-title-sub'),
};

// Page actions (e.g. Copy for ChatGPT on the player lists), just left of Home.
const headerActions = h('div', { class: 'topbar-actions', hidden: true });
els.home.before(headerActions);

// The bottom bar lives outside the view so it stays put while pages change.
const bnavHost = h('div', { class: 'bnav-host', hidden: true });
document.body.append(bnavHost);

function problemView(title, detail) {
  return {
    title: 'SquadLab',
    back: '#/',
    body: h('div', { class: 'empty problem' },
      h('p', { class: 'empty-title' }, title),
      h('p', { class: 'empty-text' }, detail),
      h('a', { class: 'btn btn-secondary', href: '#/' }, 'Back to Home')),
  };
}

const VIEWS = {
  home: () => HomeView({ onImport: () => pick('snapshot'), onRestore: () => pick('backup') }),
  squadTeam: (p) => SquadView(p),
  shortlists: (p, q) => ShortlistsView({ ...p, query: q }),
  tags: (p) => TagsView(p),
  lineups: (p, q) => LineupView({ query: q }),
  mgmtSuccessors: () => SuccessorsListView(),
  compare: (p, q) => CompareView({ query: q }),
  atlas: (p, q) => AtlasView({ query: q }),
  depth: () => DepthView(),
  depthPosition: (p) => DepthPositionView(p),
  staff: (p, q) => StaffView({ query: q }),
  staffProfile: (p, q) => StaffProfileView({ ...p, query: q }),
  tactic: () => TacticView(),
  lineup: (p, q) => LineupView({ ...p, query: q }),
  lineupPick: (p) => LineupPickerView(p),
  player: (p, q) => PlayerView({ ...p, query: q }),
  development: (p, q) => DevelopmentView({ ...p, query: q }),
  playerScreen: (p, q) => PlayerScreenView({ ...p, query: q }),
  successors: (p, q) => SuccessorsView({ ...p, query: q }),
  devBoard: () => DevCentreView(),
  club: () => ClubView(),
  coachPlanner: () => CoachPlannerView(),
  snapshots: () => SnapshotsView(),
  snapshotView: (p, q) => SnapshotView({ ...p, query: q }),
  snapshotCompare: (p, q) => SnapshotCompareView({ query: q }),
  competitions: (p, q) => CompetitionsView({ query: q }),
  competitionClub: (p) => CompetitionClubView(p),
};

// Remember list scroll positions so Back from a profile returns to the same spot.
const scrollMemory = new Map();
const REMEMBER_SCROLL = new Set(['squadTeam', 'shortlists', 'tags', 'compare', 'devBoard', 'snapshots', 'club', 'depth', 'depthPosition', 'staff', 'competitions', 'competitionClub', 'lineups', 'lineup', 'tactic', 'home', 'mgmtSuccessors', 'coachPlanner']);

// A page that fills in after loading (the dashboard) gets its remembered scroll once it's there.
let pendingScroll = null;
window.addEventListener('squadlab:content', () => {
  if (!pendingScroll || pendingScroll.full !== lastRoute?.full) { pendingScroll = null; return; }
  window.scrollTo(0, pendingScroll.y);
  pendingScroll = null;
});
['touchstart', 'wheel'].forEach((t) => window.addEventListener(t, () => { pendingScroll = null; }, { passive: true }));

let renderToken = 0;
let lastRoute = null;

async function render() {
  const token = ++renderToken;
  const route = currentRoute();

  // Everything except Home needs imported data.
  if (!store.getModel() && route.name !== 'home') {
    location.replace('#/');
    return;
  }

  // Another career: nothing remembered from the previous one is reused.
  if (syncCareer()) scrollMemory.clear();

  if (lastRoute && (REMEMBER_SCROLL.has(lastRoute.name) || lastRoute.name === 'player' || lastRoute.name === 'staffProfile')) scrollMemory.set(lastRoute.full, window.scrollY);

  // The picker returns to the pitch with Back when it was opened from it.
  if (route.name === 'lineupPick' && lastRoute?.name !== 'lineupPick') pickerOpenedFrom(lastRoute ? `#${lastRoute.full}` : null);

  // A page that can't be found or fails to build says so, rather than
  // silently returning to Home.
  let vm = null;
  try {
    vm = VIEWS[route.name] ? await VIEWS[route.name](route.params, route.query) : null;
  } catch (e) {
    console.error(e);
    if (token !== renderToken) return;
    vm = problemView('This page couldn’t be shown', String(e?.message || e));
  }
  if (token !== renderToken) return; // a newer render started
  if (!vm) {
    if (route.name === 'notFound' && route.path && route.path !== '/') {
      vm = problemView('Page not found', `#${route.path} isn’t a SquadLab page. If you’ve just updated SquadLab, close the app completely and open it again so every file is up to date.`);
    } else {
      location.replace('#/');
      return;
    }
  }

  // Header
  const model = store.getModel();
  // Navigation: bottom bar (sections), sub-widget tabs and the view's own chip rows.
  const place = model ? placeOf(route) : { bar: false, section: null, sub: null };
  const section = place.sub ? sectionById(place.section) : null;
  remember(route, place);
  bnavHost.hidden = !place.bar;
  bnavHost.replaceChildren(...(place.bar ? [BottomNav(place.section)] : []));
  document.documentElement.classList.toggle('has-bnav', place.bar);
  document.documentElement.classList.toggle('has-subnav', !!section);
  const context = [].concat(vm.context || []).filter(Boolean);
  const top = section ? h('div', { class: 'secnav' }, SubTabs(section, place.sub), ...context) : (context.length ? h('div', { class: 'secnav' }, ...context) : null);
  if (section) vm = { ...vm, title: section.label };

  els.back.hidden = !vm.back;
  if (vm.back) els.back.setAttribute('href', vm.back);
  els.brand.hidden = !vm.isHome;
  els.home.hidden = !!vm.isHome; // one tap back to Home from any inner page
  const actions = (vm.headerActions || []).filter(Boolean);
  headerActions.replaceChildren(...actions);
  headerActions.hidden = !actions.length;
  document.documentElement.classList.toggle('on-home', !!vm.isHome);
  document.documentElement.classList.toggle('on-player', !!vm.revealTitle);
  document.documentElement.classList.toggle('on-atlas', vm.pageClass === 'page-atlas');
  els.title.hidden = !!vm.isHome;
  els.titleMain.textContent = vm.title;
  const sub = vm.subtitle || (model ? `${model.club?.name ?? '—'} · ${formatGameDate(model.gameDate)}` : '');
  els.titleSub.textContent = sub;
  els.titleSub.hidden = !sub;
  document.title = vm.isHome ? 'SquadLab' : `${vm.title} · SquadLab`;

  els.view.replaceChildren(...[top, vm.body].filter(Boolean));
  if (route.full !== lastRoute?.full) {
    // A profile keeps its place only when coming back from a page opened from it (e.g. Atlas).
    const backFromChild = (route.name === 'player' || route.name === 'staffProfile') && lastRoute && [lastRoute.query.get('from'), `${lastRoute.query.get('from')}?`].includes(route.full);
    const remembered = REMEMBER_SCROLL.has(route.name) || backFromChild ? scrollMemory.get(route.full) : null;
    window.scrollTo(0, remembered ?? 0);
    pendingScroll = remembered && window.scrollY < remembered - 2 ? { full: route.full, y: remembered } : null;
  }
  watchRevealTitle(vm.revealTitle || null);
  lastRoute = route;
}

// Compact header on pages whose own card shows the name (the player profile):
// the header shows just the date, and the name slides in once the card's
// name has scrolled under the header. Fixed height, so nothing jumps.
let revealObserver = null;
function watchRevealTitle(target) {
  revealObserver?.disconnect();
  revealObserver = null;
  els.title.classList.toggle('reveal', !!target);
  const setShown = (shown) => els.title.classList.toggle('show-name', shown);
  if (!target) { setShown(false); return; }
  const headerH = () => els.header.getBoundingClientRect().height;
  // Correct state straight away (e.g. a re-render while scrolled down).
  setShown(target.getBoundingClientRect().bottom <= headerH());
  if (!('IntersectionObserver' in window)) { setShown(true); return; }
  revealObserver = new IntersectionObserver(([e]) => {
    setShown(!e.isIntersecting && e.boundingClientRect.top < headerH());
  }, { rootMargin: `-${Math.round(headerH())}px 0px 0px 0px` });
  revealObserver.observe(target);
}

// Keep sticky elements (list column headings) just below the real header height,
// whatever the safe-area inset is.
function trackHeaderHeight() {
  const set = () => document.documentElement.style.setProperty('--header-h', `${els.header.getBoundingClientRect().height}px`);
  set();
  // border-box so changes to the safe-area padding are noticed too
  if ('ResizeObserver' in window) new ResizeObserver(set).observe(els.header, { box: 'border-box' });
  window.addEventListener('resize', set);
  window.addEventListener('orientationchange', set);
}

// Mark the installed Home Screen app so CSS can be checked/tuned for it.
function markDisplayMode() {
  const standalone = window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
  document.documentElement.classList.toggle('standalone', !!standalone);
}

// Club crests are cached for offline use by a worker that handles only them.
function registerCrestCache() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('[SquadLab] crest cache', e));
}

async function start() {
  markDisplayMode();
  registerCrestCache();
  trackHeaderHeight();
  wireFileInput();
  store.subscribe(() => render());
  onRouteChange(render);
  try {
    await store.init();
  } catch (e) {
    showError('Could not load saved data', [String(e?.message || e)], 'Nothing has been deleted. Try reloading the app.');
    render();
  }
}

start();

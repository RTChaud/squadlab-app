import { h, icon } from '../dom.js';
import { getModel } from '../../store.js';
import { openDataMenu } from '../dataMenu.js';
import { formatGameDate } from '../../data/snapshot.js';
import { clubIdentity, FALLBACK_CREST } from '../../data/clubIdentity.js';

function welcome(onImport, onRestore) {
  return h('div', { class: 'welcome' },
    h('img', { class: 'welcome-logo', src: 'icons/logo.png', alt: 'SquadLab' }),
    h('p', { class: 'welcome-text' }, 'Import a snapshot from your Football Manager save to see your squad and shortlists.'),
    h('button', { type: 'button', class: 'btn btn-primary btn-large', onclick: onImport },
      icon('upload'), 'Import FM snapshot'),
    h('button', { type: 'button', class: 'btn btn-text', onclick: onRestore }, 'or restore an app backup'),
    h('p', { class: 'privacy' }, 'Your data stays on this device. It is stored in this browser only and never uploaded.'),
  );
}

// ---- Club banner ----------------------------------------------------------------------
// Crest + club name with the in-game date beneath (a shortcut to Snapshots), a
// tap anywhere else opens My Club,
// faint oversized crest clipped on the right and faint club-colour accents.
// Identity comes from data/clubs.json; unknown clubs get the SquadLab logo.

function clubBanner(model) {
  const name = model.club?.name || '—';
  const date = formatGameDate(model.gameDate);
  const crest = h('img', { class: 'club-crest-img', src: FALLBACK_CREST, alt: '', width: 48, height: 48, decoding: 'async' });
  const watermark = h('img', { class: 'club-watermark', src: FALLBACK_CREST, alt: '', 'aria-hidden': 'true', decoding: 'async' });
  const banner = h('section', { class: 'club-banner fallback-crest', 'aria-label': `${name}, ${date}` },
    h('span', { class: 'club-banner-deco', 'aria-hidden': 'true' }, watermark),
    // The whole banner opens My Club; the date stays its own link to Snapshots.
    h('a', { class: 'club-banner-link', href: '#/club', 'aria-label': `${name}: open My Club` }),
    h('span', { class: 'club-crest' }, crest),
    h('div', { class: 'club-text' },
      h('p', { class: 'save-club club-name', title: name }, name),
      h('a', { class: 'save-date club-date', href: '#/snapshots', 'aria-label': `${date}, open Snapshots` },
        date, icon('chevron', 'club-date-chev'))));

  clubIdentity(model.club).then((id) => {
    const [a, b] = id.colours;
    if (a) banner.style.setProperty('--club-a', a);
    if (b || a) banner.style.setProperty('--club-b', b || a);
    banner.classList.toggle('has-colours', !!a);
    if (!id.crestIsFallback) {
      const fail = () => { crest.src = FALLBACK_CREST; watermark.src = FALLBACK_CREST; banner.classList.add('fallback-crest'); };
      crest.addEventListener('error', fail, { once: true });
      crest.src = id.crest; watermark.src = id.crest;
      banner.classList.remove('fallback-crest');
    }
  });
  return banner;
}

const dataButton = () => h('button', {
  type: 'button', id: 'data-btn', class: 'icon-btn header-action home-data-btn', 'aria-label': 'Data', title: 'Data',
  'aria-haspopup': 'dialog', onclick: () => openDataMenu(),
}, icon('data', 'home-data-icon'));

export function HomeView({ onImport, onRestore }) {
  const model = getModel();
  if (!model) return { title: 'SquadLab', isHome: true, headerActions: [dataButton()], body: welcome(onImport, onRestore) };
  return {
    title: 'SquadLab',
    isHome: true,
    headerActions: [dataButton()],
    body: h('div', { class: 'home' },
      h('div', { class: 'home-backdrop', 'aria-hidden': 'true' }, h('span', { class: 'home-pitch' })),
      clubBanner(model)),
  };
}

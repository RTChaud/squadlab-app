// Management → Successors (#/management/successors): a placeholder for the
// squad-wide succession view. Player-level Successors (#/player/<id>/successors)
// is separate and unchanged.

import { h } from '../dom.js';
import { pictogram } from '../components/pictograms.js';

export function ManagementSuccessorsView() {
  return {
    title: 'Successors',
    back: '#/',
    body: h('div', { class: 'empty soon', id: 'mgmt-successors' },
      pictogram('successors', 'soon-icon'),
      h('p', { class: 'empty-title' }, 'Successors'),
      h('p', { class: 'empty-text' }, 'Coming soon')),
  };
}

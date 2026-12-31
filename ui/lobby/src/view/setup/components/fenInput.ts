import { h } from 'snabbdom';

import { licon } from 'lib/licon';
import { hl, initMiniBoard } from 'lib/view';

import type SetupController from '@/setupCtrl';

export const fenInput = (ctrl: SetupController) => {
  const hex = ctrl.isHexPosition();
  if (!hex && ctrl.variant() !== 'fromPosition') return null;
  const fen = ctrl.fen();
  const pov = ctrl.color() === 'black' ? 'black' : 'white';
  return hl('div.config-group', [
    h('div.fen__form', [
      h('input#fen-input', {
        attrs: { placeholder: i18n.site.pasteTheFenStringHere, value: fen, readonly: hex },
        on: {
          input: (e: InputEvent) => {
            ctrl.fen((e.target as HTMLInputElement).value.replace(/_/g, ' ').trim());
            ctrl.validateFen();
          },
        },
        hook: { insert: ctrl.validateFen },
        class: { failure: ctrl.fenError },
      }),
      h('a.button.button-empty', {
        attrs: {
          'data-icon': licon.Pencil,
          title: i18n.site.boardEditor,
          href: hex
            ? '/hex/editor?' + new URLSearchParams({ fen })
            : '/editor' + (fen && !ctrl.fenError ? `/${fen.replace(/ /g, '_')}` : ''),
        },
      }),
    ]),
    !hex &&
      h(
        'a.fen__board',
        { attrs: { href: `/editor/${ctrl.lastValidFen.replace(/ /g, '_')}` } },
        !ctrl.lastValidFen || !ctrl.validFen()
          ? null
          : h('div.position.mini-board.cg-wrap.is2d', {
              attrs: { 'data-state': `${ctrl.lastValidFen},${pov}` },
              hook: {
                insert: vnode => initMiniBoard(vnode.elm as HTMLElement),
                update: vnode => initMiniBoard(vnode.elm as HTMLElement),
              },
            }),
      ),
  ]);
};

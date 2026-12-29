import { h } from 'snabbdom';

import { hl, onChange, option } from 'lib/view';
import { radioGroup } from 'lib/view/radio';

import type SetupController from '@/setupCtrl';

const levels = [1, 2, 3, 4, 5, 6, 7, 8].map(String);

export const levelButtons = (ctrl: SetupController) => {
  const { aiLevel } = ctrl;
  const simulations = ctrl.variant() === 'glinski' ? ctrl.hexZeroLevels() : undefined;
  const choices = simulations ? simulations.map((_, index) => String(index + 1)) : levels;
  const controls = site.blindMode
    ? [
        h('label', { attrs: { for: 'sf_level' } }, i18n.site.strength),
        h(
          'select#sf_level',
          { on: onChange(l => aiLevel(parseInt(l))) },
          choices.map(key =>
            option(
              key,
              aiLevel().toString(),
            )(simulations ? `${key} (${simulations[Number(key) - 1].toLocaleString()} simulations)` : key),
          ),
        ),
      ]
    : h('div.config-group', [
        h('div.label', i18n.site.strength),
        radioGroup({
          name: 'sf-level',
          active: aiLevel().toString(),
          onChange: key => aiLevel(parseInt(key)),
          buttons: choices.map(level => ({ key: level, content: level })),
        }),
      ]);
  return [
    controls,
    simulations &&
      hl('div', `HexChess Zero · ${simulations[aiLevel() - 1].toLocaleString()} simulations per move`),
  ];
};

import { licon } from 'lib/licon';
import perfIcons from 'lib/game/perfIcons';
import { dataIcon, enter, hl, onChange, option } from 'lib/view';

import { variantsForGameType } from '@/options';
import type SetupController from '@/setupCtrl';
import type { SetupVariant } from '@/interfaces';

const name = (variant: SetupVariant): string =>
  variant === 'glinski' ? 'Gliński’s Hexagonal Chess' : i18n.variant[variant];
const description = (variant: SetupVariant): string =>
  variant === 'glinski' ? 'Play on a 91-cell hexagonal board' : i18n.variant[`${variant}Title`];
const icon = (variant: SetupVariant) => dataIcon(variant === 'glinski' ? licon.Swords : perfIcons[variant]);

export const variantPicker = (setupCtrl: SetupController) => {
  const choices: SetupVariant[] = setupCtrl.gameType ? [...variantsForGameType(setupCtrl.gameType)] : [];
  if (setupCtrl.hexAllowed()) choices.push('glinski');
  if (site.blindMode && setupCtrl.gameType) {
    return hl('div.variant.label-select', [
      hl('label', { attrs: { for: 'sf_variant' } }, i18n.site.variant),
      hl(
        'select#sf_variant',
        { on: onChange(setupCtrl.selectVariant) },
        choices.map(variant =>
          option(variant, setupCtrl.variant())(name(variant)),
        ),
      ),
    ]);
  }

  const currentVariant = setupCtrl.variant();
  const isOpen = setupCtrl.variantMenuOpen();
  const inputId = 'mselect-variant';

  const toggleVariant = () => setupCtrl.toggleVariantMenu();
  const updateCheckboxAndToggle = () => {
    const checkbox = document.querySelector<HTMLInputElement>(`#${inputId}`);
    if (checkbox) checkbox.checked = false;
    toggleVariant();
  };

  const children = [
    hl('input.mselect__toggle', {
      attrs: { type: 'checkbox', id: inputId },
      on: { change: toggleVariant },
    }),
    hl(
      'label.mselect__label',
      {
        attrs: { for: inputId },
      },
      [
        hl('span.icon', { attrs: icon(currentVariant) }),
        hl('div.text', [
          hl('span.name', name(currentVariant)),
          hl('span.desc', description(currentVariant)),
        ]),
      ],
    ),
  ];

  if (isOpen && setupCtrl.gameType) {
    children.push(
      hl('div.fullscreen-mask', { on: { click: updateCheckboxAndToggle } }),
      hl(
        'div.mselect__list',
        hl(
          'table',
          hl(
            'tbody',
            choices.map(v =>
              hl(
                'tr.mselect__item',
                {
                  class: { current: v === setupCtrl.variant() },
                  attrs: { tabindex: '0' },
                  on: {
                    click: () => {
                      setupCtrl.selectVariant(v);
                      updateCheckboxAndToggle();
                    },
                    keydown: enter(() => {
                      setupCtrl.selectVariant(v);
                      updateCheckboxAndToggle();
                    }),
                  },
                },
                [
                  hl('td.icon', hl('span', { attrs: icon(v) })),
                  hl('td.name', name(v)),
                  hl('td.desc', description(v)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  return hl(
    'div.mselect',
    {
      class: { mselect__active: isOpen },
    },
    children,
  );
};

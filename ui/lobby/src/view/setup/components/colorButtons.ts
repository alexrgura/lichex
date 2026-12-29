import { colorChoiceName, colors, type ColorProp } from 'lib/setup/color';
import { colorButtons as renderButtons } from 'lib/setup/view/color';
import { hl, onChange, option, type VNode } from 'lib/view';

import { variantsWhereWhiteIsBetter } from '@/options';
import type SetupController from '@/setupCtrl';

export const colorButtons = ({ gameMode, gameType, variant, color }: SetupController) => {
  const current = variant();
  const randomColorOnly =
    gameType === 'hook' ||
    (gameType !== 'ai' && gameMode() === 'rated' && current !== 'glinski' && variantsWhereWhiteIsBetter.includes(current));

  return randomColorOnly
    ? undefined
    : site.blindMode
      ? hl('div', blindModeColorPicker(color))
      : renderButtons(color);
};

const blindModeColorPicker = (colorProp: ColorProp): VNode[] => [
  hl('label', { attrs: { for: 'sf_color' } }, i18n.site.side),
  hl(
    'select#sf_color',
    {
      on: onChange(colorProp),
    },
    colors.map(color => option(color, colorProp())(colorChoiceName(color))),
  ),
];

import { licon } from '@/licon';
import { bind, hl, spinnerVdom, type LooseVNodes } from '@/view';

interface RematchButtons {
  me: boolean;
  them: boolean;
  disabled: boolean;
  blind: boolean;
  decline: () => void;
  rematch: () => void;
  redraw?: () => void;
}

export function roundRematchButtons({
  me,
  them,
  disabled,
  blind,
  decline,
  rematch,
  redraw,
}: RematchButtons): LooseVNodes {
  return [
    them &&
      hl(
        'button.rematch-decline',
        {
          attrs: { 'data-icon': licon.X, title: i18n.site.decline, 'aria-label': i18n.site.decline },
          hook: bind('click', decline),
        },
        blind ? i18n.site.decline : '',
      ),
    hl(
      'button.fbt.rematch.white',
      {
        class: { me, glowing: them },
        attrs: {
          disabled,
          'aria-label': i18n.site.rematch,
          title: them
            ? i18n.site.yourOpponentWantsToPlayANewGameWithYou
            : me
              ? i18n.site.rematchOfferSent
              : '',
        },
        hook: bind('click', rematch, redraw),
      },
      [me ? spinnerVdom() : hl('span', i18n.site.rematch)],
    ),
  ];
}

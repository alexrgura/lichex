import { licon, type LiconValue } from '@/licon';
import { bind, bindClickAndFocus, dataIcon, hl, type VNode } from '@/view';

export function roundAction(
  key: string,
  icon: LiconValue,
  hint: string,
  enabled: () => boolean,
  activate: () => void,
  textOnly = false,
): VNode {
  return hl(
    `button.fbt.${key}`,
    {
      attrs: {
        type: 'button',
        disabled: !enabled(),
        'aria-label': hint,
        ...(!textOnly ? { title: hint } : {}),
      },
      hook: bind('click', () => {
        if (enabled()) activate();
      }),
    },
    textOnly ? [hint] : [hl('span', { attrs: dataIcon(icon) })],
  );
}

export function confirmRoundAction(
  key: string,
  icon: LiconValue,
  hint: string,
  confirm: () => void,
  cancel: () => void,
): VNode {
  return hl('div.act-confirm', [
    hl(key ? `button.fbt.yes.${key}` : 'button.fbt.yes', {
      attrs: { type: 'button', title: hint, 'aria-label': hint, 'data-icon': icon },
      hook: bindClickAndFocus(confirm),
    }),
    hl('button.fbt.no', {
      attrs: { type: 'button', title: i18n.site.cancel, 'aria-label': i18n.site.cancel, 'data-icon': licon.X },
      hook: bind('click', cancel),
    }),
  ]);
}

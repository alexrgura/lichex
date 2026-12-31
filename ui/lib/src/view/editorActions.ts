import { licon } from '@/licon';

import { domDialog } from './dialog';
import { dataIcon, hl, type VNode } from './snabbdom';

export function editorStudyButton(variant: string, fen: string | undefined, orientation: Color): VNode {
  return hl('form', { attrs: { method: 'post', action: '/study/as' } }, [
    hl('input', { attrs: { type: 'hidden', name: 'variant', value: variant } }),
    hl('input', { attrs: { type: 'hidden', name: 'fen', value: fen ?? '' } }),
    hl('input', { attrs: { type: 'hidden', name: 'orientation', value: orientation } }),
    hl(
      'button.button.button-empty.text',
      {
        attrs: { type: 'submit', disabled: !fen, ...dataIcon(licon.StudyBoard) },
        class: { disabled: !fen },
      },
      i18n.site.toStudy,
    ),
  ]);
}

export function editorContinueDialog(friend: string, computer?: string): void {
  const buttons = $('<div class="continue-with"></div>');
  if (computer)
    $('<a class="button" rel="nofollow"></a>')
      .attr('href', computer)
      .text(i18n.site.playAgainstComputer)
      .appendTo(buttons);
  $('<a class="button" rel="nofollow"></a>')
    .attr('href', friend)
    .text(i18n.site.challengeAFriend)
    .appendTo(buttons);
  void domDialog({
    closeButton: true,
    cash: buttons,
    modal: true,
    easyClose: 'clickOutside',
    show: true,
  });
}

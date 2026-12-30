import { h, type VNode } from 'snabbdom';

export function makeFirstMoveExpiration(): (
  timeLeft: number,
  myTurn: boolean,
  side: 'top' | 'bottom',
) => VNode {
  let rang = false;
  return (timeLeft: number, myTurn: boolean, side: 'top' | 'bottom') => {
    const secondsLeft = Math.floor(Math.max(0, timeLeft) / 1000);
    const emerg = myTurn && timeLeft < 8000;
    if (!rang && emerg) {
      site.sound.play('lowTime');
      rang = true;
    }
    return h(
      'div.expiration.expiration-' + side,
      { class: { emerg, 'bar-glider': myTurn } },
      i18n.site.nbSecondsToPlayTheFirstMove.asArray(secondsLeft, h('strong', secondsLeft)),
    );
  };
}

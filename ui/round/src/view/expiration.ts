import { isPlayerTurn, playable } from 'lib/game';
import { makeFirstMoveExpiration } from 'lib/game/view/firstMoveExpiration';
import type { MaybeVNode } from 'lib/view';

import type RoundController from '../ctrl';

const firstMoveExpiration = makeFirstMoveExpiration();

export default function (ctrl: RoundController): MaybeVNode {
  const d = playable(ctrl.data) && ctrl.data.expiration;
  if (!d) return undefined;
  const myTurn = isPlayerTurn(ctrl.data);
  return firstMoveExpiration(
    d.movedAt - Date.now() + d.millisToMove,
    myTurn,
    myTurn !== ctrl.flip ? 'bottom' : 'top',
  );
}

import { h, type VNode } from 'snabbdom';

import { hl } from '@/view';

export const roundMoveTag = 'aux8';
export const roundIndexTag = 'UkxZ';
export const roundMovesTag = 'DV2X';
export const roundReplayTag = 'r7lV';

interface DisplayMove {
  ply: number;
  san: string;
}

export function roundMoveRows(
  moves: Array<DisplayMove | null>,
  indexOffset: number,
  selectedPly: number,
  drawOffers: ReadonlySet<number>,
): Array<VNode | false> {
  const renderMove = (move: DisplayMove | null | undefined, orEmpty: boolean): VNode | false =>
    move
      ? h(roundMoveTag, { class: { bfCf: move.ply === selectedPly } }, [
          move.san.startsWith('P') ? move.san.slice(1) : move.san,
          drawOffers.has(move.ply) ? hl('draw', { attrs: { title: 'Draw offer' } }, '½?') : undefined,
        ])
      : orEmpty && h(roundMoveTag, '…');

  const rows: Array<VNode | false> = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push(
      h(roundIndexTag, indexOffset + i / 2),
      renderMove(moves[i], true),
      renderMove(moves[i + 1], false),
    );
  }
  return rows;
}

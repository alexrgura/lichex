import { h } from 'snabbdom';

import { promotionChoice, PROMOTABLE_ROLES } from '@/game/promotion';
import { mountApp } from '@/view';

import type { Color, Move, Position, Role } from './board';
import { hexPieceUrl } from './game';

export function promotionPreview(position: Position, move: Move): Position {
  const pieces = new Map(position.pieces);
  const pawn = pieces.get(move.from);
  if (pawn) {
    pieces.delete(move.from);
    pieces.set(move.to, pawn);
  }
  return { ...position, pieces, destinations: new Map(), lastMove: move };
}

interface HexPromotion {
  redraw: () => void;
  dismiss: () => void;
  isOpen: () => boolean;
  show(move: Move, color: Color, select: (role: Role) => void, restore: () => void): void;
}

export function mountHexPromotion(host: HTMLElement): HexPromotion {
  const el = document.createElement('div');
  host.append(el);
  let choice: { move: Move; color: Color; select: (role: Role) => void; restore: () => void } | undefined;
  const redraw = mountApp({
    el,
    makeCtrl: redraw => redraw,
    view: () => {
      if (!choice) return h('div');
      const { move, color, select, restore } = choice;
      const tile = host.querySelector(`[data-cell="${move.to}"] .hex-board__tile`);
      if (!tile) return h('div');
      const bounds = host.getBoundingClientRect();
      const { left, top, width, height } = tile.getBoundingClientRect();
      const step = height;
      const center = top - bounds.top + height / 2;
      const upward = center > bounds.height / 2;
      return h('div.hex-promotion', [
        promotionChoice(
          PROMOTABLE_ROLES,
          color,
          upward,
          i =>
            `top:${center - step / 2 + (upward ? -i : i) * step}px;left:${left - bounds.left + (width - step) / 2}px;width:${step}px;height:${step}px`,
          role => {
            dismiss();
            select(role);
          },
          () => {
            dismiss();
            restore();
          },
          role => `background-image:url(${hexPieceUrl({ color, role })})`,
        ),
      ]);
    },
  });
  const dismiss = () => {
    if (choice) {
      choice = undefined;
      redraw();
    }
  };
  new ResizeObserver(redraw).observe(host);
  return {
    redraw,
    dismiss,
    isOpen: () => !!choice,
    show(move: Move, color: Color, select: (role: Role) => void, restore: () => void) {
      choice = { move, color, select, restore };
      redraw();
      host.querySelector<HTMLElement>('#promotion-choice square')?.focus({ preventScroll: true });
    },
  };
}

import type { MoveMetadata } from '@lichess-org/chessground/types';
import { opposite, key2pos } from '@lichess-org/chessground/util';
import { h } from 'snabbdom';

import { AutoQueen } from '@/prefs';
import { type MaybeVNode, onInsert } from '@/view';

import type { WithGround } from './ground';

export type Hooks = {
  submit: (orig: Key, dest: Key, role: Role) => void;
  show?: (ctrl: PromotionCtrl, roles: Role[] | false) => void;
};

interface Promoting {
  orig: Key;
  dest: Key;
  pre: boolean;
  hooks: Hooks;
}

export const PROMOTABLE_ROLES = ['queen', 'knight', 'rook', 'bishop'] as const;

export const autoQueenForPromotion = (
  pref: AutoQueen,
  pre: boolean,
  ctrlKey = false,
  forced = false,
): boolean => !ctrlKey && (pref === AutoQueen.Always || (pref === AutoQueen.OnPremove && pre) || forced);

export function promotionChoice<R extends Role>(
  roles: readonly R[],
  color: Color,
  upward: boolean,
  squareStyle: (index: number) => string,
  finish: (role: R) => void,
  cancel: () => void,
  pieceStyle?: (role: R) => string,
): MaybeVNode {
  return h(
    'div#promotion-choice.' + (upward ? 'bottom' : 'top'),
    {
      hook: onInsert(el => {
        el.addEventListener('click', cancel);
        el.oncontextmenu = () => false;
      }),
    },
    roles.map((role, index) =>
      h(
        'square',
        {
          attrs: {
            style: squareStyle(index),
            role: 'button',
            tabindex: 0,
            'aria-label': role[0].toUpperCase() + role.slice(1),
          },
          hook: onInsert(el => {
            el.addEventListener('click', event => {
              event.stopPropagation();
              finish(role);
            });
            el.addEventListener('keydown', event => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancel();
              } else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                finish(role);
              }
            });
          }),
        },
        [h('piece.' + role + '.' + color, { attrs: pieceStyle ? { style: pieceStyle(role) } : {} })],
      ),
    ),
  );
}

export function promote(g: CgApi, key: Key, role: Role): void {
  const piece = g.state.pieces.get(key);
  if (piece?.role === 'pawn') g.setPieces(new Map([[key, { color: piece.color, role, promoted: true }]]));
}

export class PromotionCtrl {
  private promoting?: Promoting;
  private prePromotionRole?: Role;

  constructor(
    private readonly withGround: WithGround,
    private readonly onCancel: () => void,
    private readonly redraw: Redraw,
    private readonly variant: () => VariantKey = () => 'standard',
    private readonly autoQueenPref: AutoQueen = AutoQueen.Never,
  ) {}

  start = (orig: Key, dest: Key, hooks: Hooks, meta?: MoveMetadata, forceAutoQueen = false): boolean =>
    this.withGround(g => {
      const premovePiece = g.state.pieces.get(orig);
      const piece = premovePiece || g.state.pieces.get(dest);
      if (
        piece?.role === 'pawn' &&
        ((dest[1] === '8' && g.state.turnColor === 'black') ||
          (dest[1] === '1' && g.state.turnColor === 'white'))
      ) {
        if (
          this.variant() === 'atomic' &&
          (premovePiece ? g.state.pieces.get(dest)?.color === opposite(premovePiece.color) : !!meta?.captured)
        ) {
          if (premovePiece) this.setPrePromotion(dest, 'queen');
          else this.doPromote({ orig, dest, hooks }, 'queen');
          return true;
        }
        if (this.prePromotionRole && meta?.premove) {
          this.doPromote({ orig, dest, hooks }, this.prePromotionRole);
          return true;
        }
        if (
          !this.promoting &&
          autoQueenForPromotion(this.autoQueenPref, !!premovePiece, meta?.ctrlKey, forceAutoQueen)
        ) {
          if (premovePiece) this.setPrePromotion(dest, 'queen');
          else this.doPromote({ orig, dest, hooks }, 'queen');
          return true;
        }
        this.promoting = { orig, dest, pre: !!premovePiece, hooks };
        this.redraw();
        return true;
      }
      return false;
    }) || false;

  cancel = (): void => {
    if (this.dismiss()) this.onCancel();
  };

  dismiss = (): boolean => {
    const promoting = this.promoting;
    this.promoting = undefined;
    this.cancelPrePromotion(promoting);
    if (promoting) {
      this.redraw();
    }
    return !!promoting;
  };

  cancelPrePromotion = (promoting: Promoting | undefined = this.promoting): void => {
    promoting?.hooks.show?.(this, false);
    if (this.prePromotionRole) {
      this.withGround(g => g.setAutoShapes([]));
      this.prePromotionRole = undefined;
      this.redraw();
    }
  };

  view = (antichess?: boolean): MaybeVNode => {
    const promoting = this.promoting;
    if (!promoting) return undefined;
    promoting.hooks.show?.(this, antichess ? [...PROMOTABLE_ROLES, 'king'] : [...PROMOTABLE_ROLES]);

    return (
      this.withGround(g =>
        this.renderPromotion(
          promoting.dest,
          antichess ? [...PROMOTABLE_ROLES, 'king'] : PROMOTABLE_ROLES,
          opposite(g.state.turnColor),
          g.state.orientation,
        ),
      ) || null
    );
  };

  finish(role: Role): void {
    const promoting = this.promoting;
    if (promoting) {
      this.promoting = undefined;
      if (promoting.pre) this.setPrePromotion(promoting.dest, role);
      else this.doPromote(promoting, role);
      promoting.hooks.show?.(this, false);
      this.redraw();
    }
  }

  private doPromote(promoting: Omit<Promoting, 'pre'>, role: Role): void {
    this.withGround(g => promote(g, promoting.dest, role));
    promoting.hooks.submit(promoting.orig, promoting.dest, role);
  }

  private setPrePromotion(dest: Key, role: Role): void {
    this.prePromotionRole = role;
    this.withGround(g =>
      g.setAutoShapes([
        {
          orig: dest,
          piece: { color: opposite(g.state.turnColor), role },
          brush: '',
        },
      ]),
    );
  }

  private renderPromotion(dest: Key, pieces: readonly Role[], color: Color, orientation: Color): MaybeVNode {
    let left = (7 - key2pos(dest)[0]) * 12.5;
    if (orientation === 'white') left = 87.5 - left;

    return promotionChoice(
      pieces,
      color,
      color !== orientation,
      i => `top: ${(color === orientation ? i : 7 - i) * 12.5}%;left: ${left}%`,
      role => this.finish(role),
      this.cancel,
    );
  }
}

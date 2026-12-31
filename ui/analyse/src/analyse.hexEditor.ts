import { debounce } from 'lib';
import {
  cellKey,
  cells,
  mountHexBoard,
  type CellKey,
  type Color,
  type Piece,
  type Role,
} from 'lib/hexBoard/board';
import { boardCoordinates, hexPieceUrl, type RoundPosition } from 'lib/hexBoard/game';
import { licon, type LiconValue } from 'lib/licon';
import { bind, dataIcon, hl, mountApp, onInsert, type VNode } from 'lib/view';

import { loadHexPosition } from './hexPosition';

interface Config {
  initial: RoundPosition;
  position: RoundPosition;
  fen: string;
  color: Color;
}

const roles: Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
const colors: Color[] = ['white', 'black'];
const letters: Record<Role, string> = {
  king: 'k',
  queen: 'q',
  rook: 'r',
  bishop: 'b',
  knight: 'n',
  pawn: 'p',
};
const files = Array.from({ length: 11 }, (_, index) =>
  cells.filter(cell => cell.r === index - 5).map(cellKey),
);

function placement(pieces: ReadonlyMap<CellKey, Piece>): string {
  return files
    .map(file => {
      let empty = 0;
      let row = '';
      for (const key of file) {
        const piece = pieces.get(key);
        if (piece) {
          if (empty) row += empty;
          empty = 0;
          const letter = letters[piece.role];
          row += piece.color === 'white' ? letter.toUpperCase() : letter;
        } else empty++;
      }
      return row + (empty || '');
    })
    .join('/');
}

export function initModule(config: Config): void {
  const boardHost = document.querySelector<HTMLElement>('#hex-editor-board')!;
  const initialPieces = () => new Map(Object.entries(config.initial.pieces) as [CellKey, Piece][]);
  let pieces = new Map(Object.entries(config.position.pieces) as [CellKey, Piece][]);
  let color = config.color;
  let turn = config.position.turn;
  let [, , enPassant, halfmoves, fullmoves] = config.fen.split(' ');
  let tool: Piece | 'move' | 'erase' = 'move';
  let selected: CellKey | undefined;
  let validateRequest: AbortController | undefined;
  let legalFen = config.fen;
  let fen = config.fen;
  let error = '';

  function renderBoard() {
    board.setPosition({ pieces, destinations: new Map(), target: selected });
  }

  const board = mountHexBoard(
    boardHost,
    { pieces, destinations: new Map() },
    {
      orientation: color,
      coordinates: boardCoordinates(),
      pieceUrl: hexPieceUrl,
      onMove: () => {},
      onSelect(key) {
        if (tool === 'move') {
          if (!selected || selected === key) {
            selected = selected !== key && pieces.has(key) ? key : undefined;
            renderBoard();
            return;
          }
          const piece = pieces.get(selected);
          if (piece) pieces.set(key, piece);
          pieces.delete(selected);
          selected = undefined;
        } else if (tool === 'erase') pieces.delete(key);
        else pieces.set(key, tool);
        enPassant = '-';
        changePosition();
      },
    },
  );

  const validate = debounce(async (value: string, signal: AbortSignal) => {
    if (signal.aborted) return;
    try {
      const data = await loadHexPosition(value, [], undefined, signal);
      if (signal.aborted) return;
      legalFen = data.fen;
    } catch {
      if (signal.aborted) return;
      error = i18n.site.invalidFen;
    }
    redraw();
  }, 150);

  function changePosition() {
    fen = `${placement(pieces)} ${turn[0]} ${enPassant} ${halfmoves} ${fullmoves}`;
    legalFen = error = '';
    validateRequest?.abort();
    validateRequest = new AbortController();
    validate(fen, validateRequest.signal);
    renderBoard();
    redraw();
  }

  async function importFen(value: string) {
    validateRequest?.abort();
    validateRequest = new AbortController();
    const { signal } = validateRequest;
    legalFen = error = '';
    fen = value;
    redraw();
    try {
      const data = await loadHexPosition(value, [], undefined, signal);
      if (signal.aborted) return;
      pieces = new Map(Object.entries(data.position.pieces) as [CellKey, Piece][]);
      turn = data.position.turn;
      [, , enPassant, halfmoves, fullmoves] = data.fen.split(' ');
      selected = undefined;
      fen = legalFen = data.fen;
      renderBoard();
    } catch {
      if (signal.aborted) return;
      error = i18n.site.invalidFen;
    }
    redraw();
  }

  function reset(useInitial: boolean) {
    pieces = useInitial ? initialPieces() : new Map();
    turn = 'white';
    enPassant = '-';
    halfmoves = '0';
    fullmoves = '1';
    selected = undefined;
    changePosition();
  }

  function pick(next: typeof tool) {
    tool = next;
    selected = undefined;
    renderBoard();
    redraw();
  }

  function action(icon: LiconValue, name: string, fn: () => void): VNode {
    return hl(
      'button.button.button-empty.text',
      {
        attrs: { type: 'button', ...dataIcon(icon) },
        hook: bind('click', fn),
      },
      name,
    );
  }

  const redraw = mountApp({
    el: document.querySelector('#hex-editor-tools')!,
    makeCtrl: redraw => redraw,
    view: () =>
      hl('div.hex-editor__tools', [
        hl(
          'div.hex-editor__palette',
          colors.map(color =>
            hl(
              'div',
              roles.map(role =>
                hl(
                  'button.button.button-empty',
                  {
                    attrs: {
                      type: 'button',
                      'aria-label': `${color} ${role}`,
                      'aria-pressed': typeof tool === 'object' && tool.color === color && tool.role === role,
                    },
                    hook: bind('click', () => pick({ color, role })),
                  },
                  hl('img', { attrs: { src: hexPieceUrl({ color, role }), alt: '' } }),
                ),
              ),
            ),
          ),
        ),
        hl('div.actions', [
          action(licon.Move, 'Move pieces', () => pick('move')),
          action(licon.Trash, 'Remove pieces', () => pick('erase')),
          action(licon.Reload, i18n.site.startPosition, () => reset(true)),
          action(licon.Trash, i18n.site.clearBoard, () => reset(false)),
          action(licon.ChasingArrows, i18n.site.flipBoard, () => {
            color = color === 'white' ? 'black' : 'white';
            board.setOrientation(color);
            redraw();
          }),
        ]),
        hl(
          'select.form-control',
          {
            attrs: { 'aria-label': 'Side to move' },
            hook: bind('change', e => {
              turn = (e.target as HTMLSelectElement).value as Color;
              enPassant = '-';
              changePosition();
            }),
          },
          colors.map(side =>
            hl(
              'option',
              { attrs: { value: side, selected: side === turn } },
              side === 'white' ? i18n.site.whitePlays : i18n.site.blackPlays,
            ),
          ),
        ),
        hl('label.form-label', { attrs: { for: 'hex-editor-fen' } }, 'FEN'),
        hl('input#hex-editor-fen.form-control', {
          attrs: { spellcheck: 'false', maxlength: 256, enterkeyhint: 'done' },
          hook: {
            ...onInsert<HTMLInputElement>(el => {
              el.value = fen;
              el.addEventListener('keydown', e => {
                if (e.key === 'Enter' && !e.isComposing) void importFen(el.value.trim());
              });
              el.addEventListener('input', () => {
                fen = el.value;
                legalFen = error = '';
                validateRequest?.abort();
                redraw();
              });
            }),
            postpatch: (_, vnode) => {
              const input = vnode.elm as HTMLInputElement;
              if (input.value !== fen) input.value = fen;
            },
          },
        }),
        hl('p.hex-editor__error', { attrs: { role: 'status' } }, error),
        hl('div.actions', [
          legalFen &&
            hl(
              'a.button.button-empty.text',
              {
                attrs: {
                  href: '/hex/analysis?' + new URLSearchParams({ fen: legalFen, color }),
                  ...dataIcon(licon.Microscope),
                },
              },
              i18n.site.analysis,
            ),
          hl('form', { attrs: { method: 'post', action: '/study/as' } }, [
            hl('input', { attrs: { type: 'hidden', name: 'variant', value: 'glinski' } }),
            hl('input', { attrs: { type: 'hidden', name: 'fen', value: legalFen } }),
            hl('input', { attrs: { type: 'hidden', name: 'orientation', value: color } }),
            hl(
              'button.button.button-empty.text',
              {
                attrs: { type: 'submit', disabled: !legalFen, ...dataIcon(licon.StudyBoard) },
              },
              i18n.site.toStudy,
            ),
          ]),
        ]),
      ]),
  });
}

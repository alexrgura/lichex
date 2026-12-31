import { attributesModule, classModule, eventListenersModule, init, propsModule } from 'snabbdom';

import { debounce } from 'lib';
import resizeHandle from 'lib/chessgroundResize';
import { variants } from 'lib/game/perf';
import {
  cellKey,
  cells,
  mountHexBoard,
  type CellKey,
  type Color,
  type HexBoard,
  type Piece,
  type Role,
} from 'lib/hexBoard/board';
import { boardCoordinates, hexPieceUrl, type RecordedMove, type RoundPosition } from 'lib/hexBoard/game';
import { licon, type LiconValue } from 'lib/licon';
import { ShowResizeHandle } from 'lib/prefs';
import { copyMeInput, dataIcon, hl, mountApp, type VNode } from 'lib/view';
import { editorContinueDialog, editorStudyButton } from 'lib/view/editorActions';
import { json, xhrHeader } from 'lib/xhr';

import { downloadHexPosition } from './hexEditorImage';
import { loadHexPosition, searchLecot } from './hexPosition';
import { HexZero } from './hexZero';
import { defaultSearch, renderHexEngine, type HexEngineId, type HexEvaluation } from './view/hexEngine';

interface EditorPosition {
  position: RoundPosition;
  fen: FEN;
  legalFen?: FEN | null;
  playable: boolean;
  enPassantOptions: string[];
}

interface Config extends EditorPosition {
  initial: RoundPosition;
  initialFen: FEN;
  color: Color;
  engines: Record<HexEngineId, boolean>;
  computer: boolean;
  positions?: { name: string; fen: FEN }[];
  el?: HTMLElement;
  embed?: { onChange: (fen: FEN | null) => void };
}

export interface HexEditor {
  getFen(): FEN | null;
  setOrientation(orientation: Color): void;
  close(): void;
}

type Tool = 'pointer' | 'trash' | Piece;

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
const keys = cells.map(cellKey);
const files = Array.from({ length: 11 }, (_, index) =>
  cells.filter(cell => cell.r === index - 5).map(cellKey),
);
const opposite = (color: Color): Color => (color === 'white' ? 'black' : 'white');
const patch = init([classModule, attributesModule, propsModule, eventListenersModule]);
const fenHeader = { ...xhrHeader, 'Content-Type': 'application/json' };

function placement(pieces: ReadonlyMap<CellKey, Piece>): string {
  return files
    .map(file => {
      let empty = 0;
      let row = '';
      for (const key of file) {
        const piece = pieces.get(key);
        if (!piece) empty++;
        else {
          if (empty) row += empty;
          empty = 0;
          const letter = letters[piece.role];
          row += piece.color === 'white' ? letter.toUpperCase() : letter;
        }
      }
      return row + (empty || '');
    })
    .join('/');
}

export function initModule(config: Config): HexEditor {
  const host = config.el ?? document.getElementById('board-editor')!;
  const lifetime = new AbortController();
  const initialPieces = () => new Map(Object.entries(config.initial.pieces) as [CellKey, Piece][]);
  let pieces = new Map(Object.entries(config.position.pieces) as [CellKey, Piece][]);
  let color = config.color;
  let turn = config.position.turn;
  let [, , ep, halfmoves, fullmoves] = config.fen.split(' ');
  let state = config as EditorPosition;
  let draft: string | undefined;
  let tool: Tool = 'pointer';
  let selected: CellKey | undefined;
  let request: AbortController | undefined;
  let status = '';
  let board: HexBoard;
  let boardHost: HTMLElement;
  let coordinateMode = boardCoordinates();

  const available = config.engines;
  let engine: HexEngineId = available.lecot ? 'lecot' : 'zero';
  let engineOn = false;
  let settingsOpen = false;
  let threat = false;
  let engineStatus = '';
  let evaluation: HexEvaluation | undefined;
  let engineVersion = 0;
  const budget = { ...defaultSearch };
  const zero = new HexZero();

  const currentFen = () => `${placement(pieces)} ${turn[0]} ${ep} ${halfmoves} ${fullmoves}`;
  const editorUrl = () => '/hex/editor?' + new URLSearchParams({ fen: currentFen(), color });
  const analysisUrl = () => '/hex/analysis?' + new URLSearchParams({ fen: state.legalFen ?? '', color });
  const gameUrl = (kind: 'friend' | 'ai') =>
    '/?' + new URLSearchParams({ variant: 'glinski', fen: state.legalFen ?? '' }) + '#' + kind;

  function renderBoard() {
    const destinations = new Map<CellKey, Set<CellKey>>();
    if (tool === 'pointer')
      for (const key of pieces.keys()) destinations.set(key, new Set(keys.filter(to => to !== key)));
    board.setPosition({ pieces, destinations, target: selected });
  }

  function place(key: CellKey, piece?: Piece) {
    if (piece) pieces.set(key, piece);
    else pieces.delete(key);
    selected = undefined;
    ep = '-';
    changePosition();
  }

  function move(from: CellKey, to: CellKey) {
    const piece = pieces.get(from);
    if (!piece) return;
    pieces.delete(from);
    place(to, piece);
  }

  function makeBoard() {
    return mountHexBoard(
      boardHost,
      { pieces, destinations: new Map() },
      {
        orientation: color,
        coordinates: coordinateMode,
        pieceUrl: hexPieceUrl,
        draggable: true,
        onMove: ({ from, to }) => move(from, to),
        onDropOff: key => place(key),
        onSelect(key) {
          if (tool === 'trash') place(key);
          else if (typeof tool === 'object') {
            const occupied = pieces.get(key);
            place(key, occupied?.color === tool.color && occupied.role === tool.role ? undefined : tool);
          } else if (selected && selected !== key) move(selected, key);
          else {
            selected = selected !== key && pieces.has(key) ? key : undefined;
            renderBoard();
          }
        },
        onSecondarySelect() {
          if (typeof tool !== 'object') return false;
          selectTool({ ...tool, color: opposite(tool.color) });
          return true;
        },
      },
    );
  }

  function invalidate() {
    request?.abort();
    request = new AbortController();
    config.embed?.onChange(null);
    state = { ...state, legalFen: undefined, playable: false, enPassantOptions: [] };
    status = '';
    stopEngine();
    return request.signal;
  }

  async function readFen(fen: FEN, signal: AbortSignal) {
    try {
      const next = await json<EditorPosition>('/hex/editor/position', {
        method: 'POST',
        headers: fenHeader,
        body: JSON.stringify({ fen }),
        signal,
      });
      if (signal.aborted) return;
      state = next;
      pieces = new Map(Object.entries(next.position.pieces) as [CellKey, Piece][]);
      turn = next.position.turn;
      [, , ep, halfmoves, fullmoves] = next.fen.split(' ');
      draft = undefined;
      selected = undefined;
      config.embed?.onChange(next.legalFen ?? null);
      renderBoard();
      updateUrl();
      void updateEngine();
    } catch {
      if (signal.aborted) return;
      status = i18n.site.invalidFen;
    }
    redraw();
  }

  const validate = debounce((fen: FEN, signal: AbortSignal) => {
    if (!signal.aborted) void readFen(fen, signal);
  }, 120);

  function changePosition() {
    draft = undefined;
    validate(currentFen(), invalidate());
    renderBoard();
    redraw();
  }

  function importFen(value: FEN) {
    draft = value;
    void readFen(value, invalidate());
    redraw();
  }

  function reset(initial: boolean) {
    pieces = initial ? initialPieces() : new Map();
    turn = 'white';
    ep = '-';
    halfmoves = '0';
    fullmoves = '1';
    selected = undefined;
    changePosition();
  }

  function selectTool(next: Tool) {
    tool = next;
    selected = undefined;
    renderBoard();
    redraw();
  }

  function setOrientation(orientation: Color) {
    color = orientation;
    board.setOrientation(color);
    updateUrl();
    redraw();
  }

  function updateUrl() {
    if (!config.embed) history.replaceState(null, '', editorUrl());
  }

  function stopEngine() {
    engineVersion++;
    zero.cancel?.();
    evaluation = undefined;
    engineStatus = '';
  }

  async function updateEngine() {
    stopEngine();
    if (!engineOn || !state.legalFen || !state.playable) return;
    const version = engineVersion;
    const fen = threat
      ? `${placement(pieces)} ${opposite(turn)[0]} - ${halfmoves} ${fullmoves}`
      : state.legalFen;
    engineStatus = threat ? 'Threat mode' : 'Searching…';
    redraw();
    try {
      const result =
        engine === 'lecot'
          ? await searchLecot(fen, budget)
          : await zero.search({
              fen,
              rootFen: fen,
              line: [],
              simulations: budget.simulations,
              lines: budget.lines,
            });
      if (version !== engineVersion || lifetime.signal.aborted) return;
      if ('error' in result) throw new Error(result.error);
      evaluation = 'engine' in result ? result : { ...result, engine: 'zero' };
      engineStatus = threat ? 'Threat mode' : '';
    } catch (error) {
      if (version !== engineVersion || lifetime.signal.aborted) return;
      engineStatus = error instanceof Error ? error.message : 'Engine unavailable.';
    }
    redraw();
  }

  async function playSuggestion(move: RecordedMove) {
    if (!state.legalFen || threat) return;
    const original = state.legalFen;
    try {
      const next = await loadHexPosition(original, [], move, lifetime.signal);
      if (state.legalFen === original && !lifetime.signal.aborted) importFen(next.fen);
    } catch {
      if (lifetime.signal.aborted) return;
      status = i18n.site.invalidFen;
      redraw();
    }
  }

  function action(icon: LiconValue, name: string, fn: () => void, disabled = false, title?: string): VNode {
    return hl(
      'button.button.button-empty.text',
      {
        attrs: { type: 'button', disabled, ...(title ? { title } : {}), ...dataIcon(icon) },
        on: { click: fn },
      },
      name,
    );
  }

  function spare(side: Color, area: 'top' | 'bottom') {
    const tools: Tool[] = ['pointer', ...roles.map(role => ({ color: side, role })), 'trash'];
    return hl(
      `div.spare.spare-${area}.spare-${side}`,
      tools.map(choice => {
        const piece = typeof choice === 'object' ? choice : undefined;
        const name = piece
          ? `${piece.color} ${piece.role}`
          : choice === 'pointer'
            ? 'Move pieces'
            : 'Remove pieces';
        const active = piece
          ? typeof tool === 'object' && tool.color === piece.color && tool.role === piece.role
          : choice === tool;
        return hl(
          'button.no-square',
          {
            attrs: { type: 'button', 'aria-label': name, 'aria-pressed': active, draggable: !!piece },
            class: { pointer: choice === 'pointer', trash: choice === 'trash', 'selected-square': active },
            on: {
              click: () => selectTool(choice),
              dragstart: (e: DragEvent) => {
                if (piece)
                  e.dataTransfer?.setData('application/x-lichex-piece', `${piece.color} ${piece.role}`);
              },
            },
          },
          hl('div', [
            hl('piece', {
              attrs: piece
                ? {
                    class: `${piece.color} ${piece.role}`,
                    style: `background-image: url("${hexPieceUrl(piece)}")`,
                  }
                : { class: String(choice) },
            }),
          ]),
        );
      }),
    );
  }

  function metadata() {
    return hl('div.metadata', [
      hl(
        'select.form-control',
        {
          attrs: { 'aria-label': 'Side to move' },
          props: { value: turn },
          on: {
            change: (e: Event) => {
              turn = (e.target as HTMLSelectElement).value as Color;
              ep = '-';
              changePosition();
            },
          },
        },
        colors.map(side =>
          hl('option', { attrs: { value: side, selected: side === turn } }, i18n.site[`${side}Plays`]),
        ),
      ),
      hl('div.enpassant', [
        hl('label', { attrs: { for: 'enpassant-select' } }, i18n.site.enPassant),
        hl(
          'select#enpassant-select',
          {
            props: { value: ep },
            attrs: { disabled: !state.enPassantOptions.length && ep === '-' },
            on: {
              change: (e: Event) => {
                ep = (e.target as HTMLSelectElement).value;
                changePosition();
              },
            },
          },
          [...new Set(['-', ...state.enPassantOptions, ep])].map(square =>
            hl(
              'option',
              { attrs: { value: square, selected: square === ep } },
              square === '-' ? '—' : square,
            ),
          ),
        ),
      ]),
    ]);
  }

  const inner = document.createElement('div');
  host.replaceChildren(inner);
  const redraw = mountApp({
    el: inner,
    patch,
    makeCtrl: redraw => redraw,
    view: () =>
      hl(
        'div.board-editor.board-editor--glinski',
        {
          class: { 'hex-editor-embedded': !!config.embed },
        },
        [
          spare(opposite(color), 'top'),
          hl('div#hex-editor-board.hex-study-board', {
            hook: {
              insert(vnode) {
                boardHost = vnode.elm as HTMLElement;
                board = makeBoard();
                if (!config.embed) resizeHandle({ container: boardHost }, ShowResizeHandle.Always, 0);
                renderBoard();
              },
            },
            on: {
              dragover: (e: DragEvent) => {
                if (e.dataTransfer?.types.includes('application/x-lichex-piece')) e.preventDefault();
              },
              drop: (e: DragEvent) => {
                const value = e.dataTransfer?.getData('application/x-lichex-piece');
                if (!value) return;
                e.preventDefault();
                const [pieceColor, role] = value.split(' ') as [Color, Role];
                const key = board.keyAt(e);
                if (key && colors.includes(pieceColor) && roles.includes(role))
                  place(key, { color: pieceColor, role });
              },
            },
          }),
          spare(color, 'bottom'),
          hl('div.board-editor__tools', [
            !config.embed &&
              hl(
                'div.ceval-wrap',
                renderHexEngine({
                  available,
                  selection: engine,
                  enabled: engineOn,
                  settingsOpen,
                  budget,
                  evaluation,
                  status: engineStatus,
                  select(next) {
                    engine = next;
                    void updateEngine();
                    redraw();
                  },
                  toggle(enabled) {
                    engineOn = enabled;
                    void updateEngine();
                    redraw();
                  },
                  toggleSettings() {
                    settingsOpen = !settingsOpen;
                    redraw();
                  },
                  changeBudget(key, value) {
                    budget[key] = value;
                    void updateEngine();
                    redraw();
                  },
                  play: move => void playSuggestion(move),
                }),
              ),
            metadata(),
            !config.embed &&
              config.positions?.length &&
              hl(
                'select.positions',
                {
                  attrs: { 'aria-label': i18n.site.setTheBoard },
                  props: { value: config.positions.some(p => p.fen === state.fen) ? state.fen : '' },
                  on: {
                    change: (e: Event) => {
                      const value = (e.target as HTMLSelectElement).value;
                      if (value) importFen(value);
                    },
                  },
                },
                [
                  hl('option', { attrs: { value: '' } }, i18n.site.setTheBoard),
                  ...config.positions.map(p =>
                    hl('option', { attrs: { value: p.fen, selected: p.fen === state.fen } }, p.name),
                  ),
                ],
              ),
            !config.embed &&
              hl(
                'select#variants',
                {
                  attrs: { 'aria-label': i18n.site.variant },
                  props: { value: 'glinski' },
                  on: {
                    change: (e: Event) => {
                      const variant = (e.target as HTMLSelectElement).value;
                      if (variant !== 'glinski')
                        location.assign('/editor?' + new URLSearchParams({ variant }));
                    },
                  },
                },
                ([...variants, 'glinski'] as const).map(key =>
                  hl(
                    'option',
                    { attrs: { value: key, selected: key === 'glinski' } },
                    `${i18n.site.variant} | ${i18n.variant[key]}`,
                  ),
                ),
              ),
            hl('div.actions', [
              action(licon.Reload, i18n.site.startPosition, () => reset(true), false, 'Hotkey: p'),
              action(licon.Trash, i18n.site.clearBoard, () => reset(false), false, 'Hotkey: c'),
              !config.embed &&
                action(
                  licon.ChasingArrows,
                  i18n.site.flipBoard,
                  () => setOrientation(opposite(color)),
                  false,
                  'Hotkey: f',
                ),
              !config.embed &&
                action(
                  licon.Microscope,
                  i18n.site.analysis,
                  () => location.assign(analysisUrl()),
                  !state.legalFen,
                  'Hotkey: a',
                ),
              !config.embed &&
                action(
                  licon.Swords,
                  i18n.site.continueFromHere,
                  () => editorContinueDialog(gameUrl('friend'), config.computer ? gameUrl('ai') : undefined),
                  !state.playable,
                ),
              !config.embed && editorStudyButton('glinski', state.legalFen ?? undefined, color),
            ]),
            status && hl('p.hex-editor__error', { attrs: { role: 'status' } }, status),
          ]),
          !config.embed &&
            hl('div.copyables', [
              hl('p', [
                hl('label', { attrs: { for: 'hex-editor-fen' } }, 'FEN'),
                copyMeInput(draft ?? currentFen(), {
                  inputAttrs: { id: 'hex-editor-fen', maxlength: 256, enterkeyhint: 'done' },
                  on: {
                    input: (e: Event) => {
                      draft = (e.target as HTMLInputElement).value;
                      invalidate();
                      redraw();
                    },
                    change: (e: Event) => {
                      if (draft !== undefined) importFen((e.target as HTMLInputElement).value.trim());
                    },
                    keydown: (e: KeyboardEvent) => {
                      if (e.key === 'Enter' && !e.isComposing) {
                        e.preventDefault();
                        importFen((e.target as HTMLInputElement).value.trim());
                      }
                    },
                  },
                }),
              ]),
              hl('p', [
                hl('strong.name', 'URL'),
                copyMeInput(editorUrl(), { inputAttrs: { readonly: true } }),
              ]),
              hl(
                'button.button.button-empty',
                {
                  attrs: { type: 'button' },
                  on: {
                    click: () =>
                      void downloadHexPosition(boardHost.querySelector('svg')!).catch(() => {
                        status = 'Could not export the board image.';
                        redraw();
                      }),
                  },
                },
                i18n.site.positionAsImage,
              ),
            ]),
        ],
      ),
  });

  const coordinateObserver = new MutationObserver(() => {
    const next = boardCoordinates();
    if (next === coordinateMode) return;
    coordinateMode = next;
    board.destroy();
    board = makeBoard();
    renderBoard();
  });
  coordinateObserver.observe(document.body, { attributeFilter: ['class'] });
  config.embed?.onChange(state.legalFen ?? null);
  if (!config.embed)
    site.mousetrap
      .bind('p', () => reset(true))
      .bind('c', () => reset(false))
      .bind('f', () => setOrientation(opposite(color)))
      .bind('a', () => {
        if (state.legalFen) location.assign(analysisUrl());
      })
      .bind('l', () => {
        engineOn = !engineOn;
        void updateEngine();
        redraw();
      })
      .bind('x', () => {
        threat = !threat;
        void updateEngine();
      });

  return {
    getFen: () => state.legalFen ?? null,
    setOrientation,
    close() {
      lifetime.abort();
      request?.abort();
      stopEngine();
      coordinateObserver.disconnect();
      board?.destroy();
    },
  };
}

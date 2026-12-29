import { roundAction } from 'lib/game/view/roundAction';
import { mountHexBoard, type CellKey, type Color, type Move, type Role } from 'lib/hexBoard/board';
import {
  boardCoordinates,
  boardPosition,
  hexPieceUrl,
  moveNotation,
  needsPromotion,
  type RecordedMove,
  type RoundPosition,
} from 'lib/hexBoard/game';
import { licon, type LiconValue } from 'lib/licon';
import { bind, hl, mountApp, type VNode } from 'lib/view';
import { json, jsonHeader, xhrHeader } from 'lib/xhr';

interface AnalysisPosition {
  position: RoundPosition;
  destinations: Record<CellKey, CellKey[]>;
  status: 'playing' | 'checkmate' | 'stalemate';
  check: boolean;
  move?: RecordedMove;
}

interface AnalysisNode {
  id: number;
  ply: number;
  parent?: AnalysisNode;
  move?: RecordedMove;
  children: AnalysisNode[];
  preferred?: AnalysisNode;
  data?: AnalysisPosition;
}

function lineTo(node: AnalysisNode): RecordedMove[] {
  const line: RecordedMove[] = [];
  for (let step: AnalysisNode | undefined = node; step?.move; step = step.parent) line.push(step.move);
  return line.reverse();
}

function sameMove(a: RecordedMove | undefined, b: RecordedMove): boolean {
  return a?.from === b.from && a.to === b.to && a.promotion === b.promotion;
}

function loadPosition(node: AnalysisNode, move?: RecordedMove): Promise<AnalysisPosition> {
  return json('/hex/analysis', {
    method: 'POST',
    headers: { ...jsonHeader, ...xhrHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      line: lineTo(node).map(({ from, to, promotion }) => ({ from, to, promotion })),
      move,
    }),
  });
}

function setup(root: HTMLElement): void {
  const mainline: AnalysisNode[] = [{ id: 0, ply: 0, children: [] }];
  let nextId = 1;
  function addChild(parent: AnalysisNode, move: RecordedMove): AnalysisNode {
    const child = { id: nextId++, ply: parent.ply + 1, parent, move, children: [] };
    parent.children.push(child);
    return child;
  }

  for (const move of JSON.parse(root.dataset.moves ?? '[]') as RecordedMove[]) {
    mainline.push(addChild(mainline[mainline.length - 1], move));
  }
  const start = mainline[0];
  const ply = /^#\d+$/.test(location.hash) ? Number(location.hash.slice(1)) : mainline.length - 1;
  let current = mainline[Math.min(ply, mainline.length - 1)];
  let orientation: Color = new URLSearchParams(location.search).get('color') === 'black' ? 'black' : 'white';
  let busy = false;
  let pendingPromotion: Move | undefined;
  const promotion = root.querySelector<HTMLElement>('#hex-analysis-promotion')!;
  const piece = root.querySelector<HTMLSelectElement>('#hex-analysis-piece')!;
  const status = root.querySelector<HTMLElement>('#hex-analysis-status')!;
  const moveList = root.querySelector<HTMLElement>('#hex-analysis-moves')!;
  const board = mountHexBoard(
    root.querySelector<HTMLElement>('#hex-analysis-board')!,
    { pieces: new Map(), destinations: new Map() },
    { orientation, coordinates: boardCoordinates(), pieceUrl: hexPieceUrl, onMove: move => void play(move) },
  );

  const forward = (node: AnalysisNode) => node.preferred ?? node.children[0];
  const endOfLine = () => {
    let node = current;
    for (let child = forward(node); child; child = forward(node)) node = child;
    return node;
  };
  const controls = {
    first: () => start,
    prev: () => current.parent,
    next: () => forward(current),
    last: endOfLine,
  };

  const redrawControls = mountApp({
    el: root.querySelector('#hex-analysis-controls > div')!,
    makeCtrl: redraw => redraw,
    view: () => {
      const jump = (key: keyof typeof controls, icon: LiconValue, label: string) =>
        roundAction(
          key,
          icon,
          label,
          () => !busy && !!controls[key]() && controls[key]() !== current,
          () => void select(controls[key]()),
          site.blindMode,
        );
      return hl('div.jumps', [
        jump('first', licon.JumpFirst, 'First position'),
        jump('prev', licon.LessThan, 'Previous move'),
        jump('next', licon.GreaterThan, 'Next move'),
        jump('last', licon.JumpLast, 'Last move'),
        roundAction(
          'flip',
          licon.Switch,
          i18n.site.flipBoard,
          () => true,
          () => {
            orientation = orientation === 'white' ? 'black' : 'white';
            board.setOrientation(orientation);
          },
          site.blindMode,
        ),
      ]);
    },
  });

  function renderBranch(first: AnalysisNode, isVariation = false): VNode[] {
    const moves: VNode[] = [];
    for (let node: AnalysisNode | undefined = first; node; node = node.children[0]) {
      const step = node;
      const number = `${Math.ceil(step.ply / 2)}${step.ply % 2 ? '.' : '…'}`;
      moves.push(
        hl(
          'button.hex-analysis__move',
          {
            key: step.id,
            class: { active: step === current },
            attrs: { type: 'button', 'aria-current': step === current ? 'step' : 'false' },
            hook: bind('click', () => void select(step)),
          },
          [hl('span', number), hl('b', moveNotation(step.move!))],
        ),
      );
      // Show sibling variations next to the move they replace, with their own continuations.
      if (!isVariation || node !== first) {
        for (const alternate of node.parent!.children.slice(1)) {
          moves.push(
            hl(
              'div.hex-analysis__variation',
              { key: `variation-${alternate.id}` },
              renderBranch(alternate, true),
            ),
          );
        }
      }
    }
    return moves;
  }

  const redrawMoves = mountApp({
    el: moveList.firstElementChild!,
    makeCtrl: redraw => redraw,
    view: () =>
      hl(
        'div.hex-analysis__tree',
        {
          attrs: { 'aria-label': 'Moves and variations' },
        },
        start.children[0] ? renderBranch(start.children[0]) : [],
      ),
  });

  function show(node: AnalysisNode, data: AnalysisPosition): void {
    node.data = data;
    current = node;
    for (let child = node; child.parent; child = child.parent) child.parent.preferred = child;
    board.setPosition(boardPosition(data.position, data.destinations));
    const turn = data.position.turn === 'white' ? i18n.site.whitePlays : i18n.site.blackPlays;
    status.textContent =
      data.status === 'checkmate'
        ? i18n.site.checkmate
        : data.status === 'stalemate'
          ? i18n.site.stalemate
          : data.check
            ? `${turn} • Check`
            : turn;
    redrawMoves();
    const active = moveList.querySelector<HTMLElement>('.active');
    if (
      active &&
      (active.offsetTop < moveList.scrollTop ||
        active.offsetTop + active.offsetHeight > moveList.scrollTop + moveList.clientHeight)
    )
      moveList.scrollTop = active.offsetTop - moveList.clientHeight / 2;
  }

  function closePromotion(): void {
    pendingPromotion = undefined;
    promotion.hidden = true;
  }

  async function select(node?: AnalysisNode): Promise<void> {
    if (busy || !node) return;
    closePromotion();
    if (node.data) {
      show(node, node.data);
      redrawControls();
      return;
    }
    busy = true;
    redrawControls();
    try {
      show(node, await loadPosition(node));
    } catch {
      status.textContent = 'Could not load that position. Try again.';
    } finally {
      busy = false;
      redrawControls();
    }
  }

  async function play(move: RecordedMove): Promise<void> {
    if (busy || !current.data) return;
    if (!move.promotion && needsPromotion(current.data.position, move)) {
      pendingPromotion = move;
      promotion.hidden = false;
      piece.value = 'queen';
      piece.focus();
      return;
    }
    closePromotion();
    const existing = current.children.find(child => sameMove(child.move, move));
    if (existing) return select(existing);
    busy = true;
    redrawControls();
    try {
      const next = await loadPosition(current, move);
      if (next.move) show(addChild(current, next.move), next);
    } catch {
      status.textContent = 'Could not play that move.';
    } finally {
      busy = false;
      redrawControls();
    }
  }

  root.querySelector('#hex-analysis-promote')!.addEventListener('click', () => {
    if (pendingPromotion) void play({ ...pendingPromotion, promotion: piece.value as Role });
  });
  root.querySelector('#hex-analysis-cancel')!.addEventListener('click', closePromotion);
  root.addEventListener('keydown', event => {
    if (event.defaultPrevented || (event.target as Element).closest('select')) return;
    const key = ({ ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last' } as const)[
      event.key as 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'
    ];
    if (!key) return;
    event.preventDefault();
    void select(controls[key]());
  });

  void select(current);
}

const root = document.querySelector<HTMLElement>('#hex-analysis');
if (root) setup(root);

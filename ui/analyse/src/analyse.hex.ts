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
import { licon } from 'lib/licon';
import { hl, mountApp } from 'lib/view';
import { json, jsonHeader, xhrHeader, url } from 'lib/xhr';

import { SettingsCtrl } from './settingsCtrl';
import { MoveTreeInteraction, renderMoveTree } from './treeView/treeView';
import { renderReplayControls, type ReplayJump } from './view/controls';
import { renderHexEngine, type HexEvaluation } from './view/hexEngine';
import { renderAnalysisMoveList } from './view/moveList';

interface AnalysisPosition {
  position: RoundPosition;
  fen: string;
  ply: number;
  destinations: Record<CellKey, CellKey[]>;
  status: 'playing' | 'checkmate' | 'stalemate';
  check: boolean;
  move?: RecordedMove;
}

interface AnalysisNode {
  id: string;
  path: string;
  san?: string;
  ply: number;
  parent?: AnalysisNode;
  move?: RecordedMove;
  children: AnalysisNode[];
  preferred?: AnalysisNode;
  data?: AnalysisPosition;
  evaluation?: HexEvaluation;
}

function lineTo(node: AnalysisNode): RecordedMove[] {
  const line: RecordedMove[] = [];
  for (let step: AnalysisNode | undefined = node; step?.move; step = step.parent) line.push(step.move);
  return line.reverse();
}

function sameMove(a: RecordedMove | undefined, b: RecordedMove): boolean {
  return a?.from === b.from && a.to === b.to && a.promotion === b.promotion;
}

const analysisHeaders = { ...jsonHeader, ...xhrHeader, 'Content-Type': 'application/json' };

function loadPosition(node: AnalysisNode, fen?: string, move?: RecordedMove): Promise<AnalysisPosition> {
  return json('/hex/analysis', {
    method: 'POST',
    headers: analysisHeaders,
    body: JSON.stringify({
      fen,
      line: lineTo(node).map(({ from, to, promotion }) => ({ from, to, promotion })),
      move,
    }),
  });
}

async function search(fen: string): Promise<HexEvaluation> {
  const response = await fetch('/hex/analysis/engine', {
    method: 'POST',
    headers: analysisHeaders,
    body: JSON.stringify({ fen }),
  });
  if (!response.ok) throw new Error((await response.text()) || 'Engine unavailable.');
  return response.json();
}

function setup(root: HTMLElement): void {
  const start: AnalysisNode = { id: '', path: '', ply: 0, children: [] };
  const mainline = [start];
  const baseFen = root.dataset.fen || undefined;
  const engineAvailable = root.dataset.engine === 'true';
  const nodes = new Map([[start.path, start]]);
  const settings = new SettingsCtrl(() => redrawMoves());
  let nextId = 1;
  function addChild(parent: AnalysisNode, move: RecordedMove): AnalysisNode {
    const id = `${nextId++}/`;
    const path = parent.path + id;
    const child = { id, path, ply: parent.ply + 1, parent, move, san: moveNotation(move), children: [] };
    parent.children.push(child);
    nodes.set(path, child);
    return child;
  }

  for (const move of JSON.parse(root.dataset.moves ?? '[]') as RecordedMove[]) {
    mainline.push(addChild(mainline[mainline.length - 1], move));
  }
  const ply = /^#\d+$/.test(location.hash) ? Number(location.hash.slice(1)) : mainline.length - 1;
  let current = mainline[Math.min(ply, mainline.length - 1)];
  let orientation: Color = new URLSearchParams(location.search).get('color') === 'black' ? 'black' : 'white';
  let busy = false;
  let engineEnabled = false;
  let running: AnalysisNode | undefined;
  let engineError: { node: AnalysisNode; message: string } | undefined;
  let pendingPromotion: Move | undefined;
  const promotion = root.querySelector<HTMLElement>('#hex-analysis-promotion')!;
  const piece = root.querySelector<HTMLSelectElement>('#hex-analysis-piece')!;
  const fenForm = root.querySelector<HTMLFormElement>('#hex-analysis-fen-form')!;
  const fenField = root.querySelector<HTMLInputElement>('#hex-analysis-fen')!;
  const fenError = root.querySelector<HTMLElement>('#hex-analysis-fen-error')!;
  let status = '';
  let showStatus = false;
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
    el: root.querySelector('#hex-analysis-controls')!,
    makeCtrl: redraw => redraw,
    view: redraw =>
      renderReplayControls(
        {
          canJump: {
            first: !busy && current !== start,
            prev: !busy && !!current.parent,
            next: !busy && !!forward(current),
            last: !busy && current !== endOfLine(),
          },
          jump: action => {
            if (!busy) void select(controls[action]());
          },
          onAction: action => {
            if (action === 'flip') {
              orientation = orientation === 'white' ? 'black' : 'white';
              board.setOrientation(orientation);
            }
          },
          redraw,
        },
        hl('button.fbt', {
          attrs: {
            type: 'button',
            title: i18n.site.flipBoard,
            'aria-label': i18n.site.flipBoard,
            'data-act': 'flip',
            'data-icon': licon.Switch,
          },
        }),
      ),
  });

  const tree = new MoveTreeInteraction({
    path: () => current.path,
    jump: path => void select(nodes.get(path), false),
    redraw: () => redrawMoves(),
    keyboard: true,
  });

  const redrawMoves = mountApp({
    el: root.querySelector('#hex-analysis-moves')!,
    makeCtrl: redraw => redraw,
    view: () =>
      renderAnalysisMoveList(tree.hook(), [
        hl('div', [
          renderMoveTree(
            {
              root: start,
              path: current.path,
              keyboard: true,
              visibleChildren: node => node.children,
            },
            settings.inline ? 'inline' : 'column',
          ),
          hl(
            'p#hex-analysis-status.status',
            {
              class: { 'hex-analysis__turn': !showStatus },
              attrs: { role: 'status' },
            },
            status,
          ),
        ]),
      ]),
  });

  const redrawEngine = mountApp({
    el: root.querySelector('#hex-analysis-engine')!,
    makeCtrl: redraw => redraw,
    view: () => {
      const evaluation = engineEnabled ? current.evaluation : undefined;
      const message = !engineAvailable
        ? 'Engine unavailable'
        : !engineEnabled
          ? i18n.site.computerAnalysisDisabled
          : current.data?.status !== 'playing'
            ? i18n.site.gameOver
            : evaluation
              ? `${i18n.site.depthX(evaluation.depth)} • ${evaluation.nodes.toLocaleString()} nodes`
              : engineError?.node === current
                ? engineError.message
                : 'Analyzing…';
      return renderHexEngine({
        available: engineAvailable,
        enabled: engineEnabled,
        evaluation,
        status: message,
        toggle: () => {
          engineEnabled = !engineEnabled;
          engineError = undefined;
          redrawEngine();
          void updateEngine();
        },
        play: () => {
          if (current.evaluation && engineEnabled) void play(current.evaluation.move);
        },
      });
    },
  });

  async function updateEngine(): Promise<void> {
    const node = current;
    const data = node.data;
    if (
      !engineEnabled ||
      running ||
      node.evaluation ||
      engineError?.node === node ||
      data?.status !== 'playing'
    )
      return;
    running = node;
    redrawEngine();
    try {
      node.evaluation = await search(data.fen);
    } catch (error) {
      engineError = { node, message: error instanceof Error ? error.message : 'Engine unavailable.' };
    } finally {
      running = undefined;
      redrawEngine();
      if (node !== current) void updateEngine();
    }
  }

  function show(node: AnalysisNode, data: AnalysisPosition, scroll = true): void {
    node.data = data;
    node.ply = data.ply;
    current = node;
    fenField.value = data.fen;
    for (let child = node; child.parent; child = child.parent) child.parent.preferred = child;
    board.setPosition(boardPosition(data.position, data.destinations));
    const turn = data.position.turn === 'white' ? i18n.site.whitePlays : i18n.site.blackPlays;
    showStatus = data.status !== 'playing' || data.check;
    status =
      data.status === 'checkmate'
        ? i18n.site.checkmate
        : data.status === 'stalemate'
          ? i18n.site.stalemate
          : data.check
            ? `${turn} • Check`
            : turn;
    if (scroll) tree.requestAutoScroll('instant');
    redrawMoves();
    redrawEngine();
    void updateEngine();
  }

  function showError(message: string): void {
    status = message;
    showStatus = true;
    redrawMoves();
  }

  function closePromotion(): void {
    pendingPromotion = undefined;
    promotion.hidden = true;
  }

  async function select(node?: AnalysisNode, scroll = true): Promise<void> {
    if (busy || !node) return;
    closePromotion();
    if (node.data) {
      show(node, node.data, scroll);
      redrawControls();
      return;
    }
    busy = true;
    redrawControls();
    try {
      show(node, await loadPosition(node, baseFen), scroll);
    } catch {
      if (baseFen && node === start && !node.data) fenError.textContent = 'Invalid Gliński FEN.';
      showError('Could not load that position. Try again.');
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
      const next = await loadPosition(current, baseFen, move);
      if (next.move) show(addChild(current, next.move), next);
    } catch {
      showError('Could not play that move.');
    } finally {
      busy = false;
      redrawControls();
    }
  }

  fenForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = fenForm.querySelector<HTMLButtonElement>('button')!;
    if (button.disabled) return;
    button.disabled = true;
    const fen = fenField.value.trim();
    fenError.textContent = '';
    try {
      const data = await loadPosition(start, fen || undefined);
      const target = url('/hex/analysis', { fen: fen ? data.fen : undefined, color: orientation });
      // A FEN starts a fresh tree, so returning to the previous page also returns to its original game.
      if (location.pathname + location.search === target && !location.hash) location.reload();
      else location.assign(target);
    } catch {
      fenError.textContent =
        'Invalid Gliński FEN. Check the 11 files, the side to move, and the move counters.';
      fenField.focus();
    } finally {
      button.disabled = false;
    }
  });

  root.querySelector('#hex-analysis-promote')!.addEventListener('click', () => {
    if (pendingPromotion) void play({ ...pendingPromotion, promotion: piece.value as Role });
  });
  root.querySelector('#hex-analysis-cancel')!.addEventListener('click', closePromotion);
  const replayKeys: Partial<Record<string, ReplayJump>> = {
    ArrowLeft: 'prev',
    ArrowRight: 'next',
    Home: 'first',
    End: 'last',
  };
  document.addEventListener('keydown', event => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))
    )
      return;
    if (event.shiftKey && event.key.toLowerCase() === 'i') {
      event.preventDefault();
      settings.set('inline', !settings.inline);
      return;
    }
    const key = replayKeys[event.key];
    if (!key) return;
    event.preventDefault();
    void select(controls[key]());
  });

  void select(current);
}

const root = document.querySelector<HTMLElement>('#hex-analysis');
if (root) setup(root);

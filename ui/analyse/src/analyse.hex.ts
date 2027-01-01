import { isComposing } from 'lib';
import { glinskiCoordinate, mountHexBoard, type Color } from 'lib/hexBoard/board';
import {
  boardCoordinates,
  boardPosition,
  hexPieceUrl,
  moveNotation,
  movePreview,
  needsPromotion,
  type RecordedMove,
} from 'lib/hexBoard/game';
import { mountHexPromotion, promotionPreview } from 'lib/hexBoard/promotion';
import { licon } from 'lib/licon';
import { promoteLine } from 'lib/tree/ops';
import type { TreeNodeLite } from 'lib/tree/types';
import { bind, dataIcon, hl, mountApp, onInsert } from 'lib/view';
import { url } from 'lib/xhr';

import { HexExplorer } from './explorer/hexExplorer';
import { parseHexPgn, renderHexPgn } from './hexPgn';
import {
  hexAnalysisHeaders as analysisHeaders,
  loadHexPosition,
  searchLecot,
  type HexAnalysisPosition as AnalysisPosition,
} from './hexPosition';
import { HexZero } from './hexZero';
import { SettingsCtrl } from './settingsCtrl';
import { moveContextAction, openMoveContextMenu } from './treeView/contextMenu';
import { MoveTreeInteraction, renderMoveTree } from './treeView/treeView';
import { renderAnalysisInputPair } from './view/analysisInputPair';
import { renderReplayControls, type ReplayJump } from './view/controls';
import {
  defaultSearch,
  searchOptions,
  type SearchOptions,
  renderHexEngine,
  type HexEngineId,
  type HexEvaluation,
} from './view/hexEngine';
import { renderAnalysisMoveList } from './view/moveList';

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
  evaluations?: Partial<Record<HexEngineId, HexEvaluation>>;
}

function lineTo(node: AnalysisNode): RecordedMove[] {
  const line: RecordedMove[] = [];
  for (let step: AnalysisNode | undefined = node; step?.move; step = step.parent) line.push(step.move);
  return line.reverse();
}

function sameMove(a: RecordedMove | undefined, b: RecordedMove): boolean {
  return a?.from === b.from && a.to === b.to && a.promotion === b.promotion;
}

const loadPosition = (node: AnalysisNode, fen?: string, move?: RecordedMove) =>
  loadHexPosition(fen, lineTo(node), move);

function setup(root: HTMLElement): void {
  const start: AnalysisNode = { id: '', path: '', ply: 0, children: [] };
  const mainline = [start];
  let baseFen = root.dataset.fen || undefined;
  const available = { lecot: root.dataset.engine === 'true', zero: root.dataset.zero === 'true' };
  const zero = new HexZero();
  const preferredEngine = localStorage.getItem('hex-analysis.engine');
  let engineSelection: HexEngineId =
    (preferredEngine === 'zero' && available.zero) || (!available.lecot && available.zero) ? 'zero' : 'lecot';
  if (preferredEngine === 'both') localStorage.setItem('hex-analysis.engine', engineSelection);
  const budget = { ...defaultSearch };
  for (const key of Object.keys(budget) as (keyof SearchOptions)[]) {
    const saved = Number(localStorage.getItem(`hex-analysis.search.${key}`));
    if (searchOptions[key].includes(saved)) budget[key] = saved;
  }
  let engineVersion = 0;
  let settingsOpen = false;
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
  let running: HexEngineId | undefined;
  const engineErrors = new Map<HexEngineId, { node: AnalysisNode; message: string }>();
  const boardHost = root.querySelector<HTMLElement>('#hex-analysis-board')!;
  let fenDraft: string | undefined;
  let pgnDraft: string | undefined;
  let fenError = '';
  let pgnError = '';
  let menuNode: AnalysisNode | undefined;
  let pendingDeletion: string | undefined;
  let pendingCopy: string | undefined;
  let status = '';
  let showStatus = false;
  const board = mountHexBoard(
    boardHost,
    { pieces: new Map(), destinations: new Map() },
    {
      orientation,
      coordinates: boardCoordinates(),
      trackModifiers: true,
      pieceUrl: hexPieceUrl,
      onMove: move => void play(move),
    },
  );

  const promotion = mountHexPromotion(boardHost);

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

  const explorer = new HexExplorer(
    () => redrawExplorer(),
    move => void play(move),
  );
  const redrawExplorer = mountApp({
    el: root.querySelector('#hex-analysis-explorer')!,
    makeCtrl: redraw => redraw,
    view: () => explorer.view(),
  });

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
            if (action === 'opening-explorer') {
              explorer.enabled = !explorer.enabled;
              explorer.update(current.data?.fen);
              redrawExplorer();
              redrawControls();
            }
            if (action === 'flip') {
              orientation = orientation === 'white' ? 'black' : 'white';
              board.setOrientation(orientation);
              promotion.redraw();
            }
          },
          redraw,
        },
        [
          hl('button.fbt', {
            class: { active: explorer.enabled },
            attrs: {
              type: 'button',
              title: i18n.site.openingExplorer,
              'aria-label': i18n.site.openingExplorer,
              'aria-pressed': explorer.enabled,
              'data-act': 'opening-explorer',
              'data-icon': licon.Book,
            },
          }),
          hl('button.fbt', {
            attrs: {
              type: 'button',
              title: i18n.site.flipBoard,
              'aria-label': i18n.site.flipBoard,
              'data-act': 'flip',
              'data-icon': licon.Switch,
            },
          }),
        ],
      ),
  });

  const tree = new MoveTreeInteraction({
    path: () => current.path,
    jump: path => void select(nodes.get(path), false),
    redraw: () => redrawMoves(),
    contextMenuOnRightClick: true,
    contextMenu: (event, path) => showContextMenu(event, nodes.get(path)),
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
              contextMenuPath: menuNode?.path,
              pendingDeletionPath: pendingDeletion,
              isPendingCopy: path =>
                !!pendingCopy && (path.startsWith(pendingCopy) || pendingCopy.startsWith(path)),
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

  const redrawInputs = mountApp({
    el: root.querySelector('#hex-analysis-inputs')!,
    makeCtrl: redraw => redraw,
    view: () =>
      hl('div.copyables', [
        renderAnalysisInputPair(
          'FEN',
          hl('input.copyable', {
            attrs: {
              id: 'hex-analysis-fen',
              'aria-label': 'FEN',
              spellcheck: 'false',
              enterkeyhint: 'done',
              maxlength: 256,
            },
            hook: inputHooks(
              () => fenDraft ?? current.data?.fen ?? baseFen ?? '',
              value => {
                fenDraft = value;
                fenError = '';
                redrawInputs();
              },
              importFen,
            ),
          }),
          inputError(fenError),
        ),
        hl('div.pgn', [
          renderAnalysisInputPair(
            'PGN',
            hl('textarea.copyable', {
              attrs: {
                id: 'hex-analysis-pgn',
                'aria-label': 'PGN',
                spellcheck: 'false',
                enterkeyhint: 'done',
                maxlength: 100000,
              },
              class: { 'is-error': !!pgnError },
              hook: inputHooks(
                () => pgnDraft ?? exportPgn(),
                value => {
                  pgnDraft = value;
                  pgnError = '';
                  redrawInputs();
                },
                importPgn,
              ),
            }),
            hl(
              'button.button.button-thin.bottom-item.bottom-action.text.hex-analysis__copy-pgn',
              {
                attrs: {
                  type: 'button',
                  'aria-label': i18n.study.copyChapterPgn,
                  ...dataIcon(licon.Clipboard),
                },
                hook: bind('click', () => void copyPgn(exportPgn())),
              },
              i18n.study.copyChapterPgn,
            ),
            inputError(pgnError),
          ),
        ]),
      ]),
  });

  function inputError(message: string) {
    return hl(
      'div.bottom-item.bottom-error',
      {
        attrs: { ...dataIcon(licon.CautionTriangle), role: 'alert' },
        class: { 'is-error': !!message },
      },
      message,
    );
  }

  function inputHooks(value: () => string, edit: (value: string) => void, submit: (value: string) => void) {
    const sync = (element: HTMLInputElement | HTMLTextAreaElement) => {
      const text = value();
      if (element.value !== text) element.value = text;
    };
    return {
      ...onInsert<HTMLInputElement | HTMLTextAreaElement>(element => {
        sync(element);
        element.addEventListener('input', () => edit(element.value));
        element.addEventListener('keydown', event => {
          if (
            !(event instanceof KeyboardEvent) ||
            event.key !== 'Enter' ||
            isComposing(event) ||
            event.shiftKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey
          )
            return;
          event.preventDefault();
          submit(element.value.trim());
        });
      }),
      postpatch: (_: unknown, vnode: { elm?: Node }) =>
        sync(vnode.elm as HTMLInputElement | HTMLTextAreaElement),
    };
  }

  function exportPgn(node?: AnalysisNode, followMainline = false): string {
    const exported = new Map<AnalysisNode, TreeNodeLite>();
    function convert(source: AnalysisNode, ply: number): TreeNodeLite {
      const move = source.move;
      const san =
        move &&
        glinskiCoordinate(move.from) +
          (move.capture ? 'x' : '-') +
          glinskiCoordinate(move.to) +
          (move.promotion ? '=' + (move.promotion === 'knight' ? 'N' : move.promotion[0].toUpperCase()) : '');
      const output: TreeNodeLite = {
        id: source.id,
        ply,
        fen: source.data?.fen ?? '',
        san,
        children: source.children.map(child => convert(child, ply + 1)),
      };
      exported.set(source, output);
      return output;
    }
    const pgnRoot = convert(start, start.ply);
    if (!node) return renderHexPgn(pgnRoot, baseFen);
    const path: TreeNodeLite[] = [];
    for (let step: AnalysisNode | undefined = node; step; step = step.parent) path.push(exported.get(step)!);
    return renderHexPgn(pgnRoot, baseFen, path.reverse(), !followMainline);
  }

  async function copyPgn(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      pgnError = 'Could not copy PGN.';
      redrawInputs();
    }
  }

  function showContextMenu(event: MouseEvent, node?: AnalysisNode) {
    if (!node?.parent || busy) return;
    const path: AnalysisNode[] = [];
    let branchParent: AnalysisNode | undefined;
    for (let child: AnalysisNode | undefined = node; child; child = child.parent) {
      path.push(child);
      if (child.parent && child.parent.children[0] !== child) branchParent = child.parent;
    }
    path.reverse();
    const main = !branchParent;
    let canPromote = !main;
    for (let child = branchParent?.children[1]; canPromote && child; child = child.children[0]) {
      if (child === node) canPromote = false;
    }
    const promote = (toMainline: boolean) => {
      promoteLine(path, toMainline);
      void select(node);
    };
    const highlight = (type: 'copy' | 'delete', path?: string) => {
      if (type === 'copy') pendingCopy = path;
      else pendingDeletion = path;
      redrawMoves();
    };
    if (
      openMoveContextMenu(
        event,
        [
          hl('p.title', node.san),
          canPromote && moveContextAction(licon.UpTriangle, i18n.site.promoteVariation, () => promote(false)),
          !main && moveContextAction(licon.Checkmark, i18n.site.makeMainLine, () => promote(true)),
          moveContextAction(
            licon.Clipboard,
            main ? i18n.site.copyMainLinePgn : i18n.site.copyVariationPgn,
            () => void copyPgn(exportPgn(node, main)),
            () => highlight('copy', node.path),
            () => highlight('copy'),
          ),
          moveContextAction(
            licon.Trash,
            i18n.site.deleteFromHere,
            () => deleteBranch(node),
            () => highlight('delete', node.path),
            () => highlight('delete'),
          ),
        ],
        () => {
          menuNode = undefined;
          pendingCopy = undefined;
          pendingDeletion = undefined;
          redrawMoves();
        },
      )
    )
      menuNode = node;
  }

  function deleteBranch(node: AnalysisNode) {
    const parent = node.parent;
    if (!parent || busy) return;
    parent.children = parent.children.filter(child => child !== node);
    if (parent.preferred === node) parent.preferred = undefined;
    for (const path of nodes.keys()) if (path.startsWith(node.path)) nodes.delete(path);
    if (current.path.startsWith(node.path)) void select(parent);
    else {
      redrawControls();
      redrawMoves();
      redrawInputs();
    }
  }

  const redrawEngine = mountApp({
    el: root.querySelector('#hex-analysis-engine')!,
    makeCtrl: redraw => redraw,
    view: () => {
      const evaluation = engineEnabled ? current.evaluations?.[engineSelection] : undefined;
      const error = engineErrors.get(engineSelection);
      return renderHexEngine({
        available,
        selection: engineSelection,
        enabled: engineEnabled,
        settingsOpen,
        budget,
        toggleSettings: () => {
          settingsOpen = !settingsOpen;
          redrawEngine();
        },
        changeBudget: (key, value) => {
          if (!searchOptions[key].includes(value) || budget[key] === value) return;
          budget[key] = value;
          localStorage.setItem(`hex-analysis.search.${key}`, String(value));
          engineVersion++;
          nodes.forEach(node => delete node.evaluations);
          engineErrors.clear();
          zero.cancel?.();
          redrawEngine();
          void updateEngine();
        },
        evaluation,
        status: !available[engineSelection]
          ? 'Engine unavailable'
          : !engineEnabled
            ? i18n.site.computerAnalysisDisabled
            : !current.data
              ? 'Loading position…'
              : current.data.status !== 'playing'
                ? i18n.site.gameOver
                : evaluation
                  ? evaluation.engine === 'lecot'
                    ? `${i18n.site.depthX(evaluation.depth)} • ${evaluation.nodes.toLocaleString()} nodes${evaluation.timedOut ? ' • Time limit reached' : ''}`
                    : `Heuristic search • ${evaluation.nodes.toLocaleString()} visits`
                  : error?.node === current
                    ? error.message
                    : running === 'lecot' && engineSelection === 'zero'
                      ? 'Waiting for Lecot to finish…'
                      : 'Analyzing…',
        select: selection => {
          if (!available[selection] || selection === engineSelection) return;
          engineSelection = selection;
          localStorage.setItem('hex-analysis.engine', selection);
          if (selection === 'lecot') zero.cancel?.();
          engineErrors.clear();
          redrawEngine();
          void updateEngine();
        },
        toggle: toggleEngine,
        play: move => void play(move),
      });
    },
  });

  function toggleEngine(enabled: boolean): void {
    engineEnabled = enabled;
    engineErrors.clear();
    if (!enabled) zero.cancel?.();
    redrawEngine();
    void updateEngine();
  }

  async function updateEngine(): Promise<void> {
    const engine = engineSelection;
    const node = current;
    const data = node.data;
    if (
      !engineEnabled ||
      !available[engine] ||
      running ||
      node.evaluations?.[engine] ||
      engineErrors.get(engine)?.node === node ||
      data?.status !== 'playing'
    )
      return;
    const version = engineVersion;
    running = engine;
    redrawEngine();
    try {
      let evaluation: HexEvaluation;
      if (engine === 'lecot') evaluation = await searchLecot(data.fen, budget);
      else {
        const result = await zero.search({
          rootFen: baseFen,
          fen: data.fen,
          line: lineTo(node),
          simulations: budget.simulations,
          lines: budget.lines,
        });
        if ('error' in result) throw new Error(result.error);
        const lines = result.lines.filter(
          ([move]) =>
            move &&
            data.destinations[move.from]?.includes(move.to) &&
            needsPromotion(data.position, move) === !!move.promotion,
        );
        if (!lines.length)
          throw new Error('HexChess Zero did not return a legal suggestion for this position.');
        const [wins, draws, losses] = result.wdl;
        evaluation = {
          engine: 'zero',
          lines,
          wdl: data.position.turn === 'white' ? [wins, draws, losses] : [losses, draws, wins],
          nodes: result.nodes,
        };
      }
      if (version === engineVersion) (node.evaluations ??= {})[engine] = evaluation;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (version === engineVersion && node === current && engineEnabled && engineSelection === engine)
        engineErrors.set(engine, {
          node,
          message: error instanceof Error ? error.message : 'Engine unavailable.',
        });
    } finally {
      running = undefined;
      redrawEngine();
      void updateEngine();
    }
  }

  function show(node: AnalysisNode, data: AnalysisPosition, scroll = true): void {
    if (node !== current) zero.cancel?.();
    node.data = data;
    node.ply = data.ply;
    current = node;
    fenDraft = undefined;
    const editor = root.querySelector<HTMLAnchorElement>('#hex-analysis-editor');
    if (editor) editor.href = url('/hex/editor', { fen: data.fen, color: orientation });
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
    redrawInputs();
    void updateEngine();
    explorer.update(data.fen);
  }

  function showError(message: string): void {
    status = message;
    showStatus = true;
    redrawMoves();
  }

  async function select(node?: AnalysisNode, scroll = true): Promise<void> {
    if (busy || !node) return;
    promotion.dismiss();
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
      if (baseFen && node === start && !node.data) {
        fenError = i18n.site.invalidFen;
        redrawInputs();
      }
      showError('Could not load that position. Try again.');
    } finally {
      busy = false;
      redrawControls();
    }
  }

  async function play(move: RecordedMove): Promise<void> {
    if (busy || !current.data) return;
    if (!move.promotion && needsPromotion(current.data.position, move)) {
      const data = current.data;
      const position = boardPosition(data.position, data.destinations);
      board.setPosition(promotionPreview(position, move));
      promotion.show(
        move,
        data.position.turn,
        role => void play({ ...move, promotion: role }),
        () => board.setPosition(position),
      );
      return;
    }
    promotion.dismiss();
    const existing = current.children.find(child => sameMove(child.move, move));
    if (existing) return select(existing);
    const position = current.data;
    busy = true;
    board.setPosition(movePreview(position.position, move));
    redrawControls();
    try {
      const next = await loadHexPosition(position.fen, [], move);
      if (!next.move) throw new Error('Missing move');
      show(addChild(current, next.move), next);
    } catch {
      board.setPosition(boardPosition(position.position, position.destinations));
      showError('Could not play that move.');
    } finally {
      busy = false;
      redrawControls();
    }
  }

  async function importFen(fen: string) {
    if (busy || fen === current.data?.fen) return;
    busy = true;
    redrawControls();
    try {
      const data = await loadPosition(start, fen || undefined);
      const target = url('/hex/analysis', { fen: fen ? data.fen : undefined, color: orientation });
      if (location.pathname + location.search === target && !location.hash) location.reload();
      else location.assign(target);
    } catch {
      fenError = i18n.site.invalidFen;
      redrawInputs();
    } finally {
      busy = false;
      redrawControls();
    }
  }

  async function importPgn(text: string) {
    if (busy || text === exportPgn()) return;
    busy = true;
    redrawControls();
    try {
      const input = parseHexPgn(text);
      const response = await fetch('/hex/analysis/import', {
        method: 'POST',
        headers: analysisHeaders,
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error(await response.text());
      const imported = (await response.json()) as {
        initial: AnalysisPosition;
        moves: { parent: number; move: RecordedMove }[];
      };
      promotion.dismiss();
      zero.cancel?.();
      engineVersion++;
      engineErrors.clear();
      nodes.clear();
      nodes.set('', start);
      start.children = [];
      start.preferred = undefined;
      start.evaluations = undefined;
      start.data = imported.initial;
      start.ply = imported.initial.ply;
      baseFen = input.fen ? imported.initial.fen : undefined;
      const order = [start];
      for (const { parent, move } of imported.moves) {
        const branch = order[parent];
        const child =
          branch.children.find(existing => sameMove(existing.move, move)) ?? addChild(branch, move);
        order.push(child);
      }
      pgnDraft = undefined;
      pgnError = '';
      fenError = '';
      show(start, imported.initial);
    } catch (error) {
      pgnError = error instanceof Error ? error.message : i18n.site.invalidPgn;
      redrawInputs();
    } finally {
      busy = false;
      redrawControls();
    }
  }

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
    if (event.key.toLowerCase() === 'l' && (available.lecot || available.zero)) {
      event.preventDefault();
      toggleEngine(!engineEnabled);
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

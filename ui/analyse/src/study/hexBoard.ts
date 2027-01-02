import { cellKey, cells, glinskiCoordinate, mountHexBoard, type CellKey } from 'lib/hexBoard/board';
import {
  boardCoordinates,
  boardPosition,
  hexPieceUrl,
  needsPromotion,
  type RecordedMove,
} from 'lib/hexBoard/game';
import { mountHexPromotion, promotionPreview } from 'lib/hexBoard/promotion';
import { completeNode } from 'lib/tree/node';
import { hl, type VNode } from 'lib/view';

import type AnalyseCtrl from '../ctrl';
import { loadHexPosition, type HexAnalysisPosition } from '../hexPosition';

const coordinates = new Map(cells.map(cell => [glinskiCoordinate(cellKey(cell)), cellKey(cell)]));

function lastMove(text?: string) {
  const squares = text?.match(/[a-l](?:1[01]|[1-9])/g);
  const from = coordinates.get(squares?.[0] ?? '');
  const to = coordinates.get(squares?.[1] ?? '');
  return from && to ? { from, to } : undefined;
}

const mounted = new WeakMap<HTMLElement, ReturnType<typeof mount>>();

export function renderHexStudyBoard(ctrl: AnalyseCtrl): VNode {
  return hl('div.hex-study-board', {
    hook: {
      insert: vnode => {
        const host = vnode.elm as HTMLElement;
        mounted.set(host, mount(host, ctrl));
      },
      postpatch: (_, vnode) => mounted.get(vnode.elm as HTMLElement)?.update(),
      destroy: vnode => mounted.get(vnode.elm as HTMLElement)?.destroy(),
    },
  });
}

function mount(host: HTMLElement, ctrl: AnalyseCtrl) {
  let current: typeof ctrl.node | undefined;
  let position: HexAnalysisPosition | undefined;
  let request: AbortController | undefined;
  let orientation = ctrl.bottomColor();
  let coordinateMode = boardCoordinates();
  let movable = false;
  const promotion = mountHexPromotion(host);
  const empty = { pieces: new Map(), destinations: new Map() };
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'hex-study-board__status';
  host.append(status);

  function canPlay() {
    const lesson = ctrl.gamebookPlay();
    return !lesson || (lesson.state.feedback === 'play' && lesson.isMyMove());
  }

  function renderPosition() {
    if (!position) return;
    const { pieces, turn } = position.position;
    const king = position.check
      ? (Object.keys(pieces) as CellKey[]).find(
          key => pieces[key].color === turn && pieces[key].role === 'king',
        )
      : undefined;
    movable = canPlay();
    board.setPosition({
      ...boardPosition(position.position, movable ? position.destinations : {}),
      lastMove: lastMove(current?.hexMove),
      check: king,
    });
    status.textContent =
      position.status === 'checkmate'
        ? i18n.site.checkmate
        : position.status === 'stalemate'
          ? i18n.site.stalemate
          : '';
  }

  async function play(move: RecordedMove) {
    if (!position || ctrl.node !== current || !ctrl.study || !canPlay()) return;
    if (!move.promotion && needsPromotion(position.position, move)) {
      board.setPosition(promotionPreview(boardPosition(position.position, position.destinations), move));
      promotion.show(
        move,
        position.position.turn,
        role => void play({ ...move, promotion: role }),
        renderPosition,
      );
      return;
    }
    promotion.dismiss();
    const promotionLetter = move.promotion === 'knight' ? 'n' : (move.promotion?.[0] ?? '');
    const notation = glinskiCoordinate(move.from) + glinskiCoordinate(move.to) + promotionLetter;
    const existing = ctrl.node.children.find(child => child.hexMove === notation);
    if (existing) {
      ctrl.userJump(ctrl.path + existing.id);
      ctrl.redraw();
      return;
    }
    const studyData = ctrl.study.socketSendNodeData();
    if (studyData) ctrl.socket.send('anaMove', { hex: move, path: ctrl.path, ...studyData });
    else {
      const node = current;
      const path = ctrl.path;
      try {
        const data = await loadHexPosition(node.fen, [], move);
        if (ctrl.node !== node || !host.isConnected || !data.studyMove) return;
        ctrl.study.vm.mode.sticky = false;
        ctrl.addNode(
          completeNode(
            ctrl.variantKey,
            true,
          )({
            ...data.studyMove,
            ply: data.ply,
            fen: data.fen,
          }),
          path,
        );
      } catch {
        if (ctrl.node === node && host.isConnected) status.textContent = i18n.site.invalidFen;
      }
    }
  }

  function makeBoard() {
    return mountHexBoard(host, empty, {
      orientation,
      coordinates: coordinateMode,
      pieceUrl: hexPieceUrl,
      draggable: true,
      onMove: move => void play(move),
    });
  }

  let board = makeBoard();

  function update() {
    const color = ctrl.bottomColor();
    if (color !== orientation) {
      orientation = color;
      promotion.dismiss();
      board.setOrientation(color);
      renderPosition();
    }
    if (current === ctrl.node) {
      if (movable !== canPlay()) {
        promotion.dismiss();
        renderPosition();
      }
      return;
    }
    current = ctrl.node;
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    promotion.dismiss();
    position = undefined;
    board.setPosition(empty);
    status.textContent = '';
    void loadHexPosition(current.fen, [], undefined, signal)
      .then(data => {
        if (signal.aborted) return;
        position = data;
        renderPosition();
      })
      .catch(() => {
        if (!signal.aborted) status.textContent = i18n.site.invalidFen;
      });
  }

  const observer = new MutationObserver(() => {
    const next = boardCoordinates();
    if (next === coordinateMode) return;
    coordinateMode = next;
    promotion.dismiss();
    board.destroy();
    board = makeBoard();
    renderPosition();
  });
  observer.observe(document.body, { attributeFilter: ['class'] });
  update();

  return {
    update,
    destroy() {
      request?.abort();
      observer.disconnect();
      promotion.dismiss();
      board.destroy();
    },
  };
}

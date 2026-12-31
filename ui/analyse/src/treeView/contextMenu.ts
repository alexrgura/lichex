import { isTouchDevice } from 'lib/device';
import { licon, type LiconValue } from 'lib/licon';
import type { TreePath } from 'lib/tree/types';
import { type VNode, type LooseVNodes, onInsert, hl, dataIcon, svgIcon } from 'lib/view';

import type AnalyseCtrl from '@/ctrl';
import { renderHexPgn } from '@/hexPgn';
import { renderNodesPgn } from '@/pgnExport';
import * as studyView from '@/study/studyView';
import { patch, nodeFullName } from '@/view/util';

export function renderContextMenu(e: MouseEvent, ctrl: AnalyseCtrl, path: TreePath): void {
  const opened = openMoveContextMenu(e, actions(ctrl, path), () => {
    ctrl.contextMenuPath = undefined;
    ctrl.redraw();
  });
  if (opened) ctrl.contextMenuPath = path;
}

let closeCurrentMenu: (() => void) | undefined;

export function openMoveContextMenu(event: MouseEvent, content: LooseVNodes, onClose: () => void): boolean {
  if (!getPosition(event) && closeCurrentMenu) return false;
  closeCurrentMenu?.();
  const position = getPosition(event) ?? { x: 0, y: 0 };
  const el = ($('#' + elementId)[0] ||
    $('<div id="' + elementId + '">').appendTo($('body'))[0]) as HTMLElement;
  function close() {
    document.removeEventListener('click', click);
    document.removeEventListener('keydown', keydown);
    $('#' + elementId).removeClass('visible transparent');
    closeCurrentMenu = undefined;
    onClose();
  }
  function click(event: MouseEvent) {
    if (event.button !== 2) close();
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') close();
  }
  closeCurrentMenu = close;
  document.addEventListener('click', click);
  document.addEventListener('keydown', keydown);
  el.replaceChildren();
  patch(
    el,
    hl(
      'div#' + elementId + '.visible',
      {
        hook: {
          ...onInsert(elm => {
            elm.addEventListener('contextmenu', e => e.preventDefault());
            positionMenu(elm, position);
          }),
          postpatch: (_, vnode) => positionMenu(vnode.elm as HTMLElement, position),
        },
      },
      content,
    ),
  );
  return true;
}

interface Coords {
  x: number;
  y: number;
}

interface PageOrClientPos {
  pageX?: number;
  pageY?: number;
  clientX?: number;
  clientY?: number;
}

const elementId = 'analyse-cm';

function getPosition(e: MouseEvent | TouchEvent): Coords | null {
  let pos = e as PageOrClientPos;
  if ('touches' in e && e.touches.length > 0) pos = e.touches[0];
  if (pos.pageX || pos.pageY) return { x: pos.pageX!, y: pos.pageY! };
  else if (pos.clientX || pos.clientY)
    return {
      x: pos.clientX! + document.body.scrollLeft + document.documentElement.scrollLeft,
      y: pos.clientY! + document.body.scrollTop + document.documentElement.scrollTop,
    };
  else return null;
}

function positionMenu(menu: HTMLElement, coords: Coords): void {
  const menuWidth = menu.offsetWidth + 4;
  const menuHeight = menu.offsetHeight + 4;
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;

  menu.style.left =
    windowWidth - coords.x < menuWidth ? windowWidth - menuWidth + 'px' : (menu.style.left = coords.x + 'px');

  menu.style.top =
    windowHeight - coords.y < menuHeight
      ? windowHeight - menuHeight + 'px'
      : (menu.style.top = coords.y + 'px');
}

export function moveContextAction(
  icon: LiconValue | VNode,
  text: string,
  onClick: () => void,
  onHover?: () => void,
  onLeave?: () => void,
): VNode {
  const isLicon = typeof icon === 'string';
  return hl(
    'a',
    {
      attrs: isLicon ? dataIcon(icon) : {},
      hook: onInsert(elm => {
        elm.addEventListener('click', onClick);
        if (onHover && !isTouchDevice())
          elm.addEventListener('mouseover', () => {
            onHover();
            // If there is a special action for hover, make the menu transparent so that effects
            // on the move list can be fully seen:
            $('#' + elementId).addClass('transparent');
          });
        if (onLeave)
          elm.addEventListener('mouseout', () => {
            onLeave();
            $('#' + elementId).removeClass('transparent');
          });
      }),
    },
    isLicon ? text : [hl('span.icon', icon), text],
  );
}

function actions(ctrl: AnalyseCtrl, path: TreePath): LooseVNodes {
  const { tree, idbTree } = ctrl;
  const canPrune = ctrl.ongoing && path.startsWith(ctrl.initialPath); // correspondence
  const node = tree.nodeAtPath(path);
  const onMainline = tree.pathIsMainline(path) && !tree.pathIsForcedVariation(path);
  let canPromote = !onMainline;
  for (let iter = tree.lastMainlineNode(path).children[1]; canPromote && iter; iter = iter.children[0]) {
    if (iter === node) canPromote = false;
  }

  return [
    hl('p.title', nodeFullName(node)),

    idbTree.someCollapsedOf(false) && // with variation hiding enabled, collapse/expand all are most common
      moveContextAction(licon.MinusButton, 'Collapse all', () => idbTree.setCollapsedFrom('', true)),

    idbTree.someCollapsedOf(true) &&
      moveContextAction(licon.PlusButton, 'Expand all', () => idbTree.setCollapsedFrom('', false)),

    canPrune && moveContextAction(svgIcon('prune'), 'Prune to main line', () => ctrl.pruneToMainline(path)), // correspondence

    canPromote &&
      moveContextAction(licon.UpTriangle, i18n.site.promoteVariation, () => ctrl.promote(path, false)),
    !onMainline && moveContextAction(licon.Checkmark, i18n.site.makeMainLine, () => ctrl.promote(path, true)),
    path && ctrl.study && studyView.contextMenu(ctrl.study, path, node),

    path &&
      onMainline &&
      moveContextAction(licon.InternalArrow, i18n.site.forceVariation, () => ctrl.forceVariation(path, true)),

    moveContextAction(
      licon.Clipboard,
      onMainline ? i18n.site.copyMainLinePgn : i18n.site.copyVariationPgn,
      () => {
        const nodes = ctrl.tree.getNodeList(path);
        return navigator.clipboard.writeText(
          ctrl.isGlinski
            ? renderHexPgn(ctrl.tree.root, ctrl.tree.root.fen, nodes, !onMainline)
            : renderNodesPgn(ctrl.data.game, nodes, !onMainline),
        );
      },
      () => ctrl.pendingCopy({ eventPath: path, withVariations: !onMainline }),
      () => ctrl.pendingCopy(null),
    ),

    path &&
      moveContextAction(
        licon.Trash,
        i18n.site.deleteFromHere,
        () => ctrl.deleteNode(path),
        () => ctrl.pendingDeletionPath(path),
        () => ctrl.pendingDeletionPath(null),
      ),
  ];
}

import type { VNode, Hooks } from 'snabbdom';

import { defined } from 'lib';
import { throttle } from 'lib/async';
import { isTouchDevice } from 'lib/device';
import { playable } from 'lib/game';
import { addPointerListeners } from 'lib/pointer';
import type { TreePath } from 'lib/tree/types';
import { onInsert } from 'lib/view';

import type AnalyseCtrl from '@/ctrl';
import type { ConcealOf } from '@/interfaces';

import { renderColumnView } from './columnView';
import { renderContextMenu } from './contextMenu';
import { renderInlineView } from './inlineView';
import type { MoveTreeNode, MoveTreeViewModel } from './viewModel';

interface MoveTreeNavigation {
  path: () => TreePath;
  jump: (path: TreePath) => void;
  redraw: () => void;
  contextMenuOnRightClick?: boolean | (() => boolean);
  contextMenu?: (event: MouseEvent, path: TreePath) => void;
  keyboard?: boolean;
}

export class MoveTreeInteraction {
  private autoScrollRequest: ScrollBehavior | false = false;

  constructor(private readonly navigation: MoveTreeNavigation) {}

  requestAutoScroll(request: ScrollBehavior | false) {
    this.autoScrollRequest = request;
  }

  hook(): Hooks {
    const { navigation } = this;
    return {
      ...onInsert(el => {
        if (navigation.path() !== '') this.autoScrollRequest = 'instant';
        if (navigation.contextMenu) {
          const ctxMenuCallback = (e: MouseEvent) => {
            navigation.contextMenu?.(e, eventPath(e) ?? '');
            navigation.redraw();
            return false;
          };
          const rightClick = navigation.contextMenuOnRightClick;
          if (site.debug && !(typeof rightClick === 'function' ? rightClick() : rightClick)) {
            el.ondblclick = ctxMenuCallback; // dont steal movelist right clicks from dev tools in debug
          } else {
            el.oncontextmenu = ctxMenuCallback; // otherwise, standard prod behavior
          }
          if (isTouchDevice()) {
            el.ondblclick = ctxMenuCallback;
            addPointerListeners(el, { hold: ctxMenuCallback });
          }
        }
        const jump = (event: MouseEvent | KeyboardEvent) => {
          const path = eventPath(event);
          if (path) navigation.jump(path);
          this.autoScrollRequest = false;
          navigation.redraw();
        };
        el.addEventListener('pointerup', (e: PointerEvent) => {
          if (!(e.target instanceof HTMLElement)) return;
          if (e.target.classList.contains('disclosure') || (defined(e.button) && e.button !== 0)) return;
          jump(e);
        });
        if (navigation.keyboard)
          el.addEventListener('keydown', event => {
            if ((event.key === 'Enter' || event.key === ' ') && eventPath(event)) {
              event.preventDefault();
              jump(event);
            }
          });
      }),
      postpatch: (_, vnode) => {
        if (this.autoScrollRequest) {
          autoScroll(vnode.elm as HTMLElement, this.autoScrollRequest);
          this.autoScrollRequest = false;
        }
      },
    };
  }
}

export function renderMoveTree<N extends MoveTreeNode>(
  model: MoveTreeViewModel<N>,
  mode: 'column' | 'inline',
): VNode {
  return mode === 'column' ? renderColumnView(model) : renderInlineView(model);
}

export class TreeView extends MoveTreeInteraction {
  constructor(readonly ctrl: AnalyseCtrl) {
    super({
      path: () => ctrl.path,
      jump: path => ctrl.userJump(path),
      redraw: () => ctrl.redraw(),
      contextMenu: (event, path) => renderContextMenu(event, ctrl, path),
      contextMenuOnRightClick: () => ctrl.isGlinski,
    });
  }

  mode: 'column' | 'inline';

  get hidden(): boolean {
    return !this.ctrl.asyncReady;
  }

  render(concealOf?: ConcealOf): VNode {
    const { ctrl } = this;
    this.mode = concealOf || !ctrl.settings.inline ? 'column' : 'inline';
    const model = {
      root: ctrl.tree.root,
      path: ctrl.path,
      hidden: this.hidden,
      currentPath:
        (!ctrl.synthetic && playable(ctrl.data) && ctrl.initialPath) ||
        ctrl.retro?.current()?.prev.path ||
        ctrl.study?.data.chapter.relayPath,
      gamePath: ctrl.gamePath,
      contextMenuPath: ctrl.contextMenuPath,
      visibleChildren: (node: typeof ctrl.node) => ctrl.visibleChildren(node),
      showComments: ctrl.showComments,
      showMainlineAnalysis: ctrl.settings.showMainlineAnalysis,
      hideComputerLine: (node: typeof ctrl.node) => !!ctrl.retro?.hideComputerLine(node),
      showMoveGlyphs: ctrl.showMoveGlyphs(),
      visibleGlyphs: (node: typeof ctrl.node) => ctrl.visibleGlyphs(node),
      liveGlyph: (path: TreePath) =>
        ctrl.settings.showLiveAnnotations ? ctrl.liveAnnotate?.get(path) : undefined,
      allowedEval: (node: typeof ctrl.node) => ctrl.allowedEval(node),
      pendingDeletionPath: ctrl.pendingDeletionPath(),
      isPendingCopy: (path: TreePath, mainline: boolean) => ctrl.isPendingCopy(path, mainline),
      disclosureMode: ctrl.settings.disclosureMode,
      discloseOf: (node: typeof ctrl.node, mainline: boolean) => ctrl.idbTree.discloseOf(node, mainline),
      setCollapsed: (path: TreePath, collapsed: boolean) => ctrl.idbTree.setCollapsed(path, collapsed),
    };
    return concealOf ? renderColumnView(model, concealOf(true)) : renderMoveTree(model, this.mode);
  }
}

const eventPath = (e: Event): TreePath | null =>
  e.target instanceof Element ? (e.target.closest('[p]')?.getAttribute('p') ?? null) : null;

const autoScroll = throttle(200, (scrollView: HTMLElement, behavior: ScrollBehavior) => {
  const moveEl = scrollView.querySelector<HTMLElement>('.active');
  if (!moveEl) return scrollView.scrollTo({ top: 0, behavior });
  const [move, view] = [moveEl.getBoundingClientRect(), scrollView.getBoundingClientRect()];
  const visibleHeight = Math.min(view.bottom, window.innerHeight) - Math.max(view.top, 0);
  scrollView.scrollTo({
    top: scrollView.scrollTop + move.top - view.top - (visibleHeight - move.height) / 2,
    behavior,
  });
});

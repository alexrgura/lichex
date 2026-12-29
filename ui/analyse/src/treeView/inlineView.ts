import type { Attrs, Classes } from 'snabbdom';

import { isSafari } from 'lib/device';
import { enrichText, innerHTML } from 'lib/richText';
import { ops as treeOps, path as treePath } from 'lib/tree/tree';
import type { TreeComment, TreePath } from 'lib/tree/types';
import { type VNode, type LooseVNodes, hl } from 'lib/view';

import type { DiscloseState } from '@/idbTree';
import type { Conceal } from '@/interfaces';
import { authorText } from '@/study/studyComments';
import { renderMoveNodes, renderIndex } from '@/view/components';

import type { MoveTreeNode, MoveTreeViewModel } from './viewModel';

export function renderInlineView<N extends MoveTreeNode>(model: MoveTreeViewModel<N>): VNode {
  const renderer = new InlineView(model);
  const parentNode = model.root;
  const parentDisclose = model.discloseOf?.(parentNode, true);
  return hl('div.tview2.tview2-inline', { class: { hidden: !!model.hidden, anchor: !!parentDisclose } }, [
    renderer.commentNodes(parentNode, parentNode.comments),
    renderer.renderNodes(model.visibleChildren(parentNode), {
      parentPath: '',
      parentNode,
      parentDisclose,
      isMainline: true,
    }),
  ]);
}

export interface Args<N extends MoveTreeNode> {
  isMainline: boolean;
  parentPath: TreePath;
  parentNode: N;
  parentDisclose?: DiscloseState;
  parenthetical?: boolean;
  conceal?: Conceal;
}

export class InlineView<N extends MoveTreeNode> {
  readonly inline: boolean = true;
  private readonly glyphs = ['good', 'mistake', 'brilliant', 'blunder', 'interesting', 'inaccuracy'];

  constructor(readonly model: MoveTreeViewModel<N>) {}

  renderNodes([child, ...siblings]: N[], args: Args<N>): LooseVNodes {
    if (!child) return undefined;
    const { isMainline, parentDisclose } = args;
    return child.forceVariation && isMainline
      ? hl('interrupt', this.lines([child, ...siblings], args))
      : [
          parentDisclose !== 'collapsed' && this.commentNodes(child, child.startingComments, {}),
          this.moveNode(child, args),
          parentDisclose !== 'collapsed' && [
            this.commentNodes(child, child.comments),
            siblings[0] && hl('interrupt', this.lines(siblings, args)),
          ],
          this.renderNodes(this.model.visibleChildren(child), this.childArgs(child, args, true)),
        ];
  }

  commentNodes(node: N, comments: TreeComment[] | undefined, classes: Classes = {}): LooseVNodes[] {
    if (!this.model.showComments || !comments) return [];
    return comments
      .map(comment =>
        this.model.hideComputerLine?.(node) && comment.comp
          ? hl('comment', i18n.site.learnFromThisMistake)
          : (!comment.comp || this.model.showMainlineAnalysis) &&
            hl(
              'comment',
              {
                class: {
                  inaccuracy: comment.text.startsWith('Inaccuracy.'),
                  mistake:
                    comment.text.startsWith('Mistake.') ||
                    comment.text.startsWith('Checkmate is now unavoidable.'),
                  blunder: comment.text.startsWith('Blunder.'),
                  ...classes,
                },
              },
              [
                comments.length > 1 && [hl('span.by', authorText(comment.by)), ' '],
                hl('span', { hook: innerHTML(comment.text, enrichText) }),
              ],
            ),
      )
      .filter(Boolean);
  }

  protected lines(lines: N[], args: Args<N>): LooseVNodes {
    const { parentDisclose, parentPath, parentNode, isMainline } = args;
    if (!lines.length || parentDisclose === 'collapsed') return undefined;
    const anchor = parentDisclose === 'expanded' && (this.inline || !isMainline);
    const lineArgs = { parentPath, parentNode, isMainline: false };

    return (!isMainline || this.inline) && args.parenthetical
      ? hl('inline', this.sidelineNodes(lines, lineArgs))
      : hl('lines', { class: { anchor } }, [
          parentDisclose === 'expanded' && this.disclosureConnector(parentPath),
          lines.map(line =>
            hl('line', [parentDisclose && hl('branch'), this.sidelineNodes([line], lineArgs)]),
          ),
        ]);
  }

  private sidelineNodes([child, ...siblings]: N[], args: Args<N>): LooseVNodes {
    if (!child) return undefined;
    const childArgs = this.childArgs(child, args, false);
    const children = this.model.visibleChildren(child);
    const sideline = [
      this.commentNodes(child, child.startingComments, {}),
      this.moveNode(child, args),
      this.commentNodes(child, child.comments),
      args.parenthetical && this.lines(siblings, args),
      this.model.disclosureMode || children.length < 2 || childArgs.parenthetical
        ? this.sidelineNodes(children, childArgs)
        : this.lines(children, childArgs),
      !args.parenthetical && this.lines(siblings, args),
    ];
    return this.model.disclosureMode && args.parentDisclose === 'expanded'
      ? hl('interrupt', sideline)
      : sideline;
  }

  private childArgs(child: N, args: Args<N>, isMainline = false) {
    return {
      isMainline,
      parentPath: args.parentPath + child.id,
      parentNode: child,
      parentDisclose: this.model.discloseOf?.(child, false),
      parenthetical: this.parenthetical(child),
    };
  }

  private parenthetical(node: N): boolean {
    const [, second, third] = this.model.visibleChildren(node);
    return !third && second && !treeOps.hasBranching(second, 6);
  }

  protected moveNode(
    node: N,
    { conceal, isMainline, parentPath, parentNode, parentDisclose, parenthetical }: Args<N>,
  ): LooseVNodes {
    const { model } = this;
    const path = parentPath + node.id;
    const { currentPath } = model;
    const withIndex =
      (!isMainline || this.inline) &&
      (node.ply % 2 === 1 ||
        (!isMainline &&
          parentNode.children.length > 1 &&
          (!parenthetical || parentNode.children[0] !== node))); // ugh
    const classes: Classes = {
      mainline: isMainline && this.inline,
      conceal: conceal === 'conceal',
      hide: conceal === 'hide',
      active: path === model.path,
      current: path === currentPath,
      comp: Boolean(node.comp),
      nongame:
        !currentPath &&
        !!model.gamePath &&
        treePath.contains(path, model.gamePath) &&
        path !== model.gamePath,
      'context-menu': path === model.contextMenuPath,
      'pending-deletion': path.startsWith(model.pendingDeletionPath || ' '),
      'pending-copy': !!model.isPendingCopy?.(path, isMainline),
    };
    const glyphs = model.visibleGlyphs?.(node) ?? [];
    const liveGlyph = model.liveGlyph?.(path);
    if (liveGlyph && !glyphs.some(g => g.id <= this.glyphs.length)) glyphs.push(liveGlyph);
    if (model.showMoveGlyphs) {
      glyphs
        .map(g => this.glyphs[g.id - 1])
        .filter(Boolean)
        .forEach(cls => (classes[cls] = true));
    }
    const attrs: Attrs = model.keyboard
      ? { p: path, tabindex: 0, role: 'button', 'aria-current': path === model.path ? 'step' : 'false' }
      : { p: path };
    return hl('move', { attrs, class: classes }, [
      parentDisclose && this.disclosureBtn(parentNode, parentPath),
      withIndex && renderIndex(node.ply, true),
      renderMoveNodes(
        node,
        isMainline && !this.inline,
        !!model.showMoveGlyphs,
        model.allowedEval?.(node) || false,
        glyphs,
      ),
    ]);
  }

  protected disclosureConnector(parentPath: TreePath): LooseVNodes {
    const callback = (vnode: VNode) => this.connectToDisclosureBtn(vnode, parentPath);
    return (
      this.model.disclosureMode &&
      hl(
        'div.disclosure-connector',
        { hook: { insert: callback, update: v => setTimeout(() => callback(v)) } },
        hl('div.disclosure-connector.riser'),
      )
    );
  }

  private disclosureBtn(node: N, path: TreePath): LooseVNodes {
    return (
      this.model.disclosureMode &&
      hl('a.disclosure', {
        class: { expanded: !node.collapsed },
        attrs: { 'data-path': path },
        on: { click: () => this.model.setCollapsed?.(path, !node.collapsed) },
      })
    );
  }

  private connectToDisclosureBtn(v: VNode, path: TreePath): void {
    const [el, btn] = [v.elm as HTMLElement, this.findDisclosureBtn(v.elm, path)];
    if (!el || !btn || isSafari({ below: '16' })) return;

    const btnRect = btn.getBoundingClientRect();
    const anchorRect = el.closest('.anchor')!.getBoundingClientRect();
    const isFirstOnRow = btnRect.left < anchorRect.left + 8;
    const distanceMinusRiser = anchorRect.top - btnRect.bottom + btnRect.height / 2;
    const baseHeight = Math.max(0, distanceMinusRiser - (isFirstOnRow ? 0 : 12));
    const btnCenter = btnRect.width / 2;
    const width = isFirstOnRow
      ? 3
      : document.documentElement.dir === 'rtl'
        ? anchorRect.right - btnRect.left - btnCenter
        : btnRect.right - anchorRect.left - btnCenter;

    el.style.width = `${width}px`;
    el.style.height = `${baseHeight}px`;
    el.style.top = `-${baseHeight}px`;
    (el.firstElementChild as HTMLElement).style.display = isFirstOnRow ? 'none' : 'block';
  }

  private findDisclosureBtn(el: Node | null | undefined, path: TreePath): HTMLElement | undefined {
    while (el && (el.nodeName !== 'A' || (el as HTMLElement).dataset.path !== path)) {
      if (!el.previousSibling) el = el.parentNode;
      else {
        el = el.previousSibling;
        while (el.lastChild) el = el.lastChild;
      }
    }
    return el as HTMLElement;
  }
}

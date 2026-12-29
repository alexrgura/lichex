import { type LooseVNodes, hl, type VNode } from 'lib/view';

import { renderIndex } from '@/view/components';

import { InlineView, type Args } from './inlineView';
import type { MoveTreeConceal, MoveTreeNode, MoveTreeViewModel } from './viewModel';

export function renderColumnView<N extends MoveTreeNode>(
  model: MoveTreeViewModel<N>,
  conceal: MoveTreeConceal<N> = () => null,
): VNode {
  const renderer = new ColumnView(model, conceal);
  const node = model.root;
  const commentTags = renderer.commentNodes(node, node.comments);
  const blackStarts = (node.ply & 1) === 1;
  return hl('div.tview2.tview2-column', { class: { hidden: !!model.hidden } }, [
    commentTags.length > 0 && hl('interrupt', commentTags),
    blackStarts && [renderIndex(node.ply, false), hl('move.empty', '...')],
    renderer.renderNodes(model.visibleChildren(node), {
      parentPath: '',
      parentDisclose: model.discloseOf?.(node, true),
      parentNode: node,
      isMainline: true,
    }),
  ]);
}

class ColumnView<N extends MoveTreeNode> extends InlineView<N> {
  override readonly inline: boolean = false;
  constructor(
    model: MoveTreeViewModel<N>,
    readonly conceal: MoveTreeConceal<N>,
  ) {
    super(model);
  }

  renderNodes([child, ...siblings]: N[], opts: Args<N>): LooseVNodes {
    if (!child) return undefined;
    const { parentPath, parentDisclose } = opts;
    const childPath = parentPath + child.id;
    const conceal = opts.conceal ?? this.conceal(childPath, child);
    if (conceal === 'hide') return undefined;
    const emptyMove = () => hl('move.empty', { class: { conceal: conceal === 'conceal' } }, '...');
    const isWhite = child.ply % 2 === 1;
    const comments = this.commentNodes(child, child.comments, { conceal: conceal === 'conceal' });
    const starting = this.commentNodes(child, child.startingComments, { conceal: conceal === 'conceal' });
    const interruptData = { class: { anchor: parentDisclose === 'expanded' } };
    return child.forceVariation
      ? hl('interrupt', interruptData, this.lines([child, ...siblings], opts))
      : [
          parentDisclose !== 'collapsed' && starting.length > 0 && hl('interrupt', interruptData, starting),
          isWhite && renderIndex(child.ply, false),
          this.moveNode(child, { ...opts, conceal }),
          parentDisclose !== 'collapsed' &&
            (siblings.length > 0 || comments.length > 0) && [
              isWhite && emptyMove(),
              hl('interrupt', interruptData, [
                comments,
                siblings.length > 0
                  ? this.lines(siblings, opts)
                  : parentDisclose && this.disclosureConnector(parentPath),
              ]),
              isWhite && child.children.length > 0 && [renderIndex(child.ply, false), emptyMove()],
            ],
          this.renderNodes(this.model.visibleChildren(child), {
            parentPath: childPath,
            parentNode: child,
            parentDisclose: this.model.discloseOf?.(child, true),
            isMainline: true,
          }),
        ];
  }
}

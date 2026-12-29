import type { ClientEval, Glyph, ServerEval, TreeNodeLite, TreePath } from 'lib/tree/types';

import type { DiscloseState } from '@/idbTree';
import type { Conceal } from '@/interfaces';

export interface MoveTreeNode extends Omit<TreeNodeLite, 'children' | 'fen'> {
  children: MoveTreeNode[];
}

export interface MoveTreeViewModel<N extends MoveTreeNode> {
  root: N;
  path: TreePath;
  hidden?: boolean;
  currentPath?: TreePath | false;
  gamePath?: TreePath;
  contextMenuPath?: TreePath | null;
  keyboard?: boolean;
  visibleChildren: (node: N) => N[];
  showComments?: boolean;
  showMainlineAnalysis?: boolean;
  hideComputerLine?: (node: N) => boolean;
  showMoveGlyphs?: boolean;
  visibleGlyphs?: (node: N) => Glyph[];
  liveGlyph?: (path: TreePath) => Glyph | undefined;
  allowedEval?: (node: N) => ClientEval | ServerEval | false | undefined;
  pendingDeletionPath?: TreePath | null;
  isPendingCopy?: (path: TreePath, isMainline: boolean) => boolean;
  disclosureMode?: boolean;
  discloseOf?: (node: N, isMainline: boolean) => DiscloseState;
  setCollapsed?: (path: TreePath, collapsed: boolean) => void;
}

export type MoveTreeConceal<N> = (path: TreePath, node: N) => Conceal;

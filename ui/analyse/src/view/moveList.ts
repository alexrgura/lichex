import type { Hooks } from 'snabbdom';

import { hl, type LooseVNodes, type VNode } from 'lib/view';

export const renderAnalysisMoveList = (hook: Hooks, children: LooseVNodes): VNode =>
  hl('div.analyse__moves.areplay', { hook }, children);

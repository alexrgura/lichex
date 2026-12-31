import { hl, type LooseVNodes, type VNode } from 'lib/view';

export const renderAnalysisInputPair = (label: string, ...controls: LooseVNodes[]): VNode =>
  hl('div.pair', [hl('label.name', label), ...controls]);

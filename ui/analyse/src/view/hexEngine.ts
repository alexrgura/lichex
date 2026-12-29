import { renderEval } from 'lib/ceval';
import { moveNotation, type RecordedMove } from 'lib/hexBoard/game';
import { bind, hl, type VNode } from 'lib/view';

export interface HexEvaluation {
  move: RecordedMove;
  cp: number;
  depth: number;
  nodes: number;
}

interface EnginePanel {
  available: boolean;
  enabled: boolean;
  evaluation?: HexEvaluation;
  status: string;
  toggle: () => void;
  play: () => void;
}

export function renderHexEngine({
  available,
  enabled,
  evaluation,
  status,
  toggle,
  play,
}: EnginePanel): VNode {
  const score = evaluation
    ? Math.abs(evaluation.cp) >= 999_000
      ? evaluation.cp > 0
        ? '+M'
        : '−M'
      : renderEval(evaluation.cp)
    : '—';
  return hl('div.hex-analysis__engine', [
    hl('div.ceval', [
      hl('pearl', { attrs: { title: 'Evaluation from White’s perspective' } }, score),
      hl('div.engine', [
        hl('span', 'Lecot Hex Chess Engine'),
        hl('span.info', { attrs: { role: 'status' } }, status),
      ]),
      hl(
        'button.fbt',
        {
          attrs: {
            type: 'button',
            'aria-label': i18n.site.computerAnalysis,
            'aria-pressed': enabled ? 'true' : 'false',
            disabled: !available,
          },
          hook: bind('click', toggle),
        },
        enabled ? 'Disable' : i18n.site.enable,
      ),
    ]),
    evaluation &&
      hl('div.pv_box', [
        hl(
          'button.pv',
          {
            attrs: {
              type: 'button',
              'data-uci': 'hex',
              'aria-label': `Play suggested move ${moveNotation(evaluation.move)}`,
            },
            hook: bind('click', play),
          },
          [hl('strong', score), hl('san', moveNotation(evaluation.move))],
        ),
      ]),
  ]);
}

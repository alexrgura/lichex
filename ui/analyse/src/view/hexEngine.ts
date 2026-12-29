import { renderEval } from 'lib/ceval';
import { moveNotation, type RecordedMove } from 'lib/hexBoard/game';
import { bind, hl, type VNode } from 'lib/view';

export const hexEngineIds = ['lecot', 'zero'] as const;
export type HexEngineId = (typeof hexEngineIds)[number];
export type HexEngineSelection = HexEngineId | 'both';

interface BaseEvaluation {
  move: RecordedMove;
  nodes: number;
}

export interface LecotEvaluation extends BaseEvaluation {
  engine: 'lecot';
  cp: number;
  depth: number;
}

export interface ZeroEvaluation extends BaseEvaluation {
  engine: 'zero';
  value: number;
}

export type HexEvaluation = LecotEvaluation | ZeroEvaluation;

interface EngineRow {
  engine: HexEngineId;
  evaluation?: HexEvaluation;
  status: string;
}

interface EnginePanel {
  available: Record<HexEngineId, boolean>;
  selection: HexEngineSelection;
  enabled: boolean;
  rows: EngineRow[];
  select: (engine: HexEngineSelection) => void;
  toggle: () => void;
  play: (engine: HexEngineId) => void;
}

const engineNames: Record<HexEngineId, string> = {
  lecot: 'Lecot Hex Chess Engine',
  zero: 'HexChess Zero',
};

function scoreOf(result?: HexEvaluation): string {
  if (!result) return '—';
  if (result.engine === 'zero') return `${result.value > 0 ? '+' : ''}${result.value.toFixed(2)}`;
  if (Math.abs(result.cp) >= 999_000) return result.cp > 0 ? '+M' : '−M';
  return renderEval(result.cp);
}

export function renderHexEngine({
  available,
  selection,
  enabled,
  rows,
  select,
  toggle,
  play,
}: EnginePanel): VNode {
  return hl('div.hex-analysis__engine', [
    hl('div.ceval.hex-analysis__engine-picker', [
      hl('label', { attrs: { for: 'hex-analysis-engine-choice' } }, 'Engine'),
      hl(
        'select#hex-analysis-engine-choice',
        {
          hook: bind('change', event =>
            select((event.target as HTMLSelectElement).value as HexEngineSelection),
          ),
        },
        [
          ...hexEngineIds.map(id =>
            hl(
              'option',
              { attrs: { value: id, disabled: !available[id], selected: selection === id } },
              engineNames[id],
            ),
          ),
          hl(
            'option',
            {
              attrs: {
                value: 'both',
                disabled: !available.lecot || !available.zero,
                selected: selection === 'both',
              },
            },
            'Both engines',
          ),
        ],
      ),
      hl(
        'button.fbt',
        {
          attrs: {
            type: 'button',
            'aria-label': i18n.site.computerAnalysis,
            'aria-pressed': enabled ? 'true' : 'false',
            disabled: !available.lecot && !available.zero,
          },
          hook: bind('click', toggle),
        },
        enabled ? 'Disable' : i18n.site.enable,
      ),
    ]),
    rows.map(({ engine, status, evaluation }) => {
      const score = scoreOf(evaluation);
      return hl('div.hex-analysis__engine-result', { key: engine, attrs: { 'data-engine': engine } }, [
        hl('div.ceval', [
          hl(
            'pearl',
            {
              attrs: {
                title:
                  engine === 'zero'
                    ? 'Search value from White’s perspective (−1 to +1)'
                    : 'Evaluation from White’s perspective',
              },
            },
            score,
          ),
          hl('div.engine', [
            hl('span', engineNames[engine]),
            hl('span.info', { attrs: { role: 'status' } }, status),
          ]),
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
                hook: bind('click', () => play(engine)),
              },
              [hl('strong', score), hl('san', moveNotation(evaluation.move))],
            ),
          ]),
      ]);
    }),
  ]);
}

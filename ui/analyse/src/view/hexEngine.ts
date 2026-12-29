import { renderEval } from 'lib/ceval';
import { moveNotation, type RecordedMove } from 'lib/hexBoard/game';
import { licon } from 'lib/licon';
import { bind, hl, type VNode } from 'lib/view';
import { cmnToggle } from 'lib/view/cmn-toggle';

import type { Wdl } from '../hexZero';

export const hexEngineIds = ['lecot', 'zero'] as const;
export type HexEngineId = (typeof hexEngineIds)[number];

export const searchOptions = {
  depth: [1, 2, 3, 4, 5, 6, 7, 8],
  seconds: [1, 2, 3, 5, 10, 15],
  simulations: [400, 1000, 2500, 5000, 10000, 20000],
  lines: [1, 2, 3, 4, 5],
};

export type SearchOptions = { [K in keyof typeof searchOptions]: number };
export const defaultSearch: SearchOptions = { depth: 5, seconds: 3, simulations: 2500, lines: 1 };

export interface LecotEvaluation {
  engine: 'lecot';
  move: RecordedMove;
  nodes: number;
  cp: number;
  depth: number;
  timedOut: boolean;
}

export interface ZeroEvaluation {
  engine: 'zero';
  lines: RecordedMove[][];
  nodes: number;
  wdl: Wdl;
}

export type HexEvaluation = LecotEvaluation | ZeroEvaluation;

interface EnginePanel {
  available: Record<HexEngineId, boolean>;
  selection: HexEngineId;
  enabled: boolean;
  settingsOpen: boolean;
  budget: SearchOptions;
  evaluation?: HexEvaluation;
  status: string;
  select: (engine: HexEngineId) => void;
  toggle: (enabled: boolean) => void;
  toggleSettings: () => void;
  changeBudget: (key: keyof SearchOptions, value: number) => void;
  play: (move: RecordedMove) => void;
}

const engineNames = { lecot: 'Lecot Hex Chess Engine', zero: 'HexChess Zero' };
const scoreTitles = { lecot: 'Evaluation from White’s perspective', zero: 'Estimated White wins' };
const toggleId = 'analyse-toggle-ceval';

function scoreOf(result?: HexEvaluation): string {
  if (!result) return '—';
  if (result.engine === 'zero') return `${Math.round(result.wdl[0] * 100)}%`;
  if (Math.abs(result.cp) >= 999_000) return result.cp > 0 ? '+M' : '−M';
  return renderEval(result.cp);
}

export function renderHexEngine(panel: EnginePanel): VNode {
  const { available, enabled, selection, evaluation, status, toggle, toggleSettings, settingsOpen, play } =
    panel;
  const score = scoreOf(evaluation);
  const lines = !evaluation ? [] : evaluation.engine === 'zero' ? evaluation.lines : [[evaluation.move]];

  return hl('div.hex-analysis__engine', [
    hl('div.ceval', { class: { enabled } }, [
      cmnToggle({
        id: toggleId,
        checked: enabled,
        change: toggle,
        disabled: !available.lecot && !available.zero,
      }),
      hl(
        'label.hex-analysis__engine-label',
        { attrs: { for: `cmn-tg-${toggleId}` } },
        i18n.site.computerAnalysis,
      ),
      enabled && hl('pearl', { attrs: { title: scoreTitles[selection] } }, score),
      hl('div.engine', [
        engineNames[selection],
        hl('span.info', { attrs: { role: 'status', title: status } }, status),
      ]),
      hl('button.settings-gear', {
        class: { active: settingsOpen },
        attrs: {
          type: 'button',
          title: i18n.site.engineSettings,
          'aria-label': i18n.site.engineSettings,
          'aria-expanded': String(settingsOpen),
          'data-icon': licon.Gear,
        },
        hook: bind('click', toggleSettings),
      }),
    ]),
    settingsOpen && renderSettings(panel),
    evaluation &&
      hl('div.hex-analysis__engine-result', { key: selection, attrs: { 'data-engine': selection } }, [
        evaluation?.engine === 'zero' && renderWdl(evaluation.wdl),
        lines.length > 0 &&
          hl(
            'div.pv_box',
            lines.map((line, index) =>
              hl(
                'button.pv',
                {
                  key: `${line[0].from}:${line[0].to}:${line[0].promotion}`,
                  attrs: {
                    type: 'button',
                    'data-uci': 'hex',
                    'aria-label': `Play suggested move ${moveNotation(line[0])}`,
                  },
                  hook: bind('click', () => play(line[0])),
                },
                [
                  hl('strong', evaluation?.engine === 'zero' ? String(index + 1) : score),
                  line.map(move => hl('san', moveNotation(move))),
                ],
              ),
            ),
          ),
      ]),
  ]);
}

function renderWdl(wdl: Wdl): VNode {
  const wins = Math.round(wdl[0] * 100);
  const winsOrDraws = Math.round((wdl[0] + wdl[1]) * 100);
  return hl(
    'div.hex-analysis__wdl',
    {
      attrs: {
        title: 'Heuristic search estimates from White’s perspective.',
      },
    },
    `Estimated · White ${wins}% · Draw ${winsOrDraws - wins}% · Black ${100 - winsOrDraws}%`,
  );
}

function renderSettings({ available, selection, select, budget, changeBudget }: EnginePanel): VNode {
  const setting = (key: keyof SearchOptions, text: string, display: (value: number) => string = String) =>
    hl('div.setting', [
      hl('label', { attrs: { for: `hex-${key}` } }, text),
      hl(
        `select#hex-${key}`,
        {
          hook: bind('change', e => changeBudget(key, Number((e.target as HTMLSelectElement).value))),
        },
        searchOptions[key].map(value =>
          hl(
            'option',
            {
              attrs: { value, selected: value === budget[key] },
            },
            display(value),
          ),
        ),
      ),
    ]);
  return hl('div#ceval-settings-anchor', [
    hl('div#ceval-settings', [
      hl('div.setting', [
        hl('label', { attrs: { for: 'hex-analysis-engine-choice' } }, 'Engine'),
        hl(
          'select#hex-analysis-engine-choice',
          {
            hook: bind('change', e => select((e.target as HTMLSelectElement).value as HexEngineId)),
          },
          hexEngineIds.map(id =>
            hl(
              'option',
              { attrs: { value: id, disabled: !available[id], selected: selection === id } },
              engineNames[id],
            ),
          ),
        ),
      ]),
      selection === 'lecot' && setting('depth', 'Lecot maximum depth'),
      selection === 'lecot' && setting('seconds', 'Lecot search time', value => `${value}s`),
      selection === 'zero' && setting('simulations', 'Zero simulations', value => value.toLocaleString()),
      selection === 'zero' && setting('lines', 'Zero lines'),
    ]),
  ]);
}

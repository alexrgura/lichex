import { cellKey, cells, glinskiCoordinate, type Role } from 'lib/hexBoard/board';
import type { RecordedMove } from 'lib/hexBoard/game';
import { numberFormat } from 'lib/i18n';
import { bind, bindSubmit, hl, type VNode } from 'lib/view';
import { json, url } from 'lib/xhr';

import { broadcastsSpeeds } from './explorerConfig';
import { resultBar } from './explorerView';
import type { OpeningMoveStats } from './interfaces';

interface Player {
  name?: string;
  rating?: number;
}

interface Game {
  id: string;
  white: Player;
  black: Player;
  winner?: Color;
  ply: number;
  san?: string;
}

interface Data {
  moves: OpeningMoveStats[];
  recentGames: Game[];
}

const coordinates = new Map(cells.map(cell => [glinskiCoordinate(cellKey(cell)), cellKey(cell)]));
const roles: Record<string, Role> = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };

function readMove(uci: string): RecordedMove | undefined {
  const match = /^([a-l]\d+)([a-l]\d+)([qrbn]?)$/.exec(uci);
  if (!match) return;
  const from = coordinates.get(match[1]);
  const to = coordinates.get(match[2]);
  return from && to ? { from, to, promotion: roles[match[3]] } : undefined;
}

export class HexExplorer {
  enabled = false;
  private request?: AbortController;
  private key?: string;
  private fen?: string;
  private filters: Record<string, string> = {};
  private configuring = false;
  private data?: Data;
  private failed = false;
  private cache = new Map<string, Data>();

  constructor(
    private readonly redraw: () => void,
    private readonly play: (move: RecordedMove) => void,
  ) {}

  update(fen?: string): void {
    this.fen = fen;
    const key = this.enabled && fen ? JSON.stringify([fen.split(' ').slice(0, 3), this.filters]) : undefined;
    if (key === this.key && !this.failed) return;
    this.request?.abort();
    this.key = key;
    this.data = key ? this.cache.get(key) : undefined;
    this.failed = false;
    this.redraw();
    if (!key || this.data) return;
    const request = new AbortController();
    this.request = request;
    void json<Data>(url('/hex/explorer/lichess', { fen, ...this.filters }), { signal: request.signal }).then(
      data => {
        if (request.signal.aborted) return;
        if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, data);
        this.data = data;
        this.redraw();
      },
      () => {
        if (request.signal.aborted) return;
        this.failed = true;
        this.redraw();
      },
    );
  }

  private filterForm(): VNode {
    return hl(
      'form',
      {
        hook: bindSubmit(event => {
          this.filters = Object.fromEntries(
            [...new FormData(event.currentTarget as HTMLFormElement)]
              .filter(([, value]) => !!value)
              .map(([key, value]) => [key, String(value)]),
          );
          this.configuring = false;
          this.update(this.fen);
          this.redraw();
        }),
      },
      [
        hl('label', [
          i18n.site.timeControl,
          hl('select', { attrs: { name: 'speed' } }, [
            hl('option', { attrs: { value: '' } }, '—'),
            ...broadcastsSpeeds.map(speed =>
              hl(
                'option',
                { attrs: { value: speed, selected: this.filters.speed === speed } },
                i18n.site[speed],
              ),
            ),
          ]),
        ]),
        hl('fieldset', [
          hl('legend', i18n.search.ratingExplanation),
          ...(['minRating', 'maxRating'] as const).map((key, index) =>
            hl('label', [
              index ? i18n.search.to : i18n.search.from,
              hl('input', { attrs: { type: 'number', name: key, min: 0, value: this.filters[key] ?? '' } }),
            ]),
          ),
        ]),
        hl('button.button.button-thin', { attrs: { type: 'submit' } }, i18n.site.apply),
      ],
    );
  }

  view(): VNode {
    if (!this.enabled) return hl('div', { attrs: { hidden: true } });
    const { data } = this;
    const sum = (move: OpeningMoveStats) => move.white + move.draws + move.black;
    const total = data?.moves.reduce((count, move) => count + sum(move), 0) ?? 0;
    const player = ({ name, rating }: Player) =>
      (name || i18n.site.anonymous) + (rating ? ` (${rating})` : '');
    return hl('section.explorer-box.sub-box', { class: { loading: !data && !this.failed } }, [
      hl('div.overlay'),
      hl('div.explorer-title', [
        hl('span', i18n.site.openingExplorer),
        hl('a', { attrs: { href: url('/hex/games', this.filters) } }, i18n.site.database),
        hl(
          'button.toconf',
          {
            attrs: { type: 'button', 'aria-expanded': this.configuring },
            hook: bind('click', () => {
              this.configuring = !this.configuring;
              this.redraw();
            }),
          },
          i18n.site.filterGames,
        ),
      ]),
      this.configuring && this.filterForm(),
      this.failed && hl('p', { attrs: { role: 'status' } }, 'Could not load the opening explorer.'),
      data && !total && !data.recentGames.length && hl('p', i18n.site.noGameFound),
      !!total &&
        hl('table.moves', [
          hl('thead', [
            hl('tr', [
              hl('th', i18n.site.move),
              hl('th', { attrs: { colspan: 2 } }, i18n.site.games),
              hl('th', i18n.site.whiteDrawBlack),
            ]),
          ]),
          hl(
            'tbody',
            data!.moves.map(move =>
              hl('tr', { key: move.uci }, [
                hl('td', [
                  hl(
                    'button',
                    {
                      attrs: { type: 'button' },
                      hook: bind('click', () => {
                        const played = readMove(move.uci);
                        if (played) this.play(played);
                      }),
                    },
                    move.san,
                  ),
                ]),
                hl('td', `${Math.round((sum(move) * 100) / total)}%`),
                hl('td', numberFormat(sum(move))),
                hl('td', resultBar(move)),
              ]),
            ),
          ),
        ]),
      !!data?.recentGames.length &&
        hl('table.games', [
          hl('thead', [hl('tr', [hl('th.title', { attrs: { colspan: 3 } }, i18n.site.recentGames)])]),
          hl(
            'tbody',
            data.recentGames.map(game =>
              hl('tr', { key: game.id }, [
                hl('td.game-players', [hl('div', player(game.white)), hl('div', player(game.black))]),
                hl('td', game.san),
                hl('td', [
                  hl(
                    'a',
                    { attrs: { href: `/hex/game/${game.id}/analysis#${game.ply}` } },
                    game.winner === 'white' ? '1–0' : game.winner === 'black' ? '0–1' : '½–½',
                  ),
                ]),
              ]),
            ),
          ),
        ]),
    ]);
  }
}

import { isTouchDevice } from 'lib/device';
import { perfName } from 'lib/game/perf';
import perfIcons from 'lib/game/perfIcons';
import { licon } from 'lib/licon';
import { bind, onInsert, dataIcon, tr, span, td, button, th, thead, tbody, icon, table } from 'lib/view';
import { profileUrl } from 'lib/view/userLink';

import type LobbyController from '@/ctrl';
import { sort as sortHooks } from '@/hooks';
import type { Hook } from '@/interfaces';
import { glinskiName, variantOf } from '@/variant';

function renderHook(ctrl: LobbyController, hook: Hook) {
  return tr(
    `.hook.${hook.action}`,
    {
      key: hook.id,
      class: { disabled: !!hook.disabled },
      role: 'button',
      title: hook.disabled
        ? ''
        : hook.action === 'join'
          ? i18n.site.joinTheGame + ' | ' + (hook.variant === 'glinski' ? glinskiName : perfName(hook.perf))
          : i18n.site.cancel,
      'data-id': hook.id,
      tabindex: hook.disabled ? -1 : 0,
    },
    [
      td(
        ctrl.me && hook.u
          ? span('.ulink.ulpt.mobile-powertip', { 'data-href': profileUrl(hook.u) }, hook.u)
          : i18n.site.anonymous,
      ),
      !ctrl.me ? null : td(!ctrl.opts.showRatings ? '' : (hook.rating ?? '') + (hook.prov ? '?' : '')),
      td(hook.clock),
      td(
        span(
          { ...dataIcon(hook.variant === 'glinski' ? licon.Swords : perfIcons[hook.perf]) },
          hook.variant === 'glinski'
            ? `${glinskiName} · ${i18n.site[hook.ra ? 'rated' : 'casual']}`
            : i18n.site[hook.ra ? 'rated' : 'casual'],
        ),
      ),
    ],
  );
}

const isStandard = (value: boolean) => (hook: Hook) => (variantOf(hook) === 'standard') === value;

const isMine = (hook: Hook) => hook.action === 'cancel';

export const toggle = (ctrl: LobbyController) =>
  button('.toggle', {
    key: 'set-mode-chart',
    title: i18n.site.graph,
    ...dataIcon(licon.LineGraph),
    hook: bind('click', _ => ctrl.setMode('chart'), ctrl.redraw),
  });

export const render = (ctrl: LobbyController, allHooks: Hook[]) => {
  const mine = allHooks.filter(isMine);
  const max = 14 - mine.length;
  const hooks = allHooks.filter(hook => !isMine(hook)).slice(0, max);
  const render = (hook: Hook) => renderHook(ctrl, hook);
  const standards = hooks.filter(isStandard(true));
  sortHooks(ctrl.sort, standards);

  const variants = hooks.filter(isStandard(false)).slice(0, Math.max(0, max - standards.length - 1));
  sortHooks(ctrl.sort, variants);

  const renderedHooks = [
    ...mine.map(render),
    ...standards.map(render),
    variants.length
      ? tr('.variants', { key: 'variants' }, td({ attrs: { colspan: 5 } }, '— ' + i18n.site.variant + ' —'))
      : null,
    ...variants.map(render),
  ];

  return table('.hooks__list', [
    thead(
      tr([
        th(),
        ctrl.me
          ? th(
              {
                class: { sortable: true, sort: ctrl.sort === 'rating' },
                hook: bind('click', _ => ctrl.setSort('rating'), ctrl.redraw),
              },
              [icon(licon.DownTriangle)('.is'), i18n.site.rating],
            )
          : null,
        th(
          ctrl.me
            ? {
                key: 'time-header-with-rating',
                class: { sortable: true, sort: ctrl.sort === 'time' },
                hook: bind('click', _ => ctrl.setSort('time'), ctrl.redraw),
              }
            : {
                key: 'time-header-without-rating',
              },
          [icon(licon.DownTriangle)('.is'), i18n.site.time],
        ),
        th(i18n.site.mode),
      ]),
    ),
    tbody(
      {
        class: { stepping: ctrl.hooks.stepping },
        hook: onInsert((el: HTMLElement) => {
          const activate = (e: Event) => {
            if (!(e.target instanceof HTMLElement)) return;
            const row = e.target.closest<HTMLElement>('tr[data-id]');
            if (row && !(isTouchDevice() && e.target.closest('.mobile-powertip')))
              void ctrl.clickHook(row.dataset.id!);
          };
          el.addEventListener('click', activate);
          el.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            activate(e);
          });
        }),
      },
      renderedHooks,
    ),
  ]);
};

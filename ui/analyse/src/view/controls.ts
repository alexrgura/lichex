import { repeater, blurIfPrimaryClick } from 'lib';
import { renderEval, view as cevalView } from 'lib/ceval';
import { displayColumns, isTouchDevice } from 'lib/device';
import { licon, type LiconValue } from 'lib/licon';
import { addPointerListeners } from 'lib/pointer';
import { type VNode, type LooseVNode, type LooseVNodes, onInsert, hl } from 'lib/view';

import type AnalyseCtrl from '../ctrl';

export type ReplayJump = 'first' | 'prev' | 'next' | 'last';

type Action = ReplayJump | 'opening-explorer' | 'menu' | 'analysis' | 'engine-mode' | 'flip';

interface ReplayControls {
  canJump: Record<ReplayJump, boolean>;
  jump: (direction: ReplayJump) => void;
  onAction: (action: Action, target: HTMLElement) => void;
  redraw: () => void;
}

type EngineMode = 'ceval' | 'practice' | 'retro';

export function renderReplayControls(
  { canJump, jump, onAction, redraw }: ReplayControls,
  tools: LooseVNodes,
): VNode {
  const actionOf = (event: Event) =>
    event.target instanceof HTMLElement
      ? (event.target.closest<HTMLElement>('[data-act]')?.dataset.act as Action | undefined)
      : undefined;
  const clickControl = (event: MouseEvent) => {
    const action = actionOf(event);
    if (!action) return;
    if (action === 'first' || action === 'prev' || action === 'next' || action === 'last') jump(action);
    else onAction(action, event.target as HTMLElement);
    blurIfPrimaryClick(event);
    redraw();
  };

  return hl(
    'div.analyse__controls.analyse-controls',
    {
      hook: onInsert(el => {
        addPointerListeners(el, {
          click: clickControl,
          hold: e => {
            const action = actionOf(e);
            if (action === 'prev' || action === 'next') {
              repeater(() => {
                jump(action);
                redraw();
              });
            } else clickControl(e);
          },
        });
        el.addEventListener('click', event => {
          if (event.detail === 0) clickControl(event);
        });
      }),
    },
    [
      hl('div.jumps', [
        jumpButton(licon.JumpFirst, 'first', canJump.first, 'First position'),
        jumpButton(licon.LessThan, 'prev', canJump.prev, 'Previous move'),
        jumpButton(licon.GreaterThan, 'next', canJump.next, 'Next move'),
        jumpButton(licon.JumpLast, 'last', canJump.last, 'Last move'),
      ]),
      tools,
    ],
  );
}

export function renderControls(ctrl: AnalyseCtrl) {
  return renderReplayControls(
    {
      canJump: {
        first: ctrl.path !== '',
        prev: ctrl.path !== '',
        next: !!ctrl.node.children[0],
        last: ctrl.node !== ctrl.mainline[ctrl.mainline.length - 1],
      },
      jump: action => ctrl.navigate[action](),
      onAction: (action, target) => clickAnalysisControl(ctrl, action, target),
      redraw: () => ctrl.redraw(),
    },
    [
      ctrl.study?.practice
        ? hl('button.fbt', {
            attrs: { title: i18n.site.analysis, 'data-act': 'analysis', 'data-icon': licon.Microscope },
          })
        : [
            displayColumns() === 1 && ctrl.isCevalAllowed() && renderMobileCevalTab(ctrl),
            hl('button.fbt', {
              attrs: {
                title: i18n.site.openingExplorerAndTablebase,
                'data-act': 'opening-explorer',
                'data-icon': licon.Book,
              },
              class: {
                hidden: !ctrl.explorer.allowed() || (!!ctrl.retro && !isMobileUi()),
                active: ctrl.activeControlBarTool() === 'opening-explorer',
              },
            }),
            displayColumns() > 1 && !ctrl.retro && !ctrl.ongoing && renderPracticeTab(ctrl),
          ],
      ctrl.study?.practice
        ? hl('div.noop')
        : hl('button.fbt', {
            class: { active: ctrl.activeControlBarTool() === 'action-menu' },
            attrs: { title: i18n.site.menu, 'data-act': 'menu', 'data-icon': licon.Hamburger },
          }),
    ],
  );
}

const renderPracticeTab = (ctrl: AnalyseCtrl): LooseVNode =>
  hl('button.fbt', {
    attrs: {
      title: i18n.site.practiceWithComputer,
      'data-act': 'engine-mode',
      'data-mode': 'practice',
      'data-icon': licon.Bullseye,
    },
    class: {
      active: !!ctrl.practice && !ctrl.activeControlBarTool(),
      latent: !!ctrl.practice && !!ctrl.activeControlBarTool(),
    },
  });

function renderMobileCevalTab(ctrl: AnalyseCtrl): LooseVNode {
  const engineMode = ctrl.activeControlMode() || 'ceval';
  const ev = ctrl.allowedEval() || undefined;
  const evalstr = ev?.cp !== undefined ? renderEval(ev.cp) : ev?.mate ? '#' + ev.mate : '';
  const active = ctrl.activeControlMode() && !ctrl.activeControlBarTool();
  const latent = ctrl.activeControlMode() && !!ctrl.activeControlBarTool();

  return hl(
    'button.fbt',
    {
      key: 'engine-mode',
      attrs: { 'data-act': 'engine-mode', 'data-mode': engineMode },
      class: { active, latent, computing: ctrl.ceval.isComputing },
    },
    [
      engineMode === 'ceval' && [
        hl('div.bar'),
        cevalView.renderCevalSwitch(ctrl),
        evalstr && ctrl.showEvaluation() && !ctrl.isGamebook() && hl('eval', evalstr),
      ],
      engineMode === 'practice' && evalstr && hl('eval', evalstr),
      engineMode === 'retro' && ctrl.retro?.completion().join('/'),
    ],
  );
}

function clickAnalysisControl(ctrl: AnalyseCtrl, action: Action, target: HTMLElement) {
  if (action === 'opening-explorer') ctrl.toggleExplorer();
  else if (action === 'menu') ctrl.toggleActionMenu();
  else if (action === 'analysis') window.open(ctrl.study?.practice?.analysisUrl(), '_blank');
  else if (action === 'engine-mode' && !target.closest('.cmn-toggle')) {
    const mode = target.dataset.mode as EngineMode;
    if (ctrl.activeControlBarTool()) {
      ctrl.explorer.enabled(false);
      ctrl.actionMenu(false);
      if (ctrl.showCeval() || mode !== 'ceval') return ctrl.redraw();
    }
    if (mode === 'practice') ctrl.togglePractice();
    else if (mode === 'retro') ctrl.toggleRetro();
    else ctrl.showCeval(!ctrl.showCeval());
  }
}

const jumpButton = (icon: LiconValue, effect: ReplayJump, enabled: boolean, label: string): VNode =>
  hl('button.fbt.move', {
    attrs: { disabled: !enabled, 'data-act': effect, 'data-icon': icon, 'aria-label': label },
  });

const isMobileUi = (): boolean => displayColumns() === 1 && isTouchDevice();

import { h, type VNode } from 'snabbdom';

import { licon } from 'lib/licon';
import { icon } from 'lib/view';
import { profileUrl } from 'lib/view/userLink';

import type { LearnCtrl } from './ctrl';
import { mapSideView } from './mapSideView';
import { runView } from './run/runView';
import * as scoring from './score';
import { type Stage } from './stage/list';
import { assetUrl } from './util';

export const view = (ctrl: LearnCtrl): VNode => (ctrl.inStage() ? runView(ctrl) : mapView(ctrl));

type Status = 'future' | 'done' | 'ongoing';

const mapView = (ctrl: LearnCtrl) =>
  h('div.learn.learn--map', [
    h('div.learn__side', mapSideView(ctrl)),
    h('div.learn__main.learn-stages', [
      ...ctrl.sideCtrl.categories().map(categ =>
        h('div.categ', [
          h('h2', ctrl.sideCtrl.categoryName(categ.name, categ.stages)),
          h(
            'div.categ_stages',
            categ.stages.map(stage => {
              const scores = ctrl.sideCtrl.stageScores(stage);
              const hexLesson = ctrl.sideCtrl.glinskiLesson(stage);
              const [done, total] = ctrl.sideCtrl.stageProgress(stage);
              const complete = done === total;
              const prevComplete = ctrl.isStageIdComplete(stage.id - 1);
              const status: Status = complete ? 'done' : prevComplete || scores.length ? 'ongoing' : 'future';
              const title = ctrl.sideCtrl.stageTitle(stage);
              return h(`a.stage.${status}`, { attrs: { href: ctrl.sideCtrl.stageLink(stage) } }, [
                status !== 'future' ? ribbon(ctrl, stage, status, scores) : undefined,
                h('img', { attrs: { src: stage.image } }),
                h('div.text', [h('h3', title), h('p.subtitle', hexLesson?.rule ?? stage.subtitle)]),
                status === 'ongoing' ? h('div.attention-effect') : undefined,
              ]);
            }),
          ),
        ]),
      ),
      whatNext(ctrl),
    ]),
  ]);

const makeStars = (rank: scoring.Rank): VNode[] => Array(4 - rank).fill(icon(licon.Star)());

const ongoingStr = (ctrl: LearnCtrl, s: Stage): string => {
  const progress = ctrl.stageProgress(s);
  return progress[0] ? progress.join(' / ') : i18n.learn.play;
};

const ribbon = (ctrl: LearnCtrl, s: Stage, status: Exclude<Status, 'future'>, scores: number[]) =>
  h(
    'span.ribbon-wrapper',
    h(
      `span.ribbon.${status}`,
      status === 'ongoing'
        ? ongoingStr(ctrl, s)
        : makeStars(ctrl.sideCtrl.glinskiLesson(s) ? 1 : scoring.getStageRank(s, scores)),
    ),
  );

function whatNext(ctrl: LearnCtrl) {
  const makeStage = (href: string, img: string, title: string, subtitle: string, done?: boolean) => {
    return h(`a.stage.done`, { attrs: { href } }, [
      done ? h('span.ribbon-wrapper', h('span.ribbon.done', makeStars(1))) : null,
      h('img', { attrs: { src: assetUrl + 'images/learn/' + img + '.svg' } }),
      h('div.text', [h('h3', title), h('p.subtitle', subtitle)]),
    ]);
  };
  const userId = ctrl.data._id;
  return h('div.categ.what_next', [
    h('h2', i18n.learn.whatNext),
    h('p', i18n.learn.youKnowHowToPlayChess),
    h('div.categ_stages', [
      userId
        ? makeStage(
            profileUrl(userId),
            'beams-aura',
            i18n.learn.register,
            i18n.learn.getAFreeLichessAccount,
            true,
          )
        : makeStage('/signup', 'beams-aura', i18n.learn.register, i18n.learn.getAFreeLichessAccount),
      makeStage('/practice', 'robot-golem', i18n.learn.practice, i18n.learn.learnCommonChessPositions),
      makeStage('/training', 'bullseye', i18n.learn.puzzles, i18n.learn.exerciseYourTacticalSkills),
      makeStage(
        '/video?tags=beginner',
        'tied-scroll',
        i18n.learn.videos,
        i18n.learn.watchInstructiveChessVideos,
      ),
      makeStage('/#hook', 'sword-clash', i18n.learn.playPeople, i18n.learn.opponentsFromAroundTheWorld),
      makeStage('/#ai', 'vintage-robot', i18n.learn.playMachine, i18n.learn.testYourSkillsWithTheComputer),
    ]),
  ]);
}

import { type Prop, propWithEffect } from 'lib';

import type { LearnCtrl } from './ctrl';
import { glinskiHref, hashHref } from './hashRouting';
import type { LearnProgress, LearnOpts } from './learn';
import * as scoring from './score';
import { stageIdToCategId, type Stage, list as stageList } from './stage/list';

export class SideCtrl {
  opts: LearnOpts;
  data: LearnProgress;

  categId: Prop<number>;

  constructor(ctrl: LearnCtrl, opts: LearnOpts) {
    this.opts = opts;
    this.data = ctrl.data;

    this.categId = propWithEffect(this.getCategIdFromStageId() ?? 0, ctrl.redraw);
  }

  reset = () => this.opts.storage.reset();

  activeStageId = () => this.opts.stageId || 1;
  getCategIdFromStageId = () => stageIdToCategId(this.activeStageId());
  updateCategId = () => this.categId(this.getCategIdFromStageId() || this.categId());

  categoryName = (name: string, stages: Stage[]): string =>
    stages.every(stage => this.glinskiLesson(stage)) ? `${name} · ${i18n.variant.glinski}` : name;

  stageTitle = (stage: Stage): string => this.glinskiLesson(stage)?.title ?? stage.title;

  glinskiLesson = (stage: Stage) => this.opts.glinskiLessons?.[stage.key];

  stageScores = (stage: Stage): number[] =>
    this.data.stages[this.glinskiLesson(stage)?.key ?? stage.key]?.scores ?? [];

  stageProgress = (stage: Stage): [number, number] => {
    const total = this.glinskiLesson(stage)?.count ?? stage.levels.length;
    return [this.stageScores(stage).slice(0, total).filter(scoring.gtz).length, total];
  };

  stageLink = (stage: Stage): string => {
    const lesson = this.glinskiLesson(stage);
    if (!lesson) return hashHref(stage.id);
    const scores = this.stageScores(stage);
    const firstIncomplete = Array.from({ length: lesson.count }, (_, i) => i).find(i => !scores[i]);
    return glinskiHref(stage.key, firstIncomplete === undefined ? 1 : firstIncomplete + 1);
  };

  progress = () => {
    const total = stageList.reduce((sum, stage) => {
      const [done, levels] = this.stageProgress(stage);
      if (!done) return sum;
      if (this.glinskiLesson(stage)) return sum + (10 * done) / levels;
      const rank = scoring.getStageRank(stage, this.stageScores(stage));
      return sum + (rank === 1 ? 10 : rank === 2 ? 8 : 5);
    }, 0);
    return Math.round((total / (stageList.length * 10)) * 100);
  };
}

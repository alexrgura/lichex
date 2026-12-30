import { extractHashParameters, redirectGlinski } from './hashRouting';
import type { LearnProgress, LearnOpts } from './learn';
import { RunCtrl } from './run/runCtrl';
import { SideCtrl } from './sideCtrl';
import { type Stage, byId as stageById, stageKey } from './stage/list';
import { clearTimeouts } from './timeouts';

export class LearnCtrl {
  data: LearnProgress = this.opts.storage.data;

  sideCtrl: SideCtrl;
  runCtrl: RunCtrl;

  constructor(
    readonly opts: LearnOpts,
    readonly redraw: () => void,
  ) {
    clearTimeouts();

    this.setStageLevelFromHash();

    this.sideCtrl = new SideCtrl(this, opts);
    this.runCtrl = new RunCtrl(opts, redraw);

    window.addEventListener('hashchange', () => {
      if (redirectGlinski(this.opts.glinskiLessons, stageKey)) return;
      this.setStageLevelFromHash();
      this.sideCtrl.updateCategId();
      if (this.opts.stageId !== null) this.runCtrl.initializeLevel();
      this.redraw();
    });
  }

  setStageLevelFromHash = () => {
    const { stageId, levelId } = extractHashParameters();
    this.opts.stageId = stageId;
    this.opts.levelId =
      // use the level id from the hash path if it exists
      levelId ||
      // otherwise find a level id based on the last completed level
      (() => {
        if (!stageId) return null;
        const stage = stageById[stageId];
        if (!stage) return null;
        const result = this.data.stages[stage.key];
        let it = 0;
        if (result) while (result.scores[it]) it++;
        if (it >= stage.levels.length) it = 0;
        const newLevelId = it + 1;
        this.opts.levelId = newLevelId;
        return newLevelId;
      })() ||
      // finally, fallback to a level id of 1
      1;
  };

  inStage = () => this.opts.stageId !== null;

  isStageIdComplete = (stageId: number) => {
    const stage = stageById[stageId];
    if (!stage) return true;
    const [done, total] = this.stageProgress(stage);
    return done >= total;
  };

  stageProgress = (stage: Stage) => this.sideCtrl.stageProgress(stage);
}

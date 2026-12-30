import { storage } from 'lib/storage';
import * as xhr from 'lib/xhr';

import type { LearnProgress } from './learn';
import type { Stage } from './stage/list';

export interface Storage {
  data: LearnProgress;
  saveScore(stage: Pick<Stage, 'key'>, level: { id: number }, score: number): Promise<void>;
  reset(): void;
}

const xhrSaveScore = (stageKey: string, levelId: number, score: number) =>
  xhr.text('/learn/score', {
    method: 'POST',
    body: xhr.form({
      stage: stageKey,
      level: levelId,
      score,
    }),
  });

const xhrReset = () => xhr.jsonAnyResponse('/learn/reset', { method: 'POST' });

export default function (d?: LearnProgress): Storage {
  const key = 'learn.progress';
  const defaultValue: LearnProgress = {
    stages: {},
  };
  const data: LearnProgress = d || JSON.parse(storage.get(key)!) || defaultValue;

  return {
    data,
    saveScore: async (stage: Pick<Stage, 'key'>, level: { id: number }, score: number) => {
      if (!data.stages[stage.key])
        data.stages[stage.key] = {
          scores: [],
        };
      if (data.stages[stage.key].scores[level.id - 1] > score) return;
      data.stages[stage.key].scores[level.id - 1] = score;
      if (data._id) await xhrSaveScore(stage.key, level.id, score);
      else storage.set(key, JSON.stringify(data));
    },
    reset: () => {
      data.stages = {};
      if (data._id) xhrReset().then(() => location.reload());
      else {
        storage.remove(key);
        location.reload();
      }
    },
  };
}

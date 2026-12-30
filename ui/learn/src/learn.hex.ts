import { mountHexBoard, type CellKey, type Move, type Role } from 'lib/hexBoard/board';
import { boardCoordinates, boardPosition, hexPieceUrl, type RoundPosition } from 'lib/hexBoard/game';

import type { LearnProgress } from './learn';
import storage from './storage';

interface Step {
  position: RoundPosition;
  destinations: Record<CellKey, CellKey[]>;
  from: CellKey;
  to: CellKey;
  target: string;
  goal: string;
}

interface LessonOptions {
  key: string;
  level: number;
  progress?: LearnProgress;
  exercise: {
    steps: Step[];
    finish: RoundPosition;
    promotions: Partial<Record<Role, RoundPosition>>;
  };
}

export function initModule({ exercise, key, level, progress }: LessonOptions): void {
  const host = document.querySelector<HTMLElement>('#hex-learn-board')!;
  const goal = document.querySelector<HTMLElement>('#hex-learn-goal')!;
  const status = document.querySelector<HTMLElement>('#hex-learn-status')!;
  const next = document.querySelector<HTMLElement>('#hex-learn-next')!;
  const promotion = document.querySelector<HTMLElement>('#hex-learn-promotion')!;
  const results = storage(progress);
  let stepIndex = 0;

  const display = () => {
    const step = exercise.steps[stepIndex];
    return { ...boardPosition(step.position, step.destinations), target: step.to };
  };

  const board = mountHexBoard(host, display(), {
    orientation: 'white',
    coordinates: boardCoordinates(),
    pieceUrl: hexPieceUrl,
    onMove,
  });

  function onMove(move: Move): void {
    const step = exercise.steps[stepIndex];
    if (move.from !== step.from || move.to !== step.to) {
      status.textContent = i18n.learn.glinskiTryTarget(step.target);
      return;
    }
    if (stepIndex + 1 < exercise.steps.length) {
      stepIndex++;
      showStep();
    } else if (Object.keys(exercise.promotions).length) {
      const preview = { ...exercise.finish, pieces: { ...exercise.finish.pieces, [step.to]: step.position.pieces[step.from] } };
      board.setPosition(boardPosition(preview));
      promotion.hidden = false;
      promotion.querySelector<HTMLButtonElement>('button')?.focus();
    } else void complete(exercise.finish);
  }

  function showStep(): void {
    board.setPosition(display());
    goal.textContent = exercise.steps[stepIndex].goal;
    status.textContent = '';
    promotion.hidden = true;
    next.hidden = true;
  }

  const retry = document.querySelector<HTMLButtonElement>('#hex-learn-retry')!;

  async function complete(position: RoundPosition): Promise<void> {
    board.setPosition(boardPosition(position));
    promotion.hidden = true;
    status.textContent = i18n.learn.greatJob;
    retry.disabled = true;
    try {
      await results.saveScore({ key }, { id: level }, 500);
      next.hidden = false;
      next.focus();
    } catch {
      status.textContent = i18n.site.reconnecting + ' · ' + i18n.learn.retry;
      retry.focus();
    } finally {
      retry.disabled = false;
    }
  }

  promotion.querySelectorAll<HTMLButtonElement>('[data-promotion]').forEach(button => {
    button.addEventListener('click', () => {
      const position = exercise.promotions[button.dataset.promotion as Role];
      if (position) void complete(position);
    });
  });
  retry.addEventListener('click', () => {
    stepIndex = 0;
    showStep();
  });
}

import { mountHexBoard, type CellKey, type CoordinateGuide, type Move, type Role } from 'lib/hexBoard/board';
import { boardCoordinates, boardPosition, hexPieceUrl, type RoundPosition } from 'lib/hexBoard/game';
import { mountHexPromotion, promotionPreview } from 'lib/hexBoard/promotion';

import type { LearnProgress } from './learn';
import storage from './storage';

interface LessonPosition extends RoundPosition {
  check?: CellKey;
}

interface Answer {
  move: Move & { promotion?: Role };
  position: LessonPosition;
  followUp?: Step;
}

interface Step {
  position: LessonPosition;
  destinations: Record<CellKey, CellKey[]>;
  answers: Answer[];
  target?: CellKey;
  goal: string;
  retry: string;
  reply: boolean;
  find?: CellKey[];
}

interface LessonOptions {
  key: string;
  level: number;
  progress?: LearnProgress;
  coordinateGuides?: CoordinateGuide[];
  exercise: { steps: Step[] };
}

export function initModule({ exercise, key, level, progress, coordinateGuides }: LessonOptions): void {
  const host = document.querySelector<HTMLElement>('#hex-learn-board')!;
  const goal = document.querySelector<HTMLElement>('#hex-learn-goal')!;
  const status = document.querySelector<HTMLElement>('#hex-learn-status')!;
  const next = document.querySelector<HTMLElement>('#hex-learn-next')!;
  const retry = document.querySelector<HTMLButtonElement>('#hex-learn-retry')!;
  const intro = document.querySelector<HTMLDialogElement>('#hex-learn-intro')!;
  const showIntro = document.querySelector<HTMLButtonElement>('#hex-learn-show-intro')!;
  const results = storage(progress);
  let steps = exercise.steps;
  let completed = false;
  let stepIndex = 0;
  let replyTimer: number | undefined;

  const positionView = (position: LessonPosition) => ({
    ...boardPosition(position),
    check: position.check,
  });

  const display = () => {
    const step = steps[stepIndex];
    return {
      ...boardPosition(step.position, step.destinations),
      check: step.position.check,
      target: step.target,
    };
  };

  if (coordinateGuides) {
    mountHexBoard(
      document.querySelector<HTMLElement>('#hex-coordinate-diagram')!,
      { pieces: new Map(), destinations: new Map() },
      {
        orientation: 'white',
        coordinates: 'diagram',
        guides: coordinateGuides,
        pieceUrl: hexPieceUrl,
        onMove: () => {},
      },
    );
  }

  const board = mountHexBoard(host, display(), {
    orientation: 'white',
    coordinates: coordinateGuides ? 'outside' : boardCoordinates(),
    pieceUrl: hexPieceUrl,
    trackModifiers: true,
    onMove,
    onSelect:
      steps[0].find &&
      (square => {
        const step = steps[stepIndex];
        if (!step.find || completed) return;
        if (step.find.includes(square)) void complete(step.position, square);
        else status.textContent = step.retry;
      }),
  });
  const promotion = mountHexPromotion(host);
  showIntro.addEventListener('click', () => intro.showModal());
  if (level === 1 && !results.data.stages[key]?.scores.some(score => score > 0)) intro.showModal();

  function onMove(move: Move): void {
    const step = steps[stepIndex];
    const answers = step.answers.filter(
      answer => answer.move.from === move.from && answer.move.to === move.to,
    );
    const answer = answers[0];
    if (!answer) {
      status.textContent = step.retry;
      return;
    }
    if (answer.move.promotion) {
      const position = display();
      const color = step.position.pieces[move.from].color;
      board.setPosition(promotionPreview(position, move));
      promotion.show(
        move,
        color,
        role => {
          const choice = answers.find(a => a.move.promotion === role);
          if (choice) advance(choice);
          else {
            board.setPosition(position);
            status.textContent = step.retry;
          }
        },
        () => board.setPosition(position),
      );
    } else advance(answer);
  }

  function advance(answer: Answer): void {
    const step = steps[stepIndex];
    if (answer.followUp) {
      steps = [answer.followUp];
      stepIndex = 0;
    } else if (stepIndex + 1 < steps.length) stepIndex++;
    else {
      void complete(answer.position);
      return;
    }
    if (step.reply || answer.followUp) {
      board.setPosition(positionView(answer.position));
      status.textContent = '';
      replyTimer = window.setTimeout(showStep, 450);
    } else showStep();
  }

  function showStep(): void {
    board.setPosition(display());
    goal.textContent = steps[stepIndex].goal;
    status.textContent = '';
    promotion.dismiss();
    next.hidden = true;
  }

  async function complete(position: LessonPosition, target?: CellKey): Promise<void> {
    completed = true;
    board.setPosition({ ...positionView(position), target });
    promotion.dismiss();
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

  retry.addEventListener('click', () => {
    window.clearTimeout(replyTimer);
    steps = exercise.steps;
    stepIndex = 0;
    completed = false;
    showStep();
  });
}

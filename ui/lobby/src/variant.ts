import { storage } from 'lib/storage';
import { confirm } from 'lib/view';

import type { Hook } from './interfaces';

export const glinskiName = 'Gliński’s Hexagonal Chess';

type ActualVariant = Exclude<VariantKey, 'standard' | 'fromPosition'>;

const variantConfirm = (variant: ActualVariant | 'glinski'): string =>
  variant === 'glinski'
    ? `${glinskiName}\n\nPlay on a 91-cell hexagonal board.`
    : `${i18n.variant[variant]}\n\n${i18n.variant[`${variant}Title`]}`;

const storageKey = (key: ActualVariant | 'glinski') => `lobby.variant.${key}`;

export const variantOf = (hook: Hook) =>
  hook.variant ?? (isActualVariant(hook.perf) ? hook.perf : 'standard');

const isActualVariant = (perf: Perf): perf is ActualVariant =>
  perf === 'chess960' ||
  perf === 'antichess' ||
  perf === 'kingOfTheHill' ||
  perf === 'threeCheck' ||
  perf === 'atomic' ||
  perf === 'horde' ||
  perf === 'racingKings' ||
  perf === 'crazyhouse';

export default async function (variant: Perf | 'glinski') {
  if (variant !== 'glinski' && !isActualVariant(variant)) return true;
  if (storage.get(storageKey(variant))) return true;
  const confirmed = await confirm(variantConfirm(variant));
  if (confirmed) storage.set(storageKey(variant), '1');
  return confirmed;
}

import { h } from 'snabbdom';

import { perfName } from 'lib/game/perf';
import perfIcons from 'lib/game/perfIcons';
import { licon } from 'lib/licon';
import { dataIcon, icon, type MaybeVNode } from 'lib/view';

import type LobbyController from '@/ctrl';
import { glinskiName } from '@/variant';

export const ratingView = ({ opts, data, setupCtrl }: LobbyController): MaybeVNode => {
  if (site.blindMode || !data.ratingMap) return null;

  const perf = setupCtrl.selectedPerf();

  if (!perf) return undefined;
  const hex = setupCtrl.variant() === 'glinski';
  const name = hex ? glinskiName : perfName(perf);
  const glyph = hex ? licon.Swords : perfIcons[perf];

  return h(
    'div.ratings',
    !opts.showRatings
      ? [icon(glyph)(), name]
      : [
          ...i18n.site.yourRatingIsX.asArray(
            h(
              'strong',
              { attrs: dataIcon(glyph) },
              setupCtrl.myRating() + (setupCtrl.isProvisional() ? '?' : ''),
            ),
          ),
          name,
        ],
  );
};

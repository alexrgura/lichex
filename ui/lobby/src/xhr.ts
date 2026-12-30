import debounce from 'debounce-promise';

import { json as xhrJson, form, url } from 'lib/xhr';

import type { Hook, NowPlaying, Pool, PoolMember, Seek } from './interfaces';

export const seeks: () => Promise<Seek[]> = debounce(() => xhrJson('/lobby/seeks'), 3000, { leading: true });

type NowPlayingRes = {
  nowPlaying: NowPlaying[];
  nbMyTurn: number;
};

export const nowPlaying = () => xhrJson<NowPlayingRes>('/account/now-playing');

export const quickPairingOffer = (
  pool: Pool,
  glinski: boolean,
  options?: Pick<PoolMember, 'range' | 'blocking'>,
) =>
  xhrJson<{ hook: Pick<Hook, 'id'> }>(
    url('/setup/hook/' + site.sri, {
      variant: glinski ? 'glinski' : undefined,
      quickPairing: glinski ? true : undefined,
      blocking: glinski ? options?.blocking : undefined,
    }),
    {
      method: 'POST',
      body: form({
        variant: 1,
        timeMode: 1,
        time: pool.lim,
        increment: pool.inc,
        days: 1,
        color: 'random',
        mode: glinski ? 1 : undefined,
        ratingRange: glinski ? options?.range : undefined,
      }),
    },
  );

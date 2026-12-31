import debounce from 'debounce-promise';

import { json as xhrJson, form, url } from 'lib/xhr';

import {
  glinskiPoolPrefix,
  type Hook,
  type NowPlaying,
  type Pool,
  type PoolMember,
  type Seek,
} from './interfaces';

export const seeks: () => Promise<Seek[]> = debounce(
  () => xhrJson('/lobby/seeks', { cache: 'no-store' }),
  3000,
  { leading: true },
);

type NowPlayingRes = {
  nowPlaying: NowPlaying[];
  nbMyTurn: number;
};

export const glinskiCorrespondence = () =>
  xhrJson<{ url: string; opponent: string | null }[]>('/hex/correspondence');

export const nowPlaying = () => xhrJson<NowPlayingRes>('/account/now-playing');

export const quickPairingOffer = (
  pool: Pool,
  signedIn: boolean,
  options?: Pick<PoolMember, 'range' | 'blocking'>,
) => {
  const glinski = pool.id.startsWith(glinskiPoolPrefix);
  const rated = glinski && signedIn;
  return xhrJson<{ hook: Pick<Hook, 'id'> }>(
    url('/setup/hook/' + site.sri, {
      variant: glinski ? 'glinski' : undefined,
      quickPairing: rated ? true : undefined,
      blocking: rated ? options?.blocking : undefined,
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
        mode: glinski ? (rated ? 1 : 0) : undefined,
        ratingRange: rated ? options?.range : undefined,
      }),
    },
  );
};

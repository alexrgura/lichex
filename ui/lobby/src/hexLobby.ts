import { hexSeatKey } from 'lib/hexBoard/challenge';
import { tempStorage } from 'lib/storage';
import { alert } from 'lib/view';
import { ensureOk, json, jsonAnyResponse, xhrHeader } from 'lib/xhr';

import type LobbyController from './ctrl';
import type { Hook } from './interfaces';
import variantConfirm from './variant';

interface Match {
  id: string;
  seat: string;
}

const ownChallenge = tempStorage.make('hex-lobby-challenge');

function post(body: object, seat?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      ...xhrHeader,
      'Content-Type': 'application/json',
      ...(seat ? { 'X-Hex-Seat': seat } : {}),
    },
    body: JSON.stringify(body),
  };
}

export default class HexLobby {
  hooks: Hook[] = [];
  private owned = ownChallenge.get();
  private refreshing = false;
  private acting = false;

  constructor(private readonly ctrl: LobbyController) {
    setInterval(() => void this.refresh(), 3000);
  }

  refresh = async (): Promise<void> => {
    if (this.refreshing || this.ctrl.redirecting || (this.ctrl.tab !== 'real_time' && !this.owned)) return;
    this.refreshing = true;
    try {
      await Promise.allSettled([
        this.owned && this.keepalive(this.owned),
        this.ctrl.tab === 'real_time' && this.load(),
      ]);
    } finally {
      this.refreshing = false;
      this.ctrl.redraw();
    }
  };

  private async load(): Promise<void> {
    const seat = this.owned && tempStorage.get(hexSeatKey(this.owned));
    const hooks = await json<Hook[]>(
      '/hex/lobby',
      seat ? { headers: { ...xhrHeader, 'X-Hex-Seat': seat } } : undefined,
    );
    this.hooks = hooks.map(hook => ({
      ...hook,
      action: hook.id === this.owned ? 'cancel' : 'join',
    }));
  }

  private async keepalive(id: string): Promise<void> {
    const seat = tempStorage.get(hexSeatKey(id));
    if (!seat) {
      this.clear(id);
      return;
    }
    const response = await jsonAnyResponse(`/hex/lobby/${id}/keepalive`, post({}, seat));
    if (id !== this.owned) return;
    if (response.status === 404) this.clear(id);
    else if (response.ok && (await response.json()).joined && id === this.owned && !this.ctrl.redirecting)
      this.open({ id, seat });
  }

  async create(minutes: number, increment: number): Promise<void> {
    if (this.acting || this.ctrl.redirecting) return;
    this.acting = true;
    try {
      if (this.owned) await this.cancel(this.owned);
      if (this.owned || this.ctrl.redirecting) return;
      const challenge = await json<Match>('/hex/lobby', post({ minutes, increment }));
      this.owned = challenge.id;
      ownChallenge.set(challenge.id);
      tempStorage.set(hexSeatKey(challenge.id), challenge.seat);
      this.ctrl.setTab('real_time');
      await this.refresh();
    } finally {
      this.acting = false;
    }
  }

  click = async (hook: Hook): Promise<void> => {
    if (this.acting || this.ctrl.redirecting) return;
    this.acting = true;
    try {
      if (hook.id === this.owned) await this.cancel(hook.id);
      else if (await variantConfirm('glinski')) {
        if (this.owned) await this.cancel(this.owned);
        if (this.owned || this.ctrl.redirecting) return;
        this.open(await json<Match>(`/hex/lobby/${hook.id}/join`, post({})));
      }
    } catch {
      await this.refresh();
      await alert('This hexagonal challenge is no longer available.');
    } finally {
      this.acting = false;
      this.ctrl.redraw();
    }
  };

  private async cancel(id: string): Promise<void> {
    const seat = tempStorage.get(hexSeatKey(id));
    if (!seat) {
      this.clear(id);
      return;
    }
    const response = await jsonAnyResponse(`/hex/games/${id}/cancel`, post({}, seat));
    if (response.status === 409) {
      await this.keepalive(id);
      return;
    }
    await ensureOk(response);
    this.clear(id);
  }

  private clear(id: string): void {
    if (id !== this.owned) return;
    this.owned = null;
    ownChallenge.remove();
    this.hooks = this.hooks.filter(hook => hook.id !== id);
  }

  private open(match: Match): void {
    this.clear(match.id);
    tempStorage.set(hexSeatKey(match.id), match.seat);
    this.ctrl.setRedirecting();
    location.assign(`/hex/game/${match.id}`);
  }
}

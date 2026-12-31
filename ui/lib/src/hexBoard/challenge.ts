import type { ColorChoice } from '@/setup/color';
import { xhrHeader, json } from '@/xhr';

export const hexSeatKey = (id: string): string => `hex-seat:${id}`;
export const hexInviteKey = (id: string): string => `hex-invite:${id}`;

export async function createHexChallenge(
  minutes: number,
  increment: number,
  color: ColorChoice,
  level?: number,
  fen?: FEN,
): Promise<void> {
  const { id, seat, invite } = await json<{ id: string; seat: string; invite: string | null }>('/hex/games', {
    method: 'POST',
    headers: { ...xhrHeader, 'Content-Type': 'application/json' },
    body: JSON.stringify({ minutes, increment, color, level, fen }),
  });
  sessionStorage.setItem(hexSeatKey(id), seat);
  if (invite) sessionStorage.setItem(hexInviteKey(id), invite);
  location.assign(`/hex/game/${id}`);
}

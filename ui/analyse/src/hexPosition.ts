import type { CellKey } from 'lib/hexBoard/board';
import type { RecordedMove, RoundPosition } from 'lib/hexBoard/game';
import { json, jsonHeader, xhrHeader } from 'lib/xhr';

import type { LecotEvaluation, SearchOptions } from './view/hexEngine';

export interface HexAnalysisPosition {
  position: RoundPosition;
  fen: string;
  ply: number;
  destinations: Record<CellKey, CellKey[]>;
  status: 'playing' | 'checkmate' | 'stalemate';
  check: boolean;
  move?: RecordedMove;
  studyMove?: { id: string; san: string; hexMove: string };
}

export const hexAnalysisHeaders = { ...jsonHeader, ...xhrHeader, 'Content-Type': 'application/json' };

export function loadHexPosition(
  fen?: string,
  line: RecordedMove[] = [],
  move?: RecordedMove,
  signal?: AbortSignal,
): Promise<HexAnalysisPosition> {
  return json('/hex/analysis', {
    method: 'POST',
    headers: hexAnalysisHeaders,
    body: JSON.stringify({
      fen,
      line: line.map(({ from, to, promotion }) => ({ from, to, promotion })),
      move,
    }),
    signal,
  });
}

export async function searchLecot(fen: string, { depth, seconds }: SearchOptions): Promise<LecotEvaluation> {
  const response = await fetch('/hex/analysis/engine', {
    method: 'POST',
    headers: hexAnalysisHeaders,
    body: JSON.stringify({ fen, depth, seconds }),
  });
  if (!response.ok) throw new Error((await response.text()) || 'Engine unavailable.');
  return { ...(await response.json()), engine: 'lecot' };
}

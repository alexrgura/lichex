import {
  contains,
  glinskiCoordinate,
  type CellKey,
  type Color,
  type CoordinateMode,
  type Move,
  type Piece,
  type Position,
  type Role,
} from './board';

export interface RoundPosition {
  pieces: Record<CellKey, Piece>;
  turn: Color;
  lastMove?: Move;
  enPassant?: { to: CellKey; pawn: CellKey };
}

export interface RecordedMove extends Move {
  role?: Role;
  capture?: boolean;
  promotion?: Role;
}

const roleLetters: Record<Role, string> = {
  king: 'K',
  queen: 'Q',
  rook: 'R',
  bishop: 'B',
  knight: 'N',
  pawn: 'P',
};

export function moveNotation(move: RecordedMove): string {
  const piece = move.role && move.role !== 'pawn' ? roleLetters[move.role] : '';
  const promotion = move.promotion ? '=' + roleLetters[move.promotion] : '';
  return `${piece}${glinskiCoordinate(move.from)}${move.capture ? 'x' : '–'}${glinskiCoordinate(move.to)}${promotion}`;
}

export function boardCoordinates(): CoordinateMode {
  const settings = document.body.classList;
  if (settings.contains('coords-no')) return 'hidden';
  if (settings.contains('coords-all')) return 'all';
  if (settings.contains('coords-out')) return 'outside';
  return 'inside';
}

export function hexPieceUrl({ color, role }: Piece): string {
  return `/assets/piece/cburnett/${color[0]}${roleLetters[role]}.svg`;
}

export function boardPosition(position: RoundPosition, destinations?: Record<CellKey, CellKey[]>): Position {
  return {
    pieces: new Map(Object.entries(position.pieces) as [CellKey, Piece][]),
    destinations: new Map(
      Object.entries(destinations ?? {}).map(([key, keys]) => [key as CellKey, new Set(keys)]),
    ),
    lastMove: position.lastMove,
  };
}

export function needsPromotion(position: RoundPosition, move: Move): boolean {
  const piece = position.pieces[move.from];
  if (piece?.role !== 'pawn') return false;
  const [q, r] = move.to.split(',').map(Number);
  return !contains({ q: q + (piece.color === 'white' ? 1 : -1), r });
}

export function movePreview(position: RoundPosition, move: RecordedMove): Position {
  const board = boardPosition(position);
  const pieces = new Map(board.pieces);
  const piece = pieces.get(move.from);
  if (!piece) return board;
  pieces.delete(move.from);
  if (piece.role === 'pawn' && position.enPassant?.to === move.to) pieces.delete(position.enPassant.pawn);
  pieces.set(move.to, move.promotion ? { ...piece, role: move.promotion } : piece);
  return { ...board, pieces, lastMove: move };
}

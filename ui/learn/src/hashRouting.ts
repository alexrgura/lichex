export const BASE_LEARN_PATH = '/learn';

export const hashNavigate = (stageId?: number, levelId?: number) => {
  let hashPath = '';
  if (typeof stageId === 'number') hashPath += `/${stageId}`;
  if (typeof levelId === 'number') hashPath += `/${levelId}`;
  window.location.hash = hashPath;
};

export const hashHref = (stageId?: number, levelId?: number) => {
  let href = BASE_LEARN_PATH;
  if (typeof stageId === 'number') {
    href += `#/${stageId}`;
    if (typeof levelId === 'number') href += '/' + levelId;
  }
  return href;
};

export const extractHashParameters = (): {
  stageId: number | null;
  levelId: number | null;
} => {
  const hash = window.location.hash;
  if (!hash) return { stageId: null, levelId: null };
  const parts = hash.split('/');
  const nanToNull = (n: number) => (isNaN(n) ? null : n);
  return { stageId: nanToNull(parseInt(parts[1], 10)), levelId: nanToNull(parseInt(parts[2], 10)) };
};


export interface GlinskiPiece {
  key: string;
  count: number;
  rule: string;
}

export type GlinskiPieces = Partial<Record<string, GlinskiPiece>>;

const pieceStages = ['rook', 'bishop', 'queen', 'king', 'knight', 'pawn'];

export function glinskiHref(role: string, level?: number): string {
  return `${BASE_LEARN_PATH}/glinski/${role}${level ? `?level=${level}` : ''}`;
}

export function redirectGlinski(pieces: GlinskiPieces | undefined): boolean {
  if (!pieces) return false;
  const { stageId, levelId } = extractHashParameters();
  const role = stageId && pieceStages[stageId - 1];
  const piece = role && pieces[role];
  if (!role || !piece) return false;
  const level = levelId && levelId >= 1 && levelId <= piece.count ? levelId : undefined;
  location.replace(glinskiHref(role, level));
  return true;
}

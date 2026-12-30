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

export interface GlinskiLesson {
  key: string;
  count: number;
  title: string;
  rule: string;
}

export type GlinskiLessons = Partial<Record<string, GlinskiLesson>>;

export function glinskiHref(slug: string, level?: number): string {
  return `${BASE_LEARN_PATH}/glinski/${slug}${level ? `?level=${level}` : ''}`;
}

export function redirectGlinski(
  lessons: GlinskiLessons | undefined,
  stageKey: (stageId: number) => string | undefined,
): boolean {
  const { stageId, levelId } = extractHashParameters();
  const slug = stageId ? stageKey(stageId) : undefined;
  const lesson = slug && lessons?.[slug];
  if (!slug || !lesson) return false;
  const level = levelId && levelId >= 1 && levelId <= lesson.count ? levelId : undefined;
  location.replace(glinskiHref(slug, level));
  return true;
}

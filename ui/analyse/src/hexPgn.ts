import { renderNodesTxt } from 'lib/game/nodePGN';
import type { TreeNodeLite } from 'lib/tree/types';

import { renderVariationMoves } from './pgnExport';

export interface HexPgn {
  fen?: string;
  moves: { parent: number; san: string }[];
}

const tokenPattern =
  /\s+|\{[^}]*\}|;[^\n]*|\d+\.{1,3}|\.{3}|\$\d+|[!?]+|1\/2-1\/2|½-½|¾-¼|¼-¾|[01]-[01]|\*|[()]|[PNBRQK]?[abcdefghikl](?:1[01]|[1-9])[-–x]?[abcdefghikl](?:1[01]|[1-9])(?:=?[QRBNqrbn])?[+#]?/y;
const tagPattern = /^\[([A-Za-z][\w]*)\s+"((?:\\.|[^"\\])*)"\s*\]\s*/;
const resultPattern = /^(?:1\/2-1\/2|½-½|¾-¼|¼-¾|[01]-[01]|\*)$/;

export function parseHexPgn(text: string): HexPgn {
  if (text.length > 100_000) throw new Error(i18n.site.invalidPgn);
  let body = text.trim();
  const headers = new Map<string, string>();
  for (let tag = tagPattern.exec(body); tag; tag = tagPattern.exec(body)) {
    headers.set(tag[1].toLowerCase(), tag[2].replace(/\\(["\\])/g, '$1'));
    body = body.slice(tag[0].length);
  }
  const variant = headers.get('variant');
  if (variant && !/gli[nń]ski|hexagonal/i.test(variant))
    throw new Error('This PGN uses a different variant.');

  const moves: HexPgn['moves'] = [];
  const resume: number[] = [];
  let current = 0;
  let ended = false;
  for (let offset = 0; offset < body.length;) {
    tokenPattern.lastIndex = offset;
    const match = tokenPattern.exec(body);
    if (!match) throw new Error(`${i18n.site.invalidPgn} near ${body.slice(offset, offset + 24)}`);
    const token = match[0];
    offset = tokenPattern.lastIndex;
    if (/^\s|^[{;!?$]|^\d+\.|^\.{3}$/.test(token)) continue;
    if (ended) throw new Error(i18n.site.invalidPgn);
    if (token === '(') {
      if (!current) throw new Error(i18n.site.invalidPgn);
      resume.push(current);
      current = moves[current - 1].parent;
    } else if (token === ')') {
      const previous = resume.pop();
      if (previous === undefined || current === moves[previous - 1].parent)
        throw new Error(i18n.site.invalidPgn);
      current = previous;
    } else if (resultPattern.test(token)) {
      if (resume.length) throw new Error(i18n.site.invalidPgn);
      ended = true;
    } else {
      if (moves.length >= 2048) throw new Error(i18n.site.invalidPgn);
      moves.push({ parent: current, san: token });
      current = moves.length;
    }
  }
  const fen = headers.get('fen');
  if (resume.length || (!moves.length && !fen && !(variant && ended))) throw new Error(i18n.site.invalidPgn);
  return { fen, moves };
}

export function renderHexPgn(
  root: TreeNodeLite,
  fen: string | undefined,
  variation?: TreeNodeLite[],
  subVariations = true,
): string {
  const tags = ['[Variant "Gliński’s Hexagonal Chess"]'];
  if (fen) tags.push('[SetUp "1"]', `[FEN ${JSON.stringify(fen)}]`);
  const moves = variation ? renderVariationMoves(variation, subVariations) : renderNodesTxt(root, true);
  return tags.join('\n') + '\n\n' + (moves ? moves.trim() + ' ' : '') + '*';
}

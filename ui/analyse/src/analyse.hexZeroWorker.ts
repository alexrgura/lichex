import type { CellKey, Role } from 'lib/hexBoard/board';

import type { ZeroRequest, ZeroResponse } from './hexZero';

interface EngineMove {
  from_q: number;
  from_r: number;
  to_q: number;
  to_r: number;
  promotion?: Role;
}

interface Game {
  applyMove(fromQ: number, fromR: number, toQ: number, toR: number, promotion?: Role): void;
  fen(): string;
  clone(): Game;
  boardState(): { q: number; r: number; piece: Role }[];
  isGameOver(): boolean;
  free(): void;
}

interface ZeroModule {
  default(input: { module_or_path: string }): Promise<unknown>;
  Game: { new (): Game; fromFen(fen: string): Game };
  AiPlayer: new (simulations: number) => {
    analyse(
      game: Game,
      lines: number,
    ): { lines: EngineMove[][]; wins: number; draws: number; losses: number; nodes: number };
    free(): void;
  };
}

let loaded: Promise<ZeroModule> | undefined;

async function analyse(request: ZeroRequest): Promise<ZeroResponse> {
  const engine = await (loaded ??= import(request.module)
    .then(async (module: ZeroModule) => {
      await module.default({ module_or_path: request.wasm });
      return module;
    })
    .catch(error => {
      loaded = undefined;
      throw error;
    }));
  const game = request.rootFen ? engine.Game.fromFen(request.rootFen) : new engine.Game();
  try {
    // Both use axial coordinates, with the file and forward axes exchanged.
    for (const { from, to, promotion } of request.line) {
      const [fromR, fromQ] = from.split(',').map(Number);
      const [toR, toQ] = to.split(',').map(Number);
      game.applyMove(fromQ, fromR, toQ, toR, promotion);
    }
    if (game.fen() !== request.fen) return { error: 'HexChess Zero and Lichex disagree on the position.' };
    if (game.isGameOver()) return { error: 'HexChess Zero evaluates this position as finished.' };

    const ai = new engine.AiPlayer(request.simulations);
    try {
      const result = ai.analyse(game, request.lines);
      const lines = result.lines.map(moves => {
        const branch = game.clone();
        try {
          return moves.map(move => {
            const pieces = branch.boardState();
            const role = pieces.find(p => p.q === move.from_q && p.r === move.from_r)?.piece;
            const capture =
              pieces.some(p => p.q === move.to_q && p.r === move.to_r) ||
              (role === 'pawn' && move.from_q !== move.to_q);
            branch.applyMove(move.from_q, move.from_r, move.to_q, move.to_r, move.promotion);
            return {
              from: `${move.from_r},${move.from_q}` as CellKey,
              to: `${move.to_r},${move.to_q}` as CellKey,
              promotion: move.promotion,
              role,
              capture,
            };
          });
        } finally {
          branch.free();
        }
      });
      return { lines, wdl: [result.wins, result.draws, result.losses], nodes: result.nodes };
    } finally {
      ai.free();
    }
  } finally {
    game.free();
  }
}

self.addEventListener('message', async (event: MessageEvent<ZeroRequest>) => {
  try {
    self.postMessage(await analyse(event.data));
  } catch {
    self.postMessage({ error: 'HexChess Zero could not analyze this position.' } satisfies ZeroResponse);
  }
});

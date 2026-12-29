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
  isGameOver(): boolean;
  free(): void;
}

interface ZeroModule {
  default(input: { module_or_path: string }): Promise<unknown>;
  Game: { new (): Game; fromFen(fen: string): Game };
  AiPlayer: new (simulations: number) => {
    search(game: Game, temperature: number): { best_move: EngineMove; value: number; nodes: number };
    free(): void;
  };
}

let loaded: Promise<ZeroModule> | undefined;
const simulations = 400;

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

    const ai = new engine.AiPlayer(simulations);
    try {
      const result = ai.search(game, 0);
      const move = result.best_move;
      return {
        move: {
          from: `${move.from_r},${move.from_q}` as CellKey,
          to: `${move.to_r},${move.to_q}` as CellKey,
          promotion: move.promotion,
        },
        value: result.value,
        nodes: result.nodes,
      };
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

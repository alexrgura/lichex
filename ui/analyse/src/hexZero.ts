import type { RecordedMove } from 'lib/hexBoard/game';

export interface ZeroRequest {
  module: string;
  wasm: string;
  rootFen?: string;
  fen: string;
  line: RecordedMove[];
}

export type ZeroResponse = { move: RecordedMove; value: number; nodes: number } | { error: string };

export class HexZero {
  private worker?: Worker;

  search(position: Omit<ZeroRequest, 'module' | 'wasm'>): Promise<ZeroResponse> {
    const engineUrl = (file: string) =>
      site.asset.url(`npm/hexchess-zero/${file}`, { pathOnly: true, pathVersion: true });
    const worker = (this.worker ??= new Worker(
      site.asset.url(site.asset.jsModule('analyse.hexZeroWorker'), { pathOnly: true }),
      { type: 'module' },
    ));
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        worker.terminate();
        this.worker = undefined;
        reject(new Error('HexChess Zero timed out.'));
      }, 8000);
      worker.onmessage = (event: MessageEvent<ZeroResponse>) => {
        clearTimeout(timeout);
        resolve(event.data);
      };
      worker.onerror = () => {
        clearTimeout(timeout);
        worker.terminate();
        this.worker = undefined;
        reject(new Error('Could not load HexChess Zero.'));
      };
      worker.postMessage({
        ...position,
        module: engineUrl('hexchess_wasm.js'),
        wasm: engineUrl('hexchess_wasm_bg.wasm'),
      } satisfies ZeroRequest);
    });
  }
}

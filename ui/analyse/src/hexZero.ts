import type { RecordedMove } from 'lib/hexBoard/game';

export interface ZeroRequest {
  module: string;
  wasm: string;
  rootFen?: string;
  fen: string;
  line: RecordedMove[];
  simulations: number;
  lines: number;
}

export type Wdl = [number, number, number];

export type ZeroResponse = { lines: RecordedMove[][]; wdl: Wdl; nodes: number } | { error: string };

export class HexZero {
  private worker?: Worker;
  cancel?: () => void;

  search(position: Omit<ZeroRequest, 'module' | 'wasm'>): Promise<ZeroResponse> {
    const engineUrl = (file: string) =>
      site.asset.url(`npm/hexchess-zero/${file}`, { pathOnly: true, pathVersion: true });
    const worker = (this.worker ??= new Worker(
      site.asset.url(site.asset.jsModule('analyse.hexZeroWorker'), { pathOnly: true }),
      { type: 'module' },
    ));
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timeout);
        this.cancel = undefined;
      };
      const fail = (error: Error | DOMException) => {
        finish();
        worker.terminate();
        this.worker = undefined;
        reject(error);
      };
      const timeout = setTimeout(() => fail(new Error('HexChess Zero timed out.')), 45000);
      this.cancel = () => fail(new DOMException('Search canceled.', 'AbortError'));
      worker.onmessage = (event: MessageEvent<ZeroResponse>) => {
        finish();
        resolve(event.data);
      };
      worker.onerror = () => fail(new Error('Could not load HexChess Zero.'));
      worker.postMessage({
        ...position,
        module: engineUrl('hexchess_wasm.js'),
        wasm: engineUrl('hexchess_wasm_bg.wasm'),
      } satisfies ZeroRequest);
    });
  }
}

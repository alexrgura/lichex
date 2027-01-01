import { mountHexBoard, type Color } from './board';
import { boardPosition, hexPieceUrl, type RoundPosition } from './game';

export function renderHexPreviews(): void {
  document.querySelectorAll<HTMLElement>('[data-hex-preview]').forEach(host => {
    const position = JSON.parse(host.dataset.hexPreview!) as RoundPosition;
    delete host.dataset.hexPreview;
    mountHexBoard(host, boardPosition(position), {
      orientation: host.dataset.color as Color,
      pieceUrl: hexPieceUrl,
      coordinates: 'hidden',
      onMove: () => undefined,
    });
  });
}

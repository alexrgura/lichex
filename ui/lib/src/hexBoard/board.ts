export type Cell = Readonly<{ q: number; r: number }>;
export type CellKey = `${number},${number}`;
export type Color = 'white' | 'black';
export type CoordinateMode = 'hidden' | 'outside' | 'inside' | 'all';
export type Role = 'king' | 'queen' | 'rook' | 'bishop' | 'knight' | 'pawn';
export type Piece = Readonly<{ color: Color; role: Role }>;
export type Move = Readonly<{ from: CellKey; to: CellKey }>;

export interface Position {
  pieces: ReadonlyMap<CellKey, Piece>;
  destinations: ReadonlyMap<CellKey, ReadonlySet<CellKey>>;
  lastMove?: Move;
  target?: CellKey;
  check?: CellKey;
  premove?: Move;
  premoveDestinations?: boolean;
}

export type CoordinateGuide = Move & { kind: 'file' | 'rank' | 'intersection' };

export interface BoardOptions {
  orientation: Color;
  pieceUrl: (piece: Piece) => string;
  cellLabel?: (key: CellKey) => string;
  coordinates?: CoordinateMode | 'diagram';
  guides?: readonly CoordinateGuide[];
  trackModifiers?: boolean;
  draggable?: boolean;
  onDropOff?: (from: CellKey) => void;
  onCancelPremove?: () => void;
  isPromotion?: (move: Move) => boolean;
  onMove: (move: Move, ctrlKey: boolean) => void;
  onSelect?: (key: CellKey) => void;
  onSecondarySelect?: (key: CellKey) => boolean;
}

const radius = 5;
const files = 'abcdefghikl';
const size = 26;
const width = Math.sqrt(3) * size;
const svgNamespace = 'http://www.w3.org/2000/svg';

export const cellKey = ({ q, r }: Cell): CellKey => `${q},${r}`;
export const contains = ({ q, r }: Cell): boolean =>
  Number.isInteger(q) && Number.isInteger(r) && Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= radius;

export const cells: readonly Cell[] = Array.from({ length: 11 }, (_, q) =>
  Array.from({ length: 11 }, (_, r) => ({ q: q - radius, r: r - radius })),
)
  .flat()
  .filter(contains);

const firstQ = (r: number) => Math.max(-radius, -radius - r);
const rankOf = ({ q, r }: Cell) => q - firstQ(r) + 1;

export function glinskiCoordinate(key: CellKey): string {
  const [q, r] = key.split(',').map(Number);
  return files[r + radius] + rankOf({ q, r });
}

export function project({ q, r }: Cell, orientation: Color): { x: number; y: number } {
  const sign = orientation === 'white' ? 1 : -1;
  return { x: sign * size * 1.5 * r, y: -sign * width * (q + r / 2) };
}

export function cellAt(x: number, y: number, orientation: Color): Cell | undefined {
  const sign = orientation === 'white' ? 1 : -1;
  const fractionalR = (x * sign) / (size * 1.5);
  const fractionalQ = (-y * sign) / width - fractionalR / 2;
  const fractionalS = -fractionalQ - fractionalR;
  let q = Math.round(fractionalQ);
  let r = Math.round(fractionalR);
  const s = Math.round(fractionalS);
  const qError = Math.abs(q - fractionalQ);
  const rError = Math.abs(r - fractionalR);
  const sError = Math.abs(s - fractionalS);
  if (qError > rError && qError > sError) q = -r - s;
  else if (rError > sError) r = -q - s;
  const cell = { q, r };
  return contains(cell) ? cell : undefined;
}

const corners = Array.from({ length: 6 }, (_, i) => {
  const angle = (i * 60 * Math.PI) / 180;
  return `${size * Math.cos(angle)},${size * Math.sin(angle)}`;
}).join(' ');

const bounds = 5 * width + width / 2 + 2;
const height = 5 * size * 1.5 + size + 2;

function svg<K extends keyof SVGElementTagNameMap>(name: K): SVGElementTagNameMap[K] {
  return document.createElementNS(svgNamespace, name);
}

const drawingColors = ['#15781b', '#882020', '#003088', '#e68f00'];

type Drawing = Move & { color: string };
type DrawingGesture = { pointer: number; from: CellKey; to?: CellKey; color: string };

// The button mask can still identify a primary press when macOS reports its button as secondary.
const primaryPointer = (event: PointerEvent) => event.button === 0 || event.buttons === 1;

function pointerCell(
  board: SVGSVGElement,
  event: Pick<MouseEvent, 'clientX' | 'clientY'>,
  orientation: Color,
): CellKey | undefined {
  const transform = board.getScreenCTM();
  if (!transform) return;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
  const cell = cellAt(point.x, point.y, orientation);
  return cell && cellKey(cell);
}

function mountDrawing(board: SVGSVGElement, orientation: () => Color) {
  const layer = svg('g');
  layer.classList.add('hex-board__drawings');
  layer.setAttribute('aria-hidden', 'true');
  let drawings: Drawing[] = [];
  let gesture: DrawingGesture | undefined;

  const keyAt = (event: PointerEvent) => pointerCell(board, event, orientation());

  function center(key: CellKey) {
    const [q, r] = key.split(',').map(Number);
    return project({ q, r }, orientation());
  }

  function shape({ from, to, color }: Drawing): SVGElement {
    const { x, y } = center(from);
    if (from === to) {
      const circle = svg('circle');
      circle.setAttribute('cx', String(x));
      circle.setAttribute('cy', String(y));
      circle.setAttribute('r', '21');
      circle.setAttribute('fill', 'none');
      circle.setAttribute('stroke', color);
      circle.setAttribute('stroke-width', '3');
      return circle;
    }
    const target = center(to);
    const dx = target.x - x;
    const dy = target.y - y;
    const tip = Math.hypot(dx, dy) - 6;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const arrow = svg('path');
    arrow.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`);
    arrow.setAttribute('d', `M0 -2 H${tip - 11} V-6 L${tip} 0 L${tip - 11} 6 V2 H0 Z`);
    arrow.setAttribute('fill', color);
    return arrow;
  }

  function redraw() {
    const preview = gesture?.to && shape({ from: gesture.from, to: gesture.to, color: gesture.color });
    layer.replaceChildren(...drawings.map(shape), ...(preview ? [preview] : []));
  }

  board.addEventListener('contextmenu', event => event.preventDefault());
  board.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 2 || primaryPointer(event)) return;
    const from = keyAt(event);
    if (!from) return;
    event.preventDefault();
    const alternate = event.altKey || event.metaKey || event.getModifierState('AltGraph');
    const color = drawingColors[Number(event.shiftKey || event.ctrlKey) + 2 * Number(alternate)];
    gesture = { pointer: event.pointerId, from, to: from, color };
    board.setPointerCapture(event.pointerId);
    redraw();
  });
  board.addEventListener('pointermove', event => {
    if (gesture?.pointer !== event.pointerId) return;
    const to = keyAt(event);
    if (to === gesture.to) return;
    gesture.to = to;
    redraw();
  });
  board.addEventListener('pointerup', event => {
    if (gesture?.pointer !== event.pointerId || event.button !== 2) return;
    const to = keyAt(event);
    if (to) {
      const { from, color } = gesture;
      const same = (drawing: Drawing) => drawing.from === from && drawing.to === to;
      const previous = drawings.find(same);
      drawings = drawings.filter(drawing => !same(drawing));
      if (previous?.color !== color) drawings.push({ from, to, color });
    }
    gesture = undefined;
    redraw();
  });
  board.addEventListener('lostpointercapture', event => {
    if (gesture?.pointer !== event.pointerId) return;
    gesture = undefined;
    redraw();
  });

  return {
    layer,
    redraw,
    shape,
    clear() {
      if (!drawings.length && !gesture) return;
      gesture = undefined;
      drawings = [];
      redraw();
    },
  };
}

function drawCoordinates(group: SVGGElement, orientation: Color, mode: CoordinateMode | 'diagram'): void {
  group.replaceChildren();

  function label(kind: 'file' | 'rank' | 'square', text: string, x: number, y: number): void {
    const element = svg('text');
    element.dataset[kind] = text;
    element.setAttribute('x', String(x));
    element.setAttribute('y', String(y));
    element.textContent = text;
    group.append(element);
  }

  if (mode === 'all' || mode === 'diagram') {
    for (const cell of cells) {
      const { x, y } = project(cell, orientation);
      label('square', glinskiCoordinate(cellKey(cell)), x, y + (mode === 'diagram' ? 0 : 17));
    }
    if (mode === 'all') return;
  }

  const inside = mode === 'inside';
  const sign = orientation === 'white' ? 1 : -1;
  for (let r = -radius; r <= radius; r++) {
    // File labels follow the edge at rank one, which flips with the board.
    const { x, y } = project({ q: firstQ(r), r }, orientation);
    label('file', files[r + radius], x, y + sign * (inside ? 16 : width / 2 + 10));
  }

  for (let rank = 1; rank <= radius * 2 + 1; rank++) {
    // The longest ranks reach the outer files. The shorter ranks follow the diagonals.
    const edge = Math.min(radius, radius * 2 + 1 - rank);
    for (const side of [-1, 1]) {
      const r = side * sign * edge;
      const q = firstQ(r) + rank - 1;
      const { x, y } = project({ q, r }, orientation);
      label('rank', String(rank), x + side * (inside ? 11 : size + 10), y - sign * (inside ? 13 : width / 4));
    }
  }
}

const cellClasses = ['target', 'check', 'selected', 'destination', 'premove-destination', 'premove', 'last'];
type CellView = {
  group: SVGGElement;
  image: SVGImageElement;
  coordinate: string;
  piece?: string;
  flags: number;
};
const keyboardDirections: Record<string, Cell> = {
  ArrowLeft: { q: 0, r: -1 },
  ArrowRight: { q: 0, r: 1 },
  ArrowUp: { q: 1, r: 0 },
  ArrowDown: { q: -1, r: 0 },
};

export interface HexBoard {
  setPosition: (next: Position) => void;
  setOrientation: (next: Color) => void;
  keyAt: (point: { clientX: number; clientY: number }) => CellKey | undefined;
  destroy: () => void;
}

export function mountHexBoard(host: HTMLElement, initial: Position, options: BoardOptions): HexBoard {
  let orientation = options.orientation;
  let position = initial;
  let selected: CellKey | undefined;
  let selectedWithControl = false;
  let controlDown = false;
  const modifiers = new AbortController();
  const trackControl = (event: KeyboardEvent) => {
    controlDown = event.ctrlKey;
  };
  if (options.trackModifiers) {
    for (const type of ['keydown', 'keyup'] as const)
      window.addEventListener(type, trackControl, { capture: true, signal: modifiers.signal });
    window.addEventListener('blur', () => (controlDown = false), { signal: modifiers.signal });
  }
  let primaryPress: { key: CellKey; ctrlKey: boolean; handled: boolean } | undefined;
  const views = new Map<CellKey, CellView>();

  const board = svg('svg');
  board.classList.add('hex-board');
  const drawing = mountDrawing(board, () => orientation);
  const coordinateMode = options.coordinates ?? 'outside';
  const gutter = coordinateMode === 'outside' || coordinateMode === 'diagram' ? 18 : 0;
  const viewWidth = height + gutter;
  const viewHeight = bounds + gutter;
  board.setAttribute('viewBox', `${-viewWidth} ${-viewHeight} ${viewWidth * 2} ${viewHeight * 2}`);
  const coordinates = svg('g');
  coordinates.classList.add('hex-board__coordinates', `hex-board__coordinates--${coordinateMode}`);
  coordinates.setAttribute('aria-hidden', 'true');
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', 'Hexagonal chessboard');

  function positionCells() {
    for (const cell of cells) {
      const { x, y } = project(cell, orientation);
      views.get(cellKey(cell))!.group.setAttribute('transform', `translate(${x},${y})`);
    }
  }

  function render() {
    const destinations = selected && position.destinations.get(selected);
    for (const [key, view] of views) {
      const piece = position.pieces.get(key);
      const label = piece ? `${piece.color} ${piece.role}` : 'empty';
      const isDestination = !!destinations && destinations.has(key);
      const isPremoveDestination = isDestination && !!position.premoveDestinations;
      const flags =
        Number(position.target === key) |
        (Number(position.check === key) << 1) |
        (Number(selected === key) << 2) |
        (Number(isDestination) << 3) |
        (Number(isPremoveDestination) << 4) |
        (Number(position.premove?.from === key || position.premove?.to === key) << 5) |
        (Number(position.lastMove?.from === key || position.lastMove?.to === key) << 6);
      const changed = view.flags ^ flags;
      const pieceChanged = view.piece !== label;
      if (pieceChanged) {
        view.piece = label;
        if (piece) {
          view.image.setAttribute('href', options.pieceUrl(piece));
          view.image.removeAttribute('visibility');
        } else {
          view.image.removeAttribute('href');
          view.image.setAttribute('visibility', 'hidden');
        }
      }
      if (pieceChanged || changed & 24)
        view.group.setAttribute(
          'aria-label',
          `${view.coordinate}: ${label}${isDestination ? (isPremoveDestination ? ', premove destination' : ', legal destination') : ''}`,
        );
      if (changed & 4) view.group.setAttribute('aria-pressed', String(selected === key));
      if (changed)
        cellClasses.forEach((name, i) => {
          if (changed & (1 << i)) view.group.classList.toggle(`hex-board__${name}`, !!(flags & (1 << i)));
        });
      view.flags = flags;
    }
  }

  function activate(key: CellKey, ctrlKey: boolean) {
    if (options.onSelect) return options.onSelect(key);
    if (selected && position.destinations.get(selected)?.has(key)) {
      const from = selected;
      selected = undefined;
      render();
      options.onMove({ from, to: key }, ctrlKey || selectedWithControl);
      selectedWithControl = false;
    } else {
      selected =
        selected !== key && position.pieces.has(key) && position.destinations.has(key) ? key : undefined;
      selectedWithControl = !!selected && ctrlKey;
      render();
      if (!selected) options.onCancelPremove?.();
    }
  }

  let drag:
    | { pointer: number; from: CellKey; x: number; y: number; ctrlKey: boolean; started: boolean }
    | undefined;
  let suppressClick = false;
  let dragFrame = 0;
  let dragPoint: PointerEvent | undefined;
  const ghost = svg('image');
  ghost.classList.add('hex-board__drag-ghost');
  ghost.setAttribute('width', '38');
  ghost.setAttribute('height', '38');
  ghost.setAttribute('visibility', 'hidden');

  function stopDrag() {
    if (!drag) return;
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
    dragPoint = undefined;
    views.get(drag.from)?.group.classList.remove('hex-board__drag-origin');
    ghost.setAttribute('visibility', 'hidden');
    if (board.hasPointerCapture(drag.pointer)) board.releasePointerCapture(drag.pointer);
    drag = undefined;
  }

  if (options.draggable) {
    board.classList.add('hex-board--draggable');
    board.addEventListener('pointerdown', event => {
      suppressClick = false;
      if (event.button !== 0) return;
      const from = pointerCell(board, event, orientation);
      if (!from || !position.destinations.has(from)) return;
      drag = {
        pointer: event.pointerId,
        from,
        x: event.clientX,
        y: event.clientY,
        ctrlKey: event.ctrlKey || controlDown,
        started: false,
      };
    });
    board.addEventListener('pointermove', event => {
      if (drag?.pointer !== event.pointerId) return;
      if (!drag.started && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
      const piece = position.pieces.get(drag.from);
      if (!piece) return;
      if (!drag.started) {
        drag.started = true;
        selected = drag.from;
        render();
        board.setPointerCapture(event.pointerId);
        views.get(drag.from)?.group.classList.add('hex-board__drag-origin');
        ghost.setAttribute('href', options.pieceUrl(piece));
        ghost.removeAttribute('visibility');
        drawing.clear();
      }
      dragPoint = event;
      if (!dragFrame)
        dragFrame = requestAnimationFrame(() => {
          dragFrame = 0;
          const transform = board.getScreenCTM();
          if (!dragPoint || !transform) return;
          const point = new DOMPoint(dragPoint.clientX, dragPoint.clientY).matrixTransform(
            transform.inverse(),
          );
          ghost.setAttribute('x', String(point.x - 19));
          ghost.setAttribute('y', String(point.y - 19));
        });
    });
    board.addEventListener('pointerup', event => {
      if (drag?.pointer !== event.pointerId) return;
      const { from, ctrlKey, started } = drag;
      stopDrag();
      if (!started) return;
      suppressClick = true;
      selected = undefined;
      render();
      const to = pointerCell(board, event, orientation);
      if (to && position.destinations.get(from)?.has(to))
        options.onMove({ from, to }, ctrlKey || event.ctrlKey || controlDown);
      else if (!to && options.onDropOff) options.onDropOff(from);
      else options.onCancelPremove?.();
    });
    board.addEventListener('pointercancel', stopDrag);
    board.addEventListener('lostpointercapture', stopDrag);
    board.addEventListener(
      'click',
      event => {
        if (!suppressClick) return;
        suppressClick = false;
        event.stopPropagation();
      },
      true,
    );
  }

  for (const cell of cells) {
    const key = cellKey(cell);
    const group = svg('g');
    group.setAttribute('role', 'button');
    group.setAttribute('aria-pressed', 'false');
    group.setAttribute('tabindex', key === '0,0' ? '0' : '-1');
    group.dataset.cell = key;
    const tile = svg('polygon');
    tile.setAttribute('points', corners);
    tile.classList.add('hex-board__tile', `hex-board__tone-${(((cell.q - cell.r) % 3) + 3) % 3}`);
    const image = svg('image');
    const annotated = coordinateMode === 'all';
    image.setAttribute('x', annotated ? '-17' : '-19');
    image.setAttribute('y', annotated ? '-21' : '-19');
    image.setAttribute('width', annotated ? '34' : '38');
    image.setAttribute('height', annotated ? '34' : '38');
    image.setAttribute('pointer-events', 'none');
    const dot = svg('circle');
    dot.setAttribute('r', '6');
    dot.classList.add('hex-board__marker');
    group.append(tile, image, dot);
    views.set(key, {
      group,
      image,
      coordinate: options.cellLabel?.(key) ?? glinskiCoordinate(key),
      flags: 0,
    });
    group.addEventListener('focus', () => {
      board.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
      group.setAttribute('tabindex', '0');
    });
    function activateFromPointer(ctrlKey: boolean) {
      drawing.clear();
      group.focus();
      activate(key, ctrlKey);
    }

    group.addEventListener('pointerdown', event => {
      primaryPress = primaryPointer(event)
        ? { key, ctrlKey: event.ctrlKey || controlDown, handled: false }
        : undefined;
    });
    group.addEventListener('pointercancel', () => (primaryPress = undefined));
    group.addEventListener('click', event => {
      const press = primaryPress?.key === key && event.detail > 0 ? primaryPress : undefined;
      primaryPress = undefined;
      if (!press?.handled) activateFromPointer(event.ctrlKey || controlDown || !!press?.ctrlKey);
    });
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate(key, event.ctrlKey || controlDown);
      } else if (event.key === 'Escape') {
        selected = undefined;
        render();
        options.onCancelPremove?.();
      } else {
        const direction = keyboardDirections[event.key];
        if (!direction) return;
        event.preventDefault();
        const sign = orientation === 'white' ? 1 : -1;
        views.get(cellKey({ q: cell.q + sign * direction.q, r: cell.r + sign * direction.r }))?.group.focus();
      }
    });
    board.append(group);
  }
  board.addEventListener('contextmenu', event => {
    const tile = (event.target as Element).closest<SVGGElement>('[data-cell]');
    const key = (tile?.dataset.cell as CellKey | undefined) ?? pointerCell(board, event, orientation);
    if (!key || primaryPress?.handled) return;
    if (!event.ctrlKey && options.onSecondarySelect?.(key)) {
      event.preventDefault();
      drawing.clear();
      return;
    }
    const primaryControl = primaryPress?.key === key && primaryPress.ctrlKey;

    // Some macOS browsers deliver Control-click entirely as a secondary gesture.
    // Resolve that ambiguity only for a promotion in progress or a pawn ready to promote.
    if (!primaryControl) {
      const isPromotion = options.isPromotion;
      if (!(event.ctrlKey || controlDown) || !isPromotion) return;
      const candidates = position.destinations.get(selected ?? key);
      const promotes = selected
        ? candidates?.has(key) && isPromotion({ from: selected, to: key })
        : candidates && Array.from(candidates).some(to => isPromotion({ from: key, to }));
      if (!promotes) return;
    }

    event.preventDefault();
    event.stopPropagation();
    primaryPress = { key, ctrlKey: true, handled: true };
    drawing.clear();
    views.get(key)?.group.focus();
    activate(key, true);
  });

  const guides = svg('g');
  guides.classList.add('hex-board__guides');
  guides.setAttribute('aria-hidden', 'true');
  function drawGuides() {
    const colors = { file: '#00539b', rank: '#a13d00', intersection: '#242524' };
    guides.replaceChildren(
      ...(options.guides ?? []).map(guide => drawing.shape({ ...guide, color: colors[guide.kind] })),
    );
  }
  if (options.guides) {
    drawGuides();
    board.append(guides);
  }
  if (coordinateMode !== 'hidden') {
    drawCoordinates(coordinates, orientation, coordinateMode);
    board.append(coordinates);
  }
  board.append(drawing.layer);
  if (options.draggable) board.append(ghost);
  host.append(board);
  positionCells();
  render();

  return {
    keyAt: point => pointerCell(board, point, orientation),
    setPosition(next: Position) {
      stopDrag();
      position = next;
      selected = undefined;
      render();
    },
    setOrientation(next: Color) {
      if (orientation === next) return;
      orientation = next;
      positionCells();
      if (coordinateMode !== 'hidden') drawCoordinates(coordinates, orientation, coordinateMode);
      render();
      if (options.guides) drawGuides();
      drawing.redraw();
    },
    destroy() {
      stopDrag();
      modifiers.abort();
      board.remove();
    },
  };
}

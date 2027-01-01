import QRCode from 'qrcode';
import { h } from 'snabbdom';

import { ChatCtrl } from 'lib/chat/chatCtrl';
import type { ChatOpts } from 'lib/chat/interfaces';
import { renderChat } from 'lib/chat/renderChat';
import type { StatusName } from 'lib/game';
import { ClockCtrl } from 'lib/game/clock/clockCtrl';
import { renderClock } from 'lib/game/clock/clockView';
import { autoQueenForPromotion } from 'lib/game/promotion';
import { makeFirstMoveExpiration } from 'lib/game/view/firstMoveExpiration';
import { confirmRoundAction, roundAction, roundQuestion } from 'lib/game/view/roundAction';
import {
  roundMoveRows,
  roundMovesTag,
  roundOpeningMessage,
  roundReplayTag,
  roundResult,
} from 'lib/game/view/roundMoves';
import { roundRematchButtons } from 'lib/game/view/roundRematch';
import { statusOf } from 'lib/game/view/status';
import { mountHexBoard, type CellKey, type Color, type Move, type Role } from 'lib/hexBoard/board';
import { createHexChallenge, hexInviteKey, hexSeatKey } from 'lib/hexBoard/challenge';
import {
  boardCoordinates,
  boardPosition,
  hexPieceUrl,
  moveNotation,
  movePreview,
  needsPromotion,
  type RecordedMove,
  type RoundPosition,
} from 'lib/hexBoard/game';
import { mountHexPromotion, promotionPreview } from 'lib/hexBoard/promotion';
import { licon } from 'lib/licon';
import notify from 'lib/notification';
import { AutoQueen, ShowClockTenths } from 'lib/prefs';
import { pubsub } from 'lib/pubsub';
import { wsConnect } from 'lib/socket';
import { storage } from 'lib/storage';
import { bind, hl, mountApp } from 'lib/view';
import { profileUrl, ratingDiff, userLinkData } from 'lib/view/userLink';
import { watchers, type Data as WatchersData } from 'lib/view/watchers';

type GameStatus =
  | 'waiting'
  | 'playing'
  | 'checkmate'
  | 'stalemate'
  | 'timeout'
  | 'resigned'
  | 'draw'
  | 'cancelled'
  | 'aborted';
interface ClockState {
  initial: number;
  white: number;
  black: number;
  increment: number;
  running: boolean;
}
interface ChatLine {
  color: Color;
  text: string;
}
interface GameState {
  position: RoundPosition;
  initialPly?: number;
  revision: number;
  rated?: boolean;
  ratings?: Record<Color, { rating: number; provisional: boolean; diff: number | null }> | null;
  check: boolean;
  status: GameStatus;
  seat: Color | null;
  guest: Color;
  players?: Partial<Record<Color, string | null>> | null;
  playerIds?: Partial<Record<Color, string | null>>;
  computer: { color: Color; level: number; simulations: number } | null;
  winner: Color | null;
  abortedBy: Color | null;
  firstMoveRemaining?: number | null;
  drawOffer: Color | null;
  takebackOffer: Color | null;
  takebackable: boolean;
  rematchOffer: Color | null;
  rematch: { id: string; seat: string } | null;
  clock: ClockState | null;
  correspondence?: { days: number; remaining: number | null };
  moves: RecordedMove[];
  chat: ChatLine[];
  destinations: Record<CellKey, CellKey[]>;
  autoQueen?: AutoQueen;
  premoves?: Record<CellKey, CellKey[]> | null;
}

const endStatuses: Partial<Record<GameStatus, StatusName>> = {
  checkmate: 'mate',
  stalemate: 'stalemate',
  timeout: 'outoftime',
  resigned: 'resign',
  draw: 'draw',
  aborted: 'aborted',
};

function gameResult(state: GameState): { score: string; text: string } | undefined {
  const status = endStatuses[state.status];
  if (!status) return;
  const ply = state.moves.length;
  const text =
    status === 'aborted' && !state.abortedBy
      ? i18n.site.gameAborted
      : statusOf({
          status,
          ply,
          winner: state.winner ?? undefined,
          abortedBy: state.abortedBy ?? undefined,
          drawOffers: status === 'draw' ? [ply] : undefined,
        });
  const score =
    status === 'aborted'
      ? ''
      : status === 'stalemate'
        ? state.position.turn === 'white'
          ? '¼-¾'
          : '¾-¼'
        : state.winner === 'white'
          ? '1-0'
          : state.winner === 'black'
            ? '0-1'
            : '½-½';
  return { score, text };
}

async function request(
  path: string,
  method: string,
  seat?: string,
  body?: object,
  subscribe = false,
): Promise<Response> {
  const headers = new Headers({ 'X-Requested-With': 'XMLHttpRequest' });
  if (seat) headers.set('X-Hex-Seat', seat);
  if (subscribe) headers.set('X-Hex-Sri', site.sri);
  if (body) headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) throw new Error((await response.text()) || `Request failed (${response.status})`);
  return response;
}

function setupCreate(button: HTMLButtonElement, status: HTMLElement): void {
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const [minutes, increment] = document
        .querySelector<HTMLSelectElement>('#hex-time')!
        .value.split('+')
        .map(Number);
      await createHexChallenge(minutes, increment, 'white');
    } catch {
      status.textContent = 'Could not create the game. Try again.';
      button.disabled = false;
    }
  });
}

function readSeat(id: string): string | undefined {
  const fragment = new URLSearchParams(location.hash.slice(1)).get('join');
  if (fragment && /^[a-f0-9]{32}$/.test(fragment)) {
    sessionStorage.setItem(hexSeatKey(id), fragment);
    history.replaceState(null, '', location.pathname);
  }
  return sessionStorage.getItem(hexSeatKey(id)) ?? undefined;
}

// The shared socket handles reconnection and heartbeat. Pushes invalidate the
// snapshot; seat-protected state and move validation stay on the round endpoints.
function connectRoundUpdates(id: string, refresh: () => Promise<void>): void {
  let online = false;
  let elapsed = 0;
  pubsub.on('socket.open', () => {
    online = true;
    elapsed = 0;
    void refresh();
  });
  pubsub.on('socket.close', () => {
    online = false;
    void refresh();
  });
  wsConnect('/socket/v5', false, {
    events: {
      hexRound: data => {
        if (data === id) void refresh();
        return true;
      },
    },
  });
  window.setInterval(() => {
    elapsed++;
    if (online && elapsed < 4) return;
    elapsed = 0;
    void refresh();
  }, 900);
}

function setupWaiting(id: string, status: HTMLElement, root: HTMLElement): void {
  const endpoint = `/hex/games/${id}`;
  const token = readSeat(id);
  const invite = sessionStorage.getItem(hexInviteKey(id));
  const hostPanel = root.querySelector<HTMLElement>('#hex-host-invite')!;
  const cancelPanel = root.querySelector<HTMLElement>('#hex-cancel-wrap')!;
  const acceptPanel = root.querySelector<HTMLElement>('#hex-accept-wrap')!;
  const cancel = root.querySelector<HTMLButtonElement>('#hex-cancel')!;
  const accept = root.querySelector<HTMLButtonElement>('#hex-accept')!;
  const title = root.querySelector<HTMLElement>('#hex-challenge-title')!;
  const color = root.querySelector<HTMLElement>('#hex-challenge-color')!;
  let refreshing = false;
  let refreshPending = false;
  let finished = false;

  connectRoundUpdates(id, refresh);

  async function refresh(): Promise<void> {
    if (finished) return;
    if (refreshing) {
      refreshPending = true;
      return;
    }
    refreshing = true;
    try {
      const state = (await (await request(endpoint, 'GET', token, undefined, true)).json()) as GameState;
      if (state.status === 'cancelled') {
        finished = true;
        title.textContent = 'Challenge canceled';
        hostPanel.hidden = cancelPanel.hidden = acceptPanel.hidden = true;
        root.querySelector<HTMLElement>('#hex-challenge-cancelled')!.hidden = false;
        status.textContent = '';
        return;
      }
      if (state.status !== 'waiting') {
        finished = true;
        location.reload();
        return;
      }
      const isHost = !!state.seat && state.seat !== state.guest;
      const isGuest = !!state.seat && state.seat === state.guest;
      const seat = state.seat ?? state.guest;
      color.textContent = seat === 'white' ? i18n.site.white : i18n.site.black;
      if (isHost && invite && hostPanel.hidden) {
        const url = new URL(`/hex/game/${id}#join=${invite}`, location.origin).href;
        const input = hostPanel.querySelector<HTMLInputElement>('.copy-me__target')!;
        input.id = 'hex-invite-link';
        input.value = url;
        const qr = hostPanel.querySelector<HTMLCanvasElement>('#hex-invite-qr')!;
        void QRCode.toCanvas(qr, url, { margin: 2, width: 150 });
        hostPanel.hidden = false;
      }
      cancelPanel.hidden = !isHost;
      acceptPanel.hidden = !isGuest;
      if (!isHost) title.textContent = i18n.site.anonymous;
      status.textContent = isHost
        ? `Waiting for ${state.guest === 'white' ? 'White' : 'Black'} to join.`
        : isGuest
          ? ''
          : 'Use the invitation link to join this challenge.';
    } catch {
      status.textContent = 'Reconnecting to the challenge…';
    } finally {
      refreshing = false;
      if (refreshPending) {
        refreshPending = false;
        void refresh();
      }
    }
  }

  async function act(button: HTMLButtonElement, action: 'join' | 'cancel'): Promise<void> {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await request(`${endpoint}/${action}`, 'POST', token);
      await refresh();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'The challenge is no longer available.';
      button.disabled = false;
    }
  }

  accept.addEventListener('click', () => void act(accept, 'join'));
  cancel.addEventListener('click', () => void act(cancel, 'cancel'));
  void refresh();
}

const computerName = (level: number) => i18n.site.aiNameLevelAiLevel('HexChess Zero', level);

function setupGame(id: string, status: HTMLElement, root: HTMLElement): void {
  const endpoint = `/hex/games/${id}`;
  const token = root.dataset.watch ? undefined : (root.dataset.seat ?? readSeat(id));

  let orientation: Color = root.dataset.flip ? 'black' : 'white';
  let state: GameState | undefined;
  let busy = false;
  let refreshInFlight: Promise<void> | undefined;
  let computerPending = false;
  let computerRetryAt = 0;
  let computerErrorRevision: number | undefined;
  let openingRematch = false;
  let clock: ClockCtrl | undefined;
  let redrawClocks: Redraw[] = [];
  let roomChat: ChatCtrl | undefined;
  let sendingChat = false;
  let chatDisplay = '';
  let watcherChatLoading = false;
  let movesDisplay = '';
  let confirming: 'draw' | 'resign' | undefined;
  let replay: { ply: number; position: RoundPosition } | undefined;
  let replayRequest = 0;
  let premoveChoice: Move | undefined;
  let queuedPremove: (Move & { promotion?: Role }) | undefined;
  const autoQueen = Number(root.dataset.autoQueen ?? AutoQueen.Never) as AutoQueen;
  const boardHost = root.querySelector<HTMLElement>('#hex-board')!;
  const chat = document.querySelector<HTMLElement>('#hex-chat')!;
  const chatStatus = document.querySelector<HTMLElement>('#hex-chat-status')!;
  watchers(root.querySelector<HTMLElement>('.chat__members')!);
  const board = mountHexBoard(
    boardHost,
    { pieces: new Map(), destinations: new Map() },
    {
      orientation,
      coordinates: boardCoordinates(),
      pieceUrl: hexPieceUrl,
      trackModifiers: true,
      draggable: !!token,
      onCancelPremove: cancelPremove,
      isPromotion: move => !!state && needsPromotion(state.position, move),
      onMove: chooseMove,
    },
  );
  const promotion = mountHexPromotion(boardHost);
  let firstMoveDeadline: number | undefined;
  const renderExpiration = makeFirstMoveExpiration();
  const redrawExpirations = (['top', 'bottom'] as const).map(side =>
    mountApp({
      el: root.querySelector(`#hex-expiration-${side} > div`)!,
      makeCtrl: redraw => redraw,
      view: () => {
        const activeSide = state?.position.turn === orientation ? 'bottom' : 'top';
        return firstMoveDeadline !== undefined && side === activeSide
          ? renderExpiration(
              firstMoveDeadline - performance.now(),
              state?.seat === state?.position.turn,
              side,
            )
          : h('div', { attrs: { hidden: true } });
      },
    }),
  );
  const redrawExpiration = () => redrawExpirations.forEach(redraw => redraw());

  function flipBoard(): void {
    orientation = orientation === 'white' ? 'black' : 'white';
    board.setOrientation(orientation);
    promotion.redraw();
    redrawExpiration();
    redrawClocks.forEach(redraw => redraw());
    redrawPlayers.forEach(redraw => redraw());
    redrawActions();
  }

  const redrawPlayers = (['top', 'bottom'] as const).map(position =>
    mountApp({
      el: document.querySelector(`#hex-player-${position} > div`)!,
      makeCtrl: redraw => redraw,
      view: () => {
        const color = position === 'bottom' ? orientation : orientation === 'white' ? 'black' : 'white';
        const joined = color !== state?.guest || state.status !== 'waiting';
        const label =
          state?.computer?.color === color
            ? computerName(state.computer.level)
            : (state?.players?.[color] ?? (color === 'white' ? 'White' : 'Black'));
        const playerRating = state?.ratings?.[color];
        const userId = state?.playerIds?.[color];
        const playerLink = userId && joined ? userLinkData({ name: label, online: true }) : undefined;
        return hl(
          `${playerLink ? 'a' : 'div'}.ruser.ruser-${position}`,
          playerLink ?? {
            class: { 'user-link': true, online: joined, offline: !joined },
          },
          [
            hl('icon.line'),
            hl('name', joined ? label : `Waiting for ${label}`),
            playerRating && hl('rating', playerRating.rating + (playerRating.provisional ? '?' : '')),
            playerRating && ratingDiff({ ratingDiff: playerRating.diff ?? undefined }),
          ],
        );
      },
    }),
  );

  const canAbort = () => state?.status === 'playing' && state.moves.length < 2;
  const started = () => state?.status === 'playing' && state.moves.length >= 2;

  const redrawActions = mountApp({
    el: document.querySelector('#hex-actions > div')!,
    makeCtrl: redraw => redraw,
    view: redraw => {
      const active = !!state?.seat && state.status === 'playing';
      const ownOffer = !!state?.drawOffer && state.drawOffer === state.seat;
      const drawLabel = ownOffer ? 'Draw offered' : state?.drawOffer ? 'Accept draw' : 'Offer draw';
      const mobileFlip = hl('span.hex-mobile-flip', [
        roundAction('flip', licon.Switch, i18n.site.flipBoard, () => true, flipBoard, site.blindMode),
      ]);
      if (state && endStatuses[state.status]) {
        const offer = state.computer ? null : state.rematchOffer;
        const me = !!offer && offer === state.seat;
        const them = !!offer && !me;
        return hl('div', [
          hl('div.ricons.hex-mobile-actions', [mobileFlip]),
          hl('div.follow-up', [
            state.seat &&
              roundRematchButtons({
                me,
                them,
                disabled: busy,
                blind: !!site.blindMode,
                decline: () => void askRematch(false),
                rematch: () => {
                  if (!state?.seat) return;
                  if (state.rematch) openRematch(state.rematch);
                  else void askRematch(!!state.computer || state.rematchOffer !== state.seat);
                },
              }),
            hl(
              'a.fbt.hex-analysis-link',
              {
                attrs: {
                  href: `/hex/game/${id}/analysis?color=${orientation}#${replay?.ply ?? state.moves.length}`,
                },
              },
              i18n.site.analysis,
            ),
          ]),
        ]);
      }
      if (active && state?.takebackOffer) {
        const ownTakeback = state.takebackOffer === state.seat;
        return hl('div', [
          hl('div.ricons.hex-mobile-actions', [mobileFlip]),
          roundQuestion(
            ownTakeback
              ? {
                  prompt: i18n.site.takebackPropositionSent,
                  no: { text: i18n.site.cancel, action: () => void gameAction('takeback-no') },
                }
              : {
                  prompt: i18n.site.yourOpponentProposesATakeback,
                  no: { action: () => void gameAction('takeback-no') },
                  yes: { icon: licon.Back, action: () => void gameAction('takeback-yes') },
                },
            site.blindMode,
          ),
        ]);
      }
      const changeConfirmation = (action?: 'draw' | 'resign') => {
        confirming = action;
        redraw();
      };
      return hl('div.ricons', [
        mobileFlip,
        active &&
          (confirming
            ? confirmRoundAction(
                confirming === 'draw' ? 'draw-yes' : 'resign',
                confirming === 'draw' ? licon.OneHalf : licon.FlagOutline,
                confirming === 'draw' ? drawLabel : i18n.site.resign,
                () => {
                  void gameAction(confirming!);
                  changeConfirmation();
                },
                () => changeConfirmation(),
              )
            : [
                canAbort()
                  ? roundAction(
                      'abort',
                      licon.X,
                      i18n.site.abortGame,
                      canAbort,
                      () => void gameAction('abort'),
                      site.blindMode,
                    )
                  : !state?.computer &&
                    !state?.rated &&
                    roundAction(
                      'takeback-yes',
                      licon.Back,
                      i18n.site.proposeATakeback,
                      () => !!state?.takebackable,
                      () => void gameAction('takeback-yes'),
                      site.blindMode,
                    ),
                !state?.computer &&
                  roundAction(
                    'draw-yes',
                    licon.OneHalf,
                    drawLabel,
                    () => !!started() && !ownOffer,
                    () => changeConfirmation('draw'),
                    site.blindMode,
                  ),
                roundAction(
                  'resign',
                  licon.FlagOutline,
                  i18n.site.resign,
                  started,
                  () => changeConfirmation('resign'),
                  site.blindMode,
                ),
              ]),
      ]);
    },
  });

  const redrawMoves = mountApp({
    el: document.querySelector('#hex-moves > div')!,
    makeCtrl: redraw => redraw,
    view: () => {
      const moves = state?.moves ?? [];
      const result = state && gameResult(state);
      const initialPly = state?.initialPly ?? 0;
      const ply = initialPly + (replay?.ply ?? moves.length);
      const rows = moves.map((move, index) => ({
        ply: initialPly + index + 1,
        san: moveNotation(move),
      }));
      const count = () => state?.moves.length ?? 0;
      const current = () => replay?.ply ?? count();
      const arrow = (
        key: string,
        icon: (typeof licon)[keyof typeof licon],
        label: string,
        target: () => number,
      ) =>
        roundAction(
          key,
          icon,
          label,
          () => target() >= 0 && target() <= count() && target() !== current(),
          () => void goTo(target()),
        );
      const prev = () => arrow('prev', licon.JumpPrev, 'Previous move', () => current() - 1);
      const next = () => arrow('next', licon.JumpNext, 'Next move', () => current() + 1);
      return hl(roundReplayTag, [
        hl('MaXN', [
          hl('div.noop'),
          arrow('first', licon.JumpFirst, 'First move', () => 0),
          prev(),
          next(),
          arrow('last', licon.JumpLast, 'Last move', count),
          roundAction('flip', licon.Switch, i18n.site.flipBoard, () => true, flipBoard, site.blindMode),
        ]),
        state?.seat && state.status === 'playing' && !moves.length
          ? roundOpeningMessage(state.seat, state.position.turn)
          : hl('div.col1-moves.hex-move-row', [
              hl('span.hex-mobile-replay', [prev()]),
              hl(
                roundMovesTag,
                {
                  attrs: { 'aria-label': 'Moves' },
                  hook: bind('click', event => {
                    const move = (event.target as HTMLElement).closest('aux8');
                    if (!move) return;
                    const index = Array.from(move.parentElement!.querySelectorAll('aux8')).indexOf(move);
                    const offset = index + 1 - (initialPly % 2);
                    if (offset > 0) void goTo(offset);
                  }),
                },
                [
                  ...roundMoveRows(
                    initialPly % 2 ? [null, ...rows] : rows,
                    Math.floor(initialPly / 2) + 1,
                    ply,
                    new Set(),
                  ),
                  result && roundResult(result.score, result.text),
                ],
              ),
              hl('span.hex-mobile-replay', [next()]),
            ]),
      ]);
    },
  });

  function displayPosition(): void {
    if (!state) return;
    const position = boardPosition(
      replay?.position ?? state.position,
      replay ? undefined : (state.premoves ?? state.destinations),
    );
    board.setPosition({
      ...position,
      premove: replay ? undefined : queuedPremove,
      premoveDestinations: !replay && !!state.premoves,
    });
  }

  async function goTo(ply: number): Promise<void> {
    if (!state || ply < 0 || ply > state.moves.length) return;
    const attempt = ++replayRequest;
    if (ply === state.moves.length) replay = undefined;
    else {
      try {
        const position = (await (await request(`${endpoint}/replay/${ply}`, 'GET')).json()) as RoundPosition;
        if (attempt !== replayRequest) return;
        replay = { ply, position };
      } catch {
        status.textContent = 'Could not load that move.';
        return;
      }
    }
    promotion.dismiss();
    premoveChoice = undefined;
    if (replay) queuedPremove = undefined;
    displayPosition();
    redrawMoves();
    redrawActions();
  }

  function updateClocks(next: GameState): void {
    if (next.correspondence) {
      const { days } = next.correspondence;
      document.querySelector<HTMLElement>('#hex-time-label')!.textContent =
        `${i18n.site.daysPerTurn}: ${days}`;
      if (!redrawClocks.length)
        redrawClocks = (['top', 'bottom'] as const).map(position => {
          const container = root.querySelector<HTMLElement>(`#hex-clock-${position}`)!;
          container.hidden = false;
          return mountApp({
            el: container.firstElementChild!,
            makeCtrl: redraw => redraw,
            view: () => {
              const turn = state!.position.turn;
              const activeSide = turn === orientation ? 'bottom' : 'top';
              const time = state!.correspondence?.remaining;
              const hours = time == null ? 0 : Math.ceil(time / 3_600_000);
              const text =
                hours >= 24
                  ? i18n.site.nbDays(Math.floor(hours / 24)) + ' ' + i18n.site.nbHours(hours % 24)
                  : i18n.site.nbHours(hours);
              return hl(
                `div.rclock.rclock-correspondence.rclock-${position}`,
                activeSide === position && time != null ? hl('div.time', text) : undefined,
              );
            },
          });
        });
      redrawClocks.forEach(redraw => redraw());
      return;
    }
    if (!next.clock) return;
    const { initial, white, black, increment, running } = next.clock;
    const label = document.querySelector<HTMLElement>('#hex-time-label')!;
    const time = `${initial / 60000}+${increment / 1000}`;
    if (label.textContent !== time) label.textContent = time;
    const ticking = running ? next.position.turn : undefined;
    const times = { white: white / 1000, black: black / 1000, ticking };
    if (!clock) {
      clock = new ClockCtrl(
        { ...times, initial: initial / 1000, increment: increment / 1000, running, moretime: 0 },
        {
          clockTenths: Number(root.dataset.clockTenths) as ShowClockTenths,
          clockBar: root.dataset.clockBar === 'true',
        },
        ticking,
        {
          onFlag: () => {
            clock?.hardStopClock();
            void refresh();
          },
          bothPlayersHavePlayed: () => (state?.moves.length ?? 0) > 1,
          hasGoneBerserk: () => false,
          alarmColor: next.seat ?? undefined,
        },
      );
      const controller = clock;
      redrawClocks = (['top', 'bottom'] as const).map(position => {
        const container = document.querySelector<HTMLElement>(`#hex-clock-${position}`)!;
        container.hidden = false;
        return mountApp({
          el: container.firstElementChild!,
          makeCtrl: redraw => redraw,
          view: () => {
            const color = position === 'bottom' ? orientation : orientation === 'white' ? 'black' : 'white';
            container.setAttribute('aria-label', color === 'white' ? 'White clock' : 'Black clock');
            return renderClock(controller, color, position, () => []);
          },
        });
      });
    } else {
      clock.setClock(times);
      redrawClocks.forEach(redraw => redraw());
    }
  }

  function sendChat(room: 'chat' | 'spectator-chat', text: string): boolean {
    if (sendingChat) return false;
    sendingChat = true;
    void request(`${endpoint}/${room}`, 'POST', token, { text })
      .then(() => {
        chatStatus.textContent = '';
        return room === 'chat' ? refresh() : refreshSpectators();
      })
      .catch(error => {
        chatStatus.textContent = error instanceof Error ? error.message : 'Could not send the message.';
        const input = chat.querySelector<HTMLInputElement>('.mchat__say');
        if (input && !input.value) input.value = text;
      })
      .finally(() => (sendingChat = false));
    return true;
  }

  function updateChat(opts: ChatOpts): void {
    const snapshot = JSON.stringify([opts.writeable, opts.timeout, opts.data.lines]);
    if (snapshot === chatDisplay) return;
    chatDisplay = snapshot;
    if (roomChat) {
      roomChat.data.lines = opts.data.lines;
      roomChat.vm.writeable = opts.writeable;
      roomChat.vm.timeout = opts.timeout;
      roomChat.redraw();
      return;
    }
    chat.hidden = false;
    roomChat = mountApp({
      el: chat.firstElementChild!,
      makeCtrl: redraw => new ChatCtrl(opts, redraw),
      view: ctrl => renderChat(ctrl),
    });
  }

  function updatePlayerChat(next: GameState): void {
    if (next.computer || !next.seat || root.dataset.kid === 'true') return;
    updateChat({
      data: {
        id,
        name: i18n.site.chatRoom,
        lines: next.chat.map(message => ({ c: message.color, t: message.text, d: false })),
        resourceType: 'hex-game',
        resourceId: `game:hex:${id}`,
        loginRequired: false,
        restricted: false,
        opponentId: `hex:${id}`,
      },
      blind: site.blindMode,
      writeable: next.status !== 'waiting',
      kobold: false,
      timeout: false,
      public: false,
      permissions: {},
      kidMode: false,
      sendText: text => sendChat('chat', text),
    });
  }

  async function refreshSpectators(): Promise<void> {
    if (!state || state.status === 'waiting' || watcherChatLoading || document.hidden) return;
    watcherChatLoading = true;
    try {
      const response = await request(
        `${endpoint}/spectator-chat?sri=${encodeURIComponent(site.sri)}`,
        'GET',
        token,
      );
      const { crowd, chat: room } = (await response.json()) as { crowd: WatchersData; chat?: ChatOpts };
      pubsub.emit('socket.in.crowd', crowd);
      if (room && !state.seat) updateChat({ ...room, sendText: text => sendChat('spectator-chat', text) });
    } catch {
      // The next poll reconnects the spectator room.
    } finally {
      watcherChatLoading = false;
    }
  }

  function render(next: GameState): void {
    if (!state && next.seat === 'black') {
      orientation = 'black';
      board.setOrientation(orientation);
    }
    const boardChanged =
      !state ||
      state.revision !== next.revision ||
      state.status !== next.status ||
      state.seat !== next.seat ||
      !!state.premoves !== !!next.premoves;
    if (state && next.moves.length < state.moves.length) {
      replay = undefined;
      queuedPremove = undefined;
      ++replayRequest;
    }
    if (
      state &&
      next.takebackOffer &&
      next.takebackOffer !== next.seat &&
      next.takebackOffer !== state.takebackOffer
    )
      notify(i18n.site.yourOpponentProposesATakeback);
    const ratingsChanged = state?.ratings?.white?.diff !== next.ratings?.white?.diff;
    const takebackChanged = state?.takebackable !== next.takebackable;
    state = next;
    firstMoveDeadline =
      next.firstMoveRemaining == null ? undefined : performance.now() + next.firstMoveRemaining;
    redrawExpiration();
    updateClocks(next);
    const mode = document.querySelector<HTMLElement>('#hex-mode-label');
    if (mode) mode.textContent = next.rated ? i18n.site.rated : i18n.site.casual;
    if (boardChanged || ratingsChanged) redrawPlayers.forEach(redraw => redraw());

    if (boardChanged) {
      const choices = next.premoves ?? next.destinations;
      if (
        !premoveChoice ||
        next.status !== 'playing' ||
        !choices[premoveChoice.from]?.includes(premoveChoice.to) ||
        !needsPromotion(next.position, premoveChoice)
      ) {
        promotion.dismiss();
        premoveChoice = undefined;
      }
      if (next.status !== 'playing' || !next.seat || (next.seat !== next.position.turn && !next.premoves))
        queuedPremove = undefined;
      displayPosition();
      for (const color of ['white', 'black'] as const) {
        const computer = next.computer?.color === color ? next.computer : undefined;
        const name = computer ? computerName(computer.level) : next.players?.[color];
        if (!name) continue;
        const player = document.querySelector<HTMLElement>(`.game__meta__players .player.${color}`);
        if (player) {
          const userId = next.playerIds?.[color];
          if (userId) {
            const link = document.createElement('a');
            link.className = 'user-link ulpt';
            link.href = profileUrl(name);
            link.textContent = name;
            player.replaceChildren(link);
          } else player.textContent = name;
          if (computer) player.title = `${computer.simulations.toLocaleString()} simulations per move`;
        }
      }
      if (next.status !== 'playing' || next.takebackOffer) confirming = undefined;
    }
    if (boardChanged || takebackChanged) redrawActions();
    const moveText = JSON.stringify([next.status, next.seat, next.moves]);
    if (moveText !== movesDisplay) {
      movesDisplay = moveText;
      redrawMoves();
      const list = document.querySelector(roundMovesTag);
      if (list) {
        list.scrollTop = list.scrollHeight;
        if (endStatuses[next.status]) list.scrollLeft = list.scrollWidth;
      }
    }
    updatePlayerChat(next);
  }

  function describe(next: GameState): string {
    const side = next.position.turn === 'white' ? 'White' : 'Black';
    if (next.status === 'waiting')
      return `Waiting for ${next.guest === 'white' ? 'White' : 'Black'} to join.`;
    const turn =
      next.computer?.color === next.position.turn
        ? computerErrorRevision === next.revision
          ? 'HexChess Zero could not move. Retrying…'
          : 'HexChess Zero is thinking…'
        : next.seat === next.position.turn
          ? 'Your turn'
          : `${side} to move`;
    return next.check ? `${turn} · Check` : turn;
  }

  function refresh(): Promise<void> {
    if (openingRematch) return Promise.resolve();
    return (refreshInFlight ??= fetchState().finally(() => {
      refreshInFlight = undefined;
    }));
  }

  async function refreshAfterAction(): Promise<void> {
    // A poll started before the POST can still contain the previous position.
    await refreshInFlight;
    await refresh();
  }

  async function fetchState(): Promise<void> {
    try {
      const next = (await (await request(endpoint, 'GET', token, undefined, true)).json()) as GameState;
      if (state && next.revision < state.revision) return;
      if (state && !state.rematch && next.rematch) return openRematch(next.rematch);
      const first = !state;
      render(next);
      if (first) void refreshSpectators();
      const result = gameResult(next);
      status.classList.toggle('hex-result-status', !!result);
      status.textContent = result?.text ?? describe(next);
      if (queuedPremove && next.seat === next.position.turn && !busy) {
        const move = queuedPremove;
        queuedPremove = undefined;
        displayPosition();
        if (
          next.status === 'playing' &&
          next.destinations[move.from]?.includes(move.to) &&
          needsPromotion(next.position, move) === !!move.promotion
        )
          void sendMove(move, move.promotion);
      }
      if (next.seat && next.status === 'playing' && next.computer?.color === next.position.turn)
        void playComputer(next.revision);
    } catch {
      status.classList.remove('hex-result-status');
      status.textContent = 'Reconnecting to the game…';
    }
  }

  async function playComputer(revision: number): Promise<void> {
    if (computerPending || Date.now() < computerRetryAt) return;
    computerPending = true;
    try {
      await request(`${endpoint}/computer`, 'POST', token, { revision });
      computerErrorRevision = undefined;
    } catch {
      computerErrorRevision = revision;
      computerRetryAt = Date.now() + 3000;
    } finally {
      computerPending = false;
    }
    await refreshAfterAction();
  }

  function chooseMove(move: Move, ctrlKey: boolean): void {
    if (!state?.seat || state.status !== 'playing' || busy || replay || promotion.isOpen()) return;
    const color = state.seat;
    const pre = state.position.turn !== color;
    const select = (role?: Role) => {
      premoveChoice = undefined;
      if (pre && state?.position.turn !== color) {
        queuedPremove = { ...move, promotion: role };
        displayPosition();
      } else void sendMove(move, role);
    };
    if (!needsPromotion(state.position, move)) return select();

    if (queuedPremove) {
      queuedPremove = undefined;
      displayPosition();
    }
    if (autoQueenForPromotion(state.autoQueen ?? autoQueen, pre, ctrlKey)) {
      select('queen');
      return;
    }
    if (pre) premoveChoice = move;
    else board.setPosition(promotionPreview(boardPosition(state.position), move));
    promotion.show(move, color, select, () => {
      premoveChoice = undefined;
      displayPosition();
    });
  }

  function cancelPremove(): void {
    if (!queuedPremove) return;
    queuedPremove = undefined;
    displayPosition();
  }

  boardHost.addEventListener('contextmenu', cancelPremove);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) cancelPremove();
  });

  async function sendMove(move: Move, promotion?: Role): Promise<void> {
    if (!state || busy || replay || state.seat !== state.position.turn) return;
    busy = true;
    board.setPosition(movePreview(state.position, { ...move, promotion }));
    try {
      await request(`${endpoint}/move`, 'POST', token, { ...move, promotion, revision: state.revision });
      await refreshAfterAction();
    } catch {
      displayPosition();
      void refreshAfterAction();
      status.textContent = 'The move was rejected. Refreshing the position…';
    } finally {
      busy = false;
    }
  }

  async function gameAction(
    action: 'abort' | 'resign' | 'draw' | 'takeback-yes' | 'takeback-no',
  ): Promise<void> {
    if (!state || busy || !state.seat) return;
    busy = true;
    try {
      await request(`${endpoint}/action`, 'POST', token, { action, revision: state.revision });
      await refresh();
    } catch {
      status.textContent = 'That action is no longer available.';
    } finally {
      busy = false;
    }
  }

  function openRematch(rematch: NonNullable<GameState['rematch']>): void {
    if (openingRematch) return;
    sessionStorage.setItem(hexSeatKey(rematch.id), rematch.seat);
    openingRematch = true;
    location.assign(`/hex/game/${rematch.id}`);
  }

  async function askRematch(accept: boolean): Promise<void> {
    if (!state?.seat || busy) return;
    busy = true;
    redrawActions();
    try {
      const response = await request(`${endpoint}/rematch`, 'POST', token, {
        accept,
        revision: state.revision,
      });
      if (response.status === 200) openRematch((await response.json()) as NonNullable<GameState['rematch']>);
      else await refresh();
    } catch {
      await refresh();
      status.classList.remove('hex-result-status');
      status.textContent = 'Could not update the rematch offer.';
    } finally {
      busy = openingRematch;
      redrawActions();
    }
  }

  storage.make('reload-round-tabs').listen(site.reload);
  void refresh();
  connectRoundUpdates(id, refreshAfterAction);
  window.setInterval(() => void refreshSpectators(), 3000);
  window.setInterval(() => {
    if (firstMoveDeadline !== undefined) redrawExpiration();
  }, 250);
}

const root = document.querySelector<HTMLElement>('#hex-round');
const status = document.querySelector<HTMLElement>('#hex-status');
if (root?.dataset.tv) {
  const current = root.dataset.game ?? '';
  const checkChannel = async () => {
    if (!document.hidden) {
      try {
        const response = await request(`/tv/glinski/current?current=${current}`, 'GET');
        const { game } = (await response.json()) as { game: string | null };
        if (game && game !== current) location.reload();
      } catch {
        // The next check reconnects after a temporary network failure.
      }
    }
  };
  window.setInterval(() => void checkChannel(), 4000);
}
if (root && status) {
  if (root.dataset.game && root.dataset.waiting) setupWaiting(root.dataset.game, status, root);
  else if (root.dataset.game) setupGame(root.dataset.game, status, root);
  else if (!root.dataset.tv) setupCreate(document.querySelector<HTMLButtonElement>('#hex-create')!, status);
}

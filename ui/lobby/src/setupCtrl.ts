import { INITIAL_FEN } from 'chessops/fen';

import { type Prop, propWithEffect, toggle } from 'lib';
import { debounce } from 'lib/async';
import { variants } from 'lib/game/perf';
import { createHexChallenge } from 'lib/hexBoard/challenge';
import type { ColorChoice, ColorProp } from 'lib/setup/color';
import { timeModes, timeControlFromStoredValues, TimeControl } from 'lib/setup/timeControl';
import { storedJsonProp } from 'lib/storage';
import { alert, type Dialog } from 'lib/view';
import * as xhr from 'lib/xhr';

import type LobbyController from './ctrl';
import type { ForceSetupOptions, GameMode, GameType, SetupStore, SetupVariant } from './interfaces';
import setupModal from './view/setup/modal';

export const lobbyRatingWidth = 1000;

const getPerf = (variant: SetupVariant, tc: TimeControl): Perf =>
  variant === 'standard' || variant === 'fromPosition' || variant === 'glinski' ? tc.speed() : variant;

export default class SetupController {
  store: Record<GameType, Prop<SetupStore>>;
  gameType: GameType | null = null;
  lastValidFen = '';
  fenError = false;
  friendUser = '';
  loading = false;
  color: ColorProp;
  forced?: ForceSetupOptions;

  // Store props
  variant: Prop<SetupVariant>;
  fen: Prop<string>;
  gameMode: Prop<GameMode>;
  ratingMin: Prop<number>;
  ratingMax: Prop<number>;
  aiLevel: Prop<number>;
  private glinskiRating = -1500;

  variantMenuOpen = toggle(false);

  timeControl: TimeControl;

  constructor(readonly root: LobbyController) {
    this.color = propWithEffect('random', this.onPropChange);
    // Initialize stores with default props as necessary
    this.store = {
      hook: this.makeSetupStore('hook'),
      friend: this.makeSetupStore('friend'),
      ai: this.makeSetupStore('ai'),
    };
  }

  makeSetupStore = (gameType: GameType) => {
    const store = storedJsonProp<SetupStore>(
      `lobby.setup.${this.root.me?.username || 'anon'}.${gameType}`,
      () => ({
        variant: 'standard',
        fen: '',
        timeMode: gameType === 'hook' ? 'realTime' : 'unlimited',
        time: 5,
        increment: 3,
        days: 2,
        gameMode: gameType === 'ai' || !this.root.me ? 'casual' : 'rated',
        color: 'random',
        ratingMin: -lobbyRatingWidth,
        ratingMax: lobbyRatingWidth,
        aiLevel: 1,
      }),
    );
    const setup = store();
    if (gameType === 'hook' && setup.ratingMin === -500 && setup.ratingMax === 500)
      store({ ...setup, ratingMin: -lobbyRatingWidth, ratingMax: lobbyRatingWidth });
    return store;
  };

  private readonly loadPropsFromStore = (forceOptions?: ForceSetupOptions) => {
    const storeProps = this.store[this.gameType!]();
    // Load props from the store, but override any store values with values found in forceOptions
    const requestedVariant = forceOptions?.variant || storeProps.variant;
    const variant = requestedVariant === 'glinski' && !this.hexAllowed() ? 'standard' : requestedVariant;
    const storedTimeMode = forceOptions?.timeMode || storeProps.timeMode;
    const timeMode =
      variant !== 'glinski'
        ? storedTimeMode
        : this.gameType === 'hook'
          ? storedTimeMode === 'unlimited'
            ? 'realTime'
            : storedTimeMode
          : storedTimeMode === 'correspondence'
            ? 'unlimited'
            : storedTimeMode;
    this.variant = propWithEffect(variant, this.onDropdownChange);
    this.fen = this.propWithApply(forceOptions?.fen || storeProps.fen);
    const canChangeTimeMode = !!this.root.me || this.gameType !== 'hook';
    this.timeControl = timeControlFromStoredValues(
      propWithEffect(timeMode, this.onDropdownChange),
      canChangeTimeMode ? timeModes : ['realTime'],
      forceOptions?.time ?? storeProps.time,
      forceOptions?.increment ?? storeProps.increment,
      forceOptions?.days ?? storeProps.days,
      this.onPropChange,
      this.root.pools,
    );
    this.gameMode = this.propWithApply(forceOptions?.mode ?? storeProps.gameMode);
    this.ratingMin = this.propWithApply(storeProps.ratingMin);
    this.ratingMax = this.propWithApply(storeProps.ratingMax);
    this.aiLevel = this.propWithApply(storeProps.aiLevel);
    this.color(forceOptions?.color || storeProps.color || 'random');

    this.enforcePropRules();
    // Upon loading the props from the store, overriding with forced options, and enforcing rules,
    // immediately save them to the store. This way, the user can know that whatever they saw last
    // in the modal will be there when they open it at a later time.
    this.savePropsToStore();
  };

  private readonly enforcePropRules = () => {
    // reassign with this.propWithApply in this function to avoid calling this.onPropChange

    // replace underscores with spaces in FEN
    if (this.variant() === 'fromPosition' || this.isHexPosition())
      this.fen = this.propWithApply(this.fen().replace(/_/g, ' '));

    if (this.gameMode() === 'rated' && this.ratedModeDisabled()) {
      this.gameMode = this.propWithApply('casual');
    }

    this.ratingMin = this.propWithApply(Math.min(0, this.ratingMin()));
    this.ratingMax = this.propWithApply(Math.max(0, this.ratingMax()));
    if (this.ratingMin() === 0 && this.ratingMax() === 0) {
      this.ratingMax = this.propWithApply(50);
    }
  };

  private readonly savePropsToStore = (override: Partial<SetupStore> = {}) => {
    if (!this.gameType) return;

    // Don't persist position passed through URL
    const prevSetup = this.forced?.fen ? this.store[this.gameType]() : undefined;

    this.store[this.gameType]({
      variant: prevSetup?.variant ?? this.variant(),
      fen: prevSetup?.fen ?? this.fen(),
      timeMode: this.timeControl.mode(),
      time: this.timeControl.time(),
      increment: this.timeControl.increment(),
      days: this.timeControl.days(),
      gameMode: this.gameMode(),
      color: this.color(),
      ratingMin: this.ratingMin(),
      ratingMax: this.ratingMax(),
      aiLevel: this.aiLevel(),
      ...override,
    });
  };

  private readonly savePropsToStoreExceptRating = () =>
    this.gameType &&
    this.savePropsToStore({
      ratingMin: this.store[this.gameType]().ratingMin,
      ratingMax: this.store[this.gameType]().ratingMax,
    });

  private lobbyRating = () =>
    this.variant() === 'glinski' ? this.glinskiRating : this.root.data.ratingMap?.[this.selectedPerf()];
  myRating = () => Math.abs(this.lobbyRating() ?? 0);
  isProvisional = () => (this.lobbyRating() ?? -1) < 0;

  private readonly onPropChange = () => {
    if (this.isProvisional()) this.savePropsToStoreExceptRating();
    else this.savePropsToStore();
    this.dialog?.redraw();
  };

  private readonly onDropdownChange = () => {
    // Handle rating update here
    this.enforcePropRules();
    if (this.isProvisional()) {
      this.ratingMin(-lobbyRatingWidth);
      this.ratingMax(lobbyRatingWidth);
      this.savePropsToStoreExceptRating();
    } else {
      if (this.gameType) {
        this.ratingMin(this.store[this.gameType]().ratingMin);
        this.ratingMax(this.store[this.gameType]().ratingMax);
      }
      this.savePropsToStore();
    }
    this.dialog?.redraw();
  };

  private readonly propWithApply = <A>(value: A) => propWithEffect(value, this.onPropChange);

  openModal = async (
    gameType: Exclude<GameType, 'local'>,
    forceOptions?: ForceSetupOptions,
    friendUser?: string,
  ) => {
    this.root.leavePool();
    this.gameType = gameType;
    this.loading = false;
    this.fenError = false;
    this.lastValidFen = '';
    this.friendUser = friendUser || '';
    this.variantMenuOpen(false);
    this.forced = forceOptions;
    if (gameType === 'hook' && this.root.me && this.root.opts.hexEnabled) {
      const result = await xhr.json<{ rating: number }>('/hex/rating').catch(() => undefined);
      if (result) this.glinskiRating = result.rating;
    }
    this.loadPropsFromStore(forceOptions);
    this.dialog = await setupModal(this.root);
  };

  dialog?: Dialog;

  toggleVariantMenu = () => {
    this.variantMenuOpen.toggle();
    this.dialog?.redraw();
  };

  validateFen = debounce(() => {
    const fen = this.fen();
    if (!fen) return;
    if (this.isHexPosition()) {
      xhr
        .json<{ playable: boolean }>('/hex/editor/position', {
          method: 'POST',
          headers: { ...xhr.xhrHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fen }),
        })
        .then(
          state => {
            if (!this.isHexPosition() || this.fen() !== fen) return;
            this.fenError = !state.playable;
            this.lastValidFen = state.playable ? fen : '';
            this.dialog?.redraw();
          },
          () => {
            if (!this.isHexPosition() || this.fen() !== fen) return;
            this.fenError = true;
            this.dialog?.redraw();
          },
        );
      return;
    }
    xhr
      .text(
        xhr.url('/setup/validate-fen', {
          fen,
          strict: this.gameType === 'ai' ? 1 : undefined,
        }),
      )
      .then(
        () => {
          this.fenError = false;
          this.lastValidFen = fen;
          this.dialog?.redraw();
        },
        () => {
          this.fenError = true;
          this.dialog?.redraw();
        },
      );
  }, 300);

  hexZeroLevels = (): number[] => this.root.opts.hexZeroLevels ?? [];

  hexAllowed = (): boolean =>
    !!this.root.opts.hexEnabled &&
    (!this.forced?.variant || this.forced.variant === 'glinski') &&
    (this.gameType === 'hook' ||
      (this.gameType === 'friend' && !this.friendUser) ||
      (this.gameType === 'ai' && this.hexZeroLevels().length > 0));

  selectVariant = (variant: SetupVariant): void => {
    if (variant === 'glinski') {
      if (!this.hexAllowed()) return;
      if (this.gameType === 'hook' && this.timeControl.mode() === 'unlimited')
        this.timeControl.mode('realTime');
      else if (this.gameType !== 'hook' && this.timeControl.mode() === 'correspondence')
        this.timeControl.mode('unlimited');
    }
    this.variant(variant);
  };

  setupClock = (): TimeControl => {
    const tc = this.timeControl;
    return this.variant() === 'glinski'
      ? new TimeControl(
          tc.mode,
          this.gameType === 'hook'
            ? tc.modes.filter(mode => mode !== 'unlimited')
            : ['unlimited', 'realTime'],
          tc.timeV,
          tc.incrementV,
          tc.daysV,
          tc.presets,
        )
      : tc;
  };

  ratedModeDisabled = () =>
    (this.variant() === 'glinski' && this.gameType !== 'hook') ||
    // anonymous games cannot be rated
    !this.root.me ||
    this.timeControl.mode() === 'unlimited' ||
    (this.variant() === 'fromPosition' && this.fen() !== INITIAL_FEN) ||
    // variants with very low time cannot be rated
    (this.variant() !== 'standard' &&
      !(this.variant() === 'glinski' && this.timeControl.mode() === 'correspondence') &&
      this.timeControl.notForRatedVariant());

  selectedPerf = (): Perf => getPerf(this.variant(), this.timeControl);

  ratingRange = (): string => {
    const rating = this.myRating();
    return rating
      ? `${Math.max(400, rating + this.ratingMin())}-${Math.min(2900, rating + this.ratingMax())}`
      : '';
  };

  propsToFormData = (color: ColorChoice) =>
    xhr.form({
      variant: this.variant() === 'glinski' ? 1 : variants.findIndex(v => v === this.variant()) + 1,
      fen: this.variant() === 'fromPosition' ? this.fen() : undefined,
      timeMode: timeModes.findIndex(tm => tm === this.timeControl.mode()),
      time: this.timeControl.time().toString(),
      increment: this.timeControl.increment().toString(),
      days: this.timeControl.days().toString(),
      mode: this.gameMode() === 'casual' ? '0' : '1',
      ratingRange: this.ratingRange(),
      level: this.aiLevel().toString(),
      color,
    });

  isHexPosition = () => this.variant() === 'glinski' && !!this.forced?.fen;

  validFen = () =>
    this.isHexPosition()
      ? !this.fenError && this.lastValidFen === this.fen()
      : this.variant() !== 'fromPosition' || (!this.fenError && !!this.fen());

  valid = () =>
    this.validFen() && this.timeControl.valid(this.minimumTimeIfReal()) && this.validConstraints();

  private readonly invalid = <A>(forced: A | undefined, current: A) =>
    forced !== undefined && forced !== current;

  private readonly validConstraints = () => {
    if (this.forced) {
      if (this.invalid(this.forced.variant, this.variant())) return false;
      if (this.invalid(this.forced.mode, this.gameMode())) return false;
      if (this.invalid(this.forced.timeMode, this.timeControl.mode())) return false;
      if (this.invalid(this.forced.color, this.color())) return false;
      if (
        this.timeControl.mode() === 'correspondence' &&
        this.invalid(this.forced.days, this.timeControl.days())
      )
        return false;
      if (this.timeControl.mode() === 'realTime') {
        if (this.invalid(this.forced.time, this.timeControl.time())) return false;
        if (this.invalid(this.forced.increment, this.timeControl.increment())) return false;
      }
      if (this.invalid(this.forced.fen?.replace(/_/g, ' '), this.fen())) return false;
    }
    return true;
  };

  minimumTimeIfReal = () => (this.gameType === 'ai' && this.variant() === 'fromPosition' ? 1 : 0);

  submit = async () => {
    const color = this.color();
    const glinski = this.variant() === 'glinski';
    if (glinski && !this.hexAllowed()) return;
    if (glinski && this.gameType !== 'hook') {
      if (!this.valid() || this.loading) return;
      this.loading = true;
      this.dialog?.redraw();
      try {
        const timed = this.timeControl.isRealTime();
        await createHexChallenge(
          timed ? this.timeControl.time() : 0,
          timed ? this.timeControl.increment() : 0,
          color,
          this.gameType === 'ai' ? this.aiLevel() : undefined,
          this.isHexPosition() ? this.fen() : undefined,
        );
      } catch (_) {
        this.loading = false;
        this.dialog?.redraw();
        await alert('Could not create the hexagonal game. Please try again.');
      }
      return;
    }
    if (this.gameType === 'hook') this.root.setTab(this.timeControl.isRealTime() ? 'real_time' : 'seeks');
    this.loading = true;
    this.dialog?.redraw();

    let urlPath = `/setup/${this.gameType}`;
    if (this.gameType === 'hook') urlPath += `/${site.sri}`;
    const urlParams = {
      user: this.friendUser || undefined,
      variant: glinski ? 'glinski' : undefined,
    };
    let response;
    try {
      response = await xhr.textRaw(xhr.url(urlPath, urlParams), {
        method: 'post',
        body: this.propsToFormData(color),
      });
    } catch (_) {
      this.loading = false;
      this.dialog?.redraw();
      await alert('Sorry, we encountered an error while creating your game. Please try again.');
      return;
    }

    const { ok, redirected, url } = response;

    if (!ok) {
      const errs: Record<string, string> = await response.json();
      await alert(
        errs
          ? Object.keys(errs)
              .map(k => `${k}: ${errs[k]}`)
              .join('\n')
          : 'Invalid setup',
      );
      if (response.status === 403) {
        // 403 FORBIDDEN closes this modal because challenges to the recipient
        // will not be accepted.  see friend() in controllers/Setup.scala
        this.dialog?.close();
      }
    } else if (redirected) {
      location.href = url;
    } else {
      this.loading = false;
      this.dialog?.close();
      if (this.gameType === 'hook') {
        if (this.timeControl.isRealTime()) this.root.onHookCreate(await response.json());
        else void this.root.fetchSeeks();
      }
    }
  };
}

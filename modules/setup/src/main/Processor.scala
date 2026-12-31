package lila.setup

import lila.common.Bus
import lila.core.id.SessionId
import lila.core.perf.UserWithPerfs
import lila.lobby.{ Seek, SetupBus }

final private[setup] class Processor(
    gameApi: lila.core.game.GameApi,
    gameRepo: lila.core.game.GameRepo,
    userApi: lila.core.user.UserApi,
    onStart: lila.core.game.OnStart
)(using Executor, lila.core.game.IdGenerator, lila.core.game.NewPlayer):

  def ai(config: AiConfig)(using me: Option[Me]): Fu[Pov] = for
    me <- me.map(_.value).traverse(userApi.withPerf(_, config.perfType))
    pov <- config.pov(me)
    _ <- gameRepo.insertDenormalized(pov.game)
    _ = onStart.exec(pov.gameId)
  yield pov

  def apiAi(config: ApiAiConfig)(using me: Me): Fu[Pov] = for
    me <- userApi.withPerf(me, config.perfType)
    pov <- config.pov(me.some)
    _ <- gameRepo.insertDenormalized(pov.game)
    _ = onStart.exec(pov.gameId)
  yield pov

  def hook(
      config: HookConfig,
      sri: lila.core.socket.Sri,
      sid: Option[SessionId],
      blocking: lila.core.pool.Blocking,
      glinski: Boolean = false,
      glinskiPerf: Option[lila.core.perf.Perf] = None
  )(using me: Option[UserWithPerfs]): Fu[Processor.HookResult] =
    import Processor.HookResult.*
    config.hook(sri, me, sid, blocking) match
      case Left(hook) if glinski && config.rated.yes &&
          (!hook.isAuth || hook.lame || hook.clock.limitSeconds.value < 30 && hook.clock.incrementSeconds.value == 0 ||
            hook.clock.limitSeconds.value == 0 && hook.clock.incrementSeconds.value < 2) =>
        fuccess(Refused)
      case Left(hook) =>
        fuccess:
          val configured =
            if glinski then hook.copy(
              variant = chess.variant.Standard.id,
              rated = config.rated,
              color = lila.lobby.TriColor.Random,
              glinski = true,
              user = hook.user.map(u => glinskiPerf.fold(u)(u.withGlinskiPerf))
            )
            else hook
          Bus.pub(SetupBus.AddHook(configured))
          Created(configured.id)
      case Right(Some(seek)) if glinski && seek.daysPerTurn.isDefined &&
          (config.rated.no || !seek.user.marks.lame) =>
        createSeekIfAllowed(seek.copy(
          variant = chess.variant.Standard.id,
          glinski = Some(true),
          user = glinskiPerf.fold(seek.user)(seek.user.withGlinskiPerf)
        ), seek.user.id)
      case Right(_) if glinski => fuccess(Refused)
      case Right(Some(seek)) => me.fold(fuccess(Refused))(u => createSeekIfAllowed(seek, u.id))
      case _ => fuccess(Refused)

  def createSeekIfAllowed(seek: Seek, owner: UserId): Fu[Processor.HookResult] =
    gameApi.countNowPlaying(owner).map { nbPlaying =>
      import Processor.HookResult.*
      if lila.core.game.maxPlaying <= nbPlaying
      then Refused
      else
        Bus.pub(SetupBus.AddSeek(seek))
        Created(seek.id)
    }

object Processor:

  enum HookResult:
    case Created(id: String)
    case Refused

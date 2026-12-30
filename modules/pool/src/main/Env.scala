package lila.pool

import com.softwaremill.macwire.*

@Module
final class Env(
    userApi: lila.core.user.UserApi,
    gameRepo: lila.core.game.GameRepo,
    newPlayer: lila.core.game.NewPlayer,
    idGenerator: lila.core.game.IdGenerator,
    hasCurrentPlayban: lila.core.playban.HasCurrentPlayban,
    rageSitOf: lila.core.playban.RageSitOf,
    socketKit: lila.core.socket.SocketKit,
    glinskiGame: GlinskiPoolGame
)(using Executor, org.apache.pekko.actor.ActorSystem, Scheduler):

  private val hookThieve = wire[HookThieve]

  val onStart = (gameId: GameId) => lila.common.Bus.pub(lila.core.game.GameStart(gameId))

  private val gameStarter = wire[GameStarter]

  private val configs = PoolList.all ::: (if glinskiGame.enabled then PoolList.glinski else Nil)

  val api = wire[PoolApi]

  export PoolList.isClockCompatible

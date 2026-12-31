package lila.lobby

import chess.{ ByColor, Game as ChessGame }

import lila.core.socket.Sri
import lila.core.user.GameUsers

final private class Biter(
    userApi: lila.core.user.UserApi,
    gameRepo: lila.core.game.GameRepo,
    newPlayer: lila.core.game.NewPlayer,
    glinskiGame: GlinskiLobbyGame
)(using Executor)(using idGenerator: lila.core.game.IdGenerator):

  def apply(hook: Hook, sri: Sri, user: Option[LobbyUser]): Fu[JoinHook | JoinGlinskiHook] =
    if !canJoin(hook, user) then fufail(s"$user cannot bite hook $hook")
    else if hook.glinski then
      for
        ownerColor <- assignCreatorColor(hook.userId, user.map(_.id), hook.color)
        owner = hook.user.map(u => GlinskiPlayer(u.id, u.username))
        opponent = user.map(u => GlinskiPlayer(u.id, u.username))
        players = ownerColor.fold(ByColor(owner, opponent), ByColor(opponent, owner))
        urls <- glinskiGame.start(hook.clock, players, ownerColor, hook.rated)
      yield JoinGlinskiHook(sri, hook, urls, ownerColor)
    else join(hook, sri, user)

  def apply(seek: Seek, user: LobbyUser): Fu[JoinSeek] =
    if canJoin(seek, user)
    then join(seek, user)
    else fufail(s"$user cannot join seek $seek")

  def joinGlinski(seek: Seek, user: LobbyUser): Fu[JoinGlinskiSeek] =
    for
      days <- fuccess(seek.daysPerTurn).orFail("Missing correspondence time control")
      color <- assignCreatorColor(Some(seek.user.id), Some(user.id), TriColor.Random)
      owner = Some(GlinskiPlayer(seek.user.id, seek.user.username))
      opponent = Some(GlinskiPlayer(user.id, user.username))
      id <- glinskiGame.startCorrespondence(days, color.fold(ByColor(owner, opponent), ByColor(opponent, owner)), color, seek.rated)
    yield JoinGlinskiSeek(user.id, seek, id)

  private def join(hook: Hook, sri: Sri, lobbyUserOption: Option[LobbyUser]): Fu[JoinHook] =
    for
      users <- userApi.gamePlayersAny(ByColor(lobbyUserOption.map(_.id), hook.userId), hook.perfType)
      (joiner, owner) = users.toPair
      ownerColor <- assignCreatorColor(owner.map(_.id), joiner.map(_.id), hook.color)
      game <- idGenerator.withUniqueId:
        makeGame(
          hook,
          ownerColor.fold(ByColor(owner, joiner), ByColor(joiner, owner))
        )
      _ <- gameRepo.insertDenormalized(game)
    yield
      lila.mon.lobby.hook.join.increment()
      JoinHook(sri, hook, game, ownerColor)

  private def join(seek: Seek, lobbyUser: LobbyUser): Fu[JoinSeek] =
    for
      users <- userApi
        .gamePlayersLoggedIn(ByColor(lobbyUser.id, seek.user.id), seek.perfType)
        .orFail(s"No such seek users: $seek")
      (joiner, owner) = users.toPair
      ownerColor <- assignCreatorColor(owner.id.some, joiner.id.some, TriColor.Random)
      game <- idGenerator.withUniqueId:
        makeGame(
          seek,
          ownerColor.fold(ByColor(owner, joiner), ByColor(joiner, owner)).map(some)
        )
      _ <- gameRepo.insertDenormalized(game)
    yield JoinSeek(joiner.id, seek, game, ownerColor)

  private def assignCreatorColor(
      creator: Option[UserId],
      joiner: Option[UserId],
      color: TriColor
  ): Fu[Color] =
    color match
      case TriColor.Random => userApi.firstGetsWhite(creator, joiner).map(Color.fromWhite)
      case fixed =>
        creator.foreach(userApi.incColor(_, fixed.resolve()))
        fuccess(fixed.resolve())

  private def makeGame(hook: Hook, users: GameUsers) = lila.core.game
    .newGame(
      chess = ChessGame(
        position = hook.realVariant.initialPosition,
        clock = hook.clock.toClock.some
      ),
      players = users.mapWithColor(newPlayer.apply),
      rated = hook.rated,
      source = lila.core.game.Source.Lobby,
      pgnImport = None
    )
    .start

  private def makeGame(seek: Seek, users: GameUsers) = lila.core.game
    .newGame(
      chess = ChessGame(
        position = seek.realVariant.initialPosition,
        clock = none
      ),
      players = users.mapWithColor(newPlayer.apply),
      rated = seek.rated,
      source = lila.core.game.Source.Lobby,
      daysPerTurn = seek.daysPerTurn,
      pgnImport = None
    )
    .start

  def canJoin(hook: Hook, user: Option[LobbyUser]): Boolean =
    hook.isAuth == user.isDefined && user.forall: u =>
      u.marks.lame == hook.lame &&
        !hook.userId.contains(u.id) &&
        !hook.userId.so(u.blocking.value.contains) &&
        !hook.user.so(_.blocking).value.contains(u.id) &&
        hook.ratingRangeOrDefault.contains(u.ratingAt(hook.perfType))

  def canJoin(seek: Seek, user: LobbyUser): Boolean =
    seek.user.id != user.id &&
      (user.marks.lame == seek.user.marks.lame) &&
      !(user.blocking.value contains seek.user.id) &&
      !(seek.user.blocking.value contains user.id) &&
      seek.realRatingRange.forall:
        _.contains(user.ratingAt(seek.perfType))

  def showHookTo(hook: Hook, member: LobbySocket.Member): Boolean =
    hook.sri == member.sri || canJoin(hook, member.user)

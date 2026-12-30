package lila.app
package mashup

import play.api.data.FormBinding
import play.api.i18n.Lang
import play.api.mvc.Request
import scalalib.paginator.Paginator

import lila.app.hex.HexGames
import lila.core.game.Game
import lila.core.user.User
import lila.db.dsl.{ *, given }
import lila.game.{ GameFilter, Query }

final class ProfileGameHistory(
    hexGames: HexGames,
    gameRepo: lila.game.GameRepo,
    standard: GameFilterMenu.PaginatorBuilder,
    gameProxyRepo: lila.round.GameProxyRepo
)(using Executor):
  import ProfileGameHistory.*

  private val games = hexGames.collection

  private def hexFilter(user: UserId, viewer: Option[UserId], filter: GameFilter): Bdoc =
    val players = if filter == GameFilter.me then
      bdoc("historyUids" -> bdoc("$all" -> (user :: viewer.toList)))
    else bdoc("historyUids" -> user)
    val visibility = if viewer.contains(user) then bdoc() else bdoc("archive.public" -> true)
    players ++ visibility ++ bdoc("archiveAt" -> bdoc("$exists" -> true)) ++ (filter match
      case GameFilter.rated => bdoc("archive.rated" -> true)
      case GameFilter.win => bdoc("archive.winnerId" -> user)
      case GameFilter.loss =>
        bdoc("archive.winner" -> bdoc("$exists" -> true), "archive.winnerId" -> bdoc("$ne" -> user))
      case GameFilter.draw => bdoc("archive.status" -> "draw")
      case _ => bdoc())

  def counts(user: UserId, viewer: Option[UserId], detailed: Boolean): Fu[Counts] =
    if !hexGames.enabled then fuccess(Counts.empty)
    else
      val filters = if detailed then
        List(GameFilter.all, GameFilter.rated, GameFilter.win, GameFilter.loss, GameFilter.draw) :::
          (if viewer.exists(_ != user) then List(GameFilter.me) else Nil)
      else List(GameFilter.all)
      filters.parallel(filter => games.countSel(hexFilter(user, viewer, filter)).map(filter -> _))
        .map(pairs => Counts(pairs.toMap))

  def page(
      user: User,
      nbs: UserInfo.NbGames,
      filter: GameFilter,
      hexOnly: Boolean,
      page: Int
  )(using Request[?], FormBinding, Lang)(using me: Option[Me]): Fu[Paginator[Entry]] =
    val viewer = me.map(_.userId)
    val nativeQuery = filter match
      case GameFilter.all => Some(Query.started(user.id))
      case GameFilter.rated => Some(Query.rated(user.id))
      case GameFilter.win => Some(Query.win(user.id))
      case GameFilter.loss => Some(Query.loss(user.id))
      case GameFilter.draw => Some(Query.draw(user.id))
      case GameFilter.me => viewer.map(id => Query.opponents(List(user.id, id)))
      case _ => None
    val hexCount = nbs.hex(filter)
    if !hexOnly && (hexCount == 0 || nativeQuery.isEmpty) then
      standard(user, nbs.some, filter, page).map(_.mapResults[Entry](identity))
    else
      val max = MaxPerPage(12)
      val limit = page * max.value
      val offset = limit - max.value
      val hexQuery = hexFilter(user.id, viewer, filter)
      val stdQuery = nativeQuery.ifTrue(!hexOnly)
      val ca = lila.game.Game.BSONFields.createdAt
      def keys(coll: Coll, query: Bdoc, date: String, isHex: Boolean): Fu[List[Key]] =
        coll.find(query, bdoc(date -> true).some)
          .sort(bdoc(date -> -1, "_id" -> -1)).cursor[Bdoc]().list(limit)
          .map(_.flatMap(doc => for
            id <- doc.getAsOpt[String]("_id")
            at <- doc.getAsOpt[Instant](date)
          yield Key(id, at, isHex)))
      val standardKeys = stdQuery.so(query => keys(gameRepo.coll, query, ca, false))
      val hexKeys = keys(games, hexQuery, "archiveAt", true)
      for
        (normal, hex) <- standardKeys.zip(hexKeys)
        selected = (normal ::: hex).sortWith { (a, b) =>
          if a.at == b.at then a.id > b.id else a.at.isAfter(b.at)
        }.slice(offset, limit)
        (hexIds, standardIds) = selected.partition(_.isHex)
        fromDb <- gameRepo.gamesFromSecondary(standardIds.map(key => GameId(key.id)))
        classic <- if filter == GameFilter.all then gameProxyRepo.upgradeIfPresent(fromDb) else fuccess(fromDb)
        archived <- hexIds.nonEmpty.so:
          games.find(inIds(hexIds.map(_.id)) ++ hexQuery).cursor[Bdoc]().list(max.value)
            .map(_.flatMap(Archived.read))
      yield
        val standardById = classic.mapBy(_.id.value)
        val hexById = archived.mapBy(_.id)
        val rows = selected.flatMap[Entry] { key =>
          if key.isHex then hexById.get(key.id) else standardById.get(key.id)
        }
        val nativeCount = stdQuery.so(_ => GameFilterMenu.cachedNbOf(user, nbs.some, filter).getOrElse(0))
        Paginator.fromResults(rows, nativeCount + hexCount, page, max)

object ProfileGameHistory:
  type Entry = Game | Archived
  private case class Key(id: String, at: Instant, isHex: Boolean)

  final case class Counts(byFilter: Map[GameFilter, Int]):
    def apply(filter: GameFilter): Int = byFilter.getOrElse(filter, 0)
    def total: Int = apply(GameFilter.all)

  object Counts:
    val empty = Counts(Map.empty)
    given alleycats.Zero[Counts] = alleycats.Zero(empty)

  final case class Archived(
      id: String,
      date: Option[Instant],
      accounts: chess.ByColor[Option[UserId]],
      clock: Option[String],
      position: String,
      status: String,
      winner: Option[chess.Color],
      rated: Boolean,
      computer: Option[Int],
      guest: chess.Color
  ):
    def colorOf(user: UserId): chess.Color = chess.Color.fromWhite(accounts.white.contains(user))
    def url(user: UserId): String = s"/hex/game/$id" + (if colorOf(user).white then "" else "?flip=1")

  object Archived:
    def read(doc: Bdoc): Option[Archived] =
      for
        id <- doc.getAsOpt[String]("_id")
        archive <- doc.getAsOpt[Bdoc]("archive")
        status <- archive.getAsOpt[String]("status")
        position <- doc.getAsOpt[String]("position")
      yield
        val clock = for
          data <- doc.getAsOpt[Bdoc]("clock")
          initial <- data.getAsOpt[Long]("initial")
          increment <- data.getAsOpt[Long]("increment")
        yield s"${BigDecimal(initial / 60000d).bigDecimal.stripTrailingZeros.toPlainString}+${increment / 1000}"
        Archived(
          id,
          doc.getAsOpt[Instant]("archiveAt").filter(_ != java.time.Instant.EPOCH),
          HexGames.accounts(doc),
          clock,
          position,
          status,
          archive.getAsOpt[String]("winner").map(side => chess.Color.fromWhite(side == "white")),
          archive.getAsOpt[Boolean]("rated").contains(true),
          doc.getAsOpt[Int]("zeroLevel"),
          chess.Color.fromWhite(doc.getAsOpt[String]("guest").contains("white"))
        )

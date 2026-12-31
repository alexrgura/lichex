package lila.app
package mashup

import play.api.data.FormBinding
import play.api.i18n.Lang
import play.api.mvc.Request
import play.api.libs.json.{ JsArray, Json }
import reactivemongo.api.Cursor
import scalalib.json.SafeJsonStr
import scalalib.paginator.Paginator

import lila.app.hex.HexGames
import lila.core.game.Game
import lila.core.user.User
import lila.db.dsl.{ *, given }
import lila.game.{ GameFilter, Query }
import lila.perfStat.{ PerfStat, PerfStatData }
import lila.rating.PerfType
import lila.rating.Perf.given
import lila.rating.Glicko.glickoHandler

final class ProfileGameHistory(
    hexGames: HexGames,
    gameRepo: lila.game.GameRepo,
    standard: GameFilterMenu.PaginatorBuilder,
    gameProxyRepo: lila.round.GameProxyRepo,
    perfStatApi: lila.perfStat.PerfStatApi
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

  def performance(username: UserStr, viewer: Option[UserId])(using Option[Me]): Fu[Option[Performance]] =
    hexGames.enabled.so:
      perfStatApi.visibleUser(username, PerfKey.glinski).flatMap(_.traverse { user =>
        val init = PerfStat.init(user.id, PerfType.Glinski)
        val filter = hexFilter(user.id, viewer, GameFilter.all)
        val projection = bdoc(
          "accounts" -> true,
          "archive" -> true,
          "archiveAt" -> true,
          "createdAt" -> true,
          "ratingStart" -> true,
          "ratingProvisional" -> true,
          "ratingResult" -> true
        )
        val records = games.find(filter, projection.some).sort(bdoc("archiveAt" -> 1, "_id" -> 1))
          .cursor[Bdoc]().foldWhile(PerformanceDigest(init, Map.empty)) { (digest, doc) =>
            Cursor.Cont(digest.add(doc, user.id))
          }
        records.zip(hexGames.perf(user.id)).flatMap { (digest, perf) =>
          val updated = user.copy(perfs = user.perfs.copy(glinski = perf))
          perfStatApi.decorate(updated, digest.stats).map(data => Performance(data, digest.points))
        }
      })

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

  final case class Performance(data: PerfStatData, points: JsArray):
    def chart: Option[SafeJsonStr] = Option.when(points.value.nonEmpty):
      scalalib.json.Json.safeStringify(Json.arr(Json.obj("name" -> PerfKey.glinski.value, "points" -> points)))

  private case class PerformanceDigest(
      stats: PerfStat,
      days: Map[java.time.LocalDate, (Int, chess.IntRating)]
  ):
    def add(doc: Bdoc, user: UserId): PerformanceDigest =
      val players = HexGames.accounts(doc)
      val color = chess.Color.fromWhite(players.white.contains(user))
      val side = color.name
      val opponent = !color
      val archive = doc.getAsOpt[Bdoc]("archive").get
      val id = GameId(doc.getAsOpt[String]("_id").get)
      val end = ratingRecord(doc, "ratingResult", color)
      val started = doc.getAsOpt[Instant]("createdAt")
      val finished = archive.getAsOpt[Instant]("finishedAt").orElse(end.flatMap(_.latest))
      val duration = for
        from <- started
        to <- archive.getAsOpt[Instant]("finishedAt")
        seconds = java.time.Duration.between(from, to).getSeconds
        if seconds >= 0 && seconds <= Int.MaxValue
      yield seconds.toInt
      val game = PerfStat.GameRecord(
        id,
        started,
        finished.orElse(doc.getAsOpt[Instant]("archiveAt").filter(_ != java.time.Instant.EPOCH)),
        archive.getAsOpt[String]("winner").map(_ == side),
        end.filter(_ => GameRating.read(doc, color).exists(!_.provisional)).map(_.intRating),
        players(opponent),
        GameRating.read(doc, opponent).filterNot(_.provisional).map(_.rating),
        archive.getAsOpt[Boolean]("rated").contains(true),
        seconds = duration
      )
      val points = end.flatMap(p => p.latest.map(at => at.date -> (p.nb -> p.intRating))) match
        case Some((date, value)) if days.get(date).forall(_._1 < value._1) => days.updated(date, value)
        case _ => days
      copy(stats = stats.agg(game), days = points)

    def points: JsArray = JsArray(days.toList.sortBy(_._1.toEpochDay).map { (date, value) =>
      Json.arr(date.getYear, date.getMonthValue - 1, date.getDayOfMonth, value._2.value)
    })

  private def ratingRecord(doc: Bdoc, field: String, side: chess.Color) =
    doc.getAsOpt[Bdoc](field).flatMap(_.getAsOpt[lila.core.perf.Perf](side.name))

  private def storedProvisional(doc: Bdoc, field: String, side: chess.Color) =
    doc.getAsOpt[Bdoc](field).flatMap(_.getAsOpt[Bdoc](side.name))
      .flatMap(_.getAsOpt[chess.rating.glicko.Glicko]("gl")).forall(_.provisional.yes)

  final case class GameRating(rating: chess.IntRating, provisional: Boolean, diff: Option[chess.rating.IntRatingDiff])

  object GameRating:
    def read(doc: Bdoc, side: chess.Color): Option[GameRating] =
      ratingRecord(doc, "ratingStart", side).map { perf =>
        val provisional = doc.getAsOpt[Bdoc]("ratingProvisional").flatMap(_.getAsOpt[Boolean](side.name))
          .getOrElse(storedProvisional(doc, "ratingStart", side))
        val diff = doc.getAsOpt[Bdoc]("ratingResult").flatMap(_.getAsOpt[Int](s"${side.name}Diff"))
        GameRating(perf.intRating, provisional, diff.map(chess.rating.IntRatingDiff.apply))
      }

  final case class Archived(
      id: String,
      date: Option[Instant],
      accounts: chess.ByColor[Option[UserId]],
      ratings: chess.ByColor[Option[GameRating]],
      clock: Option[String],
      daysPerTurn: Option[Int],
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
          chess.ByColor(GameRating.read(doc, chess.Color.White), GameRating.read(doc, chess.Color.Black)),
          clock,
          doc.getAsOpt[Int]("daysPerTurn"),
          position,
          status,
          archive.getAsOpt[String]("winner").map(side => chess.Color.fromWhite(side == "white")),
          archive.getAsOpt[Boolean]("rated").contains(true),
          doc.getAsOpt[Int]("zeroLevel"),
          chess.Color.fromWhite(doc.getAsOpt[String]("guest").contains("white"))
        )

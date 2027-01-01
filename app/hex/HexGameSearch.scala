package lila.app.hex

import java.time.ZoneOffset

import scalalib.paginator.Paginator

import lila.app.{ *, given }
import lila.app.mashup.ProfileGameHistory.Archived
import lila.db.dsl.*
import lila.gameSearch.{ Fields, SearchData }

object HexGameSearch:
  private val statuses = Map(
    "checkmate" -> chess.Status.Mate,
    "stalemate" -> chess.Status.Stalemate,
    "resigned" -> chess.Status.Resign,
    "timeout" -> chess.Status.Outoftime,
    "draw" -> chess.Status.Draw
  )

  private val durationMillis = bdoc("$subtract" -> barr("$archive.finishedAt", "$archiveAt"))

  def page(games: Coll, data: SearchData, page: Int)(using Executor): Fu[Paginator[Archived]] =
    val selector = query(data)
    val max = MaxPerPage(12)
    val direction = if data.sortOrDefault.order == "asc" then 1 else -1
    val field = data.sortOrDefault.field match
      case Fields.averageRating => "explorerRating"
      case Fields.turns => "explorerPlies"
      case _ => "archiveAt"
    val sort = if field == "archiveAt" then bdoc(field -> direction, "_id" -> direction)
      else bdoc(field -> direction, "archiveAt" -> direction, "_id" -> direction)
    // The archive's result row needs the final board and player data, not the Explorer index.
    val projection = bdoc("explorer" -> false, "moves" -> false, "white" -> false, "black" -> false)
    Paginator(new lila.db.paginator.Adapter[Bdoc](games, selector, projection.some, sort), page, max)
      .map(result => Paginator.fromResults(
        result.currentPageResults.flatMap(Archived.read), result.nbResults, page, max
      ))

  private def query(data: SearchData): Bdoc =
    val p = data.players
    def range(field: String, min: Option[Int], max: Option[Int]): Bdoc =
      if min.isDefined || max.isDefined then bdoc(field -> bdoc("$gte" -> min, "$lte" -> max)) else bdoc()
    val dates = if data.dateMin.isDefined || data.dateMax.isDefined then
      bdoc("archiveAt" -> bdoc(
        "$gte" -> data.dateMin.map(_.atStartOfDay(ZoneOffset.UTC).toInstant),
        "$lt" -> data.dateMax.map(_.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant)
      ))
    else bdoc()
    val players = List(p.a, p.b).flatten.distinct
    val users = if players.nonEmpty then bdoc("historyUids" -> bdoc("$all" -> players.map(_.value))) else bdoc()
    val loser = p.cleanLoser.fold(bdoc()): id =>
      bdoc("archive.winner" -> bdoc("$exists" -> true), "$or" -> List(
        bdoc("accounts.white" -> id.value, "archive.winner" -> "black"),
        bdoc("accounts.black" -> id.value, "archive.winner" -> "white")
      ))
    val duration = List(
      data.durationMin.map(value => bdoc("$gte" -> barr(durationMillis, value * 1000L))),
      data.durationMax.map(value => bdoc("$lte" -> barr(durationMillis, value * 1000L)))
    ).flatten
    val durationFilter = if duration.isEmpty then bdoc()
      else bdoc("archive.finishedAt" -> bdoc("$exists" -> true)) ++ expr(bdoc("$and" -> duration))
    val unsupported = data.hasAi.contains(1) || data.aiLevelMin.isDefined || data.aiLevelMax.isDefined ||
      data.analysed.contains(true) || data.source.exists(_ != lila.core.game.Source.Lobby.id)
    val status = data.status.map(id => statuses.collect { case (key, value) if value.id == id => key }.toList)
    val winnerColor = data.winnerColor.map(color => if color == 1 then "white" else "black")
    val clauses = List(
      HexExplorer.publicGames, dates, users, loser, durationFilter,
      range("explorerRating", data.ratingMin, data.ratingMax),
      range("explorerPlies", data.turnsMin, data.turnsMax),
      bdoc(
        "explorerSpeed" -> data.speed,
        "archive.rated" -> data.mode.map(_ == 1),
        "archive.winner" -> winnerColor,
        "archive.status" -> status.map(values => bdoc("$in" -> values)),
        "archive.winnerId" -> p.cleanWinner.map(_.value),
        "accounts.white" -> p.cleanWhite.map(_.value),
        "accounts.black" -> p.cleanBlack.map(_.value),
        "clock.initial" -> data.clockInit.map(_.toLong * 1000),
        "clock.increment" -> data.clockInc.map(_.toLong * 1000)
      ),
      if unsupported then bdoc("_id" -> bdoc("$exists" -> false)) else bdoc()
    )
    bdoc("$and" -> clauses.filterNot(_.isEmpty))

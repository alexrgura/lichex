package lila.app.hex

import play.api.libs.json.{ JsObject, Json }

import lila.app.{ *, given }
import lila.core.hex.{ Glinski, HexFen }
import lila.db.dsl.*

object HexExplorer:
  case class Player(name: Option[String], rating: Option[Int])
  case class Game(
      id: String, white: Player, black: Player, winner: Option[String],
      date: Option[Instant], ply: Option[Int], san: Option[String]
  ):
    def result = winner.fold("½–½")(side => if side == "white" then "1–0" else "0–1")
    def url = s"/hex/game/$id/analysis" + ply.fold("")(p => s"#$p")

  given play.api.libs.json.OWrites[Player] = Json.writes[Player]
  given play.api.libs.json.OWrites[Game] = Json.writes[Game]

  val publicGames = bdoc(
    "archive.public" -> true,
    "archive.status" -> bdoc("$in" -> HexGames.finishedStatuses.toList),
    "moves.0" -> bdoc("$exists" -> true)
  )

  val summaryFields = bdoc(
    "accounts" -> true,
    "archive" -> true,
    "archiveAt" -> true,
    "ratingStart" -> true,
    "guest" -> true,
    "zeroLevel" -> true
  )

  // The board, turn and usable en passant right determine the position.
  // Move counters are intentionally excluded, so transpositions share an entry.
  def key(position: Glinski.Position): String =
    val ep = position.enPassant.filter: ep =>
      Glinski.destinations(position).exists: (from, targets) =>
        position.pieces(from).role == "pawn" && targets.contains(ep.to)
    HexFen.State(position.copy(enPassant = ep), 0, 1).fen.stripSuffix(" 0 1")

  def index(game: Bdoc): Bdoc =
    import Glinski.given
    val start = game.getAsOpt[String]("initialFen").flatMap(HexFen.read).getOrElse(HexFen.initial)
    val entries = scala.collection.mutable.LinkedHashMap.empty[String, Bdoc]
    val moves = game.getAsOpt[List[String]]("moves").getOrElse(Nil)
    val end = moves.iterator.zipWithIndex.foldLeft(Option(start.position)) { case (position, (record, ply)) =>
      for
        before <- position
        move <- scala.util.Try(Json.parse(record)).toOption.flatMap(_.asOpt[Glinski.Move])
        after <- Glinski.replay(before, move)
      yield
        val fen = key(before)
        entries.getOrElseUpdate(fen, bdoc(
          "fen" -> fen,
          "uci" -> HexFen.writeMove(move),
          "san" -> HexFen.notation(HexFen.State(before, 0, 1), move, HexFen.State(after, 0, 1)),
          "ply" -> ply
        ))
        after
    }
    end.foreach { position =>
      val fen = key(position)
      entries.getOrElseUpdate(fen, bdoc("fen" -> fen, "ply" -> moves.size))
    }
    bdoc("explorerIndexed" -> true, "explorer" -> entries.values.toList)

  def moves(games: Coll, fen: String)(using Executor): Fu[List[JsObject]] =
    games.aggregateList(512): framework =>
      import framework.*
      Match(publicGames ++ bdoc("explorer.fen" -> fen)) -> List(
        Project(bdoc(
          "entry" -> bdoc("$first" -> bdoc("$filter" ->
            bdoc("input" -> "$explorer", "as" -> "entry", "cond" -> bdoc("$eq" -> barr("$$entry.fen", fen))))),
          "winner" -> "$archive.winner"
        )),
        Match(bdoc("entry.uci" -> bdoc("$exists" -> true))),
        PipelineOperator(bdoc("$group" -> bdoc(
          "_id" -> "$entry.uci",
          "san" -> bdoc("$first" -> "$entry.san"),
          "white" -> bdoc("$sum" -> bdoc("$cond" -> barr(bdoc("$eq" -> barr("$winner", "white")), 1, 0))),
          "black" -> bdoc("$sum" -> bdoc("$cond" -> barr(bdoc("$eq" -> barr("$winner", "black")), 1, 0))),
          "total" -> bdoc("$sum" -> 1)
        ))),
        Sort(Descending("total"), Ascending("_id")),
        Limit(512)
      )
    .map(_.flatMap { row =>
      for
        uci <- row.getAsOpt[String]("_id")
        san <- row.getAsOpt[String]("san")
        total <- row.getAsOpt[Int]("total")
        white <- row.getAsOpt[Int]("white")
        black <- row.getAsOpt[Int]("black")
      yield Json.obj("uci" -> uci, "san" -> san, "white" -> white, "black" -> black, "draws" -> (total - white - black))
    })

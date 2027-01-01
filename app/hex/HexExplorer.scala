package lila.app.hex

import play.api.libs.json.{ JsObject, Json }

import lila.app.*
import lila.rating.Perf.given
import lila.core.hex.{ Glinski, HexFen }
import lila.db.dsl.*

object HexExplorer:
  case class Player(name: Option[String], rating: Option[Int])
  case class Game(
      id: String, white: Player, black: Player, winner: Option[String],
      date: Option[Instant], ply: Option[Int], san: Option[String], speed: Option[String]
  ):
    def result = winner.fold("½–½")(side => if side == "white" then "1–0" else "0–1")
    def url = s"/hex/game/$id/analysis" + ply.fold("")(p => s"#$p")

  given play.api.libs.json.OWrites[Player] = Json.writes[Player]
  given play.api.libs.json.OWrites[Game] = Json.writes[Game]

  private val speeds = lila.gameSearch.FormHelpers.glinskiSpeeds.map(_.key.value)
  private val ratings = List(400, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500)

  def filter(speedFilter: Option[String], ratingFilter: Option[String]): Bdoc =
    val selectedSpeeds = speedFilter.toList.flatMap(_.split(",")).filter(speeds.contains).distinct
    val selectedRatings = ratingFilter.toList.flatMap(_.split(",")).flatMap(_.toIntOption).toSet
    val ranges = ratings.zipWithIndex.collect {
      case (rating, i) if selectedRatings(rating) =>
        bdoc("explorerRating" -> bdoc(
          "$gte" -> (if i == 0 then Some(0) else Some(rating)),
          "$lt" -> ratings.lift(i + 1)
        ))
    }
    (if selectedSpeeds.nonEmpty && selectedSpeeds.size < speeds.size then
      bdoc("explorerSpeed" -> bdoc("$in" -> selectedSpeeds))
    else bdoc()) ++
      (if ranges.nonEmpty && ranges.size < ratings.size then bdoc("$or" -> ranges) else bdoc())

  val publicGames = bdoc(
    "archive.public" -> true,
    "zeroLevel" -> bdoc("$exists" -> false),
    "archive.status" -> bdoc("$in" -> HexGames.finishedStatuses.toList),
    "moves.0" -> bdoc("$exists" -> true)
  )

  val summaryFields = bdoc(
    "accounts" -> true,
    "archive" -> true,
    "archiveAt" -> true,
    "ratingStart" -> true,
    "explorerSpeed" -> true
  )

  // The board, turn and usable en passant right determine the position.
  // Move counters are intentionally excluded, so transpositions share an entry.
  def key(position: Glinski.Position): String =
    val ep = position.enPassant.filter: ep =>
      Glinski.destinations(position).exists: (from, targets) =>
        position.pieces(from).role == "pawn" && targets.contains(ep.to)
    HexFen.State(position.copy(enPassant = ep), 0, 1).fen.stripSuffix(" 0 1")

  val indexFields = bdoc(
    "moves" -> true, "initialFen" -> true, "revision" -> true, "clock" -> true,
    "ratingStart" -> true, "explorerIndexed" -> true
  )

  def metadata(game: Bdoc): Bdoc =
    val speed = for
      clock <- game.getAsOpt[Bdoc]("clock")
      limit <- clock.getAsOpt[Long]("initial")
      increment <- clock.getAsOpt[Long]("increment")
    yield chess.Speed(chess.Clock.Config(
      chess.Clock.LimitSeconds((limit / 1000).toInt),
      chess.Clock.IncrementSeconds((increment / 1000).toInt)
    )).key.value
    val average = for
      ratings <- game.getAsOpt[Bdoc]("ratingStart")
      white <- ratings.getAsOpt[lila.core.perf.Perf]("white")
      black <- ratings.getAsOpt[lila.core.perf.Perf]("black")
    yield (white.intRating.value + black.intRating.value) / 2
    bdoc(
      "explorerMetadata" -> true, "explorerSpeed" -> speed, "explorerRating" -> average,
      "explorerPlies" -> game.getAsOpt[List[String]]("moves").fold(0)(_.size)
    )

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

  def moves(games: Coll, fen: String, filters: Bdoc)(using Executor): Fu[List[JsObject]] =
    games.aggregateList(512): framework =>
      import framework.*
      Match(publicGames ++ filters ++ bdoc("explorer.fen" -> fen)) -> List(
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

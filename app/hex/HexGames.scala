package lila.app.hex

import lila.core.hex.{ Glinski, HexFen }

import java.util.UUID

import scala.concurrent.Future

import chess.{ ByColor, Color, Outcome, Rated }
import chess.rating.glicko.{ Game as RatedGame, Glicko as Rating }
import play.api.libs.json.Json

import lila.app.{ *, given }
import lila.core.perf.Perf
import lila.db.dsl.{ *, given }
import lila.lobby.{ GlinskiPlayer, GlinskiRatingUpdated }
import lila.rating.{ Glicko, Perf as PerfDefaults }
import lila.rating.Perf.given
import lila.rating.PerfExt.{ addOrReset, toGlickoPlayer }

final class HexGames(
    val collection: Coll,
    val enabled: Boolean,
    users: lila.user.UserRepo,
    perfsRepo: lila.user.UserPerfsRepo,
    ranking: lila.user.RankingApi
)(using Executor) extends lila.lobby.GlinskiLobbyGame with lila.pool.GlinskiPoolGame:
  import HexGames.*

  private var settlements: Fu[Unit] = Future.successful(())

  def start(
      clock: chess.Clock.Config,
      players: ByColor[Option[GlinskiPlayer]],
      creator: Color,
      rated: Rated
  ): Fu[ByColor[String]] =
    val timing = Clock.initial(clock.limitSeconds.value * 1000L, clock.incrementSeconds.value * 1000L)
    startLobby(timing, None, players, creator, rated).map { (id, seats) =>
      seats.map(seat => s"/hex/game/$id#join=$seat")
    }

  def startCorrespondence(
      days: scalalib.model.Days,
      players: ByColor[Option[GlinskiPlayer]],
      creator: Color,
      rated: Rated
  ): Fu[String] =
    startLobby(None, Some(days.value), players, creator, rated).map(_._1)

  private def startLobby(
      timing: Option[Clock],
      days: Option[Int],
      players: ByColor[Option[GlinskiPlayer]],
      creator: Color,
      rated: Rated
  ): Fu[(String, ByColor[String])] =
    val id = key()
    val seats = ByColor(key(), key())
    val guest = if creator == Color.White then "black" else "white"
    val doc = newGame(id, seats.white, seats.black, guest, joined = true, timing, None) ++
      bdoc(
        "daysPerTurn" -> days,
        "lobbyHost" -> bdoc("name" -> players(creator).map(_.name.value)),
        "lobbyGuestName" -> players(!creator).map(_.name.value)
      )
    val accounts = accountFields(players.map(_.map(_.id)))
    val rating = if rated.no then ratingSnapshotFields(players.map(_.map(_.id)))
      else
        (players.white, players.black) match
          case (Some(white), Some(black)) if white.id != black.id => ratedFields(ByColor(white.id, black.id), opening = days.isEmpty)
          case _ => Future.failed(IllegalArgumentException("A rated Gliński game needs two distinct accounts"))
    rating.flatMap(fields => collection.insert.one(doc ++ accounts ++ fields))
      .map(_ => (id, seats))

  def startQuickPairing(clock: chess.Clock.Config, players: ByColor[UserId]): Fu[Option[ByColor[String]]] =
    enabled.so:
      users.enabledByIds(players.toList).flatMap { found =>
        val eligible = found.filter(u => u.noBot && !u.lame).mapBy(_.id)
        val accounts = players.map(id => eligible.get(id).map(u => GlinskiPlayer(u.id, u.username)))
        if accounts.white.isEmpty || accounts.black.isEmpty then fuccess(None)
        else start(clock, accounts, Color.White, Rated.Yes).map(_.some)
      }

  def perf(id: UserId): Fu[Perf] = if !enabled then Future.successful(PerfDefaults.default) else
    def last(color: String) =
      val field = s"ratingResult.$color"
      collection.find(
        bdoc(s"ratedPlayers.$color" -> id, field -> bdoc("$exists" -> true)),
        bdoc(field -> true).some
      )
        .sort(bdoc(s"$field.nb" -> -1))
        .one[Bdoc]
        .map(_.flatMap(_.getAsOpt[Bdoc]("ratingResult")).flatMap(_.getAsOpt[Perf](color)))
    last("white").zip(last("black")).map((white, black) =>
      List(white, black).flatten.maxByOption(_.nb).getOrElse(PerfDefaults.default)
    )

  def ratingSnapshotFields(players: ByColor[Option[UserId]]): Fu[Bdoc] =
    players.white.traverse(perf).zip(players.black.traverse(perf)).map((white, black) =>
      snapshotFields(ByColor(white, black))
    )

  def joinRatingFields(side: Color, player: UserId): Fu[Bdoc] = perf(player).map { rating =>
    bdoc(
      s"ratingStart.${side.name}" -> rating,
      s"ratingProvisional.${side.name}" -> rating.provisional.yes
    )
  }

  private def snapshotFields(ratings: ByColor[Option[Perf]]): Bdoc =
    bdoc(
      "ratingStart" -> bdoc("white" -> ratings.white, "black" -> ratings.black),
      "ratingProvisional" -> bdoc(
        "white" -> ratings.white.map(_.provisional.yes),
        "black" -> ratings.black.map(_.provisional.yes)
      )
    )

  def ratedFields(players: ByColor[UserId], opening: Boolean = true): Fu[Bdoc] =
    playerPerfs(players).map: ratings =>
      bdoc(
        "ratedPlayers" -> bdoc("white" -> players.white, "black" -> players.black),
        "ratingDue" -> Option.when(opening)(nowMillis + firstMoveMillis),
        "tvRating" -> ((ratings.white.intRating.value + ratings.black.intRating.value) / 2)
      ) ++ snapshotFields(ratings.map(some))

  // Publish from the durable game ledger. Reading the latest perf also backfills old
  // games without replacing a player's current profile or leaderboard rating with an older one.
  def publishRatings: Fu[Unit] =
    collection
      .find(
        bdoc("ratingResult.white" -> bdoc("$exists" -> true), "ratingPublished" -> bdoc("$ne" -> true)),
        bdoc("ratedPlayers" -> true).some
      )
      .cursor[Bdoc]().list(40)
      .flatMap(_.sequentially { doc =>
        ratedPlayers(doc).so { players =>
          players.toList.parallelVoid { id =>
            users.byId(id).flatMap(_.so { user =>
              perf(id).flatMap { value =>
                perfsRepo.setPerf(id, PerfKey.glinski, value).flatMap { _ =>
                  ranking.save(user, lila.rating.PerfType.Glinski, value)
                }
              }
            })
          }
        }.flatMap { _ =>
          collection.update.one(bid(doc.getAsOpt[String]("_id").get), set("ratingPublished" -> true)).void
        }
      }).void

  def currentlyPlaying(user: UserId, correspondenceOnly: Boolean = false): Fu[List[LiveGame]] =
    enabled.so:
      val now = nowMillis
      collection
        .find(
          bdoc(
            "historyUids" -> user,
            "joined" -> true,
            "lobbyHost" -> bdoc("$exists" -> true),
            "ended" -> bdoc("$exists" -> false),
            "$or" -> List(bdoc("ratingDue" -> bdoc("$exists" -> false)), bdoc("ratingDue" -> bdoc("$gt" -> now)))
          ) ++ (if correspondenceOnly then bdoc("daysPerTurn" -> bdoc("$exists" -> true)) else bdoc()),
          bdoc("accounts" -> true).some
        )
        .sort(bdoc("createdAt" -> -1))
        .cursor[Bdoc]().list(10)
        .map(_.flatMap { doc =>
          doc.getAsOpt[String]("_id").map: id =>
            val players = accounts(doc)
            LiveGame(id, Color.fromWhite(players.white.contains(user)), players)
        })

  def tvGame(current: Option[String]): Fu[Option[String]] =
    val now = nowMillis
    val active = bdoc(
      "tvMovedAt" -> bdoc("$gte" -> (now - 120_000)),
      "ratingDue" -> bdoc("$gt" -> now),
      "ended" -> bdoc("$exists" -> false)
    )
    val idOnly = bdoc("_id" -> true).some
    def select(filter: Bdoc, sort: Bdoc) =
      collection.find(filter, idOnly).sort(sort).one[Bdoc].map(_.flatMap(_.getAsOpt[String]("_id")))
    val keep = current.so(id => select(active ++ bid(id), bdoc()))
    keep.orElse(select(active, bdoc("tvRating" -> -1, "tvMovedAt" -> -1))).orElse {
      select(
        bdoc("joined" -> true, "ratingResult.white" -> bdoc("$exists" -> true)),
        bdoc("ratingResult.white.la" -> -1)
      )
    }

  private def playerPerfs(players: ByColor[UserId]): Fu[ByColor[Perf]] =
    perf(players.white).zip(perf(players.black)).map((white, black) => ByColor(white, black))

  // Both players' updated Glickos live on the same game record, so an interrupted write
  // cannot credit one account without the other. The local server serializes settlements.
  def settle(doc: Bdoc, winner: Option[Color], stalemate: Boolean, terminalFields: Bdoc): Fu[Unit] = synchronized:
    val next = settlements.transformWith { _ =>
      val selector = bdoc(
        "_id" -> doc.getAsOpt[String]("_id").get,
        "revision" -> doc.getAsOpt[Int]("revision").get,
        "ratingResult" -> bdoc("$exists" -> false)
      )
      collection.find(selector).one[Bdoc].flatMap { current =>
        current.flatMap(ratedPlayers) match
          case None => Future.successful(())
          case Some(players) =>
            playerPerfs(players).flatMap { previous =>
              Future.fromTry(calculate(previous, winner, stalemate)).flatMap { ratings =>
                val diffs = ratings.zip(previous, (after, before) => after.intRating.value - before.intRating.value)
                val fields = terminalFields ++ bdoc("ratingResult" -> bdoc(
                  "white" -> ratings.white,
                  "black" -> ratings.black,
                  "whiteDiff" -> diffs.white,
                  "blackDiff" -> diffs.black
                ))
                collection.update.one(
                  selector,
                  bdoc("$set" -> fields, "$unset" -> bdoc("ratingDue" -> true))
                ).map { result =>
                  if result.n == 1 then
                    lila.common.Bus.pub(GlinskiRatingUpdated(players.white, ratings.white))
                    lila.common.Bus.pub(GlinskiRatingUpdated(players.black, ratings.black))
                }
              }
            }
      }
    }
    settlements = next
    next

  private def calculate(
      previous: ByColor[Perf],
      winner: Option[Color],
      stalemate: Boolean
  ): scala.util.Try[ByColor[Perf]] =
    val players = previous.map(_.toGlickoPlayer)
    def compute(outcome: Outcome) = Glicko.calculator.computeGame(RatedGame(players, outcome), skipDeviationIncrease = true).map(_.map(_.glicko))
    val outcome = compute(Outcome(winner))
    // Gliński awards 3/4–1/4 for stalemate. Interpolate the win and draw updates.
    val updated = if stalemate then
      outcome.flatMap(won => compute(Outcome.draw).map(won.zip(_, midpoint)))
    else outcome
    updated.map(_.zip(previous, (rating, perf) =>
      perf.addOrReset(lila.mon.round.error.glicko, "Gliński rating")(rating, nowInstant)
    ))

  private def midpoint(a: Rating, b: Rating): Rating =
    Rating((a.rating + b.rating) / 2, (a.deviation + b.deviation) / 2, (a.volatility + b.volatility) / 2)

object HexGames:
  import Glinski.given

  def watchUrl(id: String, flip: Boolean = false): String =
    s"/hex/game/$id?watch=1" + (if flip then "&flip=1" else "")

  case class LiveGame(id: String, color: Color, accounts: ByColor[Option[UserId]]):
    def url = watchUrl(id, color.black)

  val firstMoveMillis = 20_000L

  val finishedStatuses = Set("checkmate", "resigned", "timeout", "draw", "stalemate")

  def accounts(doc: Bdoc): ByColor[Option[UserId]] =
    val fields = doc.getAsOpt[Bdoc]("accounts")
    ByColor(
      fields.flatMap(_.getAsOpt[UserId]("white")),
      fields.flatMap(_.getAsOpt[UserId]("black"))
    )

  def accountFields(players: ByColor[Option[UserId]]): Bdoc =
    bdoc(
      "accounts" -> bdoc("white" -> players.white, "black" -> players.black),
      "historyUids" -> players.toList.flatten.distinct
    )

  def archiveFields(
      doc: Bdoc,
      status: String,
      winner: Option[String],
      date: Option[Instant],
      finishedAt: Option[Instant] = None
  ): Bdoc =
    val players = accounts(doc)
    bdoc(
      "archiveAt" -> date.getOrElse(java.time.Instant.EPOCH),
      "archive" -> bdoc(
        "status" -> status,
        "rated" -> ratedPlayers(doc).isDefined,
        "public" -> (doc.getAsOpt[Bdoc]("lobbyHost").isDefined || doc.getAsOpt[Int]("zeroLevel").isDefined),
        "winner" -> winner,
        "finishedAt" -> finishedAt,
        "winnerId" -> winner.flatMap(side => players(Color.fromWhite(side == "white")))
      )
    )

  def ratedPlayers(doc: Bdoc): Option[ByColor[UserId]] =
    for
      players <- doc.getAsOpt[Bdoc]("ratedPlayers")
      white <- players.getAsOpt[UserId]("white")
      black <- players.getAsOpt[UserId]("black")
    yield ByColor(white, black)

  def key() = UUID.randomUUID().toString.replace("-", "")

  def newGame(
      id: String,
      white: String,
      black: String,
      guest: String,
      joined: Boolean,
      clock: Option[Clock],
      ai: Option[Int],
      start: HexFen.State = HexFen.initial
  ) =
    val doc = bdoc(
      "_id" -> id,
      "white" -> white,
      "black" -> black,
      "joined" -> joined,
      "guest" -> guest,
      "revision" -> 0,
      "createdAt" -> nowInstant,
      "historyIndexed" -> true,
      "position" -> Json.stringify(Json.toJson(start.position)),
      "initialFen" -> (start != HexFen.initial).option(start.fen)
    )
    val timed = clock.fold(doc)(c => doc ++ bdoc("clock" -> c.document))
    ai.fold(timed)(level => timed ++ bdoc("zeroLevel" -> level))

  case class Clock(initial: Long, white: Long, black: Long, increment: Long, started: Option[Long]):
    def remaining(color: String, turn: String, now: Long): Long =
      val base = if color == "white" then white else black
      val elapsed = if color == turn then started.fold(0L)(at => math.max(0L, now - at)) else 0L
      math.max(0L, base - elapsed)

    def freeze(turn: String, now: Long) =
      copy(white = remaining("white", turn, now), black = remaining("black", turn, now), started = None)

    def afterMove(turn: String, now: Long) =
      val frozen = freeze(turn, now)
      if turn == "white" then frozen.copy(white = frozen.white + increment, started = Some(now))
      else frozen.copy(black = frozen.black + increment, started = Some(now))

    def reset =
      val base = if initial == 0 then increment else initial
      copy(white = base, black = base, started = None)

    def document =
      val base = bdoc("initial" -> initial, "white" -> white, "black" -> black, "increment" -> increment)
      started.fold(base)(at => base ++ bdoc("started" -> at))

  object Clock:
    def initial(limit: Long, increment: Long): Option[Clock] =
      val base = if limit == 0 then increment else limit
      Option.when(base > 0)(Clock(limit, base, base, increment, None))

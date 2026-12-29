package lila.app.hex

import java.util.UUID

import chess.{ ByColor, Color }
import play.api.libs.json.Json

import lila.app.*
import lila.db.dsl.*

final class HexGames(val collection: Coll)(using Executor) extends lila.lobby.GlinskiLobbyGame:
  import HexGames.*

  def start(clock: chess.Clock.Config, players: ByColor[Option[UserName]], creator: Color): Fu[ByColor[String]] =
    val id = key()
    val seats = ByColor(key(), key())
    val guest = if creator == Color.White then "black" else "white"
    val timing = Clock.initial(clock.limitSeconds.value * 1000L, clock.incrementSeconds.value * 1000L)
    val doc = newGame(id, seats.white, seats.black, guest, joined = true, timing, None) ++
      bdoc(
        "lobbyHost" -> bdoc("name" -> players(creator).map(_.value)),
        "lobbyGuestName" -> players(!creator).map(_.value)
      )
    collection.insert.one(doc).map: _ =>
      seats.map(seat => s"/hex/game/$id#join=$seat")

object HexGames:
  import Glinski.given

  def key() = UUID.randomUUID().toString.replace("-", "")

  def newGame(
      id: String,
      white: String,
      black: String,
      guest: String,
      joined: Boolean,
      clock: Option[Clock],
      ai: Option[Int]
  ) =
    val doc = bdoc(
      "_id" -> id,
      "white" -> white,
      "black" -> black,
      "joined" -> joined,
      "guest" -> guest,
      "revision" -> 0,
      "position" -> Json.stringify(Json.toJson(Glinski.initial))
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

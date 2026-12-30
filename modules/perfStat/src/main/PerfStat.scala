package lila.perfStat

import chess.IntRating
import reactivemongo.api.bson.Macros.Annotations.Key
import scalalib.HeapSort

import java.time.Duration

import lila.rating.PerfType

extension (p: Pov) def loss = p.game.winner.map(_.color != p.color)

case class PerfStat(
    @Key("_id") id: String, // userId/perfId
    userId: UserId,
    perfType: PerfType,
    highest: Option[RatingAt],
    lowest: Option[RatingAt],
    bestWins: Results,
    worstLosses: Results,
    count: Count,
    resultStreak: ResultStreak,
    playStreak: PlayStreak
):
  def perfKey = perfType.key
  def agg(pov: Pov): PerfStat =
    if !pov.game.finished then this else agg(PerfStat.GameRecord.fromPov(pov))

  def agg(game: PerfStat.GameRecord): PerfStat =
    val thisYear = game.startedAt.orElse(game.finishedAt).exists(_.isAfter(nowInstant.minusYears(1)))
    copy(
      highest = RatingAt.agg(highest, game, 1),
      lowest = if thisYear then RatingAt.agg(lowest, game, -1) else lowest,
      bestWins = if game.win.contains(true) then bestWins.agg(game, 1) else bestWins,
      worstLosses = if thisYear && game.win.contains(false) then worstLosses.agg(game, -1) else worstLosses,
      count = count(game),
      resultStreak = if game.startedAt.isDefined || game.finishedAt.isDefined then resultStreak.agg(game)
      else resultStreak,
      playStreak = playStreak.agg(game)
    )
  def userIds = bestWins.userIds ::: worstLosses.userIds

object PerfStat:

  type Getter = (User, PerfType) => Fu[PerfStat]

  case class GameRecord(
      id: GameId,
      startedAt: Option[Instant],
      finishedAt: Option[Instant],
      win: Option[Boolean],
      stableAfter: Option[IntRating],
      opponent: Option[UserId],
      opponentRating: Option[IntRating],
      rated: Boolean,
      tournament: Boolean = false,
      berserk: Boolean = false,
      seconds: Option[Int] = None,
      disconnected: Boolean = false
  ):
    def from = startedAt.map(GameAt(_, id))
    def to = finishedAt.map(GameAt(_, id))

  object GameRecord:
    def fromPov(pov: Pov): GameRecord =
      val game = pov.game
      GameRecord(
        game.id,
        game.createdAt.some,
        game.movedAt.some,
        pov.win,
        pov.player.stableRatingAfter,
        pov.opponent.userId.ifTrue(game.bothPlayersHaveMoved),
        pov.opponent.stableRating,
        game.rated.yes,
        game.isTournament,
        pov.player.berserk,
        game.durationSeconds,
        pov.loss.contains(true) && game.status == chess.Status.Timeout
      )

  def makeId(userId: UserId, perf: PerfType) = s"$userId/${perf.id}"

  def init(userId: UserId, perf: PerfType) =
    PerfStat(
      id = makeId(userId, perf),
      userId = userId,
      perfType = perf,
      highest = none,
      lowest = none,
      bestWins = Results(Nil),
      worstLosses = Results(Nil),
      count = Count.init,
      resultStreak = ResultStreak(win = Streaks.init, loss = Streaks.init),
      playStreak = PlayStreak(nb = Streaks.init, time = Streaks.init, lastDate = none)
    )

case class ResultStreak(win: Streaks, loss: Streaks):
  def agg(game: PerfStat.GameRecord) =
    copy(
      win = win.continueOrReset(game.win.contains(true), game)(1),
      loss = loss.continueOrReset(game.win.contains(false), game)(1)
    )

case class PlayStreak(nb: Streaks, time: Streaks, lastDate: Option[Instant]):
  def agg(game: PerfStat.GameRecord) =
    (game.seconds, game.startedAt).mapN { (seconds, started) =>
      val cont = seconds < 3 * 60 * 60 && isContinued(started)
      copy(
        nb = nb.continueOrStart(cont, game)(1),
        time = time.continueOrStart(cont, game)(seconds),
        lastDate = game.finishedAt
      )
    }.getOrElse(this)
  def checkCurrent =
    if isContinued(nowInstant) then this
    else copy(nb = nb.reset, time = time.reset)
  private def isContinued(at: Instant) =
    lastDate.forall: ld =>
      at.isBefore(ld.plusMinutes(PlayStreak.expirationMinutes))
object PlayStreak:
  val expirationMinutes = 60

case class Streaks(cur: Streak, max: Streak):
  def continueOrReset(cont: Boolean, game: PerfStat.GameRecord)(v: Int) =
    copy(cur = cur.continueOrReset(cont, game)(v)).setMax
  def continueOrStart(cont: Boolean, game: PerfStat.GameRecord)(v: Int) =
    copy(cur = cur.continueOrStart(cont, game)(v)).setMax
  def reset = copy(cur = Streak.init)
  private def setMax = copy(max = if cur.v >= max.v then cur else max)
object Streaks:
  val init = Streaks(Streak.init, Streak.init)
case class Streak(v: Int, from: Option[GameAt], to: Option[GameAt]):
  def continueOrReset(cont: Boolean, game: PerfStat.GameRecord)(v: Int) =
    if cont then inc(game, v) else Streak.init
  def continueOrStart(cont: Boolean, game: PerfStat.GameRecord)(v: Int) =
    if cont then inc(game, v)
    else
      Streak(v, game.from, game.to)
  private def inc(game: PerfStat.GameRecord, by: Int) =
    Streak(v + by, from.orElse(game.from), game.to)
  def duration = Duration.ofSeconds(v)
object Streak:
  val init = Streak(0, none, none)

case class Count(
    all: Int,
    rated: Int,
    win: Int,
    loss: Int,
    draw: Int,
    tour: Int,
    berserk: Int,
    opAvg: Avg,
    seconds: Int,
    disconnects: Int
):
  def apply(game: PerfStat.GameRecord) =
    def one(value: Boolean) = if value then 1 else 0
    copy(
      all = all + 1,
      rated = rated + one(game.rated),
      win = win + one(game.win.contains(true)),
      loss = loss + one(game.win.contains(false)),
      draw = draw + one(game.win.isEmpty),
      tour = tour + one(game.tournament),
      berserk = berserk + one(game.berserk),
      opAvg = game.opponentRating.fold(opAvg)(r => opAvg.agg(r.value)),
      seconds = seconds + game.seconds.filter(_ <= 3 * 60 * 60).getOrElse(0),
      disconnects = disconnects + one(game.disconnected)
    )
  def duration = Duration.ofSeconds(seconds)
object Count:
  val init = Count(
    all = 0,
    rated = 0,
    win = 0,
    loss = 0,
    draw = 0,
    tour = 0,
    berserk = 0,
    opAvg = Avg(0, 0),
    seconds = 0,
    disconnects = 0
  )

case class Avg(avg: Double, pop: Int):
  def agg(v: Int) =
    copy(
      avg = ((avg * pop) + v) / (pop + 1),
      pop = pop + 1
    )

case class GameAt(at: Instant, gameId: GameId)
object GameAt:
  def agg(pov: Pov) = GameAt(pov.game.movedAt, pov.gameId)

case class RatingAt(int: IntRating, at: Instant, gameId: GameId)
object RatingAt:
  def agg(cur: Option[RatingAt], game: PerfStat.GameRecord, comp: Int) =
    game.stableAfter
      .filter: r =>
        cur.forall: c =>
          r.value.compare(c.int.value) == comp
      .flatMap(rating => game.finishedAt.map(RatingAt(rating, _, game.id)))
      .orElse(cur)

case class Result(@Key("opInt") opRating: IntRating, opId: UserId, at: Instant, gameId: GameId)

case class Results(results: List[Result]):
  def agg(game: PerfStat.GameRecord, comp: Int) = {
    for
      opId <- game.opponent
      opInt <- game.opponentRating
      date <- game.finishedAt
      if game.rated
    yield Results(
      HeapSort.topN(
        Result(
          opInt,
          opId,
          date,
          game.id
        ) :: results,
        Results.nb
      )(using Ordering.by[Result, Int](_.opRating.value * comp))
    )
  } | this
  def userIds = results.map(_.opId)
object Results:
  val nb = 5

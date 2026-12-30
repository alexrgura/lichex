package lila.lobby

import chess.{ Clock, IntRating, Rated }
import chess.variant.Standard

import lila.core.pool.Blocking
import lila.core.rating.RatingRange
import lila.core.socket.Sri
import lila.core.user.UserMarks

class HookRatingRangeTest extends munit.FunSuite:

  private val host = LobbyUser(
    UserId("host"),
    UserName("Host"),
    UserMarks(Nil),
    bot = false,
    Map.empty,
    Blocking(Set.empty)
  )

  private def hook(range: RatingRange) = Hook(
    id = "testhook",
    sri = Sri("test"),
    sid = None,
    variant = Standard.id,
    clock = Clock.Config(Clock.LimitSeconds(300), Clock.IncrementSeconds(3)),
    rated = Rated.Yes,
    color = TriColor.Random,
    user = Some(host),
    ratingRange = range,
    createdAt = nowInstant,
    boardApi = false
  )

  test("keep the published plus or minus 500 rating range"):
    val range = RatingRange(IntRating(1000), IntRating(2000))
    assertEquals(hook(range).ratingRangeOrDefault, range)
    assert(hook(range).ratingRangeOrDefault.contains(IntRating(1900)))

  test("use the automatic range when no rating filter is supplied"):
    val offer = hook(RatingRange.default)
    assertEquals(offer.ratingRangeOrDefault, lila.rating.RatingRange.defaultFor(IntRating(1500)))

  test("use the Gliński performance for offers without changing their clock category"):
    val rating = IntRating(1825)
    val base = lila.rating.Perf.default
    val perf = base.copy(glicko = base.glicko.copy(rating = 1825d))
    val offer = hook(RatingRange.default).copy(glinski = true, user = Some(host.withGlinskiPerf(perf)))
    assertEquals(offer.perfType, lila.rating.PerfType.Glinski)
    assertEquals(offer.rating, Some(rating))
    assertEquals((offer.render \ "perf").as[String], "blitz")

  test("Gliński Quick Pairing includes players within 300 points in either direction"):
    val range = lila.rating.RatingRange.glinskiQuickPairing
    val boris = IntRating(1408)
    val bobby = IntRating(1591)
    assert(range(boris).contains(bobby))
    assert(range(bobby).contains(boris))
    assert(!range(boris).contains(IntRating(1709)))
    assertEquals(range(IntRating(500)).min, RatingRange.min)
    assertEquals(range(IntRating(2800)).max, RatingRange.max)

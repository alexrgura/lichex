package lila.lobby

import chess.{ ByColor, Clock, Color, Rated }

import lila.core.perf.Perf

case class GlinskiPlayer(id: UserId, name: UserName)
case class GlinskiRatingUpdated(id: UserId, perf: Perf)

trait GlinskiLobbyGame:
  def startCorrespondence(
      days: scalalib.model.Days,
      players: ByColor[Option[GlinskiPlayer]],
      creator: Color,
      rated: Rated
  ): Fu[String]
  def perf(id: UserId): Fu[Perf]
  def start(
      clock: Clock.Config,
      players: ByColor[Option[GlinskiPlayer]],
      creator: Color,
      rated: Rated
  ): Fu[ByColor[String]]

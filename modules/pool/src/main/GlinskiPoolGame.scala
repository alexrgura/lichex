package lila.pool

import chess.{ ByColor, Clock }

trait GlinskiPoolGame:
  def enabled: Boolean
  def startQuickPairing(clock: Clock.Config, players: ByColor[UserId]): Fu[Option[ByColor[String]]]

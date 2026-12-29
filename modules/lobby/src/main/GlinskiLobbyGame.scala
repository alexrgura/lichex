package lila.lobby

import chess.{ ByColor, Clock, Color }

trait GlinskiLobbyGame:
  def start(clock: Clock.Config, players: ByColor[Option[UserName]], creator: Color): Fu[ByColor[String]]

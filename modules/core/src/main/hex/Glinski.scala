package lila.core.hex

import play.api.libs.json.*

object Glinski:

  case class Cell(q: Int, r: Int):
    def key = s"$q,$r"
    def valid = math.max(math.max(math.abs(q), math.abs(r)), math.abs(q + r)) <= 5
    def +(other: Cell) = Cell(q + other.q, r + other.r)
    def *(distance: Int) = Cell(q * distance, r * distance)

  object Cell:
    def parse(key: String): Option[Cell] =
      key.split(",", -1) match
        case Array(q, r) =>
          for
            a <- q.toIntOption.filter(n => n >= -5 && n <= 5)
            b <- r.toIntOption.filter(n => n >= -5 && n <= 5)
            cell = Cell(a, b)
            if cell.valid && cell.key == key
          yield cell
        case _ => None

  case class Piece(color: String, role: String)
  case class Move(from: String, to: String, promotion: Option[String])
  case class EnPassant(to: String, pawn: String)
  case class Position(
      pieces: Map[String, Piece],
      turn: String,
      lastMove: Option[Move] = None,
      enPassant: Option[EnPassant] = None
  )

  given OFormat[Piece] = Json.format[Piece]
  given OFormat[Move] = Json.format[Move]
  given OFormat[EnPassant] = Json.format[EnPassant]
  given OFormat[Position] = Json.format[Position]

  val promotions = Set("queen", "rook", "bishop", "knight")

  def opposite(color: String) = if color == "white" then "black" else "white"

  private val edges = Vector(Cell(1, 0), Cell(0, 1), Cell(-1, 1), Cell(-1, 0), Cell(0, -1), Cell(1, -1))
  private val corners = edges.indices.map(i => edges(i) + edges((i + 1) % edges.size))
  private val jumps = for
    q <- -3 to 3
    r <- -3 to 3
    if List(math.abs(q), math.abs(r), math.abs(q + r)).sorted == List(1, 2, 3)
  yield Cell(q, r)

  private val files = "abcdefghikl"
  private val whiteSetup = List(
    "g1" -> "king", "e1" -> "queen", "f1" -> "bishop", "f2" -> "bishop", "f3" -> "bishop",
    "d1" -> "knight", "h1" -> "knight", "c1" -> "rook", "i1" -> "rook"
  ) ::: List("b1", "c2", "d3", "e4", "f5", "g4", "h3", "i2", "k1").map(_ -> "pawn")

  val initial: Position = Position(
    whiteSetup.flatMap { (square, role) =>
      val r = files.indexOf(square.head) - 5
      val q = math.max(-5, -5 - r) + square.tail.toInt - 1
      List(Cell(q, r).key -> Piece("white", role), Cell(-q - r, r).key -> Piece("black", role))
    }.toMap,
    "white"
  )

  private def forward(color: String) = if color == "white" then 1 else -1

  def promotes(cell: Cell, color: String) = !(cell + Cell(forward(color), 0)).valid

  private def pawnCaptures(from: Cell, dir: Int): List[Cell] =
    List(from + Cell(0, dir), from + Cell(dir, -dir)).filter(_.valid)

  private def pawnCanDouble(from: Cell, piece: Piece): Boolean =
    initial.pieces.get(from.key).contains(piece)

  private def rays(from: Cell, role: String): List[Iterator[Cell]] =
    val directions = role match
      case "rook" => edges
      case "bishop" => corners
      case "knight" => jumps
      case _ => edges ++ corners
    val limit = if role == "king" || role == "knight" then 1 else 10
    directions.toList.map(direction =>
      (1 to limit).iterator.map(distance => from + direction * distance).takeWhile(_.valid)
    )

  // Like Chessground, a premove follows the piece's geometry. The actual move is
  // checked against occupancy and king safety after the other player has moved.
  def premoveDestinations(position: Position, color: String): Map[String, List[String]] =
    position.pieces.iterator.filter(_._2.color == color).flatMap { (key, piece) =>
      Cell.parse(key).map { from =>
        val targets = if piece.role == "pawn" then
          val dir = forward(color)
          val steps = if pawnCanDouble(from, piece) then List(1, 2) else List(1)
          steps.map(n => from + Cell(n * dir, 0)).filter(_.valid) ::: pawnCaptures(from, dir)
        else rays(from, piece.role).iterator.flatten.toList
        key -> targets.map(_.key)
      }.filter(_._2.nonEmpty)
    }.toMap

  private def candidates(position: Position, from: Cell, piece: Piece, attacksOnly: Boolean): List[Cell] =
    if piece.role == "pawn" then
      val dir = forward(piece.color)
      val captures = pawnCaptures(from, dir).filter { to =>
        attacksOnly || position.pieces.get(to.key).exists(_.color != piece.color) ||
          position.enPassant.exists(_.to == to.key)
      }
      val one = from + Cell(dir, 0)
      val two = from + Cell(2 * dir, 0)
      if attacksOnly || !one.valid || position.pieces.contains(one.key) then captures
      else if two.valid && !position.pieces.contains(two.key) && pawnCanDouble(from, piece)
      then one :: two :: captures
      else one :: captures
    else
      rays(from, piece.role).flatMap { ray =>
        val (empty, occupied) = ray.span(cell => !position.pieces.contains(cell.key))
        val quiet = empty.toList
        quiet ::: occupied.take(1).filter { cell =>
          attacksOnly || position.pieces(cell.key).color != piece.color
        }.toList
      }

  def inCheck(position: Position, color: String): Boolean =
    position.pieces.find(_._2 == Piece(color, "king")).exists { (king, _) =>
      position.pieces.exists { (key, piece) =>
        piece.color != color && Cell.parse(key).exists { cell =>
          candidates(position, cell, piece, attacksOnly = true).exists(_.key == king)
        }
      }
    }

  private def advance(position: Position, from: Cell, to: Cell, piece: Piece, promotion: Option[String]) =
    val pawn = piece.role == "pawn"
    val moved = if pawn && promotes(to, piece.color) then piece.copy(role = promotion.getOrElse("queen")) else piece
    val captured =
      if pawn then position.enPassant.filter(_.to == to.key).map(_.pawn)
      else None
    val remaining = captured.fold(position.pieces - from.key)(key => position.pieces - from.key - key)
    Position(
      remaining.updated(to.key, moved),
      opposite(piece.color),
      Some(Move(from.key, to.key, promotion)),
      Option.when(pawn && math.abs(from.q - to.q) == 2)(EnPassant(Cell((from.q + to.q) / 2, from.r).key, to.key))
    )

  private def legalDestination(position: Position, from: Cell, to: Cell, piece: Piece): Boolean =
    !position.pieces.get(to.key).exists(_.role == "king") &&
      !inCheck(advance(position, from, to, piece, None), piece.color)

  def destinations(position: Position): Map[String, List[String]] =
    position.pieces.iterator.filter(_._2.color == position.turn).flatMap { (key, piece) =>
      Cell.parse(key).map { from =>
        key -> candidates(position, from, piece, attacksOnly = false)
          .filter(to => legalDestination(position, from, to, piece))
          .map(_.key)
      }.filter(_._2.nonEmpty)
    }.toMap

  def play(position: Position, move: Move): Option[Position] =
    for
      from <- Cell.parse(move.from)
      to <- Cell.parse(move.to)
      piece <- position.pieces.get(from.key)
      if piece.color == position.turn
      if candidates(position, from, piece, attacksOnly = false).contains(to)
      if legalDestination(position, from, to, piece)
      needsPromotion = piece.role == "pawn" && promotes(to, piece.color)
      if (needsPromotion && move.promotion.exists(promotions)) || (!needsPromotion && move.promotion.isEmpty)
    yield advance(position, from, to, piece, move.promotion)

  def recordedMove(position: Position, move: Move): JsObject =
    val record = Json.toJsObject(move)
    position.pieces.get(move.from).fold(record) { piece =>
      val capture =
        position.pieces.contains(move.to) || (piece.role == "pawn" && position.enPassant.exists(_.to == move.to))
      record ++ Json.obj("role" -> piece.role, "capture" -> capture)
    }

  def replay(position: Position, move: Move): Option[Position] =
    for
      from <- Cell.parse(move.from)
      to <- Cell.parse(move.to)
      piece <- position.pieces.get(from.key)
    yield advance(position, from, to, piece, move.promotion)

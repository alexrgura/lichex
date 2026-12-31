package lila.core.hex

import Glinski.{ Cell, EnPassant, Move, Piece, Position }

object HexFen:

  private val files = "abcdefghikl"
  private val columns = files.indices.map: index =>
    val r = index - 5
    (math.max(-5, -5 - r) to math.min(5, 5 - r)).map(q => Cell(q, r)).toVector
  private val squares = columns.zip(files).flatMap { (column, file) =>
    column.zipWithIndex.map { (cell, index) => s"$file${index + 1}" -> cell }
  }.toMap
  private val names = squares.map { (name, cell) => cell.key -> name }
  private val roles = Map('p' -> "pawn", 'n' -> "knight", 'b' -> "bishop", 'r' -> "rook", 'q' -> "queen", 'k' -> "king")
  private val letters = roles.map(_.swap)
  private val token = "[0-9]+|[pnbrqkPNBRQK]".r
  private val engineMove = "([abcdefghikl](?:1[01]|[1-9]))([abcdefghikl](?:1[01]|[1-9]))([qrbn]?)".r

  case class State(position: Position, halfmoves: Int, fullmoves: Int):
    def ply: Int = 2 * (fullmoves - 1) + (if position.turn == "black" then 1 else 0)

    def play(move: Move): Option[State] =
      Glinski.play(position, move).map: next =>
        val resetsClock = position.pieces(move.from).role == "pawn" || position.pieces.contains(move.to)
        State(next, if resetsClock then 0 else halfmoves + 1, fullmoves + (if position.turn == "black" then 1 else 0))

    def fen: String =
      val placement = columns.map { column =>
        val out = new StringBuilder
        var empty = 0
        def flush(): Unit =
          if empty > 0 then
            out.append(empty)
            empty = 0
        column.foreach { cell =>
          position.pieces.get(cell.key) match
            case None => empty += 1
            case Some(piece) =>
              flush()
              val letter = letters(piece.role)
              out.append(if piece.color == "white" then letter.toUpper else letter)
        }
        flush()
        out.toString
      }.mkString("/")
      val turn = if position.turn == "white" then "w" else "b"
      val ep = position.enPassant.flatMap(ep => names.get(ep.to)).getOrElse("-")
      s"$placement $turn $ep $halfmoves $fullmoves"

  private val squareIndex = columns.flatten.zipWithIndex.map((cell, index) => cell.key -> index).toMap
  private val promotionRoles = Vector("queen", "rook", "bishop", "knight")

  // Use two BMP characters so hex moves fit study paths, outside the square-board UCI alphabet
  // and with no special meaning in MongoDB field names. The order is part of the stored format.
  def moveId(move: Move): chess.format.UciCharPair =
    chess.format.UciCharPair(
      (0xe000 + squareIndex(move.from)).toChar,
      (0xe000 + squareIndex(move.to) + 91 * move.promotion.fold(0)(promotionRoles.indexOf(_) + 1)).toChar
    )

  def writeMove(move: Move): String =
    names(move.from) + names(move.to) + move.promotion.fold("")(role => letters(role).toString)

  def notation(state: State, move: Move, after: State): String =
    val role = state.position.pieces(move.from).role
    val capture = state.position.pieces.contains(move.to) ||
      (role == "pawn" && state.position.enPassant.exists(_.to == move.to))
    val suffix =
      if Glinski.inCheck(after.position, after.position.turn) then
        if Glinski.destinations(after.position).isEmpty then "#" else "+"
      else ""
    (if role == "pawn" then "" else letters(role).toUpper.toString) +
      names(move.from) + (if capture then "x" else "-") + names(move.to) +
      move.promotion.fold("")(r => "=" + letters(r).toUpper) + suffix

  val initial = State(Glinski.initial, 0, 1)

  def read(fen: String): Option[State] =
    readEditor(fen).filter: state =>
      val position = state.position
      List("white", "black").forall { color =>
        val own = position.pieces.valuesIterator.filter(_.color == color).toList
        own.length <= 18 && own.count(_.role == "king") == 1 && own.count(_.role == "pawn") <= 9
      } && !position.pieces.exists { (key, piece) =>
        piece.role == "pawn" && Cell.parse(key).exists(Glinski.promotes(_, piece.color))
      } && !Glinski.inCheck(position, Glinski.opposite(position.turn))

  // The editor can display incomplete positions while the players arrange pieces.
  def readEditor(fen: String): Option[State] =
    Option.when(fen.length <= 256)(fen.trim.split("\\s+")).flatMap {
      case Array(placement, side, ep, halfmoves, fullmoves) =>
        for
          turn <- Map("w" -> "white", "b" -> "black").get(side)
          half <- counter(halfmoves, 0)
          full <- counter(fullmoves, 1)
          pieces <- readPlacement(placement)
          enPassant <- readEnPassant(ep, turn, pieces)
        yield State(Position(pieces, turn, enPassant = enPassant), half, full)
      case _ => None
    }

  def enPassantOptions(position: Position): List[String] =
    val opponent = Glinski.opposite(position.turn)
    val direction = Cell(if opponent == "white" then 1 else -1, 0)
    position.pieces.iterator
      .collect { case (key, Piece(`opponent`, "pawn")) => key }
      .flatMap(Cell.parse)
      .flatMap(cell => names.get((cell + direction * -1).key))
      .filter: name =>
        readEnPassant(name, position.turn, position.pieces).flatten.exists: ep =>
          val withRight = position.copy(enPassant = Some(ep))
          Glinski.destinations(withRight).exists: (from, dests) =>
            position.pieces(from).role == "pawn" && dests.contains(ep.to)
      .toList
      .sorted

  def cell(name: String): Option[Cell] = squares.get(name)

  private val analysisMove =
    "(?:[PNBRQK])?([abcdefghikl](?:1[01]|[1-9]))[-–x]?([abcdefghikl](?:1[01]|[1-9]))(?:=?([QRBNqrbn]))?[+#]?".r

  def readAnalysisMove(text: String): Option[Move] = text match
    case analysisMove(from, to, promotion) =>
      for
        source <- squares.get(from)
        target <- squares.get(to)
      yield Move(source.key, target.key, Option(promotion).flatMap(_.headOption).flatMap(c => roles.get(c.toLower)))
    case _ => None

  def readMove(text: String): Option[Move] = text match
    case engineMove(from, to, promotion) =>
      for
        source <- squares.get(from)
        target <- squares.get(to)
      yield Move(source.key, target.key, promotion.headOption.flatMap(roles.get))
    case _ => None

  private def counter(raw: String, min: Int) =
    Option.when(raw.matches("[0-9]{1,9}"))(raw.toInt).filter(_ >= min)

  private def readPlacement(placement: String): Option[Map[String, Piece]] =
    val groups = placement.split("/", -1)
    if groups.length != columns.length then None
    else
      columns.zip(groups).foldLeft(Option(Map.empty[String, Piece])) { case (pieces, (column, group)) =>
        val tokens = token.findAllIn(group).toList
        if tokens.mkString != group then None
        else
          val cells = tokens.foldLeft(Option(Vector.empty[Option[Piece]])) { (parsed, cell) =>
            parsed.flatMap { cells =>
              if cell.head.isDigit then
                counter(cell, 1).filter(_ <= column.size - cells.size).map(n => cells ++ Vector.fill(n)(None))
              else
                val letter = cell.head
                val color = if letter.isUpper then "white" else "black"
                Option.when(cells.size < column.size)(cells :+ Some(Piece(color, roles(letter.toLower))))
            }
          }
          for
            board <- pieces
            file <- cells.filter(_.size == column.size)
            occupied = column.zip(file).collect { case (cell, Some(piece)) => cell -> piece }
          yield board ++ occupied.map { (cell, piece) => cell.key -> piece }
      }

  private def readEnPassant(name: String, turn: String, pieces: Map[String, Piece]): Option[Option[EnPassant]] =
    if name == "-" then Some(None)
    else
      val color = Glinski.opposite(turn)
      val direction = Cell(if color == "white" then 1 else -1, 0)
      val pawn = Piece(color, "pawn")
      for
        target <- squares.get(name)
        destination = target + direction
        origin = target + direction * -1
        if !pieces.contains(target.key) && !pieces.contains(origin.key)
        if pieces.get(destination.key).contains(pawn) && Glinski.initial.pieces.get(origin.key).contains(pawn)
      yield Some(EnPassant(target.key, destination.key))

package lila.app.hex

import play.api.libs.json.{ JsObject, Json }

import lila.core.i18n.{ I18nKey, Translate }

object HexLearn:
  import Glinski.{ Cell, Move, Piece, Position, given }
  import I18nKey.learn as t

  final case class Answer(move: Move, position: Position):
    def json = Json.obj("move" -> move, "position" -> boardJson(position))

  final case class Step(
      position: Position,
      destinations: Map[String, List[String]],
      answers: List[Answer],
      goal: I18nKey,
      square: Option[String] = None,
      hint: Option[String] = None,
      reply: Boolean = false,
      source: Option[String] = None
  ):
    private def args = square.toList ++ source
    def goalText(using Translate) = goal.txt(args*)
    def json(using Translate) = Json.obj(
      "position" -> boardJson(position),
      "destinations" -> destinations,
      "answers" -> answers.map(_.json),
      "target" -> hint,
      "goal" -> goalText,
      "retry" -> (if hint.isDefined && goal == t.glinskiMoveTo then t.glinskiTryTarget.txt(square.toList*)
                  else t.glinskiTryAgain.txt()),
      "reply" -> reply
    )

  final case class Exercise(steps: List[Step]):
    def json(using Translate): JsObject = Json.obj("steps" -> steps.map(_.json))

  final case class Lesson(
      slug: String,
      name: I18nKey,
      rule: I18nKey,
      exercises: List[Exercise],
      illustration: Option[String] = None
  ):
    def key = s"glinski-$slug"

  private def boardJson(position: Position) =
    Json.toJsObject(position) ++ Json.obj(
      "check" -> List("white", "black").find(Glinski.inCheck(position, _)).flatMap { color =>
        position.pieces.collectFirst { case (square, Piece(`color`, "king")) => square }
      }
    )

  private val white = "white"
  private val black = "black"

  private def cell(name: String): Cell = HexFen.cell(name).getOrElse(sys.error(s"Unknown Gliński hex: $name"))

  private def exercise(
      role: String,
      route: List[String],
      blockers: List[(String, Piece)] = Nil,
      goal: I18nKey = t.glinskiMoveTo,
      promote: Boolean = false
  ): Exercise =
    val ini = Position(
      blockers.map((square, piece) => cell(square).key -> piece).toMap +
        (cell(route.head).key -> Piece(white, role)),
      white
    )
    val pairs = route.zip(route.tail)
    val (_, reversed) = pairs.zipWithIndex.foldLeft(ini -> List.empty[Step]) {
      case ((before, steps), ((from, to), index)) =>
        val move = Move(cell(from).key, cell(to).key, None)
        val choices = if promote && index == pairs.size - 1 then
          Glinski.promotions.toList.sorted.map(role => move.copy(promotion = Some(role)))
        else List(move)
        val answers = choices.map(choice => Answer(choice, play(before, choice)))
        val destinations = Glinski.destinations(before).filter(_._1 == move.from)
        val step = Step(before, destinations, answers, goal, Some(to), Some(move.to))
        answers.head.position.copy(turn = white) -> (step :: steps)
    }
    Exercise(reversed.reverse)

  private def pawn(square: String, color: String) = square -> Piece(color, "pawn")

  val pieceLessons: List[Lesson] = List(
    Lesson(
      "rook",
      t.theRook,
      t.glinskiRookMoves,
      List(
        exercise("rook", List("f6", "f9")),
        exercise("rook", List("f6", "i6", "i4")),
        exercise("rook", List("f6", "h6", "h9", "f9"), List(pawn("f7", white))),
        exercise("rook", List("f6", "f9"), List(pawn("f9", black)), t.glinskiCaptureOn)
      )
    ),
    Lesson(
      "bishop",
      t.theBishop,
      t.glinskiBishopMoves,
      List(
        exercise("bishop", List("f6", "g7")),
        exercise("bishop", List("f6", "h5", "g4")),
        exercise("bishop", List("f6", "e7", "c6"), List(pawn("g7", white))),
        exercise("bishop", List("f6", "h8"), List(pawn("h8", black)), t.glinskiCaptureOn)
      )
    ),
    Lesson(
      "queen",
      t.theQueen,
      t.glinskiQueenMoves,
      List(
        exercise("queen", List("f6", "f9")),
        exercise("queen", List("f6", "h8")),
        exercise("queen", List("f6", "i6", "h8")),
        exercise("queen", List("f6", "g7"), List(pawn("g7", black)), t.glinskiCaptureOn)
      )
    ),
    Lesson(
      "king",
      t.theKing,
      t.glinskiKingMoves,
      List(
        exercise("king", List("f6", "f7")),
        exercise("king", List("f6", "g7")),
        exercise("king", List("f6", "g6", "h7")),
        exercise("king", List("f6", "f7"), List("g9" -> Piece(black, "rook")), t.glinskiAvoidCheck)
      )
    ),
    Lesson(
      "knight",
      t.theKnight,
      t.glinskiKnightMoves,
      List(
        exercise("knight", List("f6", "g8")),
        exercise("knight", List("f6", "h7", "i4")),
        exercise("knight", List("f6", "g8"), List(pawn("f7", white), pawn("g7", white), pawn("g6", white))),
        exercise("knight", List("f6", "d7"), List(pawn("d7", black)), t.glinskiCaptureOn)
      )
    ),
    Lesson(
      "pawn",
      t.thePawn,
      t.glinskiPawnMoves,
      List(
        exercise("pawn", List("f5", "f6", "f7")),
        exercise("pawn", List("f5", "f7")),
        exercise(
          "pawn",
          List("f6", "g6", "f7"),
          List(pawn("g6", black), pawn("f7", black)),
          t.glinskiCaptureOn
        ),
        exercise("pawn", List("f10", "f11"), goal = t.glinskiPromoteOn, promote = true)
      )
    )
  )

  private def play(position: Position, move: Move): Position =
    Glinski.play(position, move).getOrElse(sys.error(s"Illegal Gliński lesson move: $move"))

  private def setup(
      allies: List[(String, String)],
      enemies: List[(String, String)],
      whiteKing: String = "a1",
      blackKing: String = "l5",
      checked: Boolean = false
  ): Position =
    val pieces = (("king" -> whiteKing) :: allies).map { (role, square) =>
      cell(square).key -> Piece(white, role)
    } ::: (("king" -> blackKing) :: enemies).map { (role, square) =>
      cell(square).key -> Piece(black, role)
    }
    val position = Position(pieces.toMap, white)
    require(pieces.size == position.pieces.size, s"Overlapping Gliński lesson pieces: $pieces")
    require(
      Glinski.inCheck(position, white) == checked && !Glinski.inCheck(position, black),
      s"Unexpected check in Gliński lesson: $pieces"
    )
    position

  private def decision(position: Position, goal: I18nKey, square: Option[String])(
      accepts: (Move, Position) => Boolean
  ): Step =
    val destinations = Glinski.destinations(position)
    val answers = for
      (from, targets) <- destinations.toList.sortBy(_._1)
      to <- targets
      promotions =
        if position.pieces(from).role == "pawn" && Cell.parse(to).exists(Glinski.promotes(_, position.turn))
        then Glinski.promotions.toList.sorted.map(Some(_))
        else List(None)
      promotion <- promotions
      move = Move(from, to, promotion)
      after = play(position, move)
      if accepts(move, after)
    yield Answer(move, after)
    require(answers.nonEmpty, s"No solution for Gliński lesson goal $goal in $position")
    Step(position, destinations, answers, goal, square, square.map(cell(_).key))

  private def task(position: Position, goal: I18nKey, square: Option[String] = None)(
      accepts: (Move, Position) => Boolean
  ) = Exercise(List(decision(position, goal, square)(accepts)))

  private def capture(position: Position) =
    task(position, t.glinskiSafeCapture): (move, after) =>
      position.pieces.contains(move.to) && !canCapture(after, move.to)

  private def canCapture(position: Position, square: String) =
    Glinski.destinations(position).valuesIterator.exists(_.contains(square))

  private def escape(position: Position, square: String) =
    val threatened = cell(square).key
    require(canCapture(position.copy(turn = black), threatened))
    task(position, t.glinskiEscapeWithPiece, Some(square)): (move, after) =>
      move.from == threatened && !canCapture(after, move.to)

  private def protect(position: Position, square: String, attacker: String) =
    val threatened = cell(square).key
    val capture = Move(cell(attacker).key, threatened, None)
    val before = play(position.copy(turn = black), capture)
    require(!canCapture(before, threatened))
    task(position, t.glinskiProtectPiece, Some(square)): (move, after) =>
      move.from != threatened && Glinski.play(after, capture).exists(canCapture(_, threatened))

  private def exchange(position: Position, from: String, square: String, opponent: String) =
    val firstMove = Move(cell(from).key, cell(square).key, None)
    val after = play(position, firstMove)
    val counter = Move(cell(opponent).key, firstMove.to, None)
    require(position.pieces.get(firstMove.to).exists(_.color == black))
    val replied = play(after, counter)
    val first = decision(position, t.glinskiStartExchange, Some(square))((move, _) => move == firstMove)
    val second = decision(replied, t.glinskiRecapture, Some(square))((move, _) => move.to == firstMove.to)
    Exercise(List(first.copy(reply = true, source = Some(from)), second))

  private def giveCheck(position: Position) =
    task(position, t.checkInOneGoal)((_, after) => Glinski.inCheck(after, black))

  private def mate(position: Position) =
    task(position, t.attackYourOpponentsKing): (_, after) =>
      Glinski.inCheck(after, black) && Glinski.destinations(after).isEmpty

  val fundamentalLessons: List[Lesson] = List(
    Lesson(
      "capture",
      t.capture,
      t.captureIntro,
      List(
        capture(setup(List("rook" -> "f6"), List("pawn" -> "f9", "pawn" -> "h4"))),
        capture(setup(List("bishop" -> "f6"), List("pawn" -> "h8", "pawn" -> "h6"))),
        capture(
          setup(
            List("knight" -> "f6"),
            List("rook" -> "g8", "pawn" -> "d7", "queen" -> "d8"),
            blackKing = "l6"
          )
        ),
        capture(setup(List("pawn" -> "f6"), List("knight" -> "g6", "bishop" -> "e7", "rook" -> "e9")))
      ),
      Some("bowman")
    ),
    Lesson(
      "protection",
      t.protection,
      t.protectionIntro,
      List(
        escape(setup(List("knight" -> "f6"), List("rook" -> "f9")), "f6"),
        protect(setup(List("pawn" -> "f6", "knight" -> "d8"), List("rook" -> "f9")), "f6", "f9"),
        protect(setup(List("pawn" -> "f6", "rook" -> "i4"), List("rook" -> "f9")), "f6", "f9")
      ),
      Some("bolt-shield")
    ),
    Lesson(
      "combat",
      t.combat,
      t.combatIntro,
      List(
        exchange(
          setup(List("pawn" -> "f6", "rook" -> "g3"), List("pawn" -> "g6", "rook" -> "g8")),
          "f6",
          "g6",
          "g8"
        ),
        exchange(
          setup(List("knight" -> "f6", "bishop" -> "h9"), List("pawn" -> "g8", "rook" -> "g10")),
          "f6",
          "g8",
          "g10"
        ),
        exchange(
          setup(List("bishop" -> "f6", "rook" -> "h4"), List("pawn" -> "h8", "rook" -> "h9")),
          "f6",
          "h8",
          "h9"
        )
      ),
      Some("battle-gear")
    ),
    Lesson(
      "check1",
      t.checkInOne,
      t.checkInOneIntro,
      List(
        giveCheck(setup(List("rook" -> "e5"), Nil, blackKing = "f11")),
        giveCheck(setup(List("bishop" -> "d3"), Nil, blackKing = "f10")),
        giveCheck(setup(List("knight" -> "f4"), Nil, blackKing = "h6")),
        giveCheck(setup(List("rook" -> "f4", "bishop" -> "f6"), Nil, blackKing = "f10"))
      ),
      Some("winged-sword")
    ),
    Lesson(
      "outOfCheck",
      t.outOfCheck,
      t.outOfCheckIntro,
      List(
        task(setup(Nil, List("rook" -> "f9"), "f4", "a6", checked = true), t.escapeWithTheKing)((_, _) =>
          true
        ),
        task(
          setup(List("rook" -> "c5"), List("rook" -> "f9"), "f4", "a6", checked = true),
          t.glinskiBlockCheck
        )((move, _) => move.from != cell("f4").key),
        task(
          setup(List("bishop" -> "f5"), List("knight" -> "g6"), "f4", "a6", checked = true),
          t.youCanGetOutOfCheckByTaking
        )((move, _) => move.to == cell("g6").key)
      ),
      Some("guards")
    ),
    Lesson(
      "checkmate1",
      t.mateInOne,
      t.mateInOneIntro,
      List(
        mate(setup(List("queen" -> "g4"), Nil, "i3", "l6")),
        mate(setup(List("rook" -> "d2"), Nil, "h9", "f11")),
        mate(setup(List("queen" -> "i6", "knight" -> "c3"), Nil, "b7", "f11"))
      ),
      Some("guillotine")
    )
  )

  val lessons = pieceLessons ::: fundamentalLessons

  def summary(using Translate): JsObject =
    JsObject(
      lessons.map(l =>
        l.slug -> Json.obj("key" -> l.key, "count" -> l.exercises.size, "rule" -> l.rule.txt())
      )
    )

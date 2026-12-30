package lila.app.hex

import play.api.libs.json.{ JsObject, Json }

import lila.core.i18n.{ I18nKey, Translate }

object HexLearn:
  import Glinski.{ Cell, Move, Piece, Position, given }
  import I18nKey.learn as t

  final case class Step(position: Position, move: Move, goal: I18nKey, target: String):
    def json(using Translate) = Json.obj(
      "position" -> position,
      "destinations" -> Glinski.destinations(position).filter(_._1 == move.from),
      "from" -> move.from,
      "to" -> move.to,
      "target" -> target,
      "goal" -> goal.txt(target)
    )

  final case class Exercise(steps: List[Step], finish: Position, promotions: Map[String, Position]):
    def json(using Translate): JsObject = Json.obj(
      "steps" -> steps.map(_.json),
      "finish" -> finish,
      "promotions" -> promotions
    )

  final case class Lesson(role: String, name: I18nKey, rule: I18nKey, exercises: List[Exercise]):
    def key = s"glinski-$role"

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
      blockers.map { (square, piece) => cell(square).key -> piece }.toMap +
        (cell(route.head).key -> Piece(white, role)),
      white
    )
    val pairs = route.zip(route.tail)
    val (finish, reversed) = pairs.zipWithIndex.foldLeft(ini -> List.empty[Step]) {
      case ((before, steps), ((from, to), index)) =>
        val promotion = Option.when(promote && index == pairs.size - 1)("queen")
        val move = Move(cell(from).key, cell(to).key, promotion)
        val after = Glinski.play(before, move).getOrElse(sys.error(s"Illegal $role lesson move: $from to $to"))
        after.copy(turn = white) -> (Step(before, move, goal, to) :: steps)
    }
    val steps = reversed.reverse
    val promotions = if promote then
      val last = steps.last
      Glinski.promotions.iterator.map { role =>
        val position = Glinski.play(last.position, last.move.copy(promotion = Some(role))).get
        role -> position
      }.toMap
    else Map.empty[String, Position]
    Exercise(steps, finish, promotions)

  private def pawn(square: String, color: String) = square -> Piece(color, "pawn")

  val lessons: List[Lesson] = List(
    Lesson("rook", t.theRook, t.glinskiRookMoves, List(
      exercise("rook", List("f6", "f9")),
      exercise("rook", List("f6", "i6", "i4")),
      exercise("rook", List("f6", "h6", "h9", "f9"), List(pawn("f7", white))),
      exercise("rook", List("f6", "f9"), List(pawn("f9", black)), t.glinskiCaptureOn)
    )),
    Lesson("bishop", t.theBishop, t.glinskiBishopMoves, List(
      exercise("bishop", List("f6", "g7")),
      exercise("bishop", List("f6", "h5", "g4")),
      exercise("bishop", List("f6", "e7", "c6"), List(pawn("g7", white))),
      exercise("bishop", List("f6", "h8"), List(pawn("h8", black)), t.glinskiCaptureOn)
    )),
    Lesson("queen", t.theQueen, t.glinskiQueenMoves, List(
      exercise("queen", List("f6", "f9")),
      exercise("queen", List("f6", "h8")),
      exercise("queen", List("f6", "i6", "h8")),
      exercise("queen", List("f6", "g7"), List(pawn("g7", black)), t.glinskiCaptureOn)
    )),
    Lesson("king", t.theKing, t.glinskiKingMoves, List(
      exercise("king", List("f6", "f7")),
      exercise("king", List("f6", "g7")),
      exercise("king", List("f6", "g6", "h7")),
      exercise("king", List("f6", "f7"), List("g9" -> Piece(black, "rook")), t.glinskiAvoidCheck)
    )),
    Lesson("knight", t.theKnight, t.glinskiKnightMoves, List(
      exercise("knight", List("f6", "g8")),
      exercise("knight", List("f6", "h7", "i4")),
      exercise("knight", List("f6", "g8"), List(pawn("f7", white), pawn("g7", white), pawn("g6", white))),
      exercise("knight", List("f6", "d7"), List(pawn("d7", black)), t.glinskiCaptureOn)
    )),
    Lesson("pawn", t.thePawn, t.glinskiPawnMoves, List(
      exercise("pawn", List("f5", "f6", "f7")),
      exercise("pawn", List("f5", "f7")),
      exercise("pawn", List("f6", "g6", "f7"), List(pawn("g6", black), pawn("f7", black)), t.glinskiCaptureOn),
      exercise("pawn", List("f10", "f11"), goal = t.glinskiPromoteOn, promote = true)
    ))
  )

  def summary(using Translate): JsObject =
    JsObject(lessons.map(l => l.role -> Json.obj("key" -> l.key, "count" -> l.exercises.size, "rule" -> l.rule.txt())))

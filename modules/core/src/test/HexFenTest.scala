package lila.core
package hex

class HexFenTest extends munit.FunSuite:

  test("editor offers each side only an en passant capture it can make"):
    val white = "6/7/8/9/10/K4P5/4p5/9/8/7/5k w"
    val black = "6/7/8/9/10/K4p5/5P4/9/8/7/5k b"
    val examples = List((white, "g6", "f6g6", "g5"), (black, "g5", "f6g5", "g6"))

    examples.foreach: (fen, target, notation, captured) =>
      val state = HexFen.read(s"$fen - 0 1").get
      assertEquals(HexFen.enPassantOptions(state.position), List(target))
      val withRight = HexFen.read(s"$fen $target 0 1").get
      val move = HexFen.readMove(notation).get
      assert(state.play(move).isEmpty)
      val after = withRight.play(move).get
      assert(!after.position.pieces.contains(HexFen.cell(captured).get.key))
      assertEquals(after.position.enPassant, None)

    val withoutCapturer = HexFen.read(s"${white.replace("K4P5", "K10")} - 0 1").get
    assertEquals(HexFen.enPassantOptions(withoutCapturer.position), Nil)

  test("editor loads empty boards independently of game validation"):
    val empty = "6/7/8/9/10/11/10/9/8/7/6 w - 0 1"
    assertEquals(HexFen.readEditor(empty).map(_.fen), Some(empty))
    assertEquals(HexFen.read(empty), None)

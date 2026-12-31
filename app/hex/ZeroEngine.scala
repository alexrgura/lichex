package lila.app.hex

import lila.core.hex.{ Glinski, HexFen }

import java.io.File
import java.util.concurrent.TimeUnit
import scala.concurrent.{ ExecutionContext, Future, blocking }
import scala.util.control.NonFatal

object ZeroEngine:
  val path = "target/hex-zero/lichex-move"
  val levels = Vector(50, 100, 250, 500, 1000, 2500, 7500, 20000)

  def simulations(level: Int): Option[Int] = levels.lift(level - 1)
  def available(file: File): Boolean = file.isFile && file.canExecute

final class ZeroEngine(executable: File)(using ExecutionContext):
  def choose(position: Glinski.Position, simulations: Int): Future[Option[Glinski.Move]] =
    Future(blocking {
      try
        val fen = HexFen.State(position, halfmoves = 0, fullmoves = 1).fen
        val process = new ProcessBuilder(executable.getAbsolutePath, fen, simulations.toString)
          .redirectError(ProcessBuilder.Redirect.DISCARD)
          .start()
        try
          if process.waitFor(20, TimeUnit.SECONDS) && process.exitValue() == 0 then
            val output = process.inputReader(java.nio.charset.StandardCharsets.US_ASCII)
            try Option(output.readLine()).flatMap(HexFen.readMove)
            finally output.close()
          else None
        finally
          if process.isAlive then process.destroyForcibly().waitFor()
      catch
        case NonFatal(e) =>
          lila.log("hex.engine").warn("HexChess Zero search failed", e)
          None
    })

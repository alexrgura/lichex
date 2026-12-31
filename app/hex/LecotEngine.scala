package lila.app.hex

import lila.core.hex.{ Glinski, HexFen }

import java.nio.file.{ Files, Path }
import java.util.concurrent.Semaphore
import scala.concurrent.{ ExecutionContext, Future, blocking }
import scala.concurrent.duration.*
import scala.util.control.NonFatal

import org.apache.pekko.actor.Scheduler

final class LecotEngine(executable: Path)(using ExecutionContext, Scheduler):
  import LecotEngine.*

  private val capacity = new Semaphore(2)

  def available: Boolean = Files.isRegularFile(executable) && Files.isExecutable(executable)

  def analyse(state: HexFen.State, maxDepth: Int, seconds: Int): Future[Either[Failure, Evaluation]] =
    if !available then Future.successful(Left(Failure.Unavailable))
    else if !capacity.tryAcquire() then Future.successful(Left(Failure.Busy))
    else
      Future(blocking {
        try search(state, maxDepth, seconds).toRight(Failure.NoSuggestion)
        catch
          case NonFatal(e) =>
            lila.log("hex.engine").warn("Lecot engine search failed", e)
            Left(Failure.Unavailable)
        finally capacity.release()
      })

  private def search(state: HexFen.State, maxDepth: Int, seconds: Int): Option[Evaluation] =
    val process = new ProcessBuilder(executable.toAbsolutePath.toString)
      .redirectError(ProcessBuilder.Redirect.DISCARD)
      .start()
    val expired = new java.util.concurrent.atomic.AtomicBoolean(false)
    val watchdog = summon[Scheduler].scheduleOnce(seconds.seconds):
      expired.set(true)
      process.destroyForcibly()
      ()
    try
      val commands = process.outputWriter(java.nio.charset.StandardCharsets.US_ASCII)
      val output = process.inputReader(java.nio.charset.StandardCharsets.US_ASCII)
      try
        commands.write(s"position fen ${state.fen}\ngo depth $maxDepth\n")
        commands.flush()
        var evaluation = Option.empty[(Int, Int, Int, String)]
        var best = Option.empty[String]
        try
          Iterator.continually(output.readLine()).takeWhile(_ != null).take(24).takeWhile {
            case info(depth, nodes, cp, move) =>
              evaluation = for
                d <- depth.toIntOption
                n <- nodes.toIntOption
                c <- cp.toIntOption
              yield (d, n, c, move)
              true
            case bestMove(move) =>
              best = Some(move)
              false
            case _ => true
          }.foreach(_ => ())
        catch case _: java.io.IOException if expired.get() => ()
        for
          (depth, nodes, cp, moveText) <- evaluation
          if best.contains(moveText) || expired.get()
          move <- HexFen.readMove(moveText)
          if Glinski.play(state.position, move).isDefined
        yield Evaluation(move, if state.position.turn == "white" then cp else -cp, depth, nodes, expired.get())
      finally output.close()
    finally
      process.destroyForcibly()
      watchdog.cancel()

object LecotEngine:
  enum Failure:
    case Unavailable, Busy, NoSuggestion

  case class Evaluation(move: Glinski.Move, cp: Int, depth: Int, nodes: Int, timedOut: Boolean)

  private val info = "info depth ([0-9]+) time \\S+ nodes ([0-9]+) score cp (-?[0-9]+) pv (\\S+)".r
  private val bestMove = "bestmove (\\S+)".r

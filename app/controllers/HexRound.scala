package controllers

import java.util.concurrent.{ ConcurrentHashMap, Semaphore }

import com.github.benmanes.caffeine.cache.Caffeine
import play.api.libs.json.*
import play.api.mvc.{ AnyContent, RequestHeader, Result }
import play.api.routing.Router

import lila.app.{ *, given }
import lila.app.hex.{ HexExplorer, HexGames, LecotEngine, ZeroEngine }
import lila.core.hex.{ Glinski, HexFen }
import lila.core.chat.PublicSource
import lila.db.dsl.*
import lila.rating.Perf.given
import scala.concurrent.duration.*

final class HexRound(env: Env) extends LilaController(env):

  import Glinski.given
  import HexGames.{ accountFields, accounts, archiveFields, finishedStatuses, Clock, key, newGame, ratedPlayers }

  private val games = env.hexGames.collection
  private lazy val engine = LecotEngine(
    env.getFile.exec(env.config.getOptional[String]("hex.local.engine.path")
      .getOrElse("target/hex-engine/hex_chess_engine")).toPath
  )(using env.executor, env.system.scheduler)

  private lazy val zeroExecutable = env.getFile.exec(ZeroEngine.path)
  private lazy val zero = ZeroEngine(zeroExecutable)(using env.executor)
  private val zeroSlots = new Semaphore(2)
  private val zeroGames = ConcurrentHashMap.newKeySet[String]()

  private def hexEnabled = env.config.getOptional[Boolean]("hex.local.enabled").contains(true)

  private def zeroPlayable = hexEnabled && ZeroEngine.available(zeroExecutable)

  private def zeroAvailable =
    List("hexchess_wasm.js", "hexchess_wasm_bg.wasm").forall: file =>
      env.getFile.exec(s"public/npm/hexchess-zero/$file").isFile

  private object Route:
    def unapply(request: RequestHeader): Some[(String, String)] = Some(request.method -> request.path)

  private val gamePath = "/hex/game/([0-9a-f]{32})".r
  private val gameAnalysisPath = "/hex/game/([0-9a-f]{32})/analysis".r
  private val watcherRooms = Caffeine.newBuilder()
    .expireAfterAccess(java.time.Duration.ofSeconds(30))
    .maximumSize(2048)
    .build[String, Map[String, (Option[UserId], Long)]]()

  private val roundSubscribers = Caffeine.newBuilder()
    .expireAfterWrite(java.time.Duration.ofSeconds(30))
    .maximumSize(4096)
    .build[String, Map[String, Long]]()

  private def subscribeRound(id: String)(using Context): Unit =
    req.headers.get("X-Hex-Sri").filter(_.matches("[a-zA-Z0-9_-]{1,32}")).foreach: sri =>
      val now = nowMillis
      roundSubscribers.asMap.compute(id, (_, previous) =>
        val live = Option(previous).getOrElse(Map.empty).filter((_, expiry) => expiry > now)
        if live.size < 512 || live.contains(sri) then live.updated(sri, now + 15_000) else live
      )
      ()

  private def roundChanged(id: String): Unit =
    Option(roundSubscribers.getIfPresent(id)).foreach: subscribers =>
      val now = nowMillis
      val recipients = subscribers.iterator.collect { case (sri, expiry) if expiry > now => sri }.toList
      if recipients.nonEmpty then
        lila.common.Bus.pub(lila.core.socket.remote.TellSrisOut(recipients, Json.obj("t" -> "hexRound", "d" -> id)))

  private def changed(id: String, result: Result): Result =
    roundChanged(id)
    result

  private val watcherChatPath = "/hex/games/([0-9a-f]{32})/spectator-chat".r
  private val statePath = "/hex/games/([0-9a-f]{32})".r
  private val replayPath = "/hex/games/([0-9a-f]{32})/replay/([0-9]{1,6})".r
  private val cancelPath = "/hex/games/([0-9a-f]{32})/cancel".r
  private val joinPath = "/hex/games/([0-9a-f]{32})/join".r
  private val chatPath = "/hex/games/([0-9a-f]{32})/chat".r
  private val actionPath = "/hex/games/([0-9a-f]{32})/action".r
  private val rematchPath = "/hex/games/([0-9a-f]{32})/rematch".r
  private val computerPath = "/hex/games/([0-9a-f]{32})/computer".r
  private val movePath = "/hex/games/([0-9a-f]{32})/move".r

  val router: Router = Router.from:
    case Route("GET", "/hex") => index
    case Route("GET", "/hex/correspondence") => correspondence
    case Route("GET", "/hex/rating") => rating
    case Route("GET", "/hex/editor") => editor
    case Route("GET", "/hex/editor.json") => editorData
    case Route("POST", "/hex/editor/position") => editorPosition
    case Route("GET", "/hex/games") => archive
    case Route("GET", "/hex/explorer/lichess") => openingExplorer
    case Route("GET", "/hex/analysis") => freeAnalysis
    case Route("POST", "/hex/analysis") => analysePosition
    case Route("POST", "/hex/analysis/import") => importAnalysis
    case Route("POST", "/hex/analysis/engine") => engineAnalysis
    case Route("GET", gameAnalysisPath(id)) => gameAnalysis(id)
    case Route("POST", "/hex/games") => create
    case Route("GET", gamePath(id)) => game(id)
    case Route("GET", statePath(id)) => state(id)
    case Route("GET", replayPath(id, ply)) => replay(id, ply.toInt)
    case Route("POST", joinPath(id)) => join(id)
    case Route("POST", cancelPath(id)) => cancel(id)
    case Route("POST", movePath(id)) => move(id)
    case Route("POST", computerPath(id)) => computerMove(id)
    case Route("GET", watcherChatPath(id)) => watcherChat(id)
    case Route("POST", watcherChatPath(id)) => writeWatcherChat(id)
    case Route("POST", chatPath(id)) => chat(id)
    case Route("POST", actionPath(id)) => gameAction(id)
    case Route("POST", rematchPath(id)) => rematch(id)


  private def index = Open:
    Ok.page(views.hexRound.page(None))

  private def correspondence = Auth { _ ?=> me ?=>
    env.hexGames.currentlyPlaying(me.userId, correspondenceOnly = true).map: games =>
      noStore(Ok(Json.toJson(games.map(game =>
        Json.obj("url" -> s"/hex/game/${game.id}", "opponent" ->
          game.accounts(!game.color).map(env.user.lightUserApi.syncFallback(_).name.value))
      ))))
  }

  private def game(id: String) = Open:
    games.find(bid(id)).one[Bdoc].flatMap:
      case Some(doc) =>
        if joined(doc) then
          blockedSpectator(doc).flatMap:
            if _ then fuccess(NotFound)
            else
              val watch = getBool("watch")
              val correspondenceSeat = Option.when(!watch && correspondenceDays(doc).isDefined) {
                List("white", "black").find(color => accountFor(doc, color).exists(ctx.userId.contains))
                  .flatMap(doc.getAsOpt[String](_))
              }.flatten
              Ok.page(views.hexRound.page(Some(id), getBool("flip"), watch, correspondenceSeat)).map(noStore)
        else if getBool("watch") || lobbyHost(doc).isDefined then fuccess(NotFound)
        else
          val clock = readClock(doc).map(c => s"${BigDecimal(c.initial / 60_000d).bigDecimal.stripTrailingZeros.toPlainString}+${c.increment / 1000}")
          Ok.page(views.hexRound.waiting(id, clock))
      case None => fuccess(NotFound)

  private def editorState(using Context) = get("fen").flatMap(HexFen.readEditor) | HexFen.initial

  private def editorConfig(state: HexFen.State)(using Context) =
    editorPositionJson(state) ++ Json.obj(
      "initial" -> Glinski.initial,
      "initialFen" -> HexFen.initial.fen,
      "color" -> (getColor("color") | Color.white).name,
      "engines" -> Json.obj("lecot" -> engine.available, "zero" -> zeroAvailable),
      "computer" -> zeroPlayable,
      "positions" -> List(
        Some(Json.obj("name" -> lila.core.i18n.I18nKey.site.startPosition.txt(), "fen" -> HexFen.initial.fen)),
        HexFen.readMove("f5f6").flatMap(HexFen.initial.play).map: opening =>
          Json.obj("name" -> "Central pawn advance (1. f5–f6)", "fen" -> opening.fen),
        Some(Json.obj("name" -> "Pawn promotion endgame", "fen" -> "6/7/8/9/10/K8P1/10/9/8/7/5k w - 0 1"))
      ).flatten
    )

  private def editor = Open:
    Ok.page(views.hexRound.editor(editorConfig(editorState)))

  private def editorData = Open:
    fuccess(noStore(Ok(editorConfig(editorState))))

  private def editorPosition = OpenBodyOf(parse.json(1024)):
    val fen = (summon[BodyContext[JsValue]].body.body \ "fen").asOpt[String]
    fuccess(fen.flatMap(HexFen.readEditor).fold(BadRequest("Invalid Gliński FEN")): state =>
      noStore(Ok(editorPositionJson(state)))
    )

  private def editorPositionJson(state: HexFen.State): JsObject =
    val legal = HexFen.read(state.fen)
    Json.obj(
      "fen" -> state.fen,
      "position" -> state.position,
      "legalFen" -> legal.map(_.fen),
      "playable" -> legal.exists(s => Glinski.destinations(s.position).nonEmpty),
      "enPassantOptions" -> legal.toList.flatMap(s => HexFen.enPassantOptions(s.position))
    )

  private def explorerFilters(using Context) =
    def rating(key: String) = get(key).flatMap(_.toIntOption).filter(_ >= 0)
    HexExplorer.Filters(
      get("speed").filter(key => HexExplorer.speeds.exists(_.key.value == key)),
      rating("minRating"),
      rating("maxRating")
    )

  private def archive = Open:
    val filters = explorerFilters
    val before = get("before").filter(_.matches("[0-9a-f]{32}"))
    before.traverse(id =>
      games.find(HexExplorer.publicGames ++ bid(id), bdoc("archiveAt" -> true).some).one[Bdoc]
    ).flatMap: cursor =>
      val filter = (before, cursor.flatten.flatMap(_.getAsOpt[Instant]("archiveAt"))) match
        case (Some(id), Some(date)) => bdoc("$or" -> List(
          bdoc("archiveAt" -> bdoc("$lt" -> date)),
          bdoc("archiveAt" -> date, "_id" -> bdoc("$lt" -> id))
        ))
        case _ => bdoc()
      recentGames(filter ++ filters.query, HexExplorer.summaryFields, 31).flatMap: docs =>
        Ok.page(views.hexRound.archive(
          docs.take(30).flatMap(gameSummary),
          docs.lift(30).flatMap(_ => docs.lift(29)).flatMap(_.getAsOpt[String]("_id")),
          filters
        ))

  private def recentGames(filter: Bdoc, projection: Bdoc, count: Int) =
    games.find(HexExplorer.publicGames ++ filter, projection.some)
      .sort(bdoc("archiveAt" -> -1, "_id" -> -1)).cursor[Bdoc]().list(count)

  private def gameSummary(doc: Bdoc): Option[HexExplorer.Game] =
    for
      id <- doc.getAsOpt[String]("_id")
      archive <- doc.getAsOpt[Bdoc]("archive")
    yield
      val players = accounts(doc)
      val ratings = doc.getAsOpt[Bdoc]("ratingStart")
      def player(color: chess.Color) =
        val rating = ratings.flatMap(_.getAsOpt[lila.core.perf.Perf](color.name)).map(_.intRating.value)
        val name = players(color).map(env.user.lightUserApi.syncFallback(_).name.value)
        HexExplorer.Player(name, rating)
      val entry = doc.getAsOpt[List[Bdoc]]("explorer").flatMap(_.headOption)
      HexExplorer.Game(id, player(chess.Color.White), player(chess.Color.Black),
        archive.getAsOpt[String]("winner"), archive.getAsOpt[Instant]("finishedAt").orElse(doc.getAsOpt[Instant]("archiveAt")),
        entry.flatMap(_.getAsOpt[Int]("ply")), entry.flatMap(_.getAsOpt[String]("san")), doc.getAsOpt[String]("explorerSpeed"))

  private def openingExplorer = Open:
    get("fen").flatMap(HexFen.read) match
      case None => fuccess(BadRequest("Invalid Gliński FEN"))
      case Some(state) =>
        val fen = HexExplorer.key(state.position)
        val filters = explorerFilters.query
        HexExplorer.moves(games, fen, filters).zip(
          recentGames(filters ++ bdoc("explorer.fen" -> fen), HexExplorer.summaryFields ++ bdoc("explorer.$" -> true), 12)
        ).map: (moves, docs) =>
          noStore(Ok(Json.obj("moves" -> moves, "recentGames" -> docs.flatMap(gameSummary))))

  private def freeAnalysis = Open:
    Ok.page(views.hexRound.analysis(None, Nil, get("fen"), engine.available, zeroAvailable))

  private def gameAnalysis(id: String) = Open:
    games.find(bid(id)).one[Bdoc].flatMap:
      case Some(doc) if joined(doc) =>
        blockedSpectator(doc).flatMap:
          if _ then fuccess(NotFound)
          else Ok.page(views.hexRound.analysis(Some(id), moveRecords(doc), doc.getAsOpt[String]("initialFen"), engine.available, zeroAvailable))
      case _ => fuccess(NotFound)

  private def analysePosition = OpenBodyOf(parse.json(256_000)):
    val json = summon[BodyContext[JsValue]].body.body
    val request = for
      line <- (json \ "line").asOpt[List[Glinski.Move]]
      move <- (json \ "move").validateOpt[Glinski.Move].asOpt
      if line.size + move.size <= 2048
      fen <- (json \ "fen").validateOpt[String].asOpt
    yield (line, move, fen)
    request match
      case None => fuccess(BadRequest("Invalid analysis line"))
      case Some((line, move, fen)) =>
        fen.fold(Option(HexFen.initial))(HexFen.read) match
          case None => fuccess(BadRequest("Invalid Gliński FEN"))
          case Some(initial) =>
            val before = line.foldLeft(Option(initial)) { (state, ply) =>
              state.flatMap(_.play(ply))
            }
            val step = before.flatMap { state =>
              move.fold(Option(state -> Option.empty[JsObject])) { played =>
                state.play(played).map(_ -> Some(Glinski.recordedMove(state.position, played)))
              }
            }
            fuccess(step.fold(BadRequest("Illegal move in analysis line")) { (state, recorded) =>
              val studyMove = for
                played <- move
                parent <- before
              yield Json.obj(
                "id" -> HexFen.moveId(played).toString,
                "san" -> HexFen.notation(parent, played, state),
                "hexMove" -> HexFen.writeMove(played)
              )
              noStore(Ok(analysisPositionJson(state, recorded).add("studyMove" -> studyMove)))
            })

  private def analysisPositionJson(state: HexFen.State, recorded: Option[JsObject] = None): JsObject =
    val position = state.position
    val destinations = Glinski.destinations(position)
    Json.obj(
      "position" -> position,
      "fen" -> state.fen,
      "ply" -> state.ply,
      "destinations" -> destinations,
      "status" -> boardResult(position, destinations),
      "check" -> Glinski.inCheck(position, position.turn),
      "move" -> recorded
    )

  private def importAnalysis = OpenBodyOf(parse.json(256_000)):
    val json = summon[BodyContext[JsValue]].body.body
    val request = for
      fen <- (json \ "fen").validateOpt[String].asOpt
      initial <- fen.fold(Option(HexFen.initial))(HexFen.read)
      moves <- (json \ "moves").asOpt[Vector[JsObject]].filter(_.size <= 2048)
    yield (initial, moves)
    request match
      case None => fuccess(BadRequest("Invalid Gliński PGN or FEN"))
      case Some((initial, moves)) =>
        val states = scala.collection.mutable.ArrayBuffer(initial)
        val records = Vector.newBuilder[JsObject]
        val invalid = moves.find { row =>
          val result = for
            parent <- (row \ "parent").asOpt[Int].filter(i => i >= 0 && i < states.size)
            token <- (row \ "san").asOpt[String].filter(_.length <= 24)
            move <- HexFen.readAnalysisMove(token)
            before = states(parent)
            after <- before.play(move)
          yield
            states += after
            records += Json.obj("parent" -> parent, "move" -> Glinski.recordedMove(before.position, move))
          result.isEmpty
        }
        fuccess(invalid.fold(noStore(Ok(Json.obj("initial" -> analysisPositionJson(initial), "moves" -> records.result())))) { row =>
          BadRequest(s"Invalid Gliński move: ${(row \ "san").asOpt[String].fold("?")(_.take(24))}")
        })

  private def engineAnalysis = OpenBodyOf(parse.json(4096)):
    val json = summon[BodyContext[JsValue]].body.body
    val request = for
      state <- (json \ "fen").asOpt[String].flatMap(HexFen.read)
      depth <- (json \ "depth").validateOpt[Int].asOpt.map(_.getOrElse(5)).filter(d => d >= 1 && d <= 8)
      seconds <- (json \ "seconds").validateOpt[Int].asOpt.map(_.getOrElse(3)).filter(t => t >= 1 && t <= 15)
    yield (state, depth, seconds)
    request match
      case None => fuccess(BadRequest("Invalid Gliński FEN or engine search limits"))
      case Some((state, _, _)) if Glinski.destinations(state.position).isEmpty =>
        fuccess(UnprocessableEntity("This position has no legal moves."))
      case Some((state, depth, seconds)) =>
        engine.analyse(state, depth, seconds).map:
          case Right(evaluation) =>
            noStore(Ok(Json.obj(
              "move" -> Glinski.recordedMove(state.position, evaluation.move),
              "cp" -> evaluation.cp,
              "depth" -> evaluation.depth,
              "nodes" -> evaluation.nodes,
              "timedOut" -> evaluation.timedOut
            )))
          case Left(LecotEngine.Failure.Busy) => TooManyRequests("The engine is busy. Try again.")
          case Left(LecotEngine.Failure.Unavailable) => ServiceUnavailable("Lecot’s engine is unavailable.")
          case Left(LecotEngine.Failure.NoSuggestion) =>
            UnprocessableEntity("Lecot’s engine did not return a legal suggestion for this position.")

  private def create = OpenBody:
    val json = reqBody.body match
      case body: AnyContent => body.asJson.getOrElse(Json.obj())
      case _ => Json.obj()
    val minutes = (json \ "minutes").asOpt[Double].getOrElse(5d)
    val increment = (json \ "increment").asOpt[Int].getOrElse(3)
    val color = (json \ "color").asOpt[String].getOrElse("white")
    val level = (json \ "level").validateOpt[Int].asOpt
    val start = (json \ "fen").validateOpt[String].asOpt.flatMap:
      _.fold(Option(HexFen.initial))(HexFen.read).filter(state => Glinski.destinations(state.position).nonEmpty)
    if !minutes.isFinite || minutes < 0 || minutes > 180 || increment < 0 || increment > 180
    then fuccess(BadRequest("Invalid time control"))
    else if !Set("white", "black", "random").contains(color) then fuccess(BadRequest("Invalid color"))
    else if level.isEmpty || level.flatten.exists(ZeroEngine.simulations(_).isEmpty) then
      fuccess(BadRequest("Invalid HexChess Zero strength"))
    else if level.flatten.isDefined && !zeroPlayable then
      fuccess(ServiceUnavailable("HexChess Zero is unavailable."))
    else if start.isEmpty then fuccess(BadRequest("Invalid or finished Gliński starting position"))
    else
      val ai = level.flatten
      val id = key()
      val white = key()
      val black = key()
      val homeColor =
        if color != "random" then color
        else if java.util.concurrent.ThreadLocalRandom.current().nextBoolean() then "white"
        else "black"
      val guest = Glinski.opposite(homeColor)
      val clock = Clock.initial(math.round(minutes * 60_000), increment * 1000L)
      val players = chess.ByColor(ctx.userId.ifTrue(homeColor == "white"), ctx.userId.ifTrue(homeColor == "black"))
      val doc = newGame(id, white, black, guest, joined = ai.isDefined, clock, ai, start.get) ++ accountFields(players)
      env.hexGames.ratingSnapshotFields(players).flatMap(fields => games.insert.one(doc ++ fields)).map: _ =>
        val (hostSeat, invite) = if homeColor == "white" then white -> black else black -> white
        noStore(Created(Json.obj(
          "id" -> id,
          "seat" -> hostSeat,
          "invite" -> Option.when(ai.isEmpty)(invite),
          "white" -> Option.when(homeColor == "white")(hostSeat)
        )))

  private def lobbyHost(doc: Bdoc) = doc.getAsOpt[Bdoc]("lobbyHost")

  private def rating = Auth { _ ?=> me ?=>
    env.hexGames.perf(me.userId).map { value =>
      noStore(Ok(Json.obj("rating" -> (value.intRating.value * (if value.provisional.yes then -1 else 1)))))
    }
  }

  private def state(id: String) = Open:
    val token = req.headers.get("X-Hex-Seat")
    games.find(bid(id)).one[Bdoc].flatMap:
      case None => fuccess(NotFound)
      case Some(doc) =>
        blockedSpectator(doc).flatMap:
          if _ then fuccess(NotFound)
          else
            subscribeRound(id)
            settleGame(doc).flatMap: settled =>
              val current = if settled then games.find(bid(id)).one[Bdoc].map(_.getOrElse(doc)) else fuccess(doc)
              current.flatMap: game =>
                env.user.lightUserApi.preloadMany(playerIds(game)).map: _ =>
                  snapshot(game, token, ctx.kid.no)

  private def joined(doc: Bdoc): Boolean = doc.getAsOpt[Boolean]("joined").contains(true)

  private def playerIds(doc: Bdoc): List[UserId] =
    List("white", "black").flatMap(accountFor(doc, _))

  private def participant(doc: Bdoc)(using ctx: Context): Boolean = ctx.userId.exists(playerIds(doc).contains)

  private def active(doc: Bdoc): Boolean =
    joined(doc) && doc.getAsOpt[String]("ended").isEmpty &&
      !doc.getAsOpt[Long]("ratingDue").exists(_ <= nowMillis)

  private def blockedSpectator(doc: Bdoc)(using ctx: Context): Fu[Boolean] =
    (active(doc) && !participant(doc)).so(env.relation.api.isBlockedByAny(playerIds(doc))(using ctx.me))

  private def crowd(id: String, viewing: Boolean)(using ctx: Context): JsObject =
    val now = nowMillis
    val sri = get("sri").filter(_.matches("[a-zA-Z0-9_-]{1,32}"))
    val viewers = watcherRooms.asMap.compute(id, (_, previous) =>
      val recent = Option(previous).getOrElse(Map.empty).filter((_, member) => member._2 > now - 15_000)
      sri.fold(recent): key =>
        if viewing && (recent.size < 1000 || recent.contains(key)) then recent.updated(key, ctx.userId -> now)
        else recent - key
    ).values
    val users = viewers.flatMap(_._1).toSet
    Json.obj(
      "nb" -> (users.size + viewers.count(_._1.isEmpty)),
      "users" -> users.toList.sortBy(_.value).take(20).map(env.user.lightUserApi.syncFallback(_).name.value)
    )

  private def watcherChat(id: String) = Open:
    games.find(bid(id)).one[Bdoc].flatMap:
      case Some(doc) if joined(doc) =>
        blockedSpectator(doc).flatMap:
          if _ then fuccess(NotFound)
          else
            val viewing = seat(doc, req.headers.get("X-Hex-Seat")).isEmpty && (!active(doc) || !participant(doc))
            val viewers = crowd(id, viewing)
            val chat =
              (ctx.kid.no && ctx.noBot && viewing && (ctx.isAuth || req.client.isHuman)).optionFu:
                val source = PublicSource.HexWatcher(id)
                env.chat.api.userChat.cached.findMine(ChatId(source.resourceId.value))(using ctx.me).map: c =>
                  views.chat.json(
                    c.chat, c.lines,
                    name = lila.core.i18n.I18nKey.site.spectatorRoom.txt()(using ctx.translate),
                    timeout = c.timeout,
                    public = true,
                    resource = source
                  )
            chat.map(room => noStore(Ok(Json.obj("crowd" -> viewers, "chat" -> room))))
      case _ => fuccess(NotFound)

  private def writeWatcherChat(id: String) = AuthBody(parse.json(4096)):
    (ctx: BodyContext[JsValue]) ?=> (me: Me) ?=>
      val text = (ctx.body.body \ "text").asOpt[String].fold("")(_.trim)
      if !ctx.kid.no || !ctx.noBot then fuccess(Forbidden)
      else if text.isEmpty || text.length > 140 then fuccess(BadRequest("Write a message of up to 140 characters"))
      else
        games.find(bid(id)).one[Bdoc].flatMap:
          case Some(doc) if joined(doc) =>
            blockedSpectator(doc).flatMap:
              if _ then fuccess(NotFound)
              else if (active(doc) && participant(doc)) || seat(doc, req.headers.get("X-Hex-Seat")).isDefined then
                fuccess(Forbidden)
              else
                val source = PublicSource.HexWatcher(id)
                env.chat.api.userChat
                  .write(ChatId(source.resourceId.value), me.userId, text, Some(source), _.round)
                  .inject(NoContent)
          case _ => fuccess(NotFound)

  if hexEnabled then
    lila.common.LilaScheduler("HexRatings", _.Every(4.seconds), _.AtMost(20.seconds), _.Delay(7.seconds)):
      games.find(bdoc("ratingDue" -> bdoc("$lte" -> nowMillis)))
        .sort(bdoc("ratingDue" -> 1)).cursor[Bdoc]().list(40)
        .flatMap(_.foldLeft(fuccess(()))((done, doc) => done.flatMap(_ => settleGame(doc).void)))
        .flatMap(_ => env.hexGames.publishRatings)

  if hexEnabled then
    lila.common.LilaScheduler("HexGameHistory", _.Every(4.seconds), _.AtMost(20.seconds), _.Delay(5.seconds)):
      games.find(bdoc("historyIndexed" -> bdoc("$exists" -> false))).cursor[Bdoc]().list(50)
        .flatMap(_.sequentially(backfillHistory)).void

  if hexEnabled then
    lila.common.LilaScheduler("HexOpeningExplorer", _.Every(4.seconds), _.AtMost(20.seconds), _.Delay(5.seconds)):
      games.find(HexExplorer.publicGames ++ bdoc("explorerMetadata" -> bdoc("$ne" -> true)),
        HexExplorer.indexFields.some
      ).cursor[Bdoc]().list(25).flatMap(_.sequentially { doc =>
        val fields = HexExplorer.metadata(doc) ++
          (if doc.getAsOpt[Boolean]("explorerIndexed").contains(true) then bdoc() else HexExplorer.index(doc))
        games.update.one(
          bdoc("_id" -> doc.getAsOpt[String]("_id").get, "revision" -> doc.getAsOpt[Int]("revision")),
          bdoc("$set" -> fields)
        ).void
      }).void

  private def legacyDate(doc: Bdoc): Option[Instant] =
    doc.getAsOpt[Instant]("createdAt")
      .orElse(doc.getAsOpt[Long]("tvMovedAt").map(java.time.Instant.ofEpochMilli))
      .orElse(for
        rating <- doc.getAsOpt[Bdoc]("ratingResult")
        white <- rating.getAsOpt[lila.core.perf.Perf]("white")
        latest <- white.latest
      yield latest)
      .orElse(readClock(doc).flatMap(_.started).map(java.time.Instant.ofEpochMilli))

  private def backfillHistory(doc: Bdoc): Fu[Unit] =
    val guest = chess.Color.fromWhite(guestColor(doc) == "white")
    val players = ratedPlayers(doc).fold {
      val host = lobbyHost(doc).flatMap(_.getAsOpt[String]("name")).flatMap(UserStr.read).map(_.id)
      val other = doc.getAsOpt[String]("lobbyGuestName").flatMap(UserStr.read).map(_.id)
      if guest.white then chess.ByColor(other, host) else chess.ByColor(host, other)
    }(_.map(some))
    val fields = accountFields(players) ++ bdoc("historyIndexed" -> true)
    val game = doc ++ fields
    val terminal = if players.toList.exists(_.isDefined) && doc.getAsOpt[String]("position").isDefined then
      val position = readPosition(doc)
      val clock = readClock(doc)
      val status = result(doc, position, clock, nowMillis)
      if finishedStatuses(status) then
        archiveFields(game, status, winnerOf(doc, position, status), legacyDate(doc)) ++
          (if status == "timeout" && doc.getAsOpt[String]("ended").isEmpty then bdoc("ratingDue" -> nowMillis) else bdoc())
      else if status == "playing" && playedPlies(doc) >= 2 then
        bdoc("ratingDue" -> clock.flatMap(clockDeadline(_, position.turn)))
      else bdoc()
    else bdoc()
    games.update.one(
      bdoc("_id" -> doc.getAsOpt[String]("_id").get, "revision" -> doc.getAsOpt[Int]("revision")),
      bdoc("$set" -> (fields ++ terminal))
    ).void

  private def winnerOf(doc: Bdoc, position: Glinski.Position, status: String): Option[String] =
    status match
      case "checkmate" | "timeout" | "stalemate" => Some(Glinski.opposite(position.turn))
      case _ => doc.getAsOpt[String]("winner")

  private def correspondenceDays(doc: Bdoc) = doc.getAsOpt[Int]("daysPerTurn")

  private def correspondenceDeadline(doc: Bdoc, now: Long) =
    correspondenceDays(doc).map(days => now + days.days.toMillis)

  private def openingDeadline(doc: Bdoc): Option[Long] =
    if correspondenceDays(doc).isEmpty && playedPlies(doc) < 2 && ratedPlayers(doc).isDefined && doc.getAsOpt[String]("ended").isEmpty then
      doc.getAsOpt[Long]("ratingDue")
    else None

  private def settleGame(doc: Bdoc): Fu[Boolean] =
    val needsRating = ratedPlayers(doc).isDefined && doc.getAsOpt[Bdoc]("ratingResult").isEmpty
    val now = nowMillis
    val due = doc.getAsOpt[Long]("ratingDue").exists(_ <= now)
    if openingDeadline(doc).exists(_ <= now) then
      games.update.one(
        bdoc("_id" -> doc.getAsOpt[String]("_id").get, "revision" -> doc.getAsOpt[Int]("revision")),
        bdoc("$set" -> bdoc("ended" -> "aborted", "revision" -> (doc.getAsOpt[Int]("revision").get + 1)),
          "$unset" -> bdoc("ratingDue" -> true))
      ).map(_.n == 1)
    else if playedPlies(doc) < 2 || (!needsRating && !due) then fuccess(false)
    else
      val position = readPosition(doc)
      val clock = readClock(doc)
      val status = result(doc, position, clock, now)
      if !finishedStatuses(status) then fuccess(false)
      else
        val winner = winnerOf(doc, position, status)
        val revision = doc.getAsOpt[Int]("revision").get
        val timeout = status == "timeout" && doc.getAsOpt[String]("ended").isEmpty
        val archive = if doc.getAsOpt[Bdoc]("archive").isDefined then bdoc()
          else archiveFields(doc, status, winner, legacyDate(doc), Option.when(timeout)(nowInstant))
        val fields = if timeout then
          archive ++ bdoc("ended" -> status, "winner" -> winner, "revision" -> (revision + 1)) ++
            clock.fold(bdoc())(c => bdoc("clock" -> c.freeze(position.turn, now).document))
        else archive
        val save = if needsRating then
          env.hexGames
            .settle(doc, winner.map(side => chess.Color.fromWhite(side == "white")), status == "stalemate", fields)
        else
          games.update.one(
            bdoc("_id" -> doc.getAsOpt[String]("_id").get, "revision" -> revision),
            bdoc("$set" -> fields, "$unset" -> bdoc("ratingDue" -> true))
          ).void
        save.map(_ => true).recover { case scala.util.control.NonFatal(error) =>
          lila.log("hex.rating").warn("Gliński game settlement failed", error)
          false
        }

  private def replay(id: String, ply: Int) = Open:
    games.find(bid(id)).one[Bdoc].flatMap:
      case Some(doc) if joined(doc) =>
        blockedSpectator(doc).map:
          if _ then NotFound
          else
            val history = moveHistory(doc)
            if ply > history.size then NotFound
            else replayHistory(doc, history.take(ply)).fold(NotFound)(pos => noStore(Ok(Json.toJson(pos))))
      case _ => fuccess(NotFound)

  private def join(id: String) = OpenBody:
    val token = req.headers.get("X-Hex-Seat")
    games.find(bid(id)).one[Bdoc].flatMap:
      case Some(doc) if lobbyHost(doc).isEmpty && seat(doc, token).contains(guestColor(doc)) =>
        if doc.getAsOpt[Boolean]("cancelled").contains(true) then fuccess(Conflict("Challenge canceled"))
        else
          val players = accounts(doc).mapWithColor { (color, id) =>
            if color.name == guestColor(doc) then ctx.userId.orElse(id) else id
          }
          ctx.userId.traverse(env.hexGames.joinRatingFields(chess.Color.fromWhite(guestColor(doc) == "white"), _))
            .flatMap(fields =>
              games.update.one(
                bdoc("_id" -> id, "joined" -> false, "cancelled" -> bdoc("$ne" -> true)),
                bdoc("$set" -> (bdoc("joined" -> true) ++ accountFields(players) ++ fields.getOrElse(bdoc())))
              )
            ).map(result =>
            if result.n == 1 then changed(id, NoContent)
            else if joined(doc) then NoContent
            else Conflict("Challenge is no longer available")
          )
      case Some(_) => fuccess(Forbidden)
      case None => fuccess(NotFound)

  private def cancel(id: String) = OpenBody:
    val token = req.headers.get("X-Hex-Seat")
    games.find(bid(id)).one[Bdoc].flatMap:
      case Some(doc) if seat(doc, token).exists(_ != guestColor(doc)) =>
        games.update.one(
          bdoc("_id" -> id, "joined" -> false, "cancelled" -> bdoc("$ne" -> true)),
          bset("cancelled" -> true)
        ).map(result => if result.n == 1 then changed(id, NoContent) else Conflict("Challenge is no longer available"))
      case Some(_) => fuccess(Forbidden)
      case None => fuccess(NotFound)

  private def move(id: String) = OpenBodyOf(parse.json(4096)):
    val token = req.headers.get("X-Hex-Seat")
    val json = summon[BodyContext[JsValue]].body.body
    val request =
      for
        revision <- (json \ "revision").asOpt[Int]
        move <- json.asOpt[Glinski.Move]
      yield (revision, move)
    request match
      case None => fuccess(BadRequest("Invalid move"))
      case Some((revision, submitted)) =>
        games.find(bid(id)).one[Bdoc].flatMap:
          case None => fuccess(NotFound)
          case Some(doc) =>
            val position = readPosition(doc)
            val color = seat(doc, token)
            val now = nowMillis
            val clock = readClock(doc)
            if doc.getAsOpt[Int]("revision") != Some(revision) then fuccess(Conflict("Position changed"))
            else if !color.contains(position.turn) then fuccess(Forbidden("It is not your turn"))
            else if result(doc, position, clock, now) != "playing" then fuccess(Conflict("Game is not active"))
            else saveMove(doc, id, revision, position, clock, now, submitted)

  private def computerMove(id: String) = OpenBodyOf(parse.json(4096)):
    val token = req.headers.get("X-Hex-Seat")
    val revision = (summon[BodyContext[JsValue]].body.body \ "revision").asOpt[Int]
    games.find(bid(id)).one[Bdoc].flatMap:
      case None => fuccess(NotFound)
      case Some(doc) =>
        val position = readPosition(doc)
        val clock = readClock(doc)
        val now = nowMillis
        val simulations = zeroLevel(doc).flatMap(ZeroEngine.simulations)
        if simulations.isEmpty || !seat(doc, token).contains(Glinski.opposite(guestColor(doc))) then
          fuccess(Forbidden)
        else if !zeroPlayable then fuccess(ServiceUnavailable("HexChess Zero is unavailable."))
        else if revision.isEmpty || revision != doc.getAsOpt[Int]("revision") ||
            position.turn != guestColor(doc) || result(doc, position, clock, now) != "playing"
        then fuccess(Conflict("Position changed"))
        else if !zeroGames.add(id) then fuccess(Conflict("Search already running"))
        else if !zeroSlots.tryAcquire() then
          zeroGames.remove(id)
          fuccess(TooManyRequests("HexChess Zero is busy."))
        else
          zero.choose(position, simulations.get).flatMap:
            case None => fuccess(ServiceUnavailable("HexChess Zero did not return a move."))
            case Some(played) =>
              val completed = nowMillis
              if result(doc, position, clock, completed) != "playing" then
                fuccess(Conflict("Game is not active"))
              else saveMove(doc, id, revision.get, position, clock, completed, played)
          .andThen { case _ =>
            zeroGames.remove(id)
            zeroSlots.release()
          }

  private def saveMove(
      doc: Bdoc,
      id: String,
      revision: Int,
      position: Glinski.Position,
      clock: Option[Clock],
      now: Long,
      submitted: Glinski.Move
  ): Fu[Result] =
    Glinski.play(position, submitted) match
      case None => fuccess(BadRequest("Illegal move"))
      case Some(next) =>
        val status = boardResult(next, Glinski.destinations(next))
        val ended = status != "playing"
        val rated = ratedPlayers(doc).isDefined
        val terminal = if ended then
          val winner = Some(position.turn)
          bdoc("ended" -> status, "winner" -> winner) ++
            archiveFields(doc, status, winner, doc.getAsOpt[Instant]("createdAt"), Some(nowInstant))
        else bdoc()
        val patch = bdoc(
          "position" -> Json.stringify(Json.toJson(next)),
          "revision" -> (revision + 1)
        ) ++ terminal
        val correspondencePatch =
          if correspondenceDays(doc).isDefined then
            patch ++ bdoc("ratingDue" ->
              (if ended then rated.option(now) else if playedPlies(doc) >= 1 then correspondenceDeadline(doc, now) else None))
          else patch
        val update = clock.fold(correspondencePatch) { current =>
          val nextClock = playedPlies(doc) match
            case 0 => current
            case 1 => current.copy(started = Some(now))
            case _ => current.afterMove(position.turn, now)
          val deadline =
            if ended then rated.option(now)
            else if rated && playedPlies(doc) == 0 then Some(now + HexGames.firstMoveMillis)
            else clockDeadline(nextClock, next.turn)
          patch ++ bdoc(
            "clock" -> (if ended then nextClock.copy(started = None) else nextClock).document,
            "ratingDue" -> deadline,
            "tvMovedAt" -> deadline.ifTrue(rated && nextClock.started.isDefined).map(_ => now)
          )
        }
        val recorded = Glinski.recordedMove(position, submitted)
        val history = Json.stringify(clock.fold(recorded) { c =>
          recorded + ("clockBefore" -> Json.obj("white" -> c.white, "black" -> c.black))
        })
        val declined = readTakebackOffer(doc).filter(_.color != position.turn)
        val set = declined.fold(update)(offer => update ++ takebackDecline(doc, offer.color, now))
        val unset = bdoc("drawOffer" -> true) ++
          declined.fold(bdoc())(_ => bdoc("takebackOffer" -> true)) ++
          (if ended && !rated then bdoc("ratingDue" -> true) else bdoc())
        games.update.one(
          bdoc("_id" -> id, "revision" -> revision),
          bdoc("$set" -> set, "$unset" -> unset, "$push" -> bdoc("moves" -> history))
        ).map(outcome => if outcome.n == 1 then changed(id, NoContent) else Conflict("Position changed"))

  private def chat(id: String) = OpenBodyOf(parse.json(4096)):
    val token = req.headers.get("X-Hex-Seat")
    val text = (summon[BodyContext[JsValue]].body.body \ "text").asOpt[String].fold("")(_.trim)
    if !ctx.kid.no then fuccess(Forbidden)
    else if text.isEmpty || text.length > 140 then fuccess(BadRequest("Write a message of up to 140 characters"))
    else
      games.find(bid(id)).one[Bdoc].flatMap:
        case None => fuccess(NotFound)
        case Some(doc) =>
          seat(doc, token) match
            case None => fuccess(Forbidden)
            case Some(_) if zeroLevel(doc).isDefined => fuccess(Forbidden)
            case Some(_) if !doc.getAsOpt[Boolean]("joined").contains(true) => fuccess(Conflict("Waiting for Black"))
            case Some(color) =>
              val now = nowMillis
              val field = s"lastChat.$color"
              val message = Json.stringify(Json.obj("color" -> color, "text" -> text))
              val allowed = List(
                bdoc(field -> bdoc("$exists" -> false)),
                bdoc(field -> bdoc("$lte" -> (now - 1000)))
              )
              val append = bdoc("chat" -> bdoc("$each" -> List(message), "$slice" -> -100))
              games.update.one(
                bdoc("_id" -> id, "$or" -> allowed),
                bdoc("$set" -> bdoc(field -> now), "$push" -> append)
              ).map { outcome =>
                if outcome.n == 1 then changed(id, NoContent) else TooManyRequests("Wait a moment before sending another message")
              }

  private def gameAction(id: String) = OpenBodyOf(parse.json(4096)):
    val token = req.headers.get("X-Hex-Seat")
    val json = summon[BodyContext[JsValue]].body.body
    games.find(bid(id)).one[Bdoc].flatMap:
      case None => fuccess(NotFound)
      case Some(doc) =>
        val position = readPosition(doc)
        val clock = readClock(doc)
        val now = nowMillis
        val revision = doc.getAsOpt[Int]("revision").get
        val offer = doc.getAsOpt[String]("drawOffer")
        val opening = playedPlies(doc) < 2
        val action = (json \ "action").asOpt[String]
        seat(doc, token) match
          case None => fuccess(Forbidden)
          case Some(_) if !(json \ "revision").asOpt[Int].contains(revision) => fuccess(Conflict("Position changed"))
          case Some(_) if result(doc, position, clock, now) != "playing" => fuccess(Conflict("Game is not active"))
          case Some(_) if zeroLevel(doc).isDefined &&
              action.exists(a => a == "draw" || a == "takeback-yes" || a == "takeback-no") =>
            fuccess(BadRequest("Action is unavailable"))
          case Some(_) if ratedPlayers(doc).isDefined && action.exists(a => a == "takeback-yes" || a == "takeback-no") =>
            fuccess(BadRequest("Takebacks are unavailable in rated games"))
          case Some(color) if action.exists(a => a == "takeback-yes" || a == "takeback-no") =>
            takeback(doc, id, color, action.contains("takeback-yes"), revision, position, clock, now)
          case Some(color) =>
            val changes = action match
              case Some("abort") if opening => Some(bdoc("ended" -> "aborted", "abortedBy" -> color))
              case Some("resign") if !opening => Some(bdoc("ended" -> "resigned", "winner" -> Glinski.opposite(color)))
              case Some("draw") if !opening && offer.contains(Glinski.opposite(color)) => Some(bdoc("ended" -> "draw"))
              case Some("draw") if !opening && offer.isEmpty => Some(bdoc("drawOffer" -> color))
              case _ => None
            changes match
              case None => fuccess(BadRequest("Action is unavailable"))
              case Some(fields) =>
                val ended = fields.getAsOpt[String]("ended")
                val frozen = clock.ifTrue(ended.isDefined)
                  .fold(fields)(c => fields ++ bdoc("clock" -> c.freeze(position.turn, now).document))
                val ratingDue = Option.when(ended.isDefined && !opening && ratedPlayers(doc).isDefined)(now)
                val archive = ended.filter(finishedStatuses).fold(bdoc()) { status =>
                  archiveFields(doc, status, fields.getAsOpt[String]("winner"), doc.getAsOpt[Instant]("createdAt"), Some(nowInstant))
                }
                val patch = bdoc("$set" -> (frozen ++ archive ++ bdoc("revision" -> (revision + 1), "ratingDue" -> ratingDue)))
                val update = if ended.isDefined && ratingDue.isEmpty then
                  patch ++ bdoc("$unset" -> bdoc("ratingDue" -> true))
                else patch
                games.update.one(bdoc("_id" -> id, "revision" -> revision), update).map(outcome => if outcome.n == 1 then changed(id, NoContent) else Conflict("Position changed"))

  private case class TakebackOffer(color: String, targetPly: Int)

  private def readTakebackOffer(doc: Bdoc): Option[TakebackOffer] =
    for
      offer <- doc.getAsOpt[Bdoc]("takebackOffer")
      color <- offer.getAsOpt[String]("color")
      target <- offer.getAsOpt[Int]("targetPly")
    yield TakebackOffer(color, target)

  private def takebackOfferable(doc: Bdoc, color: String, now: Long): Boolean =
    playedPlies(doc) >= 2 && readTakebackOffer(doc).isEmpty &&
      doc.getAsOpt[Bdoc]("takebackDeclines").flatMap(_.getAsOpt[Bdoc](color))
        .flatMap(_.getAsOpt[Long]("retryAt")).forall(_ <= now)

  private def takebackDecline(doc: Bdoc, proposer: String, now: Long): Bdoc =
    val count = doc.getAsOpt[Bdoc]("takebackDeclines").flatMap(_.getAsOpt[Bdoc](proposer))
      .flatMap(_.getAsOpt[Int]("count")).getOrElse(0)
    val declines = math.min(count + 1, 10)
    bdoc(s"takebackDeclines.$proposer" -> bdoc(
      "count" -> declines,
      "retryAt" -> (now + declines * declines * 10_000L)
    ))

  private def takeback(
      doc: Bdoc,
      id: String,
      color: String,
      accept: Boolean,
      revision: Int,
      position: Glinski.Position,
      clock: Option[Clock],
      now: Long
  ): Fu[Result] =
    val bumped = bdoc("revision" -> (revision + 1))
    def save(patch: Bdoc) =
      games.update.one(bdoc("_id" -> id, "revision" -> revision), patch)
        .map(outcome => if outcome.n == 1 then changed(id, NoContent) else Conflict("Position changed"))
    readTakebackOffer(doc) match
      case Some(offer) if !accept =>
        save(bdoc(
          "$set" -> (bumped ++ takebackDecline(doc, offer.color, now)),
          "$unset" -> bdoc("takebackOffer" -> true)
        ))
      case Some(offer) if color != offer.color =>
        val (kept, undone) = moveHistory(doc).splitAt(offer.targetPly)
        replayHistory(doc, kept) match
          case Some(rewound) if undone.nonEmpty =>
            val positionPatch = bumped ++ bdoc(
              "position" -> Json.stringify(Json.toJson(rewound)),
              "moves" -> kept
            )
            val correspondencePatch =
              if kept.size >= 2 then positionPatch ++ bdoc("ratingDue" -> correspondenceDeadline(doc, now))
              else positionPatch
            val patch = clock.fold(correspondencePatch) { c =>
              val restored =
                if kept.size < 2 then c.reset
                else
                  val before = Json.parse(undone.head) \ "clockBefore"
                  val current = c.freeze(position.turn, now)
                  current.copy(
                    white = (before \ "white").asOpt[Long].getOrElse(current.white),
                    black = (before \ "black").asOpt[Long].getOrElse(current.black),
                    started = Some(now)
                  )
              positionPatch ++ bdoc("clock" -> restored.document, "ratingDue" -> clockDeadline(restored, rewound.turn))
            }
            save(bdoc(
              "$set" -> patch,
              "$unset" -> (bdoc("takebackOffer" -> true, "drawOffer" -> true, "takebackDeclines" -> true) ++
                (if kept.size < 2 then bdoc("ratingDue" -> true) else bdoc()))
            ))
          case _ => fuccess(Conflict("Could not rewind the game"))
      case None if accept && takebackOfferable(doc, color, now) =>
        val plies = if position.turn == color then 2 else 1
        save(bdoc("$set" -> (bumped ++ bdoc("takebackOffer" -> bdoc(
          "color" -> color,
          "targetPly" -> (playedPlies(doc) - plies)
        )))))
      case _ => fuccess(BadRequest("Takeback is unavailable"))

  private def rematch(id: String) = OpenBodyOf(parse.json(4096)):
    val token = req.headers.get("X-Hex-Seat")
    val json = summon[BodyContext[JsValue]].body.body
    val accept = (json \ "accept").asOpt[Boolean]
    val revision = (json \ "revision").asOpt[Int]
    games.find(bid(id)).one[Bdoc].flatMap:
      case None => fuccess(NotFound)
      case Some(doc) =>
        val existing = doc.getAsOpt[Bdoc]("rematch")
        seat(doc, token) match
          case None => fuccess(Forbidden)
          case Some(color) if existing.isDefined => fuccess(rematchResponse(doc, existing, color))
          case Some(color) =>
            val clock = readClock(doc)
            val status = result(doc, readPosition(doc), clock, nowMillis)
            val offer = doc.getAsOpt[String]("rematchOffer")
            if Set("waiting", "playing", "cancelled").contains(status) then
              fuccess(Conflict("Game is not finished"))
            else if accept.isEmpty || revision.isEmpty then fuccess(BadRequest("Invalid rematch action"))
            else if revision != doc.getAsOpt[Int]("revision") then fuccess(Conflict("Rematch changed"))
            else
              val selector = bdoc("_id" -> id, "revision" -> revision.get)
              val bumped = bdoc("revision" -> (revision.get + 1))
              val clearOffer = bdoc("rematchOffer" -> true)
              def update(fields: Bdoc) =
                games.update.one(selector, fields)
                  .map(outcome => if outcome.n == 1 then changed(id, NoContent) else Conflict("Rematch changed"))
              if !accept.contains(true) then
                if offer.isEmpty then fuccess(NoContent)
                else update(bdoc("$set" -> bumped, "$unset" -> clearOffer))
              else if offer.contains(color) then fuccess(NoContent)
              else if offer.isEmpty && zeroLevel(doc).isEmpty then
                update(bdoc("$set" -> (bumped ++ bdoc("rematchOffer" -> color))))
              else
                val nextId = key()
                val white = key()
                val black = key()
                val nextClock = clock.map(_.reset)
                val round =
                  newGame(nextId, white, black, Glinski.opposite(guestColor(doc)), joined = true, nextClock, zeroLevel(doc), initialState(doc))
                val participants = accounts(doc)
                val next = lobbyHost(doc).fold(round)(host =>
                  round ++ bdoc(
                    "lobbyHost" -> host,
                    "lobbyGuestName" -> doc.getAsOpt[String]("lobbyGuestName"),
                    "daysPerTurn" -> correspondenceDays(doc)
                  )
                )
                val rematchPlayers = chess.ByColor(participants.black, participants.white)
                val rematchAccounts = accountFields(rematchPlayers)
                val link = bdoc("id" -> nextId, "white" -> white, "black" -> black)
                // Publish the rematch only after the new round exists. A competing request may win the revision.
                val rating = ratedPlayers(doc).fold(env.hexGames.ratingSnapshotFields(rematchPlayers)) { players =>
                  settleGame(doc).flatMap(_ => env.hexGames.ratedFields(chess.ByColor(players.black, players.white), opening = correspondenceDays(doc).isEmpty))
                }
                rating.flatMap(fields => games.insert.one(next ++ rematchAccounts ++ fields)).flatMap: _ =>
                  games.update.one(
                    selector,
                    bdoc("$set" -> (bumped ++ bdoc("rematch" -> link)), "$unset" -> clearOffer)
                  ).flatMap: outcome =>
                    if outcome.n == 1 then fuccess(changed(id, rematchResponse(doc, Some(link), color)))
                    else games.delete.one(bid(nextId)).inject(Conflict("Rematch changed"))

  private def rematchLink(link: Bdoc, color: String): Option[JsObject] =
    for
      id <- link.getAsOpt[String]("id")
      nextSeat <- link.getAsOpt[String](Glinski.opposite(color))
    yield Json.obj("id" -> id, "seat" -> nextSeat)

  private def rematchResponse(doc: Bdoc, link: Option[Bdoc], color: String): Result =
    val computerRematch = if zeroLevel(doc).isDefined then link.flatMap(rematchLink(_, color)) else None
    computerRematch.fold[Result](NoContent)(data => noStore(Ok(data)))

  private def moveHistory(doc: Bdoc): List[String] = doc.getAsOpt[List[String]]("moves").getOrElse(Nil)

  private def playedPlies(doc: Bdoc): Int = moveHistory(doc).size

  private def initialState(doc: Bdoc): HexFen.State =
    doc.getAsOpt[String]("initialFen").flatMap(HexFen.read) | HexFen.initial

  private def replayHistory(doc: Bdoc, history: List[String]): Option[Glinski.Position] =
    history.foldLeft(Option(initialState(doc).position)) { (current, json) =>
      current.flatMap(pos => Glinski.replay(pos, Json.parse(json).as[Glinski.Move]))
    }

  private def readClock(doc: Bdoc): Option[Clock] =
    doc.getAsOpt[Bdoc]("clock").flatMap { clock =>
      for
        white <- clock.getAsOpt[Long]("white")
        black <- clock.getAsOpt[Long]("black")
        increment <- clock.getAsOpt[Long]("increment")
      yield
        val initial = clock.getAsOpt[Long]("initial").getOrElse(math.max(white, black))
        val started = clock.getAsOpt[Long]("started")
        if playedPlies(doc) < 2 && started.isDefined && doc.getAsOpt[String]("ended").isEmpty then
          // Old private rounds started the clock during the opening.
          val base = if initial == 0 then increment else initial
          Clock(initial, base, base, increment, None)
        else Clock(initial, white, black, increment, started)
    }

  private def clockDeadline(clock: Clock, turn: String) =
    clock.started.map(at => at + clock.remaining(turn, turn, at))

  private def nowMillis = System.currentTimeMillis()

  private def boardResult(position: Glinski.Position, moves: Map[String, List[String]]) =
    if moves.nonEmpty then "playing"
    else if Glinski.inCheck(position, position.turn) then "checkmate"
    else "stalemate"

  private def result(doc: Bdoc, position: Glinski.Position, clock: Option[Clock], now: Long): String =
    if doc.getAsOpt[Boolean]("cancelled").contains(true) then "cancelled"
    else if !doc.getAsOpt[Boolean]("joined").contains(true) then "waiting"
    else if openingDeadline(doc).exists(_ <= now) then "aborted"
    else doc.getAsOpt[String]("ended").getOrElse {
      val status = boardResult(position, Glinski.destinations(position))
      val flagged = clock.exists(_.remaining(position.turn, position.turn, now) == 0) ||
        (correspondenceDays(doc).isDefined && doc.getAsOpt[Long]("ratingDue").exists(_ <= now))
      if status == "playing" && flagged
      then "timeout"
      else status
    }

  private def guestColor(doc: Bdoc) = doc.getAsOpt[String]("guest").getOrElse("black")

  private def zeroLevel(doc: Bdoc) = doc.getAsOpt[Int]("zeroLevel")

  private def seat(doc: Bdoc, token: Option[String])(using Context) =
    List("white", "black").find { color =>
      (zeroLevel(doc).isEmpty || color != guestColor(doc)) &&
        accountFor(doc, color).forall(ctx.userId.contains) &&
        token.exists(t => doc.getAsOpt[String](color).contains(t))
    }

  private def accountFor(doc: Bdoc, color: String): Option[UserId] =
    val side = chess.Color.fromWhite(color == "white")
    accounts(doc)(side).orElse(ratedPlayers(doc).map(_(side)))

  private def readPosition(doc: Bdoc) =
    Json.parse(doc.getAsOpt[String]("position").get).as[Glinski.Position]

  private def moveRecords(doc: Bdoc): List[JsObject] =
    val records = moveHistory(doc).map(json => Json.parse(json).as[JsObject] - "clockBefore")
    val lastLegacy = records.lastIndexWhere(record => (record \ "role").asOpt[String].isEmpty)
    if lastLegacy < 0 then records
    else
      val (legacy, newer) = records.splitAt(lastLegacy + 1)
      val (_, annotated) = legacy.foldLeft((Option(initialState(doc).position), List.empty[JsObject])) {
        case ((position, history), record) =>
          val move = record.as[Glinski.Move]
          val next = position.flatMap(Glinski.replay(_, move))
          val annotation = position.fold(record)(Glinski.recordedMove(_, move))
          next -> (annotation :: history)
      }
      annotated.reverse ::: newer

  private def snapshot(doc: Bdoc, token: Option[String], chatAllowed: Boolean)(using Context): Result =
    val position = readPosition(doc)
    val color = seat(doc, token)
    val clock = readClock(doc)
    val now = nowMillis
    val status = result(doc, position, clock, now)
    val active = status == "playing"
    val moves = if active && color.contains(position.turn) then Glinski.destinations(position) else Map.empty[String, List[String]]
    val winner = winnerOf(doc, position, status)
    val rematch = for
      ownColor <- color
      link <- doc.getAsOpt[Bdoc]("rematch")
      destination <- rematchLink(link, ownColor)
    yield destination
    val timing = clock.map { c =>
      val stoppedByMove = status == "checkmate" || status == "stalemate"
      val at = if stoppedByMove then c.started.getOrElse(now) else now
      Json.obj(
        "initial" -> c.initial,
        "white" -> c.remaining("white", position.turn, at),
        "black" -> c.remaining("black", position.turn, at),
        "increment" -> c.increment,
        "running" -> (active && c.started.isDefined)
      )
    }
    val startRatings = doc.getAsOpt[Bdoc]("ratingStart")
    val ratingResult = doc.getAsOpt[Bdoc]("ratingResult")
    val ratings = startRatings.map { start =>
      JsObject(List("white", "black").flatMap { side =>
        start.getAsOpt[lila.core.perf.Perf](side).map { rating =>
          side -> Json.obj(
            "rating" -> rating.intRating.value,
            "provisional" -> doc.getAsOpt[Bdoc]("ratingProvisional")
              .flatMap(_.getAsOpt[Boolean](side)).getOrElse(rating.provisional.yes),
            "diff" -> ratingResult.flatMap(_.getAsOpt[Int](s"${side}Diff"))
          )
        }
      })
    }
    def records(field: String): List[JsValue] = doc.getAsOpt[List[String]](field).toList.flatten.map(Json.parse)
    noStore(Ok(Json.obj(
      "position" -> position,
      "rated" -> ratedPlayers(doc).isDefined,
      "ratings" -> ratings,
      "revision" -> doc.getAsOpt[Int]("revision").get,
      "check" -> Glinski.inCheck(position, position.turn),
      "status" -> status,
      "winner" -> winner,
      "abortedBy" -> doc.getAsOpt[String]("abortedBy"),
      "firstMoveRemaining" -> Option.when(active && color.isDefined)(openingDeadline(doc).map(_ - now)).flatten,
      "seat" -> color,
      "guest" -> guestColor(doc),
      "players" -> JsObject(List("white", "black").flatMap { side =>
        val name = accountFor(doc, side).map(env.user.lightUserApi.syncFallback(_).name.value).orElse:
          if side == guestColor(doc) then doc.getAsOpt[String]("lobbyGuestName")
          else lobbyHost(doc).flatMap(_.getAsOpt[String]("name"))
        name.map(side -> JsString(_))
      }),
      "playerIds" -> Json.obj(
        "white" -> accountFor(doc, "white").map(_.value),
        "black" -> accountFor(doc, "black").map(_.value)
      ),
      "computer" -> zeroLevel(doc).flatMap(level =>
        ZeroEngine.simulations(level).map(simulations =>
          Json.obj("color" -> guestColor(doc), "level" -> level, "simulations" -> simulations)
        )
      ),
      "drawOffer" -> doc.getAsOpt[String]("drawOffer"),
      "takebackOffer" -> color.filter(_ => active).flatMap(_ => readTakebackOffer(doc).map(_.color)),
      "takebackable" -> (active && ratedPlayers(doc).isEmpty && zeroLevel(doc).isEmpty && color.exists(takebackOfferable(doc, _, now))),
      "rematchOffer" -> color.flatMap(_ => doc.getAsOpt[String]("rematchOffer")),
      "rematch" -> rematch,
      "clock" -> timing,
      "correspondence" -> correspondenceDays(doc).map(days => Json.obj(
        "days" -> days,
        "remaining" -> Option.when(active)(doc.getAsOpt[Long]("ratingDue").map(at => math.max(0L, at - now))).flatten
      )),
      "moves" -> moveRecords(doc),
      "initialPly" -> initialState(doc).ply,
      "chat" -> JsArray(if chatAllowed && color.isDefined then records("chat") else Nil),
      "autoQueen" -> ctx.pref.autoQueen,
      "premoves" -> (if active && ctx.pref.premove then
        color.filterNot(_ == position.turn).map(Glinski.premoveDestinations(position, _))
        else None),
      "destinations" -> moves
    )))

  private def noStore(result: Result) = result.withHeaders("Cache-Control" -> "no-store")

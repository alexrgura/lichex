package views

import play.api.libs.json.{ JsObject, Json }

import lila.app.UiEnv.{ *, given }
import lila.rating.PerfType

object hexRound:

  private val channel = lila.tv.Tv.Channel.Glinski

  def page(
      gameId: Option[String],
      flip: Boolean = false,
      watch: Boolean = false,
      correspondenceSeat: Option[String] = None
  )(using Context) = roundPage(gameId, None, flip, watch, correspondenceSeat)

  def tv(gameId: Option[String], champions: lila.tv.Tv.Champions, flip: Boolean)(using Context) =
    roundPage(gameId, Some(champions), flip, watch = true)

  private def roundPage(
      gameId: Option[String],
      champions: Option[lila.tv.Tv.Champions],
      flip: Boolean,
      watch: Boolean,
      correspondenceSeat: Option[String] = None
  )(using ctx: Context) =
    val onTv = champions.isDefined
    val variant = PerfType.Glinski.trans
    Page(if onTv then s"$variant • Lichess TV" else variant)
      .css((if gameId.isDefined then List("round", "bits.hexRound") else List("bits.hexRound"))*)
      .js(Esm("bits.hexRound"))
      .css(onTv.option(if gameId.isDefined then "bits.tv.single" else "bits.tv.games"))
      .flag(_.noRobots)
      .flag(_.zen, onTv)
      .flag(_.zoom, gameId.isDefined):
        main(
          cls := (if onTv && gameId.isEmpty then "page-menu tv-games"
                  else if gameId.isDefined then s"round hex-round${if onTv then " tv-single" else ""}"
                  else "box box-pad hex-round-setup"),
          id := "hex-round",
          attr("data-game") := gameId.getOrElse(""),
          attr("data-tv") := onTv.option("true"),
          attr("data-watch") := watch.option("true"),
          attr("data-seat") := correspondenceSeat,
          attr("data-flip") := flip.option("true"),
          attr("data-clock-tenths") := ctx.pref.clockTenths,
          attr("data-auto-queen") := ctx.pref.autoQueen,
          attr("data-clock-bar") := ctx.pref.clockBar.toString,
          attr("data-kid") := (!ctx.kid.no).toString
        )(
          gameId.fold[Frag](
            if onTv then frag(
              st.aside(cls := "page-menu__menu"):
                champions.map(views.tv.ui.side.channels(channel, _, _.tvCall))
              ,
              div(cls := "page-menu__content box box-pad")(
                h1(variant),
                p(id := "hex-status", attr("role") := "status")("Waiting for a rated game.")
              )
            )
            else frag(
              h1(variant),
              p("Start a private game and send the invite link to a friend."),
              div(cls := "hex-round__controls")(
                label(
                  "Time control ",
                  select(id := "hex-time")(
                    option(value := "5+3", selected := true)("5 min + 3 sec"),
                    option(value := "3+2")("3 min + 2 sec"),
                    option(value := "10+0")("10 min"),
                    option(value := "15+10")("15 min + 10 sec"),
                    option(value := "0+0")("Unlimited")
                  )
                ),
                button(tpe := "button", cls := "button", id := "hex-create")("Create private game")
              )
            )
          ) { roundId =>
            frag(
              st.aside(cls := "round__side")(
                div(cls := "game__meta")(
                  st.section(
                    div(cls := "game__meta__infos", dataIcon := PerfType.Glinski.icon)(
                      div(cls := "header")(
                        div(cls := "setup")(
                          span(id := "hex-time-label")("Unlimited"),
                          " • ",
                          span(id := "hex-mode-label")(trans.site.casual()),
                          " • ",
                          a(href := "/hex/analysis")(variant)
                        )
                      )
                    )
                  ),
                  div(cls := "game__meta__players")(
                    div(cls := "player color-icon is white text")("White"),
                    div(cls := "player color-icon is black text")("Black")
                  )
                ),
                div(id := "hex-chat", cls := "hex-round__slot", attr("hidden") := "")(div()),
                p(id := "hex-chat-status", attr("role") := "status"),
                champions.map(views.tv.ui.side.channels(channel, _, _.tvCall))
              ),
              div(cls := "round__app")(
                div(cls := "round__app__board main-board", id := "hex-board"),
                div(cls := "round__app__table"),
                div(id := "hex-player-top", cls := "hex-round__slot")(div()),
                div(id := "hex-player-bottom", cls := "hex-round__slot")(div()),
                div(id := "hex-clock-top", cls := "hex-round__slot", attr("hidden") := "")(div()),
                div(id := "hex-clock-bottom", cls := "hex-round__slot", attr("hidden") := "")(div()),
                List("top", "bottom").map { side =>
                  div(id := s"hex-expiration-$side", cls := "hex-round__slot")(div(attr("hidden") := ""))
                },
                div(id := "hex-moves", cls := "hex-round__slot")(div()),
                div(cls := "rcontrols")(
                  div(id := "hex-actions")(div()),
                  p(id := "hex-status", cls := "status", attr("role") := "status")
                )
              ),
              div(cls := "round__underchat")(views.chat.spectatorsFrag),
              onTv.option:
                div(cls := "round__underboard")(
                  a(cls := "button button-metal", href := lila.app.hex.HexGames.watchUrl(roundId, flip))(trans.site.watch())
                )
            )
          },
          (gameId.isEmpty && !onTv).option(p(id := "hex-status", attr("role") := "status"))
        )


  def editor(config: JsObject)(using Context) =
    Page(s"${trans.site.boardEditor.txt()} • ${PerfType.Glinski.trans}")
      .css("editor", "analyse.hex")
      .js(PageModule("analyse.hexEditor", config))
      .i18n(_.variant)
      .csp(_.withWebAssembly)
      .flag(_.zoom):
        main(id := "board-editor")

  def archive(
      games: List[lila.app.hex.HexExplorer.Game],
      next: Option[String],
      filters: lila.app.hex.HexExplorer.Filters
  )(using Context) =
    def speedName(key: String) = lila.core.perf.PerfKey(key).fold(key)(lila.rating.PerfType(_).trans)
    val speedOptions = lila.app.hex.HexExplorer.speeds.map(_.key.value)
    Page(s"${PerfType.Glinski.trans} • ${trans.site.database.txt()}")
      .flag(_.noRobots):
        main(cls := "box box-pad page-small")(
          h1(s"${PerfType.Glinski.trans} • ${trans.site.database.txt()}"),
          p(a(href := "/hex/analysis")(trans.site.openingExplorer())),
          st.form(action := "/hex/games", method := "get")(
            label(trans.site.timeControl(), " ", select(name := "speed")(
              option(value := "")("—"),
              speedOptions.map(key =>
                option(value := key, filters.speed.contains(key).option(selected := ""))(speedName(key))
              )
            )),
            " ",
            fieldset(
              legend(trans.site.rating(), " · ", trans.search.ratingExplanation()),
              label(trans.search.from(), " ", input(tpe := "number", name := "minRating", min := 0, value := filters.minRating)),
              " ",
              label(trans.search.to(), " ", input(tpe := "number", name := "maxRating", min := 0, value := filters.maxRating))
            ),
            button(cls := "button", tpe := "submit")(trans.search.search()),
            " ", a(href := "/hex/games")(trans.site.reset())
          ),
          if games.isEmpty then p(trans.site.noGameFound())
          else table(cls := "slist")(
            thead(tr(th(trans.site.white()), th(trans.site.black()), th(trans.site.timeControl()), th(trans.search.result()), th(trans.search.date()))),
            tbody(games.map { game =>
              def player(p: lila.app.hex.HexExplorer.Player) =
                frag(p.name.fold[Frag](trans.site.anonymous())(name => frag(name)), p.rating.map(r => s" ($r)"))
              tr(
                td(player(game.white)),
                td(player(game.black)),
                td(game.speed.map(speedName)),
                td(a(href := game.url)(game.result)),
                td(game.date.filter(_ != java.time.Instant.EPOCH).map(showDate))
              )
            })
          ),
          next.map(id => p(a(cls := "button button-metal", href := ("/hex/games?" + (("before" -> id) :: filters.params).map((k, v) => s"$k=$v").mkString("&")))(trans.site.next())))
        )

  def analysis(
      gameId: Option[String],
      moves: List[JsObject],
      fen: Option[String],
      engine: Boolean,
      zero: Boolean
  )(using ctx: Context) =
    Page(s"${trans.site.analysis.txt()} • ${PerfType.Glinski.trans}")
      .css("analyse.free", "analyse.hex")
      .js(Esm("analyse.hex"))
      .csp(_.withWebAssembly)
      .i18n(_.study, _.search)
      .flag(_.noRobots)
      .flag(_.zoom):
        main(
          cls := "analyse hex-analysis",
          id := "hex-analysis",
          attr("data-moves") := Json.stringify(Json.toJson(moves)),
          attr("data-fen") := fen.getOrElse(""),
          attr("data-engine") := engine.toString,
          attr("data-zero") := zero.toString
        )(
          div(cls := "analyse__board main-board", id := "hex-analysis-board"),
          div(id := "hex-analysis-controls"),
          st.section(cls := "analyse__tools")(
            div(id := "hex-analysis-engine"),
            div(id := "hex-analysis-moves"),
            div(id := "hex-analysis-explorer")
          ),
          div(cls := "analyse__underboard")(div(id := "hex-analysis-inputs")),
          st.aside(cls := "analyse__side")(
            views.analyse.ui.variantSelector(None, includeHex = true),
            a(cls := "button button-metal hex-analysis__back", id := "hex-analysis-editor", href := "/hex/editor")(
              trans.site.boardEditor()
            ),
            gameId.map(id =>
              a(cls := "button button-metal hex-analysis__back", href := s"/hex/game/$id")("Back to game")
            )
          )
        )

  def waiting(gameId: String, clock: Option[String])(using Context) =
    Page(PerfType.Glinski.trans)
      .css("challenge.page", "bits.hexRound")
      .js(Esm("bits.hexRound"))
      .flag(_.noRobots):
        main(
          cls := "page-small challenge-page box box-pad challenge--created",
          id := "hex-round",
          attr("data-game") := gameId,
          attr("data-waiting") := "true"
        )(
          h1(cls := "box__top", id := "hex-challenge-title")(trans.challenge.challengeToPlay()),
          div(cls := "details-wrapper")(
            div(cls := "content")(
              div(cls := "variant", dataIcon := PerfType.Glinski.icon)(
                div(
                  a(href := "/hex")(PerfType.Glinski.trans),
                  br,
                  span(cls := "clock")(clock.getOrElse(trans.site.unlimited.txt()))
                )
              ),
              div(cls := "mode")(span(id := "hex-challenge-color"), br, trans.site.casual())
            )
          ),
          div(id := "hex-host-invite", cls := "invite", attr("hidden") := "")(
            div(cls := "invite__url")(
              h2(cls := "ninja-title")(trans.site.toInviteSomeoneToPlayGiveThisUrl()),
              br,
              copyMeInput(""),
              br,
              p(trans.site.theFirstPersonToComeOnThisUrlWillPlayWithYou())
            ),
            div(cls := "invite__qrcode")(
              h2(cls := "ninja-title")(trans.site.orLetYourOpponentScanQrCode()),
              canvas(cls := "qrcode", id := "hex-invite-qr", attr("aria-label") := "Invite QR code")
            )
          ),
          div(cls := "cancel", id := "hex-cancel-wrap", attr("hidden") := "")(
            button(cls := "button button-red text", tpe := "button", id := "hex-cancel", dataIcon := Icon.X)(
              trans.site.cancel()
            )
          ),
          div(cls := "accept", id := "hex-accept-wrap", attr("hidden") := "")(
            button(cls := "text button button-fat", tpe := "button", id := "hex-accept", dataIcon := Icon.PlayTriangle)(
              trans.site.joinTheGame()
            )
          ),
          div(cls := "follow-up", id := "hex-challenge-cancelled", attr("hidden") := "")(
            a(cls := "button button-fat", href := routes.Lobby.home)(trans.site.newOpponent())
          ),
          p(id := "hex-status", attr("role") := "status")
        )

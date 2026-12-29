package views

import play.api.libs.json.{ JsObject, Json }

import lila.app.UiEnv.{ *, given }

object hexRound:

  def page(gameId: Option[String])(using ctx: Context) =
    Page("Gliński’s Hexagonal Chess")
      .css((if gameId.isDefined then List("round", "bits.hexRound") else List("bits.hexRound"))*)
      .js(Esm("bits.hexRound"))
      .flag(_.noRobots)
      .flag(_.zoom, gameId.isDefined):
        main(
          cls := (if gameId.isDefined then "round hex-round" else "box box-pad hex-round-setup"),
          id := "hex-round",
          attr("data-game") := gameId.getOrElse(""),
          attr("data-clock-tenths") := ctx.pref.clockTenths,
          attr("data-clock-bar") := ctx.pref.clockBar.toString,
          attr("data-kid") := (!ctx.kid.no).toString
        )(
          gameId.fold[Frag](
            frag(
              h1("Gliński’s Hexagonal Chess"),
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
          ) { _ =>
            frag(
              st.aside(cls := "round__side")(
                div(cls := "game__meta")(
                  st.section(
                    div(cls := "game__meta__infos", dataIcon := Icon.Swords)(
                      div(cls := "header")(
                        div(cls := "setup")(
                          span(id := "hex-time-label")("Unlimited"),
                          " • Casual • ",
                          a(href := "/hex/analysis")("Gliński’s Hexagonal Chess")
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
                p(id := "hex-chat-status", attr("role") := "status")
              ),
              div(cls := "round__app")(
                div(cls := "round__app__board main-board", id := "hex-board"),
                div(cls := "round__app__table"),
                div(id := "hex-player-top", cls := "hex-round__slot")(div()),
                div(id := "hex-player-bottom", cls := "hex-round__slot")(div()),
                div(id := "hex-clock-top", cls := "hex-round__slot", attr("hidden") := "")(div()),
                div(id := "hex-clock-bottom", cls := "hex-round__slot", attr("hidden") := "")(div()),
                div(id := "hex-moves", cls := "hex-round__slot")(div()),
                div(cls := "rcontrols")(
                  div(id := "hex-actions")(div()),
                  div(id := "hex-promotion-panel", cls := "question", attr("hidden") := "")(
                    label(
                      "Promote to ",
                      select(id := "hex-promotion")(
                        option(value := "queen")("Queen"),
                        option(value := "rook")("Rook"),
                        option(value := "bishop")("Bishop"),
                        option(value := "knight")("Knight")
                      )
                    ),
                    button(tpe := "button", id := "hex-promote", cls := "fbt")("Promote"),
                    button(tpe := "button", id := "hex-cancel-promotion", cls := "fbt")("Cancel")
                  ),
                  p(id := "hex-status", cls := "status", attr("role") := "status")
                )
              )
            )
          },
          gameId.isEmpty.option(p(id := "hex-status", attr("role") := "status"))
        )


  def analysis(gameId: Option[String], moves: List[JsObject])(using ctx: Context) =
    Page(s"${trans.site.analysis.txt()} • Gliński’s Hexagonal Chess")
      .css("analyse.free", "bits.hexAnalysis")
      .js(Esm("bits.hexAnalysis"))
      .flag(_.noRobots)
      .flag(_.zoom):
        main(
          cls := "analyse hex-analysis",
          id := "hex-analysis",
          attr("data-moves") := Json.stringify(Json.toJson(moves))
        )(
          div(cls := "analyse__board main-board", id := "hex-analysis-board"),
          div(cls := "analyse__controls analyse-controls", id := "hex-analysis-controls")(div()),
          st.section(cls := "analyse__tools")(
            h1(cls := "hex-analysis__title")(trans.site.analysis(), " • Gliński’s Hexagonal Chess"),
            p(id := "hex-analysis-status", attr("role") := "status"),
            div(id := "hex-analysis-promotion", cls := "hex-analysis__promotion", attr("hidden") := "")(
              label(
                "Promote to ",
                select(id := "hex-analysis-piece")(
                  option(value := "queen")("Queen"),
                  option(value := "rook")("Rook"),
                  option(value := "bishop")("Bishop"),
                  option(value := "knight")("Knight")
                )
              ),
              button(tpe := "button", cls := "button", id := "hex-analysis-promote")("Promote"),
              button(tpe := "button", cls := "fbt", id := "hex-analysis-cancel")(trans.site.cancel())
            ),
            div(cls := "analyse__moves", id := "hex-analysis-moves")(div())
          ),
          st.aside(cls := "analyse__side")(
            gameId.fold[Frag](
              a(cls := "button button-metal", href := routes.UserAnalysis.index)(trans.variant.standard())
            )(id => a(cls := "button button-metal", href := s"/hex/game/$id")("Back to game"))
          )
        )

  def waiting(gameId: String, clock: Option[String])(using Context) =
    Page("Gliński’s Hexagonal Chess")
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
              div(cls := "variant", dataIcon := Icon.Swords)(
                div(
                  a(href := "/hex")("Gliński’s Hexagonal Chess"),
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

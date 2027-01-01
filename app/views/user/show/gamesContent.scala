package views.user.show

import scalalib.paginator.Paginator

import lila.app.UiEnv.{ *, given }
import lila.app.mashup.ProfileGameHistory

object gamesContent:

  def apply(
      u: User,
      nbs: lila.app.mashup.UserInfo.NbGames,
      pager: Paginator[ProfileGameHistory.Entry],
      filters: lila.game.GameFilterMenu,
      hexOnly: Boolean
  )(using ctx: Context) =
    val filterName = if hexOnly then "glinski" else filters.current.name
    val standard = pager.currentPageResults.collect { case game: Game => game }
    frag(
      div(cls := "number-menu number-menu--tabs menu-box-pop", id := "games")(
        filters.list.map { f =>
          a(
            cls := s"nm-item to-${f.name}${(!hexOnly && filters.current == f).so(" active")}",
            href := routes.User.games(u.username, f.name)
          )(page.userGameFilterTitle(u, nbs, f))
        },
        (hexOnly || nbs.hex.total > 0).option:
          a(
            cls := List("nm-item to-glinski" -> true, "active" -> hexOnly),
            href := routes.User.games(u.username, "glinski")
          )(lila.web.ui.bits.splitNumber(s"${nbs.hex.total.localize} ${lila.rating.PerfType.Glinski.trans}"))
      ),
      nbs.crosstable
        .ifTrue(filters.current.name == "me")
        .map:
          views.game.ui.crosstable(_, none)
      ,
      div(cls := "search__result")(
        if filterName == "search" then
          if pager.nbResults > 0 then
            frag(
              div(cls := "search__status")(
                strong(trans.search.gamesFound.plural(pager.nbResults, pager.nbResults.localize))
              ),
              div(cls := "search__rows infinite-scroll")(
                views.game
                  .widgets(standard, user = u.some, ownerLink = ctx.is(u)),
                pagerNext(pager, np => routes.User.games(u.username, filterName, np).url)
              )
            )
          else div(cls := "search__status")(strong(trans.site.noGameFound.txt()))
        else
          div(
            cls := List(
              "games infinite-scroll" -> true,
              "now-playing center" -> (filterName == "playing" && pager.nbResults > 2)
            )
          )(
            if filterName == "playing" && pager.nbResults > 2 then
              standard
                .flatMap(Pov(_, u))
                .map: pov =>
                  views.game.mini(pov)(cls := "paginated")
            else pager.currentPageResults.map {
              case game: Game => views.game.widgets(List(game), user = u.some, ownerLink = ctx.is(u))
              case game: ProfileGameHistory.Archived => hexGame(game, u.id.some)
            },
            (hexOnly && pager.nbResults == 0).option(p(cls := "box__pad")(trans.site.noGameFound())),
            pagerNext(pager, np => routes.User.games(u.username, filterName, np).url)
          )
      )
    )


  def hexGame(game: ProfileGameHistory.Archived, user: Option[UserId])(using Context): Frag =
    val color = user.fold(chess.Color.White)(game.colorOf)
    val ui = views.game.ui
    val widgets = ui.widgets
    val status = game.status match
      case "checkmate" => chess.Status.Mate
      case "stalemate" => chess.Status.Stalemate
      case "resigned" => chess.Status.Resign
      case "timeout" => chess.Status.Outoftime
      case "draw" => chess.Status.Draw
      case _ => chess.Status.UnknownFinish
    val end = ui.finishLabel(status, game.winner.fold(chess.Color.White)(c => !c))
    def player(side: chess.Color) =
      div(cls := s"player ${side.name}"):
        game.computer.filter(_ => game.guest == side) match
          case Some(level) => span(trans.site.aiNameLevelAiLevel("HexChess Zero", level))
          case None =>
            game.accounts(side).fold[Frag](span(cls := "anon")(trans.site.anonymous())) { account =>
              game.ratings(side).fold[Frag](userIdLink(account.some, withOnline = false)) { rating =>
                widgets.ratedPlayer(account, rating.rating, rating.provisional, rating.diff)
              }
            }
    st.article(cls := "game-row paginated", attr("data-glinski-game") := game.id)(
      widgets.overlayLink(href := user.fold(s"/hex/game/${game.id}")(game.url), attr("aria-label") := lila.rating.PerfType.Glinski.trans),
      div(
        cls := "game-row__board",
        attr("data-hex-preview") := game.position,
        attr("data-color") := color.name,
        attr("inert") := "",
        attr("aria-hidden") := "true"
      ),
      div(cls := "game-row__infos")(
        div(cls := "header", dataIcon := lila.rating.PerfType.Glinski.icon)(
          div(cls := "header__text")(
            strong(
              game.daysPerTurn.fold(
                game.clock.fold[Frag](span(title := trans.site.unlimited.txt())("∞"))(frag(_))
              )(days => trans.site.nbDays.plural(days, days)),
              widgets.separator,
              lila.rating.PerfType.Glinski.trans,
              widgets.separator,
              if game.rated then trans.site.rated() else trans.site.casual()
            ),
            game.date.map(pastMomentWithPreload)
          )
        ),
        div(cls := "versus")(player(chess.Color.White), div(cls := "swords", dataIcon := Icon.Swords), player(chess.Color.Black)),
        widgets.finishedResult(end, game.winner, user.map(_ => color))
      )
    )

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
              case game: ProfileGameHistory.Archived => hexGame(game, u.id)
            },
            (hexOnly && pager.nbResults == 0).option(p(cls := "box__pad")(trans.site.noGameFound())),
            pagerNext(pager, np => routes.User.games(u.username, filterName, np).url)
          )
      )
    )


  private def hexGame(game: ProfileGameHistory.Archived, user: UserId)(using Context): Frag =
    val color = game.colorOf(user)
    val moveText = game.status match
      case "checkmate" => trans.site.checkmate()
      case "stalemate" => trans.site.stalemate()
      case "resigned" =>
        if game.winner.exists(_.white) then trans.site.blackResigned() else trans.site.whiteResigned()
      case "timeout" => if game.winner.exists(_.white) then trans.site.blackRanOutOfTime() else trans.site.whiteRanOutOfTime()
      case _ => trans.site.draw()
    val score = if game.status == "stalemate" then
      if game.winner.exists(_.white) then "¾–¼" else "¼–¾"
    else game.winner.fold("½–½")(c => if c.white then "1–0" else "0–1")
    def player(side: chess.Color) =
      div(cls := s"player ${side.name}"):
        game.computer.filter(_ => game.guest == side).fold[Frag](
          userIdLink(game.accounts(side), withOnline = false)
        )(level => frag(s"HexChess Zero level $level"))
    val widgets = views.game.ui.widgets
    st.article(cls := "game-row paginated", attr("data-glinski-game") := game.id)(
      widgets.overlayLink(href := game.url(user), attr("aria-label") := lila.rating.PerfType.Glinski.trans),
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
              game.clock.fold[Frag](trans.site.unlimited())(frag(_)),
              widgets.separator,
              lila.rating.PerfType.Glinski.trans,
              widgets.separator,
              if game.rated then trans.site.rated() else trans.site.casual()
            ),
            game.date.map(pastMomentWithPreload)
          )
        ),
        div(cls := "versus")(player(chess.Color.White), div(cls := "swords", dataIcon := Icon.Swords), player(chess.Color.Black)),
        div(cls := "result")(
          strong(cls := game.winner.map(w => if w == color then "win" else "loss"))(score),
          widgets.separator,
          moveText
        )
      )
    )

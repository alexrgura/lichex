package controllers
import play.api.libs.json.Json
import scalalib.Json.given

import lila.app.{ *, given }
import lila.app.hex.HexGameSearch
import lila.gameSearch.SearchData
import lila.core.i18n.Translate

final class Search(env: Env) extends LilaController(env):

  private def searchForm(using Translate) = env.gameSearch.forms.search

  def index(p: Int) = AuthOrScopedBody(_.Web.Mobile) { _ ?=> me ?=>
    val glinski = env.hexGames.enabled
    env.game.cached.nbTotal.flatMap: nbGames =>
      val page = p.atLeast(1)
      Reasonable(page, Max(100)):
        def concurrencyLimited =
          val form = searchForm
            .bindFromRequest()
            .withError(key = "", message = "Please only send one request at a time")
          TooManyRequests.page(views.gameSearch.index(form, none, nbGames, glinski))
        limit.search(me.userId, rateLimited, cost = scala.math.sqrt(page.toDouble).toInt):
          limit.searchConcurrency(me.userId, concurrencyLimited):
            bindForm(searchForm)(
              failure =>
                negotiate(
                  BadRequest.page(views.gameSearch.index(failure, none, nbGames, glinski)),
                  BadRequest(jsonError("Could not process search query"))
                ),
              data =>
                if data.glinski && glinski then hexSearch(data, page, nbGames)
                else nativeSearch(data, page, nbGames, glinski)
            )
  }

  private def nativeSearch(data: SearchData, page: Int, nbGames: Long, glinski: Boolean)(using Context) =
    data.nonEmptyQuery
      .traverse: query =>
        env.gameSearch.api.validateAccounts(query, isGrantedOpt(_.GamesModView)).flatMap:
          _.so(env.gameSearch.paginator(query, page))
      .flatMap: pager =>
        negotiate(
          Ok.page(views.gameSearch.index(searchForm.fill(data), pager, nbGames, glinski)),
          pager.fold(BadRequest(jsonError("Could not process search query")).toFuccess): result =>
            env.game.userGameApi.jsPaginatorWithPreload(result).dmap(Ok(_))
        )
      .recoverWith: _ =>
        serverError("Sorry, we can't process that query at the moment")

  private def hexSearch(data: SearchData, page: Int, nbGames: Long)(using Context) =
    env.gameSearch.api.validateAccounts(data.query, isGrantedOpt(_.GamesModView)).flatMap:
      case false => fuccess(NotFound)
      case true =>
        HexGameSearch.page(env.hexGames.collection, data, page).flatMap: pager =>
          val widgets = pager.mapResults(game => views.user.show.gamesContent.hexGame(game, None))
          val json = pager.mapResults(game => Json.obj(
            "id" -> game.id,
            "variant" -> "glinski",
            "rated" -> game.rated,
            "timestamp" -> game.date,
            "winner" -> game.winner.map(_.name),
            "url" -> s"/hex/game/${game.id}"
          ))
          negotiate(
            Ok.page(views.gameSearch.index(searchForm.fill(data), none, nbGames, glinski = true, hexResults = Some(widgets))),
            fuccess(Ok(Json.obj("paginator" -> json)))
          )

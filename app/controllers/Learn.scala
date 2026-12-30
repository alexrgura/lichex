package controllers

import play.api.libs.json.*

import lila.app.*
import lila.app.hex.HexLearn

final class Learn(env: Env) extends LilaController(env):

  import lila.learn.LearnHandlers.given

  def index = OpenOrScoped(_.Web.Mobile)(serveIndex)
  def indexLang = LangPage(routes.Learn.index)(serveIndex)

  private def serveIndex(using ctx: Context) = NoBot:
    pageHit
    ctx.me
      .traverse: me =>
        env.learn.api.get(me).map(Json.toJson)
      .flatMap: progress =>
        val lessons = Option.when(env.hexGames.enabled)(HexLearn.summary(using ctx.translate))
        negotiate(Ok.page(views.learn(progress, lessons)), JsonOk(progress))

  def glinski(piece: String, level: Int) = Open: ctx ?=>
    NoBot:
      Found(HexLearn.lessons.find(_.slug == piece).filter(_ => env.hexGames.enabled)): lesson =>
        ctx.me
          .traverse(me => env.learn.api.get(me.userId))
          .flatMap: progress =>
            val resume = progress.flatMap(_.stages.get(lesson.key)).fold(1) { stage =>
              (1 to lesson.exercises.size)
                .find(i => stage.scores.lift(i - 1).forall(_.value == 0))
                .getOrElse(1)
            }
            val index = if level == 0 then resume else level
            Found(lesson.exercises.lift(index - 1)): exercise =>
              Ok.page(views.hexLearn(lesson, exercise, index, progress.map(Json.toJson)))

  def score = AuthOrScopedBody(_.Web.Mobile) { ctx ?=> me ?=>
    bindForm(lila.learn.StageProgress.form)(
      jsonFormError,
      (stage, level, s) =>
        val score = lila.learn.StageProgress.Score(s)
        if stage.startsWith("glinski-") &&
          (!env.hexGames.enabled || !HexLearn.lessons
            .exists(l => l.key == stage && level <= l.exercises.size))
        then fuccess(NotFound)
        else
          for
            _ <- env.learn.api.setScore(me, stage, level, score)
            _ <- env.activity.write.learn(me, stage.stripPrefix("glinski-"))
          yield jsonOkResult
    )
  }

  def reset = AuthOrScopedBody(_.Web.Mobile) { _ ?=> me ?=>
    for _ <- env.learn.api.reset(me)
    yield jsonOkResult
  }

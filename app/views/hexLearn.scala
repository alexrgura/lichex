package views

import play.api.libs.json.{ JsValue, Json }

import lila.app.UiEnv.{ *, given }
import lila.app.hex.HexLearn

object hexLearn:
  def apply(lesson: HexLearn.Lesson, exercise: HexLearn.Exercise, level: Int, progress: Option[JsValue])(
      using Context
  ) =
    val trl = trans.learn
    def pieceIcon(role: String) =
      val letter = if role == "knight" then 'N' else role.head.toUpper
      img(src := assetPath(s"images/learn/pieces/$letter.svg"), alt := "")
    val nextLesson = HexLearn.lessons.dropWhile(_.role != lesson.role).drop(1).headOption
    val next = if level < lesson.exercises.size then routes.Learn.glinski(lesson.role, level + 1)
      else nextLesson.fold(routes.Learn.index)(l => routes.Learn.glinski(l.role))
    Page(s"${lesson.name.txt()} • ${lila.rating.PerfType.Glinski.trans}")
      .css("learn", "bits.hexRound")
      .i18n(_.learn)
      .js(PageModule("learn.hex", Json.obj("exercise" -> exercise.json, "key" -> lesson.key, "level" -> level, "progress" -> progress)))
      .flag(_.zoom):
        main(id := "hex-learn", cls := "learn learn--run learn--hex")(
          div(cls := "learn__main main-board", id := "hex-learn-board"),
          div(cls := "learn__metadata")(
            st.aside(cls := "learn__side")(
              div(cls := "learn__side-map")(
                div(cls := "stages")(
                  a(cls := "back", href := routes.Learn.index)(trl.backToMenu()),
                  div(cls := "categ active")(
                    h2(lila.rating.PerfType.Glinski.trans),
                    div(cls := "categ_stages"):
                      HexLearn.lessons.map { l =>
                        a(
                          cls := List("stage future" -> true, "active" -> (lesson.role == l.role)),
                          href := routes.Learn.glinski(l.role)
                        )(pieceIcon(l.role), span(l.name()))
                      }
                  )
                )
              )
            ),
            st.section(cls := "learn__table")(
              div(cls := "wrap")(
                div(cls := "title ongoing")(
                  pieceIcon(lesson.role),
                  div(cls := "text")(h2(lesson.name()), p(cls := "subtitle")(lesson.rule()))
                ),
                div(cls := "goal")(
                  div(
                    div(trl.glinskiExercise(level, lesson.exercises.size)),
                    p(id := "hex-learn-goal", attr("aria-live") := "polite")(exercise.steps.head.goal(exercise.steps.head.target)),
                    p(id := "hex-learn-status", attr("role") := "status")
                  )
                ),
                div(cls := "hex-learn__controls")(
                  button(id := "hex-learn-retry", tpe := "button", cls := "button button-metal")(trl.retry()),
                  a(id := "hex-learn-next", cls := "button", href := next, attr("hidden") := "")(
                    if level < lesson.exercises.size || nextLesson.isDefined then trl.next() else trl.backToMenu()
                  )
                ),
                div(cls := "hex-learn__promotion", id := "hex-learn-promotion", attr("hidden") := "")(
                  List(
                    "queen" -> trl.theQueen,
                    "rook" -> trl.theRook,
                    "bishop" -> trl.theBishop,
                    "knight" -> trl.theKnight
                  ).map { (role, name) =>
                    button(cls := "button button-metal", tpe := "button", attr("data-promotion") := role)(name())
                  }
                ),
                div(cls := "hex-learn__levels")(
                  (1 to lesson.exercises.size).map { i =>
                    a(
                      cls := List("button button-metal" -> true, "active" -> (i == level)),
                      href := routes.Learn.glinski(lesson.role, i),
                      attr("aria-current") := (i == level).option("step")
                    )(i)
                  }
                )
              )
            )
          )
        )

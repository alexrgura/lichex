package views

import play.api.libs.json.{ JsValue, Json }

import lila.app.UiEnv.{ *, given }
import lila.app.hex.HexLearn
import lila.core.i18n.I18nKey

object hexLearn:
  def apply(lesson: HexLearn.Lesson, exercise: HexLearn.Exercise, level: Int, progress: Option[JsValue])(using
      Context
  ) =
    val trl = trans.learn
    def lessonIcon(l: HexLearn.Lesson) =
      val path = l.illustration.fold {
        val letter = if l.slug == "knight" then 'N' else l.slug.head.toUpper
        s"pieces/$letter"
      }(identity)
      img(src := assetPath(s"images/learn/$path.svg"), alt := "")
    def category(title: I18nKey, lessons: List[HexLearn.Lesson]) =
      div(cls := "categ active")(
        h2(title()),
        div(cls := "categ_stages"):
          lessons.map { l =>
            a(
              cls := List("stage future" -> true, "active" -> (lesson.slug == l.slug)),
              href := routes.Learn.glinski(l.slug)
            )(lessonIcon(l), span(l.name()))
          }
      )
    val nextLesson = HexLearn.lessons.dropWhile(_.slug != lesson.slug).drop(1).headOption
    val next = if level < lesson.exercises.size then routes.Learn.glinski(lesson.slug, level + 1)
    else nextLesson.fold(routes.Learn.index)(l => routes.Learn.glinski(l.slug))
    Page(s"${lesson.name.txt()} • ${lila.rating.PerfType.Glinski.trans}")
      .css("learn", "bits.hexRound")
      .i18n(_.learn)
      .js(
        PageModule(
          "learn.hex",
          Json.obj("exercise" -> exercise.json, "key" -> lesson.key, "level" -> level, "progress" -> progress)
        )
      )
      .flag(_.zoom):
        main(id := "hex-learn", cls := "learn learn--run learn--hex")(
          div(cls := "learn__main main-board", id := "hex-learn-board"),
          div(cls := "learn__metadata")(
            st.aside(cls := "learn__side")(
              div(cls := "learn__side-map")(
                div(cls := "stages")(
                  a(cls := "back", href := routes.Learn.index)(trl.backToMenu()),
                  category(trl.chessPieces, HexLearn.pieceLessons),
                  category(trl.fundamentals, HexLearn.fundamentalLessons)
                )
              )
            ),
            st.section(cls := "learn__table")(
              div(cls := "wrap")(
                div(cls := "title ongoing")(
                  lessonIcon(lesson),
                  div(cls := "text")(h2(lesson.name()), p(cls := "subtitle")(lesson.rule()))
                ),
                div(cls := "goal")(
                  div(
                    div(trl.glinskiExercise(level, lesson.exercises.size)),
                    p(id := "hex-learn-goal", attr("aria-live") := "polite")(exercise.steps.head.goalText),
                    p(id := "hex-learn-status", attr("role") := "status")
                  )
                ),
                div(cls := "hex-learn__controls")(
                  button(id := "hex-learn-retry", tpe := "button", cls := "button button-metal")(trl.retry()),
                  a(id := "hex-learn-next", cls := "button", href := next, attr("hidden") := "")(
                    if level < lesson.exercises.size || nextLesson.isDefined then trl.next()
                    else trl.backToMenu()
                  )
                ),
                div(cls := "hex-learn__promotion", id := "hex-learn-promotion", attr("hidden") := "")(
                  List(
                    "queen" -> trl.theQueen,
                    "rook" -> trl.theRook,
                    "bishop" -> trl.theBishop,
                    "knight" -> trl.theKnight
                  ).map { (role, name) =>
                    button(cls := "button button-metal", tpe := "button", attr("data-promotion") := role)(
                      name()
                    )
                  }
                ),
                div(cls := "hex-learn__levels")(
                  (1 to lesson.exercises.size).map { i =>
                    a(
                      cls := List("button button-metal" -> true, "active" -> (i == level)),
                      href := routes.Learn.glinski(lesson.slug, i),
                      attr("aria-current") := (i == level).option("step")
                    )(i)
                  }
                )
              )
            )
          )
        )

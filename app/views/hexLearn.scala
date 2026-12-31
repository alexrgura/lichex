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
    val coordinates = lesson.slug == "coordinates"
    def lessonIcon(l: HexLearn.Lesson) =
      val path = l.illustration.fold {
        val letter = if l.slug == "knight" then 'N' else l.slug.head.toUpper
        s"pieces/$letter"
      }(identity)
      img(src := assetPath(s"images/learn/$path.svg"), alt := "")
    def category(title: I18nKey, lessons: List[HexLearn.Lesson]) =
      details(cls := "categ active", lessons.contains(lesson).option(attr("open").empty))(
        summary(title()),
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
          Json.obj(
            "exercise" -> exercise.json,
            "key" -> lesson.key,
            "level" -> level,
            "progress" -> progress,
            "coordinateGuides" -> Option.when(coordinates)(HexLearn.coordinateGuides)
          )
        )
      )
      .flag(_.zoom):
        main(id := "hex-learn", cls := List("learn learn--run learn--hex" -> true, "learn--coordinates" -> coordinates))(
          div(cls := "learn__main main-board", id := "hex-learn-board"),
          div(cls := "learn__metadata")(
            st.aside(cls := "learn__side")(
              div(cls := "learn__side-map")(
                div(cls := "stages")(
                  a(cls := "back", href := routes.Learn.index)(trl.backToMenu()),
                  category(trl.chessPieces, HexLearn.pieceLessons),
                  category(trl.fundamentals, HexLearn.fundamentalLessons),
                  category(trl.intermediate, HexLearn.intermediateLessons),
                  category(trl.advanced, HexLearn.advancedLessons)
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
                  button(id := "hex-learn-show-intro", tpe := "button", cls := "button button-metal")(
                    trl.glinskiLessonIntro()
                  ),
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
          ),
          dialog(
            id := "hex-learn-intro",
            cls := List("learn__screen" -> true, "hex-learn__coordinate-intro" -> coordinates),
            aria("labelledby") := "hex-learn-intro-title"
          )(
            h1(
              id := "hex-learn-intro-title",
              coordinates.option(attr("tabindex") := "-1"),
              coordinates.option(attr("autofocus").empty)
            )(lesson.name()),
            (!coordinates).option(div(cls := "round-svg")(lessonIcon(lesson))),
            p(lesson.rule()),
            coordinates.option(
              tag("figure")(
                div(id := "hex-coordinate-diagram", attr("inert").empty, aria("hidden") := "true"),
                tag("figcaption")(trl.glinskiCoordinatesDiagram())
              )
            ),
            (lesson.slug == "value").option:
              table(cls := "hex-learn__values")(
                caption(trl.glinskiValueInPawns()),
                tbody(HexLearn.pieceValues.map { (name, value) =>
                  tr(th(attr("scope") := "row")(name()), td(value))
                })
              )
            ,
            form(method := "dialog", cls := "buttons")(
              button(tpe := "submit", cls := "button")(trl.letsGo())
            )
          )
        )

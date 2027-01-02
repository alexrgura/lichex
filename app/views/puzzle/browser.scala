package views.puzzle

import lila.app.UiEnv.{ *, given }
import lila.core.study.data.StudyChapterName

def browser(
    puzzles: List[(StudyId, StudyChapterId, StudyChapterName, String)],
    page: Int,
    hasNext: Boolean
)(using ctx: Context) =
  Page("Puzzle Browser").css("puzzle.page"):
    main(cls := "page-menu")(
      bits.pageMenu("browser", ctx.me),
      div(cls := "page-menu__content box")(
        h1(cls := "box__top")("Puzzle Browser"),
        div(cls := "box__pad")(
          if puzzles.isEmpty then p("No public puzzles yet.") else
            ul(puzzles.map { (studyId, chapterId, chapter, study) =>
              li(a(href := routes.Study.chapter(studyId, chapterId))(chapter.value), " · ", study)
            }),
          div(
            (page > 1).option(a(href := routes.Puzzle.browser(page - 1))("Previous")),
            " ",
            hasNext.option(a(href := routes.Puzzle.browser(page + 1))(trans.site.next()))
          )
        )
      )
    )

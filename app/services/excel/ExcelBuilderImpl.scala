// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package services.excel

import models.assessment.{ExamRecord, ExamScore}
import models.enrolment.{ExamEnrolment, ExamParticipation}
import models.exam.Exam
import models.exam.ExamState
import models.questions.QuestionEvaluationType
import models.questions.QuestionType
import models.sections.{ExamSection, ExamSectionQuestion}
import models.user.User
import org.dhatim.fastexcel.{HyperLink, Workbook, Worksheet}
import play.api.Logging
import play.i18n.{Lang, MessagesApi}
import services.config.ConfigReader

import java.io.OutputStream
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.concurrent.Semaphore
import javax.inject.Inject
import scala.annotation.tailrec
import scala.jdk.CollectionConverters.*
import scala.util.Try

import ExcelBuilderImpl.*

class ExcelBuilderImpl @Inject() (configReader: ConfigReader) extends ExcelBuilder with Logging:

  // Limit the number of concurrent workbook builds to prevent memory exhaustion
  private val buildSemaphore = new Semaphore(3)

  private val ScoreReportDefaultHeaders = Array(
    "studentInternalId",
    "student",
    "studentFirstName",
    "studentLastName",
    "studentEmail",
    "studentId",
    "examState",
    "submissionId"
  )

  override def streamExamRecords(examRecords: List[ExamRecord])(os: OutputStream): Unit =
    streamTo(os)(wb => buildExamRecordsSheet(wb, examRecords))

  private def buildExamRecordsSheet(wb: Workbook, examRecords: List[ExamRecord]): Unit =
    val rows = examRecords.map(record =>
      record.examScore.asCells(record.student, record.teacher, record.exam).map {
        case (value, ExamScore.CellType.DECIMAL) => value.toDouble
        case (value, ExamScore.CellType.STRING)  => value
      }
    )
    addSheet(wb, "Exam records", ExamScore.getHeaders.toList, rows.iterator)

  override def streamStudentReport(
      exam: Exam,
      student: User,
      messages: MessagesApi
  )(os: OutputStream): Unit =
    streamTo(os)(wb => buildStudentReportSheet(wb, exam, student, messages))

  private def buildStudentReportSheet(
      wb: Workbook,
      exam: Exam,
      student: User,
      messages: MessagesApi
  ): Unit =
    val lang = Option(student.language)
      .flatMap(l => Option(l.code))
      .map(Lang.forCode)
      .getOrElse(Lang.forCode("en"))

    // Header -> value, in this order in the sheet
    val studentCells: List[(String, Cell)] =
      getStudentReportHeaders(student).map((header, value) => messages.get(lang, header) -> value)

    val scoreCells = exam.examSections.asScala.toList.sorted.flatMap { es =>
      val questionCells = es.sectionQuestions.asScala.toList.sorted.zipWithIndex.map {
        case (esq, questionIndex) =>
          val questionNumber = questionIndex + 1
          val questionType = esq.question.`type` match
            case QuestionType.EssayQuestion => messages.get(lang, "reports.question.type.essay")
            case QuestionType.ClozeTestQuestion =>
              messages.get(lang, "reports.question.type.cloze")
            case QuestionType.MultipleChoiceQuestion =>
              messages.get(lang, "reports.question.type.multiplechoice")
            case QuestionType.WeightedMultipleChoiceQuestion =>
              messages.get(lang, "reports.question.type.weightedmultiplechoide")
            case QuestionType.ClaimChoiceQuestion =>
              messages.get(lang, "reports.question.type.claim")
            case QuestionType.LtiQuestion => messages.get(lang, "reports.question.type.lti")

          s"${messages.get(lang, "reports.question")} $questionNumber: $questionType" -> getScore(
            esq
          )
      }
      val sectionHeader = messages.get(lang, "reports.scores.sectionScore", es.name)
      questionCells :+ (sectionHeader -> (es.getTotalScore: Cell))
    }

    val totalCell: (String, Cell) =
      messages.get(lang, "reports.scores.totalScore") -> exam.getTotalScore
    val (headers, values) = (studentCells ++ scoreCells :+ totalCell).unzip
    addSheet(wb, messages.get(lang, "reports.scores"), headers, Iterator(values))

  override def streamScores(parentExam: Exam, childExams: List[Exam])(os: OutputStream): Unit =
    streamTo(os)(wb => buildScoreSheetContent(wb, parentExam, childExams))

  private def buildScoreSheetContent(wb: Workbook, parentExam: Exam, childExams: List[Exam]): Unit =
    val hostname = configReader.getHostName

    val deletedQuestionIds = getDeletedQuestionIds(parentExam, childExams)

    val questionIdsBySectionName = collection.mutable.LinkedHashMap[String, Set[Long]]()
    parentExam.examSections.asScala.foreach { es =>
      questionIdsBySectionName(es.name) = extractQuestionIdsFromSection(es)
    }
    childExams.flatMap(_.examSections.asScala).foreach { es =>
      val sectionName      = es.name
      val childQuestionIds = extractQuestionIdsFromSection(es)
      questionIdsBySectionName.updateWith(sectionName) {
        case Some(existing) => Some(existing ++ childQuestionIds)
        case None           => Some(childQuestionIds)
      }
    }

    val headers = ScoreReportDefaultHeaders.to(collection.mutable.ListBuffer)
    val links   = collection.mutable.Map[Int, String]()

    /** Adds a column and tells its index */
    def addColumn(header: String): Int =
      headers += header
      headers.size - 1

    val questionColumnIndexesBySectionName = collection.mutable.Map[String, Map[Long, Int]]()
    val sectionTotalIndexesBySectionName   = collection.mutable.Map[String, Int]()

    questionIdsBySectionName.foreach { case (sectionName, questionIds) =>
      val columnIndexesByQuestionIds = collection.mutable.Map[Long, Int]()
      questionIds.foreach { questionId =>
        if deletedQuestionIds.contains(questionId) then
          columnIndexesByQuestionIds(questionId) = addColumn("removed")
        else
          val columnIndex = addColumn(s"questionId_$questionId")
          links(columnIndex) = s"$hostname/questions/$questionId"
          columnIndexesByQuestionIds(questionId) = columnIndex
      }
      questionColumnIndexesBySectionName(sectionName) = columnIndexesByQuestionIds.toMap
      val sectionTotalIdx = addColumn(s"Aihealueen $sectionName pisteet")
      sectionTotalIndexesBySectionName(sectionName) = sectionTotalIdx
    }

    val totalScoreIndex = addColumn("Kokonaispisteet")

    val rows = childExams.flatMap { exam =>
      Option(exam.examParticipation).flatMap(p => Option(p.user)).map { student =>
        val examScore = Option(exam.examRecord).map(_.examScore)
        val isGraded = exam.state match
          case ExamState.GRADED | ExamState.GRADED_LOGGED | ExamState.ARCHIVED => true
          case _                                                               => false
        def ifGraded(score: => Cell): Cell = if isGraded then score else "-"

        val scoresByColumn = exam.examSections.asScala.toList.flatMap { es =>
          val sectionName = es.name
          val questionScores = es.sectionQuestions.asScala.toList.map(esq =>
            questionColumnIndexesBySectionName(sectionName)(getQuestionId(esq)) ->
              ifGraded(getScore(esq))
          )
          questionScores :+
            (sectionTotalIndexesBySectionName(sectionName) -> ifGraded(es.getTotalScore))
        }.toMap + (totalScoreIndex -> ifGraded(exam.getTotalScore))

        val defaultCells = getScoreReportDefaultCells(student, exam, examScore)
        // Empty for questions the student didn't have
        defaultCells ++ (defaultCells.size to totalScoreIndex).map(scoresByColumn.getOrElse(
          _,
          null
        ))
      }
    }
    addSheet(wb, "Question scores", headers.toList, rows.iterator, links.toMap)

  private def streamTo(os: OutputStream)(build: Workbook => Unit): Unit =
    // Use semaphore to limit the number of concurrent workbook builds
    buildSemaphore.acquire()
    try
      val wb = new Workbook(os, "EXAM", null)
      build(wb)
      // Not in finally: finishing a workbook that failed would make an incomplete file look whole
      wb.finish()
    finally buildSemaphore.release()

  /** Adds a sheet and writes it out as it goes, so only a few of the rows are in memory at a time
    */
  private def addSheet(
      wb: Workbook,
      name: String,
      headers: List[String],
      rows: Iterator[List[Cell]],
      headerLinks: Map[Int, String] = Map.empty
  ): Unit =
    val sheet = wb.newWorksheet(name)
    headers.zipWithIndex.foreach { (header, column) =>
      headerLinks.get(column) match
        case Some(url) =>
          sheet.hyperlink(0, column, new HyperLink(url, header))
          sheet.style(0, column).fontColor(LinkColor).underlined().set()
        case None => addCell(sheet, 0, column, header)
    }
    rows.zip(Iterator.from(1)).foreach { (cells, row) =>
      cells.zipWithIndex.foreach((cell, column) => addCell(sheet, row, column, cell))
      // The first rows written decide the column widths
      if row % RowsToWrite == 0 then sheet.flush()
    }
    sheet.finish()

  private def addCell(sheet: Worksheet, row: Int, column: Int, cell: Cell): Unit =
    cell match
      case number: Double => sheet.value(row, column, number)
      // Shared strings, the alternative, would all be kept in memory until the end
      case text: String => sheet.inlineString(row, column, text.take(MaxTextLength))
      case null         => ()

  // Private helper methods

  private def getStudentReportHeaders(student: User): List[(String, String)] =
    List(
      "reports.studentFirstName" -> student.firstName,
      "reports.studentLastName"  -> student.lastName,
      "reports.studentEmail"     -> student.email,
      "reports.studentId"        -> student.userIdentifier
    )

  private def getScoreReportDefaultCells(
      student: User,
      exam: Exam,
      examScore: Option[ExamScore]
  ): List[Cell] =
    List(
      student.id.toString,
      student.eppn,
      student.firstName,
      student.lastName,
      student.email,
      student.identifier,
      exam.state.name(),
      examScore.map(_.id.toString).getOrElse("")
    )

  private def getScore(esq: ExamSectionQuestion): Cell =
    if esq.evaluationType == QuestionEvaluationType.Selection then
      if esq.isApproved && !esq.isRejected then "APPROVED" else "REJECTED"
    else esq.getAssessedScore

  private def extractQuestionIdsFromSection(es: ExamSection): Set[Long] =
    es.sectionQuestions.asScala.map(getQuestionId).toSet

  private def getDeletedQuestionIds(parent: Exam, childExams: List[Exam]): Set[Long] =
    val parentQuestionIds = parent.examSections.asScala
      .flatMap(_.sectionQuestions.asScala)
      .filter(esq => Option(esq.question).flatMap(q => Option(q.id)).isDefined)
      .map(_.question.id.longValue())
      .toSet

    childExams
      .flatMap(_.examSections.asScala)
      .flatMap(_.sectionQuestions.asScala)
      .filter(esq => isQuestionRemoved(esq, parentQuestionIds))
      .map(getQuestionId)
      .toSet

  private def getQuestionId(question: ExamSectionQuestion): Long =
    Option(question.question)
      .flatMap(q => Option(q.parent).map(_.id.longValue()).orElse(Some(q.id.longValue())))
      .getOrElse(question.id.longValue())

  private def isQuestionRemoved(question: ExamSectionQuestion, parentIds: Set[Long]): Boolean =
    Option(question.question)
      .flatMap(q => Option(q.parent).map(p => !parentIds.contains(p.id.longValue())))
      .getOrElse(true)

  // --- Statistics / admin report implementations ---

  override def streamExam(exam: Exam)(os: OutputStream): Unit =
    streamTo(os)(wb => buildExamSheet(wb, exam))

  override def streamTeacherExams(exams: List[Exam])(os: OutputStream): Unit =
    streamTo(os)(wb => buildTeacherExamsSheet(wb, exams))

  override def streamEnrolments(proto: Exam)(os: OutputStream): Unit =
    streamTo(os)(wb => buildEnrolmentsSheet(wb, proto))

  override def streamReviews(exams: List[Exam])(os: OutputStream): Unit =
    streamTo(os)(wb => buildReviewsSheet(wb, exams))

  override def streamReservations(enrolments: List[ExamEnrolment])(os: OutputStream): Unit =
    streamTo(os)(wb => buildReservationsSheet(wb, enrolments))

  override def streamAllExams(participations: List[ExamParticipation])(os: OutputStream): Unit =
    streamTo(os)(wb => buildParticipationsSheet(wb, participations, includeStudentInfo = true))

  override def streamStudentActivity(student: User, participations: List[ExamParticipation])(
      os: OutputStream
  ): Unit =
    streamTo(os)(wb => buildStudentActivitySheets(wb, student, participations))

  override def streamGenericReport(
      headers: List[String],
      rows: Iterator[List[String]],
      rowsPerSheet: Int
  )(os: OutputStream): Unit =
    streamTo(os) { wb =>
      @tailrec
      def addSheets(number: Int): Unit =
        val name = if number == 1 then "Report" else s"Report $number"
        val onSheet =
          Iterator.range(0, rowsPerSheet).takeWhile(_ => rows.hasNext).map(_ => rows.next())
        addSheet(wb, name, headers, onSheet)
        if rows.hasNext then addSheets(number + 1)

      addSheets(1)
    }

  private def buildExamSheet(wb: Workbook, exam: Exam): Unit =
    // In this order in the sheet
    val values = List(
      "Creator ID"       -> exam.creator.id.toString,
      "First name"       -> exam.creator.firstName,
      "Last name"        -> exam.creator.lastName,
      "Exam type"        -> exam.examType.`type`,
      "Course code"      -> exam.course.code,
      "Course name"      -> exam.course.name,
      "Course credits"   -> exam.course.credits.toString,
      "Course unit type" -> forceNotNull(exam.course.courseUnitType),
      "Course level"     -> forceNotNull(exam.course.level),
      "Created" -> DateTimeFormatter.ISO_LOCAL_DATE.format((exam.created).atZone(ZoneOffset.UTC)),
      "Begins"  -> DateTimeFormatter.ISO_LOCAL_DATE.format(exam.periodStart.atZone(ZoneOffset.UTC)),
      "Ends"    -> DateTimeFormatter.ISO_LOCAL_DATE.format(exam.periodEnd.atZone(ZoneOffset.UTC)),
      "Duration"    -> Option(exam.duration).map(_.toString).getOrElse("N/A"),
      "Grade scale" -> Option(exam.gradeScale).map(_.description).getOrElse("N/A"),
      "State"       -> exam.state.toString,
      "Attachment" -> Option(exam.attachment).map(a => s"${a.filePath}${a.fileName}").getOrElse(""),
      "Instructions" -> forceNotNull(exam.instruction),
      "Shared"       -> exam.shared.toString
    )
    val (headers, cells) = values.unzip
    // Sheet names can't be empty or start or end with an apostrophe. The library sees to the rest.
    val name = Option(exam.name).map(_.replace("'", " ").trim).filter(_.nonEmpty).getOrElse("exam")
    addSheet(wb, name, headers, Iterator(cells))

  private def buildTeacherExamsSheet(wb: Workbook, exams: List[Exam]): Unit =
    val headers = List(
      "exam",
      "created",
      "state",
      "course code",
      "active during",
      "credits",
      "exam type",
      "in review",
      "graded",
      "logged"
    )
    val rows = exams.iterator.map { parent =>
      val (inReview, graded, logged) =
        parent.children.asScala.foldLeft((0, 0, 0)) { case ((ir, g, l), child) =>
          child.state match
            case ExamState.REVIEW | ExamState.REVIEW_STARTED => (ir + 1, g, l)
            case ExamState.GRADED                            => (ir, g + 1, l)
            case ExamState.GRADED_LOGGED                     => (ir, g, l + 1)
            case _                                           => (ir, g, l)
        }
      List(
        parent.name,
        DateTimeFormatter.ISO_LOCAL_DATE.format((parent.created).atZone(ZoneOffset.UTC)),
        parent.state.toString,
        parent.course.code,
        s"${DateTimeFormatter.ISO_LOCAL_DATE.format((parent.periodStart).atZone(ZoneOffset.UTC))} - " +
          DateTimeFormatter.ISO_LOCAL_DATE.format((parent.periodEnd).atZone(ZoneOffset.UTC)),
        Option(parent.course.credits).map(_.toString).getOrElse(""),
        parent.examType.`type`,
        inReview.toString,
        graded.toString,
        logged.toString
      )
    }
    addSheet(wb, "teacher's exams", headers, rows)

  private def buildEnrolmentsSheet(wb: Workbook, proto: Exam): Unit =
    val headers =
      List("student name", "student ID", "student EPPN", "reservation time", "enrolment time")
    val rows = proto.examEnrolments.asScala.iterator.map { e =>
      List(
        s"${e.user.firstName} ${e.user.lastName}",
        forceNotNull(e.user.identifier),
        e.user.eppn,
        Option(e.reservation)
          .map(r =>
            DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(
              r.startAt.atZone(ZoneOffset.UTC).truncatedTo(ChronoUnit.SECONDS)
            )
          )
          .getOrElse(""),
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(
          e.enrolledOn.atZone(ZoneOffset.UTC).truncatedTo(ChronoUnit.SECONDS)
        )
      )
    }
    addSheet(wb, "enrolments", headers, rows)

  private def buildReviewsSheet(wb: Workbook, exams: List[Exam]): Unit =
    val headers = List(
      "student",
      "exam",
      "course",
      "taken on",
      "graded on",
      "graded by",
      "credits",
      "grade",
      "exam type",
      "answer language"
    )
    val rows = exams.iterator.map { e =>
      List(
        s"${e.creator.firstName} ${e.creator.lastName}",
        e.name,
        e.course.code,
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(
          (e.created).atZone(ZoneOffset.UTC).truncatedTo(ChronoUnit.SECONDS)
        ),
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(
          e.gradedTime.atZone(ZoneOffset.UTC).truncatedTo(ChronoUnit.SECONDS)
        ),
        safeParse(() => s"${e.gradedByUser.firstName} ${e.gradedByUser.lastName}"),
        Option(e.course.credits).map(_.toString).getOrElse(""),
        safeParse(() => e.grade.name),
        safeParse(() => e.creditType.`type`),
        e.answerLanguage
      )
    }
    addSheet(wb, "graded exams", headers, rows)

  private def buildReservationsSheet(wb: Workbook, enrolments: List[ExamEnrolment]): Unit =
    val headers = List(
      "enrolment id",
      "enrolled on",
      "user id",
      "user first name",
      "user last name",
      "exam id",
      "exam name",
      "reservation id",
      "reservation begins",
      "reservation ends",
      "machine id",
      "machine name",
      "machine IP",
      "room id",
      "room name",
      "room code"
    )
    val rows = enrolments.iterator.map { e =>
      List(
        e.id.toString,
        DateTimeFormatter.ISO_LOCAL_DATE.format(e.enrolledOn.atZone(ZoneOffset.UTC)),
        e.user.id.toString,
        e.user.firstName,
        e.user.lastName,
        e.exam.id.toString,
        e.exam.name,
        e.reservation.id.toString,
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(
          e.reservation.startAt.atZone(ZoneOffset.UTC)
        ),
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(e.reservation.endAt.atZone(ZoneOffset.UTC)),
        e.reservation.machine.id.toString,
        e.reservation.machine.name,
        e.reservation.machine.ipAddress,
        e.reservation.machine.room.id.toString,
        e.reservation.machine.room.name,
        e.reservation.machine.room.roomCode
      )
    }
    addSheet(wb, "reservations", headers, rows)

  private def buildStudentActivitySheets(
      wb: Workbook,
      student: User,
      participations: List[ExamParticipation]
  ): Unit =
    addSheet(
      wb,
      "student",
      List("id", "first name", "last name", "email", "language"),
      Iterator(List(
        student.id.toDouble,
        student.firstName,
        student.lastName,
        student.email,
        Option(student.language).map(_.code).getOrElse("")
      ))
    )
    buildParticipationsSheet(wb, participations, includeStudentInfo = false)

  private def buildParticipationsSheet(
      wb: Workbook,
      participations: List[ExamParticipation],
      includeStudentInfo: Boolean
  ): Unit =
    val headers =
      (if includeStudentInfo then
         List("student id", "student first name", "student last name", "student email")
       else List.empty) ++
        List(
          "graded by teacher id",
          "graded by teacher first name",
          "graded by teacher last name",
          "graded by teacher email",
          "reservation id",
          "exam started",
          "exam ended",
          "actual duration",
          "room id",
          "room name",
          "room code",
          "machine id",
          "machine name",
          "machine IP",
          "course name",
          "course code",
          "exam id",
          "exam name",
          "exam duration",
          "exam state",
          "exam score",
          "exam grade scale",
          "exam grade",
          "graded on",
          "credit type"
        )
    val rows = participations.iterator.map { p =>
      val studentInfo =
        if includeStudentInfo then
          List(p.user.id.toString, p.user.firstName, p.user.lastName, p.user.email)
        else List.empty
      // Examination events (BYOD, home exams) have no reservation, so no room or machine
      val reservation = Option(p.reservation)
      val machine     = reservation.flatMap(r => Option(r.machine))
      val external    = reservation.flatMap(r => Option(r.externalReservation))
      val notLocal    = if external.isDefined then "external" else ""
      studentInfo ++ List(
        Option(p.exam.gradedByUser).map(_.id.toString).getOrElse(""),
        Option(p.exam.gradedByUser).map(_.firstName).getOrElse(""),
        Option(p.exam.gradedByUser).map(_.lastName).getOrElse(""),
        Option(p.exam.gradedByUser).map(_.email).getOrElse(""),
        reservation.map(_.id.toString).getOrElse(""),
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(p.started.atZone(ZoneOffset.UTC)),
        DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(p.ended.atZone(ZoneOffset.UTC)),
        Option(p.duration)
          .map(d => DateTimeFormatter.ISO_OFFSET_TIME.format(d.atZone(ZoneOffset.UTC)))
          .getOrElse(""),
        machine.map(_.room.id.toString).getOrElse(notLocal),
        machine.map(_.room.name).orElse(external.map(_.roomName)).getOrElse(""),
        machine.map(_.room.roomCode).orElse(external.map(_.roomCode)).getOrElse(""),
        machine.map(_.id.toString).getOrElse(notLocal),
        machine.map(_.name).orElse(external.map(_.machineName)).getOrElse(""),
        machine.map(_.ipAddress).getOrElse(notLocal),
        Option(p.exam.course).map(_.name).getOrElse(""),
        Option(p.exam.course).map(_.code).getOrElse(""),
        p.exam.id.toString,
        p.exam.name,
        p.exam.duration.toString,
        p.exam.state.toString,
        p.exam.getTotalScore.toString,
        Option(p.exam.gradeScale)
          .orElse(Option(p.exam.course).flatMap(c => Option(c.gradeScale)))
          .map(_.description)
          .getOrElse(""),
        Option(p.exam.grade).map(_.name).getOrElse(""),
        Option(p.exam.gradedTime)
          .map(t =>
            DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(t.atZone(ZoneOffset.UTC))
          ).getOrElse(""),
        Option(p.exam.creditType).map(_.`type`).getOrElse("")
      )
    }
    addSheet(wb, "participations", headers, rows)

  private def safeParse(supplier: () => String): String =
    Try(supplier()).getOrElse {
      logger.warn("Invalid review data, omitting field from report")
      "N/A"
    }

  private def forceNotNull(src: String): String = Option(src).getOrElse("")

object ExcelBuilderImpl:
  private type Cell = String | Double

  private val LinkColor = "0000FF"

  /** Excel's limit for the text of a cell */
  private val MaxTextLength = 32767

  /** How many rows are written out at a time */
  private val RowsToWrite = 500

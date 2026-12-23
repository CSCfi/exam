// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.admin.services

import database.EbeanPaths.path
import database.EbeanQueryExtensions
import io.ebean.{DB, ExpressionList, FetchConfig}
import models.enrolment.ExamEnrolment
import models.exam.*
import models.user.User
import play.api.libs.json.*
import services.config.ConfigReader
import services.datetime.TimeUtils
import services.excel.ExcelBuilder

import java.io.OutputStream
import java.time.format.DateTimeFormatter
import java.time.{Instant, ZoneId, ZoneOffset}
import javax.inject.Inject
import scala.jdk.CollectionConverters.*
import scala.util.Try

/** What to include in the report. Dates limit when the booking or examination event takes place. */
case class ReportFilter(
    studentId: Option[Long],
    ownerId: Option[Long],
    examId: Option[Long],
    courseId: Option[Long],
    state: Option[String],
    examType: Option[String],
    examMethod: Option[ExamImplementation],
    eppn: Option[String],
    studentNumber: Option[String],
    email: Option[String],
    start: Option[Instant],
    end: Option[Instant]
)

object ReportFilter:
  val NoShow = "NO_SHOW"

  private def parsed[T](error: String)(parse: String => T): Reads[T] =
    Reads.StringReads.flatMapResult(s =>
      Try(parse(s)).fold(_ => JsError(error), JsSuccess(_))
    )
  private given Reads[Instant] = parsed("invalid time")(TimeUtils.parseInstant)
  private given Reads[ExamImplementation] =
    parsed("invalid exam method")(ExamImplementation.valueOf)
  private val stateReads: Reads[String] =
    parsed("invalid state")(s => if s == NoShow then s else ExamState.valueOf(s).toString)

  given Reads[ReportFilter] = Reads { json =>
    for
      studentId     <- (json \ "studentId").validateOpt[Long]
      ownerId       <- (json \ "ownerId").validateOpt[Long]
      examId        <- (json \ "examId").validateOpt[Long]
      courseId      <- (json \ "courseId").validateOpt[Long]
      state         <- (json \ "state").validateOpt[String](using stateReads)
      examType      <- (json \ "examType").validateOpt[String]
      examMethod    <- (json \ "examMethod").validateOpt[ExamImplementation]
      eppn          <- (json \ "eppn").validateOpt[String]
      studentNumber <- (json \ "studentNumber").validateOpt[String]
      email         <- (json \ "email").validateOpt[String]
      start         <- (json \ "start").validateOpt[Instant]
      end           <- (json \ "end").validateOpt[Instant]
    yield ReportFilter(
      studentId,
      ownerId,
      examId,
      courseId,
      state,
      examType,
      examMethod,
      eppn,
      studentNumber,
      email,
      start,
      end
    )
  }

case class ReportColumn(id: String, label: String)

/** The spreadsheet to make of a report.
  *
  * @param columnSearch
  *   text to find by column, as shown in the table
  * @param texts
  *   the user's language for the texts that rows have as translation keys
  */
case class ReportExport(
    filter: ReportFilter,
    columns: List[ReportColumn],
    columnSearch: Map[String, String],
    texts: Map[String, String]
)

object ReportExport:
  private given Reads[ReportColumn] = Json.reads[ReportColumn]
  given Reads[ReportExport]         = Json.reads[ReportExport]

/** Students' bookings and examination events with the exams they are for, one row each. The table
  * on the reports page and its spreadsheet are made of the same rows.
  */
class GenericReportService @Inject() (
    private val excelBuilder: ExcelBuilder,
    private val configReader: ConfigReader
) extends EbeanQueryExtensions:
  import GenericReportService.*

  /** The first rows of the report in time order, and how many there are in all */
  def firstRows(filter: ReportFilter): (List[ReportRow], Int) =
    val (all, total) = rows(filter)
    (all.take(MaxTableRows).toList, total)

  /** Streams the whole report to the given output stream. Caller must close the stream. */
  def streamAsExcel(report: ReportExport)(os: OutputStream): Unit =
    val searches = report.columnSearch.toList.map((id, term) => (id, term.trim.toLowerCase))
    val (all, _) = rows(report.filter)
    val matching = all
      .map(shown(_, report.texts))
      .filter(row => searches.forall((id, s) => row.getOrElse(id, "").toLowerCase.contains(s)))
    excelBuilder.streamGenericReport(
      report.columns.map(_.label),
      matching.map(row => report.columns.map(column => row.getOrElse(column.id, "")))
    )(os)

  // The table does the same in the browser
  private def shown(row: ReportRow, texts: Map[String, String]): ReportRow =
    row.map {
      case (id @ "assessmentStatus", state) =>
        id -> texts.getOrElse(s"i18n_exam_status_${state.toLowerCase}", state)
      case (id, value) => id -> texts.getOrElse(value, value)
    }

  /** All rows in time order, read from the database a page at a time, and how many there are */
  private def rows(filter: ReportFilter): (Iterator[ReportRow], Int) =
    val defaultZone  = configReader.getDefaultTimeZone
    val bookingCount = bookings(filter).findCount()
    val eventCount   = events(filter).findCount()
    val all = merged(
      pages(bookingCount, bookings(filter), BookingStart, _.reservation.startAt),
      pages(eventCount, events(filter), EventStart, eventStart)
    ).map(toRow(_, defaultZone))
    (all, bookingCount + eventCount)

  private def pages(
      count: Int,
      query: => ExpressionList[ExamEnrolment],
      startPath: String,
      startOf: ExamEnrolment => Instant
  ): Iterator[(Instant, ExamEnrolment)] =
    // State: None when done, otherwise the key of the last row read (None at first). PostgreSQL is
    // slow to find out that there are no rows, as it goes through all enrolments in time order.
    Iterator
      .unfold(Option.when(count > 0)(Option.empty[(Instant, Long)])) {
        case None => None
        case Some(key) =>
          val ids = query
            .after(startPath, key)
            .orderBy(s"$startPath, id")
            .setMaxRows(PageSize)
            .findIds[Long]()
          val page = withDetails(ids).sortBy(e => (startOf(e), e.id.longValue))
          val next = Option.when(page.size == PageSize)(
            page.lastOption.map(e => (startOf(e), e.id.longValue))
          )
          Option.when(page.nonEmpty)((page.map(e => (startOf(e), e)), next))
      }
      .flatten

  /** Loaded separately from finding the rows: with this many tables PostgreSQL no longer looks for
    * the best order to join them in, and would go through all enrolments to find a day's bookings.
    */
  private def withDetails(ids: java.util.List[Long]): List[ExamEnrolment] =
    DB
      .find(classOf[ExamEnrolment])
      .select("noShow, enrolledOn")
      .fetch(path[ExamEnrolment]("user"), "firstName, lastName, email, userIdentifier, eppn")
      .fetch(path[ExamEnrolment]("reservation"), "startAt, endAt")
      .fetch(path[ExamEnrolment]("reservation.machine"), "id")
      .fetch(path[ExamEnrolment]("reservation.machine.room"), "localTimezone")
      .fetch(path[ExamEnrolment]("reservation.externalReservation"), "roomTz")
      .fetch(path[ExamEnrolment]("examinationEventConfiguration"), "id")
      .fetch(path[ExamEnrolment]("examinationEventConfiguration.examinationEvent"), "start")
      .fetch(
        path[ExamEnrolment]("exam"),
        "name, state, implementation, duration, gradedTime, assessmentInfo, organisations"
      )
      .fetch(path[ExamEnrolment]("exam.examParticipation"), "started, ended, duration")
      .fetch(path[ExamEnrolment]("exam.examRecord"), "timeStamp")
      .fetch(path[ExamEnrolment]("exam.examRecord.examScore"), "examScore")
      .fetch(path[ExamEnrolment]("exam.executionType"), "type")
      .fetch(path[ExamEnrolment]("exam.grade"), "name")
      .fetch(path[ExamEnrolment]("exam.gradeScale"), "description, displayName")
      .fetch(path[ExamEnrolment]("exam.course"), "code, name")
      .fetch(path[ExamEnrolment]("exam.course.gradeScale"), "description, displayName")
      .fetch(path[ExamEnrolment]("exam.parent"), "id")
      .fetch(path[ExamEnrolment]("exam.parent.gradeScale"), "description, displayName")
      .fetch(path[ExamEnrolment]("exam.examLanguages"), "name", FetchConfig.ofQuery())
      .fetch(
        path[ExamEnrolment]("exam.examOwners"),
        "firstName, lastName, email",
        FetchConfig.ofQuery()
      )
      .fetch(
        path[ExamEnrolment]("exam.parent.examOwners"),
        "firstName, lastName, email",
        FetchConfig.ofQuery()
      )
      .where()
      .idIn(ids)
      .list

  private def merged(
      a: Iterator[(Instant, ExamEnrolment)],
      b: Iterator[(Instant, ExamEnrolment)]
  ): Iterator[ExamEnrolment] =
    val (as, bs) = (a.buffered, b.buffered)
    Iterator
      .continually {
        (as.headOption, bs.headOption) match
          case (Some((x, _)), Some((y, _))) => Some(if y.isBefore(x) then bs.next() else as.next())
          case (Some(_), None)              => Some(as.next())
          case (None, Some(_))              => Some(bs.next())
          case (None, None)                 => None
      }
      .takeWhile(_.isDefined)
      .flatten
      .map((_, enrolment) => enrolment)

  private def bookings(filter: ReportFilter): ExpressionList[ExamEnrolment] =
    val query = matching(filter).isNotNull(BookingStart)
    filter.start.foreach(query.ge(BookingStart, _))
    filter.end.foreach(query.lt(path[ExamEnrolment]("reservation.endAt"), _))
    query

  private def events(filter: ReportFilter): ExpressionList[ExamEnrolment] =
    val query = matching(filter).isNull(path[ExamEnrolment]("reservation")).isNotNull(EventStart)
    filter.start.foreach(query.ge(EventStart, _))
    filter.end.foreach(query.raw(s"$EventStart + exam.duration * interval '1 minute' < ?", _))
    query

  private def matching(filter: ReportFilter): ExpressionList[ExamEnrolment] =
    val query = DB
      .find(classOf[ExamEnrolment])
      .where()
      .isNotNull(path[ExamEnrolment]("exam"))
      .ne(path[ExamEnrolment]("exam.state"), ExamState.DELETED)
      .or()
      .isNull(path[ExamEnrolment]("exam.parent"))
      .ne(path[ExamEnrolment]("exam.parent.state"), ExamState.DELETED)
      .endOr()

    filter.studentId.foreach(query.eq(path[ExamEnrolment]("user.id"), _))
    filter.examId.foreach(id => attemptsAt(query, List(id)))
    filter.ownerId.foreach(id => attemptsAt(query, examsOwnedBy(id)))
    filter.courseId.foreach(query.eq(path[ExamEnrolment]("exam.course.id"), _))
    filter.examType.foreach(query.eq(path[ExamEnrolment]("exam.executionType.type"), _))
    filter.examMethod.foreach(query.eq(path[ExamEnrolment]("exam.implementation"), _))
    filter.eppn.foreach(query.icontains(path[ExamEnrolment]("user.eppn"), _))
    filter.studentNumber.foreach(query.icontains(path[ExamEnrolment]("user.userIdentifier"), _))
    filter.email.foreach(query.icontains(path[ExamEnrolment]("user.email"), _))
    filter.state.foreach {
      case ReportFilter.NoShow => query.eq(path[ExamEnrolment]("noShow"), true)
      case state =>
        query
          .eq(path[ExamEnrolment]("exam.state"), ExamState.valueOf(state))
          .eq(path[ExamEnrolment]("noShow"), false)
    }
    query

  private def examsOwnedBy(userId: Long): List[Long] =
    DB.find(classOf[Exam]).where().eq(path[Exam]("examOwners.id"), userId).findIds[Long]()
      .asScala.toList

  /** The exams themselves and the students' copies of them. Finding these first is much faster than
    * joining the parents and their owners to every booking.
    */
  private def attemptsAt(query: ExpressionList[ExamEnrolment], examIds: List[Long]): Unit =
    val ids = examIds.asJava
    query.in(
      path[ExamEnrolment]("exam.id"),
      DB.find(classOf[Exam])
        .select("id")
        .where()
        .or()
        .in(path[Exam]("id"), ids)
        .in(path[Exam]("parent.id"), ids)
        .endOr()
        .query()
    )

object GenericReportService:
  /** The values of a row by column id. Some are translation keys, see ReportExport. */
  type ReportRow = Map[String, String]

  // More would be slow to sort and search in the browser. The spreadsheet has all rows.
  private[admin] val MaxTableRows = 10000
  private val PageSize            = 1000

  private val BookingStart = path[ExamEnrolment]("reservation.startAt")
  private val EventStart =
    path[ExamEnrolment]("examinationEventConfiguration.examinationEvent.start")

  private val Minutes = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
  private val Seconds = DateTimeFormatter.ofPattern("HH:mm:ss")

  private val AttendedStates = Set(
    ExamState.STUDENT_STARTED,
    ExamState.ABORTED,
    ExamState.REVIEW,
    ExamState.REVIEW_STARTED,
    ExamState.GRADED,
    ExamState.GRADED_LOGGED,
    ExamState.REJECTED,
    ExamState.ARCHIVED
  )
  private val ExamTypes = Map(
    "PUBLIC"   -> "i18n_public_exam",
    "PRIVATE"  -> "i18n_private_exam",
    "MATURITY" -> "i18n_maturity",
    "PRINTOUT" -> "i18n_printout_exam"
  )
  private val Grades = Map(
    "POINT_GRADED" -> "i18n_point_graded",
    "NOT_GRADED"   -> "i18n_no_grading",
    "REJECTED"     -> "i18n_rejected",
    "APPROVED"     -> "i18n_approved"
  )
  // Only for the Latin scale: other scales may use the same letters
  private val LatinGrades = Map(
    "I" -> "Improbatur",
    "A" -> "Approbatur",
    "B" -> "Lubenter approbatur",
    "N" -> "Non sine laude approbatur",
    "C" -> "Cum laude approbatur",
    "M" -> "Magna cum laude approbatur",
    "E" -> "Eximia cum laude approbatur",
    "L" -> "Laudatur"
  )

  private def eventStart(enrolment: ExamEnrolment): Instant =
    enrolment.examinationEventConfiguration.examinationEvent.start

  private def toRow(enrolment: ExamEnrolment, defaultZone: ZoneId): ReportRow =
    val exam          = enrolment.exam
    val parent        = Option(exam.parent)
    val user          = Option(enrolment.user)
    val course        = Option(exam.course)
    val reservation   = Option(enrolment.reservation)
    val participation = Option(exam.examParticipation)
    val record        = Option(exam.examRecord)
    val scale         = gradeScale(exam)
    // A booking is on the clock of its room
    val zone  = reservation.flatMap(roomZone).getOrElse(defaultZone)
    val start = reservation.fold(eventStart(enrolment))(_.startAt)
    val end = reservation.fold(start.plusSeconds(60L * Option(exam.duration).fold(0)(_.intValue)))(
      _.endAt
    )
    val owners = Seq(Some(exam), parent).flatten.map(_.examOwners.asScala.toSeq).find(_.nonEmpty)

    def time(instant: Instant, zone: ZoneId = defaultZone): String =
      Option(instant).fold("")(i => Minutes.format(i.atZone(zone)))

    Map(
      "firstName"          -> user.map(_.firstName),
      "lastName"           -> user.map(_.lastName),
      "studentEmail"       -> user.map(_.email),
      "eppn"               -> user.map(_.eppn),
      "studentNumber"      -> user.map(_.userIdentifier),
      "courseCode"         -> course.map(_.code),
      "courseName"         -> course.map(_.name),
      "examName"           -> Some(exam.name),
      "teachers"           -> owners.map(_.map(nameWithEmail).mkString(", ")),
      "registrationTime"   -> Some(time(enrolment.enrolledOn)),
      "reservationStart"   -> Some(time(start, zone)),
      "reservationEnd"     -> Some(time(end, zone)),
      "participationStart" -> participation.map(p => time(p.started, zone)),
      "participationEnd"   -> participation.map(p => time(p.ended, zone)),
      "participationDuration" -> participation.flatMap(p => Option(p.duration)).map(d =>
        Seconds.format(d.atZone(ZoneOffset.UTC))
      ),
      "assessmentStatus"     -> Some(status(enrolment)),
      "gradeScale"           -> scale.map(scaleName),
      "grade"                -> Option(exam.grade).map(g => gradeName(g.name, scale)),
      "assessmentDate"       -> Some(time(exam.gradedTime)),
      "assessmentDateLocked" -> record.map(r => time(r.timeStamp)),
      "examId"               -> Some(exam.id.toString),
      "score"                -> record.flatMap(r => Option(r.examScore)).map(_.examScore),
      "language"             -> Some(exam.examLanguages.asScala.map(_.name).mkString(", ")),
      "organisation"         -> Some(exam.organisations),
      "additionalInfo"       -> Some(exam.assessmentInfo),
      "examType"   -> Option(exam.executionType).map(t => ExamTypes.getOrElse(t.`type`, "")),
      "examMethod" -> Option(exam.implementation).map(methodName)
    ).map((id, value) => id -> value.flatMap(Option(_)).getOrElse(""))

  private def roomZone(reservation: models.enrolment.Reservation): Option[ZoneId] =
    Option(reservation.externalReservation)
      .flatMap(r => Option(r.roomTz))
      .orElse(
        Option(reservation.machine).flatMap(m => Option(m.room)).flatMap(r =>
          Option(r.localTimezone)
        )
      )
      .map(TimeUtils.zoneIdOf)

  private def nameWithEmail(user: User): String =
    s"${user.firstName} ${user.lastName}" + Option(user.email).fold("")(email => s" ($email)")

  private def status(enrolment: ExamEnrolment): String =
    val state = enrolment.exam.state
    if enrolment.noShow && !AttendedStates.contains(state) then ReportFilter.NoShow
    else state.toString

  // Same order as grading uses
  private def gradeScale(exam: Exam): Option[GradeScale] =
    Option(exam.gradeScale)
      .orElse(Option(exam.parent).flatMap(p => Option(p.gradeScale)))
      .orElse(Option(exam.course).flatMap(c => Option(c.gradeScale)))

  private def scaleName(scale: GradeScale): String =
    scale.description match
      case "ZERO_TO_FIVE"      => "0-5"
      case "LATIN"             => "Improbatur-Laudatur"
      case "APPROVED_REJECTED" => "i18n_evaluation_select"
      case "OTHER"             => scale.displayName
      case _                   => ""

  private def gradeName(grade: String, scale: Option[GradeScale]): String =
    Grades.getOrElse(
      grade,
      if scale.exists(_.description == "LATIN") then LatinGrades.getOrElse(grade, grade) else grade
    )

  private def methodName(method: ExamImplementation): String =
    method match
      case ExamImplementation.AQUARIUM    => "i18n_examination_type_aquarium"
      case ExamImplementation.CLIENT_AUTH => "i18n_examination_type_seb"
      case ExamImplementation.WHATEVER    => "i18n_examination_type_home_exam"

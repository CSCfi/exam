// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.admin.services

import io.ebean.annotation.EnumValue
import models.exam.{ExamImplementation, ExamState}

import java.sql.Timestamp
import java.time.ZoneId

/** A piece of SQL with the values of its parameters */
case class Sql(text: String, params: List[Any] = Nil):
  def +(other: Sql): Sql    = Sql(text + other.text, params ++ other.params)
  def +(other: String): Sql = Sql(text + other, params)

object Sql:
  def param(value: Any): Sql = Sql("?", List(value))
  def join(parts: Seq[Sql], separator: String): Sql =
    parts.reduceOption((a, b) => a + separator + b).getOrElse(Sql(""))

/** The SQL of the report on the reports page. Every column is defined here once: the same
  * expression is what is shown, searched, sorted by and exported.
  */
class GenericReportQuery(query: ReportQuery, defaultZone: ZoneId):
  import GenericReportQuery.*

  /** @param text
    *   what the user sees
    * @param sortBy
    *   what to sort by when the text wouldn't do
    * @param searchBy
    *   how to find a text when looking at the text of every row would be slow
    */
  private case class Column(
      text: Sql,
      sortBy: Option[Sql],
      joins: Seq[String],
      searchBy: Option[String => Sql] = None
  )

  private def text(expression: String, joins: String*): Column =
    Column(Sql(s"coalesce($expression, '')"), None, joins)

  private def time(expression: String, zone: Sql, joins: String*): Column =
    Column(
      Sql(s"coalesce(to_char($expression at time zone ") + zone + ", 'YYYY-MM-DD HH24:MI'), '')",
      Some(Sql(expression)),
      joins
    )

  // In the user's language, if the browser sent the text
  private def label(key: String, default: String): Sql =
    Sql("cast(") + Sql.param(query.texts.getOrElse(key, default)) + " as text)"
  private def label(key: String): Sql = label(key, key)

  private def choice(expression: String, labels: Seq[(String, Sql)], otherwise: Sql): Sql =
    val cases = labels.map((value, label) => Sql(s" when $value then ") + label)
    Sql(s"case $expression") + Sql.join(cases, "") + " else " + otherwise + " end"

  private val organisation = Sql("cast(") + Sql.param(defaultZone.getId) + " as text)"
  // A booking is on the clock of its room
  private val room = Sql("coalesce(nullif(xr.room_tz, ''), nullif(room.local_timezone, ''), ") +
    organisation + ")"
  private val RoomJoins = Seq("xr", "m", "room")

  private def stateLabel(state: String): Sql =
    label(s"i18n_exam_status_${state.toLowerCase}", state)

  private val columns: Map[String, Column] =
    val grade = choice(
      "g.name",
      Grades.map((name, key) => quoted(name) -> label(key)),
      choice(
        "gs.description || g.name",
        LatinGrades.map((name, latin) => quoted(s"LATIN$name") -> Sql(quoted(latin))),
        Sql("coalesce(g.name, '')")
      )
    )
    val scale = choice(
      "gs.description",
      Seq(
        "'ZERO_TO_FIVE'"      -> Sql("'0-5'"),
        "'LATIN'"             -> Sql("'Improbatur-Laudatur'"),
        "'APPROVED_REJECTED'" -> label("i18n_evaluation_select"),
        "'OTHER'"             -> Sql("coalesce(gs.display_name, '')")
      ),
      Sql("''")
    )
    val status = choice(
      StatusCode,
      (ExamState.values.map(_.toString).toSeq :+ ReportFilter.NoShow)
        .map(state => quoted(state) -> stateLabel(state)),
      Sql("''")
    )
    val method = choice(
      "e.implementation",
      Methods.map((method, key) => dbValue(method) -> label(key)),
      Sql("''")
    )
    val examType =
      choice("et.type", ExamTypes.map((t, key) => quoted(t) -> label(key)), Sql("''"))

    Map(
      "firstName"          -> text("u.first_name", "u"),
      "lastName"           -> text("u.last_name", "u"),
      "studentEmail"       -> text("u.email", "u"),
      "eppn"               -> text("u.eppn", "u"),
      "studentNumber"      -> text("u.user_identifier", "u"),
      "courseCode"         -> text("c.code", "c"),
      "courseName"         -> text("c.name", "c"),
      "examName"           -> text("e.name"),
      "teachers"           -> text(Teachers).copy(searchBy = Some(taughtBy)),
      "registrationTime"   -> time("ee.enrolled_on", organisation),
      "reservationStart"   -> time(Start, room, RoomJoins*),
      "reservationEnd"     -> time(End, room, RoomJoins*),
      "participationStart" -> time("ep.started", room, "ep" +: RoomJoins*),
      "participationEnd"   -> time("ep.ended", room, "ep" +: RoomJoins*),
      "participationDuration" ->
        text("to_char(ep.duration at time zone 'UTC', 'HH24:MI:SS')", "ep"),
      "assessmentStatus"     -> Column(status, None, Nil),
      "gradeScale"           -> Column(scale, None, Seq("c", "gs")),
      "grade"                -> Column(grade, None, Seq("c", "gs", "g")),
      "assessmentDate"       -> time("e.graded_time", organisation),
      "assessmentDateLocked" -> time("er.time_stamp", organisation, "er"),
      "examId"               -> Column(Sql("cast(e.id as text)"), Some(Sql("e.id")), Nil),
      "score" -> Column(
        Sql("coalesce(es.exam_score, '')"),
        Some(Sql(ScoreNumber)),
        Seq("er", "es")
      ),
      "language"       -> text(Languages).copy(searchBy = Some(inLanguage)),
      "organisation"   -> text("e.organisations"),
      "additionalInfo" -> text("e.assessment_info"),
      "examType"       -> Column(examType, None, Seq("et")),
      "examMethod"     -> Column(method, None, Nil)
    )

  private val searches = query.columnSearch.toList.filter((_, term) => term.nonEmpty)

  def count: Sql = Sql("select count(*)") + matching(Nil)

  /** The enrolments that the rows are about, in the order of the report */
  def ids(limit: Option[(Long, Int)] = None): Sql =
    val sortColumn = query.sort.map(sort => columns(sort.column))
    // Empty values are first, as they would be as texts
    val order = query.sort.zip(sortColumn).map { (sort, column) =>
      val direction = if sort.descending then "desc nulls last" else "asc nulls first"
      column.sortBy.getOrElse(Sql("lower(") + column.text + ")") + s" $direction, "
    }.getOrElse(Sql(""))
    Sql("select ee.id") + matching(sortColumn.toList) + " order by " + order + s"$Start, ee.id" +
      limit.fold("")((offset, size) => s" limit $size offset $offset")

  /** The texts of all columns of the given enrolments, in the order of ColumnIds and in no order of
    * rows. The enrolment's id is the first value and the code of its state the second.
    */
  def rows(ids: Seq[Long]): Sql =
    val shown = ColumnIds.map(columns)
    val texts = shown.zipWithIndex.map((column, i) => column.text + s" as c$i")
    Sql(s"select ee.id as id, $StatusCode as status, ") + Sql.join(texts, ", ") + from(
      Sql("exam_enrolment ee"),
      shown
    ) +
      s" where ee.id in (${ids.mkString(", ")})"

  /** Some of the different texts that a column has */
  def suggestions(columnId: String, limit: Int): Sql =
    val column = columns(columnId)
    Sql("select value from (select ") + column.text + " as value" + matching(List(column)) +
      " and " + column.text + s" <> '' limit $RowsToSuggestFrom) found" +
      s" group by value order by lower(value), value limit $limit"

  private def from(enrolments: Sql, used: Seq[Column]): Sql =
    val joins = used.flatMap(_.joins).toSet
    Sql(" from ") + enrolments + s" $BaseJoins " +
      Joins.collect { case (name, join) if joins(name) => join }.mkString(" ")

  private def matching(used: Seq[Column]): Sql =
    val searched = searches.map((id, term) => columns(id) -> term)
    val conditions = filters ++ searched.map((column, term) =>
      column.searchBy.fold(contains(column.text, term))(_(term))
    )
    val filterJoins =
      Option.when(Seq(query.filter.eppn, query.filter.studentNumber, query.filter.email)
        .exists(_.isDefined))("u") ++ query.filter.examType.map(_ => "et")
    from(enrolments, used ++ searched.map(_._1) :+ Column(Sql(""), None, filterJoins.toSeq)) +
      s" where $Included" + Sql.join(conditions.map(Sql(" and ") + _), "")

  private def taughtBy(term: String): Sql =
    val owned = Sql(
      "select eo.exam_id from exam_owner eo join app_user o on o.id = eo.user_id where "
    ) + contains(Sql(Teacher), term)
    Sql("(e.id in (") + owned + ") or (e.parent_id in (" + owned + s") and not $HasOwners))"

  private def inLanguage(term: String): Sql =
    Sql(
      "e.id in (select el.exam_id from exam_language el" +
        " join language l on l.code = el.language_code where "
    ) + contains(Sql("l.name"), term) + ")"

  private def contains(text: Sql, term: String): Sql =
    Sql("strpos(lower(") + text + "), lower(" + Sql.param(term) + ")) > 0"

  private def filters: List[Sql] =
    val filter = query.filter
    List(
      filter.studentId.map(Sql("ee.user_id = ") + Sql.param(_)),
      filter.courseId.map(Sql("e.course_id = ") + Sql.param(_)),
      filter.examId.map(id =>
        Sql("(e.id = ") + Sql.param(id) + " or e.parent_id = " + Sql.param(id) + ")"
      ),
      filter.ownerId.map(id =>
        Sql("e.id in (select exam_id from exam_owner where user_id = ") + Sql.param(id) +
          " union select x.id from exam x join exam_owner o on o.exam_id = x.parent_id" +
          " where o.user_id = " + Sql.param(id) + ")"
      ),
      filter.examType.map(Sql("et.type = ") + Sql.param(_)),
      filter.examMethod.map(method => Sql(s"e.implementation = ${dbValue(method)}")),
      filter.eppn.map(contains(Sql("u.eppn"), _)),
      filter.studentNumber.map(contains(Sql("u.user_identifier"), _)),
      filter.email.map(contains(Sql("u.email"), _)),
      filter.state.map {
        case ReportFilter.NoShow => Sql("ee.no_show")
        case state => Sql(s"e.state = ${dbValue(ExamState.valueOf(state))} and not ee.no_show")
      }
    ).flatten

  /** Bookings and examination events are found by their own indexed times first. PostgreSQL
    * wouldn't use the indexes for a condition on either of the two.
    */
  private def enrolments: Sql =
    val (first, last) = (query.filter.start, query.filter.end)
    def limits(start: String, end: String): Sql =
      val conditions = first.map(s"$start >= " -> _) ++
        // The first of these is only to help with finding the rows: the start is indexed
        last.toSeq.flatMap(t => Seq(s"$start < " -> t, s"$end < " -> t))
      Sql.join(
        conditions.map((c, time) => Sql(s" and $c") + Sql.param(Timestamp.from(time))).toSeq,
        ""
      )
    if first.isEmpty && last.isEmpty then Sql("exam_enrolment ee")
    else
      Sql(
        "(select ee.id from exam_enrolment ee" +
          " join reservation r on r.id = ee.reservation_id where true"
      ) + limits("r.start_at", "r.end_at") +
        " union all select ee.id from exam_enrolment ee" +
        " join examination_event_configuration ec on ec.id = ee.examination_event_configuration_id" +
        " join examination_event ev on ev.id = ec.examination_event_id" +
        " join exam e on e.id = ee.exam_id where ee.reservation_id is null" +
        limits("ev.start", EventEnd) + ") period join exam_enrolment ee on ee.id = period.id"

object GenericReportQuery:
  val ColumnIds: Seq[String] = Seq(
    "firstName",
    "lastName",
    "studentEmail",
    "eppn",
    "studentNumber",
    "courseCode",
    "courseName",
    "examName",
    "teachers",
    "registrationTime",
    "reservationStart",
    "reservationEnd",
    "participationStart",
    "participationEnd",
    "participationDuration",
    "assessmentStatus",
    "gradeScale",
    "grade",
    "assessmentDate",
    "assessmentDateLocked",
    "examId",
    "score",
    "language",
    "organisation",
    "additionalInfo",
    "examType",
    "examMethod"
  )

  // Looking for suggestions in all rows would take long in a large report
  private val RowsToSuggestFrom = 10000

  private val EventEnd = "ev.start + coalesce(e.duration, 0) * interval '1 minute'"
  private val Start    = "coalesce(r.start_at, ev.start)"
  private val End      = s"coalesce(r.end_at, $EventEnd)"

  private val BaseJoins =
    "join exam e on e.id = ee.exam_id" +
      " left join exam p on p.id = e.parent_id" +
      " left join reservation r on r.id = ee.reservation_id" +
      " left join examination_event_configuration ec" +
      " on ec.id = ee.examination_event_configuration_id and ee.reservation_id is null" +
      " left join examination_event ev on ev.id = ec.examination_event_id"

  // Made only when needed, in this order. Each finds one row at most.
  private val Joins = Seq(
    "u"  -> "left join app_user u on u.id = ee.user_id",
    "c"  -> "left join course c on c.id = e.course_id",
    "et" -> "left join exam_execution_type et on et.id = e.execution_type_id",
    "ep" -> "left join exam_participation ep on ep.exam_id = e.id",
    "er" -> "left join exam_record er on er.exam_id = e.id",
    "es" -> "left join exam_score es on es.id = er.exam_score_id",
    "g"  -> "left join grade g on g.id = e.grade_id",
    // Same order as grading uses
    "gs" -> ("left join grade_scale gs" +
      " on gs.id = coalesce(e.grade_scale_id, p.grade_scale_id, c.grade_scale_id)"),
    "xr"   -> "left join external_reservation xr on xr.id = r.external_reservation_id",
    "m"    -> "left join exam_machine m on m.id = r.machine_id",
    "room" -> "left join exam_room room on room.id = m.room_id"
  )

  private val Included =
    val deleted = dbValue(ExamState.DELETED)
    s"e.state <> $deleted and (e.parent_id is null or p.state <> $deleted) and $Start is not null"

  private val Teacher   = "concat(o.first_name, ' ', o.last_name, ' (' || o.email || ')')"
  private val HasOwners = "exists (select 1 from exam_owner x where x.exam_id = e.id)"
  // The student's copy may have no owners of its own
  private val Teachers =
    s"(select string_agg($Teacher, ', ' order by o.last_name, o.first_name, o.id)" +
      " from exam_owner eo join app_user o on o.id = eo.user_id" +
      s" where eo.exam_id = case when $HasOwners then e.id else e.parent_id end)"

  private val Languages =
    "(select string_agg(l.name, ', ' order by l.name) from exam_language el" +
      " join language l on l.code = el.language_code where el.exam_id = e.id)"

  // Scores are texts in the database
  private val ScoreNumber =
    "case when es.exam_score ~ '^[0-9]+([.][0-9]+){0,1}$' then cast(es.exam_score as numeric) end"

  private val AttendedStates = Seq(
    ExamState.STUDENT_STARTED,
    ExamState.ABORTED,
    ExamState.REVIEW,
    ExamState.REVIEW_STARTED,
    ExamState.GRADED,
    ExamState.GRADED_LOGGED,
    ExamState.REJECTED,
    ExamState.ARCHIVED
  )
  private val StatusCode =
    val codes = ExamState.values.map(s => s"when ${dbValue(s)} then ${quoted(s.toString)}")
    s"case when ee.no_show and e.state not in (${AttendedStates.map(dbValue).mkString(", ")})" +
      s" then ${quoted(ReportFilter.NoShow)} else case e.state ${codes.mkString(" ")} end end"

  private val ExamTypes = Seq(
    "PUBLIC"   -> "i18n_public_exam",
    "PRIVATE"  -> "i18n_private_exam",
    "MATURITY" -> "i18n_maturity",
    "PRINTOUT" -> "i18n_printout_exam"
  )
  private val Methods = Seq(
    ExamImplementation.AQUARIUM    -> "i18n_examination_type_aquarium",
    ExamImplementation.CLIENT_AUTH -> "i18n_examination_type_seb",
    ExamImplementation.WHATEVER    -> "i18n_examination_type_home_exam"
  )
  private val Grades = Seq(
    "POINT_GRADED" -> "i18n_point_graded",
    "NOT_GRADED"   -> "i18n_no_grading",
    "REJECTED"     -> "i18n_rejected",
    "APPROVED"     -> "i18n_approved"
  )
  // Only for the Latin scale: other scales may use the same letters
  private val LatinGrades = Seq(
    "I" -> "Improbatur",
    "A" -> "Approbatur",
    "B" -> "Lubenter approbatur",
    "N" -> "Non sine laude approbatur",
    "C" -> "Cum laude approbatur",
    "M" -> "Magna cum laude approbatur",
    "E" -> "Eximia cum laude approbatur",
    "L" -> "Laudatur"
  )

  // Only for constants
  private def quoted(constant: String): String = s"'$constant'"

  /** What the database has for an enum constant */
  private def dbValue(constant: Enum[?]): String =
    constant.getDeclaringClass.getField(constant.name).getAnnotation(classOf[EnumValue]).value

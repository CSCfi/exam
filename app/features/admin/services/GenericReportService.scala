// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.admin.services

import io.ebean.{DB, SqlQuery}
import models.exam.*
import play.api.libs.json.*
import services.config.ConfigReader
import services.datetime.TimeUtils
import services.excel.ExcelBuilder

import java.io.OutputStream
import java.time.Instant
import javax.inject.Inject
import scala.jdk.CollectionConverters.*
import scala.reflect.ClassTag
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

case class ReportSort(column: String, descending: Boolean)

/** Which rows the report has, and in which order. Without a sort they are in time order.
  *
  * @param columnSearch
  *   text to find by column, as the user sees it
  * @param texts
  *   the user's language for the texts that depend on it, by translation key
  */
case class ReportQuery(
    filter: ReportFilter,
    columnSearch: Map[String, String],
    texts: Map[String, String],
    sort: Option[ReportSort]
)

object ReportQuery:
  val columnReads: Reads[String] = Reads.StringReads.filter(JsonValidationError("unknown column"))(
    GenericReportQuery.ColumnIds.contains
  )
  private given Reads[ReportSort] = Reads { json =>
    for
      column     <- (json \ "column").validate[String](using columnReads)
      descending <- (json \ "descending").validateOpt[Boolean]
    yield ReportSort(column, descending.contains(true))
  }

  given Reads[ReportQuery] = Reads { json =>
    for
      filter       <- (json \ "filter").validate[ReportFilter]
      columnSearch <- (json \ "columnSearch").validateOpt[Map[String, String]]
      _     <- Reads.seq(using columnReads).reads(Json.toJson(columnSearch.toList.flatMap(_.keys)))
      texts <- (json \ "texts").validateOpt[Map[String, String]]
      sort  <- (json \ "sort").validateOpt[ReportSort]
    yield ReportQuery(filter, columnSearch.getOrElse(Map.empty), texts.getOrElse(Map.empty), sort)
  }

/** @param counted
  *   whether to tell the total, which takes time in a large report
  */
case class ReportPage(page: Int, pageSize: Int, counted: Boolean)

object ReportPage:
  given Reads[ReportPage] = Json.reads[ReportPage].filter(JsonValidationError("invalid page"))(p =>
    p.page >= 0 && p.pageSize > 0 && p.pageSize <= 1000
  )

case class ReportColumn(id: String, label: String)

object ReportColumn:
  given Reads[ReportColumn] = Json.reads[ReportColumn]

/** Students' bookings and examination events with the exams they are for, one row each. The table
  * on the reports page and its spreadsheet are made of the same rows.
  */
class GenericReportService @Inject() (
    private val excelBuilder: ExcelBuilder,
    private val configReader: ConfigReader
):
  import GenericReportService.*

  /** The rows of a page, and how many there are on all pages if that was asked for */
  def page(query: ReportQuery, page: ReportPage): (List[ReportRow], Option[Long]) =
    val sql    = queryOf(query)
    val total  = Option.when(page.counted)(first[java.lang.Long](sql.count).fold(0L)(_.longValue))
    val offset = page.page.toLong * page.pageSize
    (rows(sql, idsOf(sql.ids(Some((offset, page.pageSize))))), total)

  /** Texts that the given column has in the report, for completing what the user types */
  def suggestions(query: ReportQuery, column: String): List[String] =
    all[String](queryOf(query).suggestions(column, MaxSuggestions))

  /** Streams the whole report to the given output stream. Caller must close the stream. */
  def streamAsExcel(query: ReportQuery, columns: List[ReportColumn])(os: OutputStream): Unit =
    val sql = queryOf(query)
    excelBuilder.streamGenericReport(
      columns.map(_.label),
      idsOf(sql.ids()).grouped(RowsAtATime).flatMap(rows(sql, _))
        .map(row => columns.map(column => row.getOrElse(column.id, "")))
    )(os)

  private def queryOf(query: ReportQuery): GenericReportQuery =
    new GenericReportQuery(query, configReader.getDefaultTimeZone)

  private def idsOf(sql: Sql): List[Long] = all[java.lang.Long](sql).map(_.longValue)

  // Found separately from the ids, as the texts of all columns take long to make for rows that are
  // sorted out of the page
  private def rows(sql: GenericReportQuery, ids: List[Long]): List[ReportRow] =
    if ids.isEmpty then Nil
    else
      val byId = prepared(sql.rows(ids)).findList().asScala.map { row =>
        val texts =
          GenericReportQuery.ColumnIds.zipWithIndex.map((id, i) => id -> row.getString(s"c$i"))
        row.getLong("id").longValue -> (texts.toMap + ("statusCode" -> row.getString("status")))
      }.toMap
      ids.flatMap(byId.get)

  private def prepared(sql: Sql): SqlQuery =
    sql.params.foldLeft(DB.sqlQuery(sql.text))(_.setParameter(_))

  private def all[T](sql: Sql)(using tag: ClassTag[T]): List[T] =
    prepared(sql).mapToScalar(tag.runtimeClass.asInstanceOf[Class[T]]).findList().asScala.toList
  private def first[T: ClassTag](sql: Sql): Option[T] = all[T](sql).headOption

object GenericReportService:
  /** The texts of a row by column id, and the code of its state */
  type ReportRow = Map[String, String]

  private val RowsAtATime    = 1000
  private val MaxSuggestions = 10

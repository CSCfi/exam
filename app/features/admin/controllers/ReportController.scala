// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.admin.controllers

import database.EbeanJsonExtensions
import features.admin.services.*
import models.user.Role
import play.api.libs.json.*
import play.api.mvc.*
import security.Auth.{AuthenticatedAction, authorized}
import security.BlockingIOExecutionContext
import services.file.StreamedFile

import java.io.OutputStream
import javax.inject.Inject
import scala.concurrent.Future

class ReportController @Inject() (
    val controllerComponents: ControllerComponents,
    val authenticated: AuthenticatedAction,
    private val reportService: ReportService,
    private val genericReportService: GenericReportService,
    implicit val ec: BlockingIOExecutionContext
) extends BaseController
    with EbeanJsonExtensions:

  private val XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

  private def excel(filename: String)(write: OutputStream => Unit): Result =
    Ok.chunked(StreamedFile.source(filename)(write))
      .as(XLSX_MIME)
      .withHeaders("Content-Disposition" -> s"attachment; filename=\"$filename\"")

  def getStudents: Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))) { _ =>
      Ok(reportService.getStudents.asJsonText).as(JSON)
    }

  def getExamNames: Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))) { _ =>
      Ok(reportService.examNames.asJsonText).as(JSON)
    }

  def getExam(id: Long, reportType: String): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      reportService.findExam(id) match
        case None => Future.successful(NotFound)
        case Some(exam) =>
          reportType match
            case "xlsx" =>
              Future.successful(excel("exams.xlsx")(reportService.streamExamAsExcel(exam)))
            case "json" =>
              Future.successful(
                Ok(exam.asJson)
                  .as("application/json")
                  .withHeaders("Content-Disposition" -> "attachment; filename=\"exams.json\"")
              )
            case _ => Future.successful(BadRequest(s"invalid type: $reportType"))
    }

  def getTeacherExamsByDate(uid: Long, from: String, to: String): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      Future.successful(excel("teachers_exams.xlsx")(reportService.streamTeacherExamsByDateAsExcel(
        uid,
        from,
        to
      )))
    }

  def getExamEnrolments(id: Long): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      reportService.streamExamEnrolmentsAsExcel(id) match
        case None => Future.successful(NotFound("i18n_error_exam_not_found"))
        case Some(write) =>
          Future.successful(excel("enrolments.xlsx")(write))
    }

  def getReviewsByDate(from: String, to: String): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      Future.successful(excel("reviews.xlsx")(reportService.streamReviewsByDateAsExcel(from, to)))
    }

  def getReservationsForRoomByDate(roomId: Long, from: String, to: String): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      Future.successful(excel("reservations.xlsx")(
        reportService.streamReservationsForRoomByDateAsExcel(roomId, from, to)
      ))
    }

  def reportAllExams(from: String, to: String): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      Future.successful(excel("all_exams.xlsx")(reportService.streamAllExamsAsExcel(from, to)))
    }

  def reportStudentActivity(studentId: Long, from: String, to: String): Action[AnyContent] =
    authenticated.andThen(authorized(Seq(Role.Name.ADMIN))).async { _ =>
      reportService.streamStudentActivityAsExcel(studentId, from, to) match
        case None => Future.successful(NotFound("i18n_error_not_found"))
        case Some(writer) =>
          Future.successful(excel("student_activity.xlsx")(writer))
    }

  /** A page of the report on the reports page, and the number of all rows if asked for */
  def genericReport: Action[JsValue] =
    forReport(Reads.of[ReportPage]) { (query, page) =>
      Future {
        val (rows, total) = genericReportService.page(query, page)
        Ok(Json.obj("rows" -> rows) ++ total.fold(Json.obj())(n => Json.obj("total" -> n)))
      }
    }

  /** Texts to suggest for searching a column of the report */
  def genericReportSuggestions: Action[JsValue] =
    forReport((__ \ "column").read(using ReportQuery.columnReads)) { (query, column) =>
      Future(Ok(Json.toJson(genericReportService.suggestions(query, column))))
    }

  /** The whole report as a spreadsheet */
  def genericReportAsExcel: Action[JsValue] =
    forReport((__ \ "columns").read[List[ReportColumn]]) { (query, columns) =>
      Future.successful(excel("report.xlsx")(genericReportService.streamAsExcel(query, columns)))
    }

  /** For an administrator who sends a report query and what to do with it */
  private def forReport[T](reads: Reads[T])(
      block: (ReportQuery, T) => Future[Result]
  ): Action[JsValue] =
    authenticated(parse.json).andThen(authorized(Seq(Role.Name.ADMIN))).async { request =>
      val body = request.body
      body.validate[ReportQuery].flatMap(query => body.validate(using reads).map((query, _))) match
        case JsError(_)               => Future.successful(BadRequest)
        case JsSuccess((query, t), _) => block(query, t)
    }

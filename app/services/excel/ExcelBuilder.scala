// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package services.excel

import com.google.inject.ImplementedBy
import models.assessment.ExamRecord
import models.enrolment.{ExamEnrolment, ExamParticipation}
import models.exam.Exam
import models.user.User
import org.dhatim.fastexcel.Worksheet
import play.i18n.MessagesApi

import java.io.OutputStream

@ImplementedBy(classOf[ExcelBuilderImpl])
trait ExcelBuilder:

  /** Streams the student score report. Caller must close the stream. */
  def streamStudentReport(exam: Exam, student: User, messages: MessagesApi)(os: OutputStream): Unit

  /** Streams the "Exam records" sheet. Caller must close the stream. */
  def streamExamRecords(examRecords: List[ExamRecord])(os: OutputStream): Unit

  /** Streams the "Question scores" sheet. Caller must close the stream. */
  def streamScores(parentExam: Exam, childExams: List[Exam])(os: OutputStream): Unit

  // --- Statistics / admin reports ---

  /** Streams a single exam's metadata sheet. Caller must close the stream. */
  def streamExam(exam: Exam)(os: OutputStream): Unit

  /** Streams the teacher's exams report. Caller must close the stream. */
  def streamTeacherExams(exams: List[Exam])(os: OutputStream): Unit

  /** Streams the enrolments sheet for a parent exam. Caller must close the stream. */
  def streamEnrolments(proto: Exam)(os: OutputStream): Unit

  /** Streams the graded-exams reviews report. Caller must close the stream. */
  def streamReviews(exams: List[Exam])(os: OutputStream): Unit

  /** Streams the room reservations report. Caller must close the stream. */
  def streamReservations(enrolments: List[ExamEnrolment])(os: OutputStream): Unit

  /** Streams the all-exams participations report. Caller must close the stream. */
  def streamAllExams(participations: List[ExamParticipation])(os: OutputStream): Unit

  /** Streams the student activity report (two sheets). Caller must close the stream. */
  def streamStudentActivity(student: User, participations: List[ExamParticipation])(
      os: OutputStream
  ): Unit

  /** Streams a generic report with headers and rows, which are read and sent a few at a time. A
    * sheet holds about a million rows, the rest go to further sheets. Caller must close the stream.
    */
  def streamGenericReport(
      headers: List[String],
      rows: Iterator[List[String]],
      rowsPerSheet: Int = ExcelBuilder.MaxRowsPerSheet
  )(os: OutputStream): Unit

object ExcelBuilder:
  /** Excel's limit, less the header */
  val MaxRowsPerSheet: Int = Worksheet.MAX_ROWS - 1

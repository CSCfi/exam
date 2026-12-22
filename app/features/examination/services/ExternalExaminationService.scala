// SPDX-FileCopyrightText: 2024 The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.examination.services

import database.{EbeanJsonExtensions, EbeanQueryExtensions}
import features.examination.EnrolmentValidator
import features.examination.services.ExternalExaminationError.*
import io.ebean.DB
import models.enrolment.ExamEnrolment
import models.exam.Exam
import models.exam.ExamState
import models.iop.ExternalExam
import models.questions.QuestionType
import models.questions.{ClozeTestAnswer, EssayAnswer}
import models.sections.ExamSectionQuestion
import models.user.User
import play.api.{Environment, Logging}
import security.BlockingIOExecutionContext
import services.config.ByodConfigHandler
import services.datetime.{AppClock, DateTimeHandler}
import validation.answer.{ClozeTestAnswerDTO, EssayAnswerDTO}

import javax.inject.Inject
import scala.concurrent.Future
import scala.jdk.CollectionConverters.*
import scala.util.Try

class ExternalExaminationService @Inject() (
    private val dateTimeHandler: DateTimeHandler,
    private val byodConfigHandler: ByodConfigHandler,
    override protected val environment: Environment,
    private val clock: AppClock,
    implicit private val ec: BlockingIOExecutionContext
) extends EnrolmentValidator
    with EbeanQueryExtensions
    with EbeanJsonExtensions
    with Logging:

  def startExam(
      hash: String,
      user: User,
      requestData: RequestData
  ): Future[Either[ExternalExaminationError, Exam]] =
    getExternalExam(hash, user)
      .fold(Future.successful(Left(ExternalExamNotFound): Either[ExternalExaminationError, Exam])) {
        externalExam =>
          getEnrolment(user, externalExam)
            .fold(Future.successful(Left(EnrolmentNotFound): Either[
              ExternalExaminationError,
              Exam
            ])) { enrolment =>
              Try(externalExam.deserialize)
                .fold(
                  _ => Future.successful(Left(DeserializationFailed)),
                  newExam =>
                    validateBasicEnrolment(enrolment, requestData).map {
                      case Some(error) => Left(ValidationError(error.header.status.toString))
                      case None =>
                        if newExam.state == ExamState.PUBLISHED then
                          startExternalExam(externalExam, newExam, enrolment)
                        else
                          processExamForResponse(newExam)
                          Right(newExam)
                    }
                )
            }
      }

  def turnExam(hash: String, user: User): Either[ExternalExaminationError, Unit] =
    terminateExam(hash, ExamState.REVIEW, user).map(_ => ())

  def abortExam(hash: String, user: User): Either[ExternalExaminationError, Unit] =
    terminateExam(hash, ExamState.ABORTED, user).map(_ => ())

  def answerMultiChoice(
      hash: String,
      questionId: Long,
      user: User,
      optionIds: Seq[Long],
      requestData: RequestData
  ): Future[Either[ExternalExaminationError, Unit]] =
    validateEnrolment(hash, user, requestData).flatMap {
      case Left(error) => Future.successful(Left(error))
      case Right(_) =>
        getExternalExam(hash, user)
          .fold(Future.successful(Left(ExternalExamNotFound): Either[
            ExternalExaminationError,
            Unit
          ])) { ee =>
            findSectionQuestion(ee, questionId) match
              case Left(error) => Future.successful(Left(error))
              case Right((content, esq)) =>
                processOptions(optionIds.toList, esq, ee, content)
          }
    }

  def answerEssay(
      hash: String,
      questionId: Long,
      user: User,
      answerDTO: EssayAnswerDTO,
      requestData: RequestData
  ): Future[Either[ExternalExaminationError, EssayAnswer]] =
    validateEnrolment(hash, user, requestData).flatMap {
      case Left(error) => Future.successful(Left(error))
      case Right(_) =>
        getExternalExam(hash, user)
          .fold(Future.successful(Left(ExternalExamNotFound): Either[
            ExternalExaminationError,
            EssayAnswer
          ])) { ee =>
            Try(ee.deserialize)
              .fold(
                _ => Future.successful(Left(DeserializationFailed)),
                content =>
                  findQuestion(questionId, content)
                    .fold(Future.successful(Left(QuestionNotFound): Either[
                      ExternalExaminationError,
                      EssayAnswer
                    ])) {
                      question =>
                        val answer = Option(question.essayAnswer).getOrElse(new EssayAnswer())
                        // Handle optimistic locking
                        val hasVersionConflict = answerDTO.objectVersion match
                          case Some(ov) if answer.objectVersion > ov => true
                          case Some(ov) =>
                            answer.objectVersion = ov + 1
                            false
                          case None => false
                        if hasVersionConflict then Future.successful(Left(VersionConflict))
                        else
                          answer.answer = answerDTO.answer
                          question.essayAnswer = answer
                          Try(ee.serialize(content))
                            .fold(
                              _ => Future.successful(Left(SerializationFailed)),
                              _ => Future.successful(Right(answer))
                            )
                    }
              )
          }
    }

  def answerClozeTest(
      hash: String,
      questionId: Long,
      user: User,
      answerDTO: ClozeTestAnswerDTO,
      requestData: RequestData
  ): Future[Either[ExternalExaminationError, ClozeTestAnswer]] =
    validateEnrolment(hash, user, requestData).flatMap {
      case Left(error) => Future.successful(Left(error))
      case Right(_) =>
        val objectVersion = answerDTO.objectVersion.getOrElse(0L)
        getExternalExam(hash, user)
          .fold(Future.successful(Left(ExternalExamNotFound): Either[
            ExternalExaminationError,
            ClozeTestAnswer
          ])) {
            ee =>
              findSectionQuestion(ee, questionId) match
                case Left(error) => Future.successful(Left(error))
                case Right((content, esq)) =>
                  val answer = Option(esq.clozeTestAnswer).getOrElse {
                    val newAnswer = new ClozeTestAnswer()
                    esq.clozeTestAnswer = newAnswer
                    newAnswer
                  }
                  // Handle optimistic locking
                  if answer.objectVersion > objectVersion then
                    Future.successful(Left(VersionConflict))
                  else
                    answer.objectVersion = objectVersion + 1
                    answer.answer = answerDTO.answer
                    Try(ee.serialize(content))
                      .fold(
                        _ => Future.successful(Left(SerializationFailed)),
                        _ => Future.successful(Right(answer))
                      )
          }
    }

  // Private helper methods

  private def startExternalExam(
      externalExam: ExternalExam,
      newExam: Exam,
      enrolment: ExamEnrolment
  ): Either[ExternalExaminationError, Exam] =
    newExam.state = ExamState.STUDENT_STARTED
    Try(externalExam.serialize(newExam))
      .fold(
        _ => Left(SerializationFailed),
        _ =>
          val now = dateTimeHandler.adjustDST(
            clock.now(),
            enrolment.reservation.machine.room
          )
          externalExam.started = now
          externalExam.update()
          processExamForResponse(newExam)
          Right(newExam)
      )

  private def processExamForResponse(exam: Exam): Unit =
    exam.cloned = false
    exam.external = true
    exam.setDerivedMaxScores()
    processClozeTestQuestions(exam)

  private def processClozeTestQuestions(exam: Exam): Unit =
    val clozeTestQuestions = exam.examSections.asScala
      .flatMap(_.sectionQuestions.asScala)
      .filter(_.question.`type` == QuestionType.ClozeTestQuestion)
      .toList

    val questionsToHide = clozeTestQuestions.map { esq =>
      val answer = Option(esq.clozeTestAnswer).getOrElse(new ClozeTestAnswer())
      answer.setQuestion(esq)
      esq.clozeTestAnswer = answer
      esq.question
    }.toSet
    questionsToHide.foreach(_.question = null)

  private def findSectionQuestion(
      ee: ExternalExam,
      qid: Long
  ): Either[ExternalExaminationError, (Exam, ExamSectionQuestion)] =
    Try(ee.deserialize)
      .fold(
        _ => Left(DeserializationFailed),
        content =>
          findQuestion(qid, content)
            .fold(Left(QuestionNotFound): Either[
              ExternalExaminationError,
              (Exam, ExamSectionQuestion)
            ]) { esq =>
              Right((content, esq))
            }
      )

  private def findQuestion(qid: Long, content: Exam): Option[ExamSectionQuestion] =
    content.examSections.asScala
      .flatMap(_.sectionQuestions.asScala)
      .find(_.id == qid)

  private def processOptions(
      oids: List[Long],
      esq: ExamSectionQuestion,
      ee: ExternalExam,
      content: Exam
  ): Future[Either[ExternalExaminationError, Unit]] =
    esq.options.asScala.foreach(o => o.answered = oids.contains(o.id))
    Try(ee.serialize(content))
      .fold(
        _ => Future.successful(Left(SerializationFailed)),
        _ => Future.successful(Right(()))
      )

  private def getExternalExam(hash: String, user: User): Option[ExternalExam] =
    DB.find(classOf[ExternalExam])
      .where()
      .eq("hash", hash)
      .eq("creator", user)
      .forUpdate()
      .find

  /** Two logins at the same time could import the same visit twice, leaving a second enrolment on
    * the reservation. Fetching the whole reservation joins its enrolment, which then gives one row
    * per enrolment, so only the columns used here are fetched.
    */
  private def getEnrolment(user: User, prototype: ExternalExam): Option[ExamEnrolment] =
    val now = dateTimeHandler.adjustDST(clock.now())
    DB.find(classOf[ExamEnrolment])
      .fetch("reservation", "startAt, endAt, externalRef, externalUserRef")
      .fetch("reservation.machine")
      .fetch("reservation.machine.room")
      .where()
      .eq("user.id", user.id)
      .eq("externalExam.id", prototype.id)
      .le("reservation.startAt", now.toDate)
      .gt("reservation.endAt", now.toDate)
      .eq("reservation.externalUserRef", user.eppn)
      .find

  private def validateEnrolment(
      hash: String,
      user: User,
      requestData: RequestData
  ): Future[Either[ExternalExaminationError, Unit]] =
    DB.find(classOf[ExamEnrolment])
      .where()
      .eq("externalExam.hash", hash)
      .eq("externalExam.creator", user)
      .jsonEqualTo("externalExam.content", "state", ExamState.STUDENT_STARTED.toString)
      .find match
      case None => Future.successful(Left(EnrolmentNotFound))
      case Some(e) =>
        validateBasicEnrolment(e, requestData).map {
          case Some(error) => Left(ValidationError(error.header.status.toString))
          case None        => Right(())
        }

  private def terminateExam(
      hash: String,
      newState: Exam.State,
      user: User
  ): Either[ExternalExaminationError, Unit] =
    DB.find(classOf[ExternalExam])
      .where()
      .eq("hash", hash)
      .eq("creator", user)
      .find match
      case None => Left(ExternalExamNotFound)
      case Some(ee) =>
        getEnrolment(user, ee) match
          case None => Left(EnrolmentNotFound)
          case Some(enrolment) =>
            val now =
              dateTimeHandler.adjustDST(clock.now(), enrolment.reservation.machine.room)
            ee.finished = now
            Try(ee.deserialize)
              .fold(
                _ => Left(DeserializationFailed),
                content =>
                  if content.state == ExamState.STUDENT_STARTED then content.state = newState
                  Try(ee.serialize(content))
                    .fold(
                      _ => Left(SerializationFailed),
                      _ => Right(())
                    )
              )

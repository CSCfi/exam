// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package services.exam

import cats.syntax.all.*
import com.google.inject.ImplementedBy
import database.EbeanPaths.path
import features.exam.copy.ExamCopyContext
import features.iop.collaboration.services.CollaborativeExamLoaderService
import features.iop.transfer.services.ExternalAttachmentLoaderService
import io.ebean.DB
import io.ebean.text.json.EJson
import models.assessment.ExamInspection
import models.enrolment.{ExamEnrolment, ExamParticipation, Reservation}
import models.exam.Exam
import models.exam.ExamState
import models.exam.GradeType
import models.iop.ExternalExam
import models.questions.{Question, QuestionType}
import models.sections.ExamSection
import models.user.User
import org.slf4j.LoggerFactory
import play.api.http.Status.*
import play.api.libs.json.Json
import play.api.libs.ws.WSClient
import play.libs.Json as JavaJson
import security.BlockingIOExecutionContext
import services.config.ConfigReader
import services.enrolment.NoShowHandler
import services.json.EbeanMapper
import services.json.JsonDeserializer
import services.mail.EmailComposer

import java.time.{Duration, Instant}
import java.util.UUID
import javax.inject.Inject
import scala.concurrent.Future
import scala.concurrent.duration.*
import scala.jdk.CollectionConverters.*
import scala.util.{Random, Try, Using}

@ImplementedBy(classOf[ExternalExamHandlerImpl])
trait ExternalExamHandler:
  def requestEnrolment(user: User, reservation: Reservation): Future[Option[ExamEnrolment]]

  /** Left if the exam cannot be copied, see Exam.createCopy. Call inside a transaction, and
    * notifyAndAutoEvaluate once it has been committed.
    */
  def createCopyForAssessment(
      enrolment: ExamEnrolment,
      externalExam: ExternalExam
  ): Either[String, ExamParticipation]

  /** Emails the teachers of a returned private exam and auto-evaluates it. Both schedule emails, so
    * this must not run before the copy is committed.
    */
  def notifyAndAutoEvaluate(exam: Exam): Unit

class ExternalExamHandlerImpl @Inject() (
    wsClient: WSClient,
    autoEvaluationHandler: AutoEvaluationHandler,
    noShowHandler: NoShowHandler,
    externalAttachmentLoader: ExternalAttachmentLoaderService,
    emailComposer: EmailComposer,
    collaborativeExamLoader: CollaborativeExamLoaderService,
    configReader: ConfigReader
)(implicit ec: BlockingIOExecutionContext)
    extends ExternalExamHandler:

  private val logger = LoggerFactory.getLogger(classOf[ExternalExamHandlerImpl])

  override def requestEnrolment(
      user: User,
      reservation: Reservation
  ): Future[Option[ExamEnrolment]] =
    val url = parseUrl(reservation.externalRef)
    wsClient.url(url).get().map { response =>
      if response.status != OK then
        logger.warn(
          s"Bad status ${response.status} received while requesting external enrolment data"
        )
        None
      else
        Try {
          // Convert Play JSON to Jackson JsonNode for JsonDeserializer
          val root = JavaJson.parse(Json.stringify(response.json))
          // Create external exam!
          val document = JsonDeserializer.deserialize(classOf[Exam], root)
          // Set references so that:
          // - external ref is the reference we got from outside. Must not be changed.
          // - local ref is a UUID X. It is used locally for referencing the exam
          // - content's hash is set to X in order to simplify things with the frontend

          val externalRef = document.hash
          val ref         = UUID.randomUUID().toString
          document.hash = ref

          // Filter out optional sections
          val optionalSectionsNode: Seq[Long] = if root.has("optionalSections") then
            import scala.jdk.CollectionConverters.*
            root.get("optionalSections").asScala.map(_.asLong()).toSeq
          else Seq.empty[Long]
          val ids: Set[Long] = optionalSectionsNode.toSet
          document.examSections =
            document.examSections.asScala
              .filter(es => !es.optional || ids.contains(es.id))
              .toSet
              .asJava

          // Shuffle multi-choice options
          document.examSections.asScala
            .flatMap(_.sectionQuestions.asScala)
            .foreach { esq =>
              // The home organisation may still send duplicate option rows
              esq.options = esq.distinctOptions
              val questionType = Option(esq.question).map(_.`type`)
              questionType match
                case Some(QuestionType.ClaimChoiceQuestion) =>
                  // For ClaimChoiceQuestion, ensure options are sorted by ID
                  // (needed because JSON deserialization doesn't apply @OrderBy)
                  val sorted = esq.options.asScala.sortBy(_.option.id).asJava
                  esq.options = sorted
                case _ if esq.optionShufflingOn =>
                  // Shuffle options for non-claim-choice questions
                  val shuffled = Random.shuffle(esq.options.asScala)
                  esq.options = shuffled.asJava
                case _ => // No shuffling
            }

          // Shuffle section questions if lottery on
          document.examSections.asScala.filter(_.lotteryOn).foreach(_.shuffleQuestions())

          val content =
            val txt = EbeanMapper.create().writeValueAsString(document)
            EJson.parseObject(txt)

          saveEnrolment(user, reservation, externalRef, ref, content)
        }.flatten.fold(
          e => {
            logger.error("Failed to create enrolment", e)
            None
          },
          Some(_)
        )
    }

  /** Two logins at the same time (two windows, a restored browser session) both get here, so the
    * reservation is locked and checked again before saving. Without that both saved an enrolment,
    * and the second one broke the student's logins and exam for the rest of the reservation.
    */
  private def saveEnrolment(
      user: User,
      reservation: Reservation,
      externalRef: String,
      ref: String,
      content: java.util.Map[String, Object]
  ): Try[ExamEnrolment] = Try {
    Using.resource(DB.beginTransaction()) { tx =>
      // Plain SQL: loading a Reservation joins its enrolments, and Postgres refuses FOR UPDATE there
      DB.sqlQuery("SELECT id FROM reservation WHERE id = :id FOR UPDATE")
        .setParameter("id", reservation.id)
        .findOne()
      val existing = DB
        .find(classOf[ExamEnrolment])
        .where()
        .eq(path[ExamEnrolment]("reservation.id"), reservation.id)
        .setMaxRows(1)
        .findList()
        .asScala
        .headOption
      val enrolment = existing.getOrElse {
        val ee = new ExternalExam()
        ee.externalRef = externalRef
        ee.hash = ref
        ee.content = content
        ee.creator = user
        ee.created = Instant.now()
        ee.save()

        val created = new ExamEnrolment()
        created.externalExam = ee
        created.reservation = reservation
        created.user = user
        created.setRandomDelay()
        created.save()
        created
      }
      tx.commit()
      enrolment
    }
  }

  override def notifyAndAutoEvaluate(exam: Exam): Unit =
    if exam.state == ExamState.REVIEW then
      if exam.isPrivate then notifyTeachers(exam)
      autoEvaluationHandler.autoEvaluate(exam).left.foreach(msg =>
        logger.warn(s"Exam ${exam.id} not auto-evaluated: $msg")
      )

  override def createCopyForAssessment(
      enrolment: ExamEnrolment,
      externalExam: ExternalExam
  ): Either[String, ExamParticipation] =
    val parent =
      DB.find(classOf[Exam]).where().eq(path[Exam]("hash"), externalExam.externalRef).findOne()
    val src = externalExam.deserialize
    createCopy(src, parent, enrolment.user).map(createParticipation(enrolment, externalExam, _))

  private def createParticipation(
      enrolment: ExamEnrolment,
      externalExam: ExternalExam,
      clone: Exam
  ): ExamParticipation =
    val ep = new ExamParticipation()
    ep.exam = clone
    ep.collaborativeExam = enrolment.collaborativeExam
    ep.user = enrolment.user
    ep.started = externalExam.started
    ep.ended = externalExam.finished
    ep.reservation = enrolment.reservation
    ep.duration =
      Instant.ofEpochMilli(externalExam.finished.toEpochMilli - externalExam.started.toEpochMilli)

    if clone.state == ExamState.REVIEW then
      val settings     = configReader.getOrCreateSettings("review_deadline", None, Some("14"))
      val deadlineDays = settings.value.toInt
      val deadline     = externalExam.finished.plus(Duration.ofDays(deadlineDays))
      ep.deadline = deadline

    ep.save()
    ep

  private def createCopy(src: Exam, parent: Exam, user: User): Either[String, Exam] =
    val clone = src.scalarCopy()
    clone.parent = parent
    if Option(src.attachment).isDefined then
      val copy = src.attachment.copy()
      copy.save()
      clone.attachment = copy

    clone.setCreatorWithDate(user)
    clone.setModifierWithDate(user)
    clone.generateHash()
    clone.gradingType = GradeType.GRADED
    // Feedback release is configured on the parent exam only
    clone.examFeedbackConfig = null
    clone.save()

    if Option(src.autoEvaluationConfig).isDefined then
      val configClone = src.autoEvaluationConfig.copy()
      configClone.exam = clone
      configClone.save()
      clone.autoEvaluationConfig = configClone

    src.examInspections.asScala.foreach { ei =>
      val inspection = new ExamInspection()
      inspection.user = ei.user
      inspection.assignedBy = ei.assignedBy
      inspection.comment = ei.comment
      inspection.ready = ei.ready
      inspection.exam = clone
      inspection.save()
    }

    val sections = new java.util.TreeSet[ExamSection](src.examSections)
    val context =
      if Option(parent).isEmpty then
        ExamCopyContext.forCollaborativeCopyWithAnswers(Some(user)).build()
      else
        ExamCopyContext
          .forCopyWithAnswers(Some(user))
          .withLocalQuestionIds(getLocalQuestionIds(sections.asScala.toSet))
          .build()
    sections.asScala.toList
      .traverse_ { es =>
        es.copy(clone, context).map { esCopy =>
          esCopy.setCreatorWithDate(user)
          esCopy.setModifierWithDate(user)
          esCopy.save()
          esCopy.sectionQuestions.asScala.foreach { esq =>
            val questionCopy = esq.question
            questionCopy.setCreatorWithDate(user)
            questionCopy.setModifierWithDate(user)
            questionCopy.update()
            esq.save()
          }
          clone.examSections.add(esCopy)
        }
      }
      .map { _ =>
        clone.save()
        clone
      }

  private def getLocalQuestionIds(sections: Set[ExamSection]): Set[Long] =
    val ids = sections.flatMap(_.sectionQuestions.asScala).map(_.question.id)
    if ids.isEmpty then Set.empty
    else
      DB.find(classOf[Question])
        .where()
        .idIn(ids.asJava)
        .findIds[java.lang.Long]()
        .asScala
        .map(_.longValue)
        .toSet

  private def notifyTeachers(exam: Exam): Unit =
    val recipients = (
      exam.parent.examOwners.asScala ++
        exam.examInspections.asScala.map(_.user)
    ).toSet

    emailComposer.scheduleEmail(1.second) {
      recipients.foreach { r =>
        Try(emailComposer.composePrivateExamEnded(r, exam)).fold(
          e => logger.error(s"Failed to send email to ${r.email}", e),
          _ => logger.info(s"Email sent to ${r.email}")
        )
      }
    }

  private def parseUrl(args: Any*): String =
    val path = if args.isEmpty then "/api/enrolments/%s" else s"/api/enrolments/${args.head}"
    configReader.getIopHost + path

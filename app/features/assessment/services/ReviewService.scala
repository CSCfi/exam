// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.assessment.services

import database.EbeanPaths.{path, props}
import database.{EbeanJsonExtensions, EbeanQueryExtensions}
import io.ebean.text.PathProperties
import io.ebean.{DB, Query}
import models.assessment.*
import models.enrolment.{ExamEnrolment, ExamParticipation}
import models.exam.ExamState
import models.exam.GradeType
import models.exam.{Exam, ExamType, Grade}
import models.questions.QuestionType
import models.questions.{ClozeTestAnswer, EssayAnswer}
import models.sections.ExamSectionQuestion
import models.user.{PermissionType, Role, User}
import play.api.Logging
import play.api.i18n.{Lang, MessagesApi}
import play.api.libs.json.*
import services.mail.EmailComposer

import java.time.Instant
import javax.inject.Inject
import scala.concurrent.duration.*
import scala.jdk.CollectionConverters.*
import scala.util.Try

class ReviewService @Inject() (
    private val emailComposer: EmailComposer,
    private val messaging: MessagesApi
) extends EbeanQueryExtensions
    with EbeanJsonExtensions
    with Logging:

  def findExam(examId: Long): Option[Exam] = Option(DB.find(classOf[Exam], examId))

  def listParticipationsForExamAndUser(exam: Exam): List[ExamParticipation] =
    DB
      .find(classOf[ExamParticipation])
      .fetch(path[ExamParticipation]("exam"), "id, state, anonymous")
      .fetch(path[ExamParticipation]("exam.grade"), "id, name")
      .fetch(path[ExamParticipation]("reservation"))
      .fetch(path[ExamParticipation]("examinationEvent"))
      .where()
      .eq(path[ExamParticipation]("user"), exam.creator)
      .eq(path[ExamParticipation]("exam.parent"), exam.parent)
      .or()
      .eq(path[ExamParticipation]("exam.state"), ExamState.ABORTED)
      .eq(path[ExamParticipation]("exam.state"), ExamState.GRADED)
      .eq(path[ExamParticipation]("exam.state"), ExamState.GRADED_LOGGED)
      .eq(path[ExamParticipation]("exam.state"), ExamState.ARCHIVED)
      .endOr()
      .list

  def listNoShowsForExamAndUser(exam: Exam): List[ExamEnrolment] =
    DB
      .find(classOf[ExamEnrolment])
      .fetch(path[ExamEnrolment]("reservation"), "startAt, endAt")
      .fetch(path[ExamEnrolment]("examinationEventConfiguration.examinationEvent"), "start")
      .where()
      .eq(path[ExamEnrolment]("user"), exam.creator)
      .eq(path[ExamEnrolment]("exam"), exam.parent)
      .eq(path[ExamEnrolment]("noShow"), true)
      .orderBy(path[ExamEnrolment]("reservation.endAt"))
      .distinct
      .toList

  def getReview(
      examId: Long,
      user: User,
      blankAnswerText: String
  ): Either[ReviewError, (ExamParticipation, PathProperties)] =
    val isAdmin = user.hasRole(Role.Name.ADMIN, Role.Name.SUPPORT)
    val states = Set(
      ExamState.REVIEW,
      ExamState.REVIEW_STARTED,
      ExamState.GRADED,
      ExamState.GRADED_LOGGED,
      ExamState.REJECTED,
      ExamState.ARCHIVED
    )
    createQuery()
      .where()
      .eq(path[ExamParticipation]("exam.id"), examId)
      .in(
        path[ExamParticipation]("exam.state"),
        if isAdmin then (states + ExamState.ABORTED).asJava else states.asJava
      )
      .find match
      case Some(participation) =>
        val exam = participation.exam
        if !exam.isChildInspectedOrCreatedOrOwnedBy(
            user
          ) && !isAdmin && !exam.isViewableForLanguageInspector(user)
        then Left(ReviewError.AccessForbidden)
        else
          exam.examSections.asScala
            .flatMap(es => es.sectionQuestions.asScala)
            .filter(esq => esq.question.`type` == QuestionType.ClozeTestQuestion)
            .foreach(esq =>
              if Option(esq.clozeTestAnswer).isEmpty then
                val cta = new ClozeTestAnswer
                cta.save()
                esq.clozeTestAnswer = cta
                esq.update()
              esq.clozeTestAnswer.setQuestionWithResults(esq, blankAnswerText, true)
            )
          Right((participation, reviewQueryPP))
      case None => Left(ReviewError.ParticipationNotFound)

  def listReviews(parentExamId: Long, user: User): (List[Exam], List[Long]) =
    val pp = props[Exam](
      """(*,
        |gradingType(*),
        |gradeScale(*, grades(*)),
        |creditType(*),
        |examType(*),
        |executionType(*),
        |examFeedback(*),
        |grade(*),
        |course(*, gradeScale(*, grades(*))),
        |examSections(*,
        |  sectionQuestions(*,
        |    clozeTestAnswer(*),
        |    question(*),
        |    essayAnswer(*),
        |    options(*, option(*))
        |  )
        |),
        |languageInspection(*),
        |examLanguages(*),
        |parent(*,
        |  course(*),
        |  gradeScale(*),
        |  examOwners(*),
        |  examInspections(*, user(*))
        |),
        |examParticipation(*, user(*)),
        |examEnrolments(*),
        |examInspections(id, ready, user(id, firstName, lastName, email))
        |)""".stripMargin
    )
    val baseQuery = DB
      .find(classOf[Exam])
      .apply(pp)
      .where
      .eq(path[Exam]("parent.id"), parentExamId)
      .in(
        path[Exam]("state"),
        ExamState.ABORTED,
        ExamState.REVIEW,
        ExamState.REVIEW_STARTED,
        ExamState.GRADED,
        ExamState.GRADED_LOGGED,
        ExamState.REJECTED,
        ExamState.ARCHIVED
      )
    val finalQuery =
      if !user.hasRole(Role.Name.ADMIN, Role.Name.SUPPORT) then
        baseQuery.or.eq(path[Exam]("parent.examOwners"), user).eq(
          path[Exam]("examInspections.user"),
          user
        ).endOr
      else baseQuery
    val exams   = finalQuery.distinct.toList
    val anonIds = exams.filter(_.anonymous).map(_.examParticipation.id.longValue)

    // Set calculated fields on exams
    exams.foreach { e =>
      e.setMaxScore()
      e.setApprovedAnswerCount()
      e.setRejectedAnswerCount()
      e.setTotalScore()
    }

    (exams, anonIds)

  def buildParticipationsJson(exams: List[Exam]): Seq[JsValue] =
    exams.map { e =>
      val ep = e.examParticipation
      Json.obj(
        "id"            -> ep.id.longValue,
        "started"       -> Option(ep.started).map(_.toEpochMilli),
        "ended"         -> Option(ep.ended).map(_.toEpochMilli),
        "duration"      -> Option(ep.duration).map(_.toEpochMilli),
        "deadline"      -> Option(ep.deadline).map(_.toEpochMilli),
        "sentForReview" -> Option(ep.sentForReview).map(_.toEpochMilli),
        "user"          -> Option(ep.user).map(_.asJson),
        "exam"          -> e.asJson
      )
    }.toSeq

  def scoreExamQuestion(id: Long, score: Option[Double], user: User): Either[ReviewError, Unit] =
    DB.find(classOf[ExamSectionQuestion])
      .fetch(path[ExamSectionQuestion]("examSection.exam.parent.examOwners"))
      .where()
      .idEq(id)
      .find match
      case Some(question) =>
        checkScoring(question.examSection.exam, user).map { _ =>
          scoreEssay(question, score)
        }
      case None => Left(ReviewError.QuestionNotFound)

  private def scoreEssay(question: ExamSectionQuestion, score: Option[Double]): Unit =
    val essayAnswer = Option(question.essayAnswer) match
      case Some(answer) => answer
      case None =>
        val answer = new EssayAnswer
        answer.save()
        question.essayAnswer = answer
        question.update()
        answer
    essayAnswer.evaluatedScore = rounded(score)
    essayAnswer.update()

  /** Only the exam's owners, creators and inspectors score, and not once the grade is final. */
  private def checkScoring(exam: Exam, user: User): Either[ReviewError, Unit] =
    if isDisallowedToScore(exam, user) then Left(ReviewError.NoPermissionToScore)
    else if exam.hasState(
        ExamState.ABORTED,
        ExamState.REJECTED,
        ExamState.GRADED_LOGGED,
        ExamState.ARCHIVED
      )
    then Left(ReviewError.NotAllowedToUpdateScoring)
    else Right(())

  def forceScoreExamQuestion(
      id: Long,
      score: Option[Double],
      user: User
  ): Either[ReviewError, Unit] =
    DB.find(classOf[ExamSectionQuestion])
      .fetch(path[ExamSectionQuestion]("examSection.exam.parent.examOwners"))
      .where()
      .idEq(id)
      .ne(path[ExamSectionQuestion]("question.type"), QuestionType.EssayQuestion)
      .find match
      case Some(esq) =>
        checkScoring(esq.examSection.exam, user).flatMap { _ =>
          if score.exists(s => s < esq.getMinScore || s > esq.getMaxAssessedScore) then
            Left(ReviewError.InvalidScoreRange)
          else
            esq.forcedScore = rounded(score)
            esq.update()
            Right(())
        }
      case None => Left(ReviewError.QuestionNotFound)

  def updateAssessmentInfo(id: Long, info: Option[String], user: User): Either[ReviewError, Unit] =
    DB.find(classOf[Exam])
      .fetch(path[Exam]("parent.creator"))
      .where()
      .idEq(id)
      .in(path[Exam]("state"), ExamState.GRADED_LOGGED, ExamState.ARCHIVED, ExamState.REJECTED)
      .find match
      case Some(exam) =>
        if isDisallowedToModify(exam, user, exam.state) then
          Left(ReviewError.ModificationForbidden)
        else
          exam.assessmentInfo = info.orNull
          exam.update()
          Right(())
      case None => Left(ReviewError.ExamNotFound)

  def reviewExam(id: Long, body: JsValue, user: User): Either[ReviewError, Unit] =
    DB.find(classOf[Exam]).fetch(path[Exam]("parent")).fetch(path[Exam]("parent.creator")).fetch(
      path[Exam]("parent.gradeScale")
    ).fetch(
      path[Exam]("parent.gradeScale.grades")
    ).where.idEq(id).find match
      case Some(exam) =>
        val newState = ExamState.valueOf((body \ "state").asOpt[String].orNull)
        if isDisallowedToModify(exam, user, newState) then Left(ReviewError.ModificationForbidden)
        else if exam.hasState(
            ExamState.ABORTED,
            ExamState.REJECTED,
            ExamState.GRADED_LOGGED,
            ExamState.ARCHIVED
          )
        then Left(ReviewError.NotAllowedToUpdateGrading)
        else
          def justUpdateState(): Either[ReviewError, Unit] =
            updateReviewState(user, exam, newState, true)
            Right(())

          if isRejectedInLanguageInspection(exam, user, newState) then
            justUpdateState()
          else
            val grade          = (body \ "grade").asOpt[Int]
            val additionalInfo = (body \ "additionalInfo").asOpt[String].orNull
            val gradingType    = GradeType.valueOf((body \ "gradingType").asOpt[String].orNull)
            val examType = (body \ "creditType").asOpt[String].flatMap { creditType =>
              DB.find(classOf[ExamType]).where().eq(path[ExamType]("type"), creditType).find
            }
            exam.creditType = examType.orNull
            val gradeError = grade match
              case Some(g) =>
                val examGrade = DB.find(classOf[Grade], g)
                val scale =
                  if Option(exam.gradeScale).isDefined then exam.gradeScale
                  else if Option(exam.parent).isDefined && Option(exam.parent.gradeScale).isDefined
                  then
                    exam.parent.gradeScale
                  else exam.course.gradeScale
                if scale.grades.contains(examGrade) then
                  exam.grade = examGrade
                  exam.gradingType = GradeType.GRADED
                  None
                else Some(ReviewError.InvalidGradeForScale)
              case None =>
                exam.grade = null
                if gradingType == GradeType.POINT_GRADED then
                  exam.gradingType = GradeType.POINT_GRADED
                  // Forced partial credit type
                  exam.creditType = DB.find(classOf[ExamType]).where().eq(
                    path[ExamType]("type"),
                    "PARTIAL"
                  ).find.orNull
                else
                  // Either explicitly not graded or the grade was cleared, in which case the exam
                  // is back to awaiting one. Assign in both cases so a previous choice gets undone.
                  exam.gradingType = gradingType
                None
            gradeError match
              case Some(e) => Left(e)
              case None =>
                exam.additionalInfo = additionalInfo
                exam.answerLanguage = (body \ "answerLanguage").asOpt[String].orNull
                exam.customCredit = (body \ "customCredit").asOpt[Double].map(Double.box).orNull
                updateReviewState(user, exam, newState, false)
                Right(())
      case None => Left(ReviewError.ExamNotFound)

  def sendInspectionMessage(
      examId: Long,
      message: String,
      loggedInUser: User
  ): Either[ReviewError, Unit] =
    Option(DB.find(classOf[Exam], examId)) match
      case Some(exam) =>
        val inspections = DB
          .find(classOf[ExamInspection])
          .fetch(path[ExamInspection]("user"))
          .fetch(path[ExamInspection]("exam"))
          .where()
          .eq(path[ExamInspection]("exam.id"), exam.id)
          .ne(path[ExamInspection]("user"), loggedInUser)
          .distinct
          .map(_.user)
        val recipients =
          inspections ++ exam.parent.examOwners.asScala.filterNot(_ == loggedInUser)
        emailComposer.scheduleEmail(1.seconds) {
          recipients.foreach(user =>
            Try(emailComposer.composeInspectionMessage(user, loggedInUser, exam, message)).fold(
              e => logger.error(s"Failed to send email to ${user.email}", e),
              _ => ()
            )
          )
        }
        Right(())
      case None => Left(ReviewError.ExamNotFound)

  def listNoShows(eid: Long, collaborative: Option[Boolean]): (List[ExamEnrolment], Set[Long]) =
    val el = DB
      .find(classOf[ExamEnrolment])
      .fetch(
        path[ExamEnrolment]("exam"),
        "id, name, state, duration, gradedTime, customCredit, trialCount, anonymous"
      )
      .fetch(path[ExamEnrolment]("collaborativeExam"))
      .fetch(path[ExamEnrolment]("exam.executionType"))
      .fetch(path[ExamEnrolment]("reservation"))
      .fetch(path[ExamEnrolment]("reservation.machine.room"), "localTimezone")
      .fetch(path[ExamEnrolment]("reservation.externalReservation"), "roomTz")
      .fetch(path[ExamEnrolment]("examinationEventConfiguration.examinationEvent"))
      .fetch(path[ExamEnrolment]("user"), "id, firstName, lastName, email, userIdentifier")
      .fetch(path[ExamEnrolment]("exam.course"), "code, credits")
      .fetch(path[ExamEnrolment]("exam.grade"), "id, name")
      .where
      .eq(path[ExamEnrolment]("noShow"), true)
    val query =
      if collaborative.getOrElse(false) then el.eq(path[ExamEnrolment]("collaborativeExam.id"), eid)
      else
        el.or.eq(path[ExamEnrolment]("exam.id"), eid).eq(
          path[ExamEnrolment]("exam.parent.id"),
          eid
        ).endOr
    val enrolments = query.distinct.toList
    val anonIds = enrolments
      .filter(ee => Option(ee.collaborativeExam).isDefined || ee.exam.anonymous)
      .map(_.id.longValue)
      .toSet
    (enrolments, anonIds)

  def updateComment(
      examId: Long,
      commentText: Option[String],
      commentId: Option[Long],
      user: User
  ): Either[ReviewError, Comment] =
    Option(DB.find(classOf[Exam], examId)) match
      case Some(exam) =>
        if exam.hasState(ExamState.ABORTED, ExamState.GRADED_LOGGED, ExamState.ARCHIVED) then
          Left(ReviewError.Forbidden)
        else if !exam.isFeedbackWritableBy(user) then Left(ReviewError.Forbidden)
        else
          // An existing comment can only be this exam's feedback, not any comment by id
          val comment = commentId match
            case Some(id) => Option(exam.examFeedback).filter(_.id.longValue == id).orNull
            case None     => new Comment
          if Option(comment).isEmpty then Left(ReviewError.CommentNotFound)
          else
            commentText match
              case Some(text) =>
                comment.comment = text
                comment.setModifierWithDate(user)
                if comment.id == 0 then
                  // new comment
                  comment.setCreatorWithDate(user)
                  comment.save()
                  exam.examFeedback = comment
                  exam.save()
                else comment.update()
                Right(comment)
              case None => Right(comment)
      case None => Left(ReviewError.ExamNotFound)

  def addComment(
      examId: Long,
      commentText: String,
      user: User
  ): Either[ReviewError, InspectionComment] =
    Option(DB.find(classOf[Exam], examId)) match
      case Some(exam) =>
        val comment = new InspectionComment
        comment.setCreatorWithDate(user)
        comment.setModifierWithDate(user)
        comment.comment = commentText
        comment.exam = exam
        comment.save()
        Right(comment)
      case None => Left(ReviewError.ExamNotFound)

  def archiveExams(ids: List[Long]): Unit =
    val exams =
      DB.find(classOf[Exam]).where().eq(path[Exam]("state"), ExamState.GRADED_LOGGED).idIn(
        ids.asJava
      ).distinct
    exams.foreach(e =>
      e.state = ExamState.ARCHIVED
      e.update()
    )

  def hasLockedAssessments(eid: Long): String =
    val assessments = DB
      .find(classOf[Exam])
      .where()
      .eq(path[Exam]("parent.id"), eid)
      .in(path[Exam]("state"), ExamState.GRADED_LOGGED, ExamState.ARCHIVED, ExamState.REJECTED)
      .distinct
    if assessments.nonEmpty then
      Option(DB.find(classOf[Exam], eid)) match
        case Some(exam) =>
          if Option(exam.examFeedbackConfig).isDefined &&
            exam.examFeedbackConfig.releaseType == ExamFeedbackReleaseType.GIVEN_DATE
          then "date"
          else "nothing"
        case None => "nothing"
    else "everything"

  def markCommentAsRead(
      examId: Long,
      commentId: Long,
      status: Boolean,
      user: User
  ): Either[ReviewError, Unit] =
    Option(DB.find(classOf[Exam], examId)) match
      case Some(exam) =>
        if exam.hasState(ExamState.ABORTED, ExamState.ARCHIVED) then Left(ReviewError.Forbidden)
        else if !exam.isCreatedBy(user) then Left(ReviewError.Forbidden)
        else
          Option(exam.examFeedback).filter(_.id.longValue == commentId) match
            case Some(comment) =>
              comment.setModifierWithDate(user)
              comment.feedbackStatus = status
              comment.update()
              Right(())
            case None => Left(ReviewError.BadRequest)
      case None => Left(ReviewError.ExamNotFound)

  def getBlankAnswerText(user: User): String =
    messaging("clozeTest.blank.answer")(using Lang.get(user.language.code).get)

  private val reviewQueryPP = props[ExamParticipation](
    """(
      |  started, ended, duration, deadline,
      |  user(firstName, lastName, email, userIdentifier),
      |  examinationEvent(*),
      |  exam(
      |    id, state, name, additionalInfo, gradedTime, gradingType, assessmentInfo,
      |    subjectToLanguageInspection, answerLanguage, customCredit,
      |    course(*, organisation(*), gradeScale(*, grades(*))),
      |    parent(*, creator(*), gradeScale(*, grades(*)), examOwners(*), examFeedbackConfig(*)),
      |    examOwners(*),
      |    examEnrolments(information,
      |      reservation(*, machine(id, name, room(id, name, roomCode))),
      |      examinationEventConfiguration(*, examinationEvent(*))
      |    ),
      |    examInspections(*, user(*)),
      |    examType(*),
      |    executionType(*),
      |    examSections(*,
      |      sectionQuestions(*,
      |        question(id, type, question, shared, attachment(id, fileName)),
      |        options(*, option(id, option, correctOption, claimChoiceType)),
      |        essayAnswer(id, answer, evaluatedScore, attachment(fileName)),
      |        clozeTestAnswer(id, question, answer, score)
      |      )
      |    ),
      |    gradeScale(*, grades(*)),
      |    grade(*),
      |    inspectionComments(*, creator(firstName, lastName, email)),
      |    languageInspection(*, assignee(firstName, lastName, email), statement(*, attachment(*))),
      |    examFeedback(*, attachment(*)),
      |    creditType(*),
      |    attachment(*),
      |    examLanguages(*)
      |  )
      |)""".stripMargin
  )

  private def createQuery(): Query[ExamParticipation] =
    DB.find(classOf[ExamParticipation]).apply(reviewQueryPP)

  private def isDisallowedToModify(exam: Exam, user: User, newState: Exam.State) =
    !exam.parent.isOwnedOrCreatedBy(user) &&
      !user.hasRole(Role.Name.ADMIN, Role.Name.SUPPORT) &&
      !isRejectedInLanguageInspection(exam, user, newState) &&
      !user.hasPermission(PermissionType.CAN_INSPECT_LANGUAGE)

  private def isDisallowedToScore(exam: Exam, user: User) =
    !exam.parent.isInspectedOrCreatedOrOwnedBy(user) && !user.hasRole(
      Role.Name.ADMIN,
      Role.Name.SUPPORT
    )

  private def isRejectedInLanguageInspection(exam: Exam, user: User, newState: Exam.State) =
    val li = Option(exam.languageInspection)
    newState == ExamState.REJECTED &&
    li.isDefined &&
    !li.get.approved &&
    Option(li.get.finishedAt).isDefined &&
    user.hasPermission(PermissionType.CAN_INSPECT_LANGUAGE)

  private def updateReviewState(
      user: User,
      exam: Exam,
      state: Exam.State,
      stateOnly: Boolean
  ): Unit =
    exam.state = state
    if exam.hasState(ExamState.GRADED_LOGGED, ExamState.REJECTED) then
      exam.markLocked(Instant.now())
    // set grading info only if the exam is really graded, not just modified
    if exam.hasState(ExamState.GRADED, ExamState.GRADED_LOGGED, ExamState.REJECTED) then
      if !stateOnly then
        exam.gradedTime = Instant.now()
        exam.gradedByUser = user
      if exam.hasState(ExamState.REJECTED) then
        // inform student
        notifyPartiesAboutPrivateExamRejection(user, exam)
    exam.update()

  private def notifyPartiesAboutPrivateExamRejection(user: User, exam: Exam): Unit =
    emailComposer.scheduleEmail(1.second) {
      emailComposer.composeInspectionReady(exam.creator, Some(user), exam)
      logger.info("Inspection rejection notification email sent")
    }

  private def round(src: Double): Double = Math.round(src * 100) / 100.0

  /** No score (a cleared field) stays null; unboxed for rounding, it became 0 */
  private def rounded(score: Option[Double]): java.lang.Double =
    score.map(s => Double.box(round(s))).orNull

// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package models.exam

import cats.syntax.all.*
import com.fasterxml.jackson.annotation.{JsonBackReference, JsonIgnore, JsonManagedReference}
import features.exam.copy.ExamCopyContext
import jakarta.persistence.*
import models.assessment.*
import models.attachment.{Attachment, AttachmentContainer}
import models.base.OwnedModel
import models.enrolment.{ExamEnrolment, ExamParticipation, ExaminationEventConfiguration}
import models.facility.Software
import models.questions.QuestionType
import models.sections.{ExamSection, ExamSectionQuestion}
import models.user.{Language, PermissionType, User}
import org.apache.commons.codec.digest.DigestUtils
import services.datetime.JsonInstant

import java.text.{DecimalFormat, DecimalFormatSymbols}
import java.time.Instant
import java.util.*
import scala.compiletime.uninitialized
import scala.jdk.CollectionConverters.*

@Entity
class Exam extends OwnedModel with Ordered[Exam] with AttachmentContainer:
  @OneToMany(cascade = Array(CascadeType.ALL), mappedBy = "exam")
  @JsonManagedReference
  var examSections: java.util.Set[ExamSection] = uninitialized

  @OneToMany(cascade = Array(CascadeType.ALL), mappedBy = "exam")
  @JsonManagedReference
  var examinationDates: java.util.Set[ExaminationDate] = uninitialized

  @OneToMany(cascade = Array(CascadeType.ALL), mappedBy = "exam")
  @JsonManagedReference
  var examinationEventConfigurations: java.util.Set[ExaminationEventConfiguration] = uninitialized

  @OneToMany(mappedBy = "parent")
  @JsonBackReference
  var children: java.util.List[Exam] = uninitialized

  @OneToMany(cascade = Array(CascadeType.ALL), mappedBy = "exam")
  @JsonManagedReference
  var examEnrolments: java.util.List[ExamEnrolment] = uninitialized

  @OneToMany(cascade = Array(CascadeType.ALL), mappedBy = "exam")
  @JsonManagedReference
  var examInspections: java.util.Set[ExamInspection] = uninitialized

  @OneToMany(mappedBy = "exam", cascade = Array(CascadeType.ALL))
  var inspectionComments: java.util.Set[InspectionComment] = uninitialized

  @ManyToMany
  @JoinTable(
    name = "exam_owner",
    joinColumns = Array(new JoinColumn(name = "exam_id")),
    inverseJoinColumns = Array(new JoinColumn(name = "user_id"))
  )
  var examOwners: java.util.Set[User] = uninitialized

  @OneToOne(mappedBy = "exam")
  @JsonManagedReference
  var examParticipation: ExamParticipation = uninitialized

  @OneToOne(mappedBy = "exam", cascade = Array(CascadeType.ALL))
  var autoEvaluationConfig: AutoEvaluationConfig = uninitialized

  @OneToOne(mappedBy = "exam", cascade = Array(CascadeType.ALL))
  var examFeedbackConfig: ExamFeedbackConfig = uninitialized

  @ManyToMany(cascade = Array(CascadeType.ALL)) var softwares: List[Software] = uninitialized
  @ManyToMany var examLanguages: java.util.List[Language]                     = uninitialized
  @ManyToOne var course: Course                                               = uninitialized
  @ManyToOne var examType: ExamType                                           = uninitialized
  @ManyToOne(cascade = Array(CascadeType.PERSIST)) var parent: Exam           = uninitialized
  @ManyToOne var gradeScale: GradeScale                                       = uninitialized
  @ManyToOne var grade: Grade                                                 = uninitialized
  @ManyToOne var creditType: ExamType                                         = uninitialized
  @ManyToOne var executionType: ExamExecutionType                             = uninitialized
  @ManyToOne var gradedByUser: User                                           = uninitialized
  @OneToOne var examFeedback: Comment                                         = uninitialized
  @OneToOne(cascade = Array(CascadeType.ALL)) var attachment: Attachment      = uninitialized
  @OneToOne(mappedBy = "exam") var examRecord: ExamRecord                     = uninitialized
  @OneToOne(mappedBy = "exam") var languageInspection: LanguageInspection     = uninitialized

  @JsonInstant
  var periodStart: Instant = uninitialized

  @JsonInstant
  var periodEnd: Instant = uninitialized

  @JsonInstant var gradedTime: Instant             = uninitialized
  @JsonInstant var autoEvaluationNotified: Instant = uninitialized

  // When the assessment was first locked (registered, rejected or auto-archived). Retention
  // periods for the student's exam copy count from this moment.
  @JsonInstant
  var lockedAt: Instant = uninitialized

  var instruction: String                            = uninitialized
  var enrollInstruction: String                      = uninitialized
  var anonymous: Boolean                             = false
  var name: String                                   = uninitialized
  var shared: Boolean                                = false
  var hash: String                                   = uninitialized
  var duration: Integer                              = uninitialized
  var customCredit: java.lang.Double                 = uninitialized
  var answerLanguage: String                         = uninitialized
  var state: ExamState                               = uninitialized
  var implementation: ExamImplementation             = uninitialized
  var additionalInfo: String                         = uninitialized
  var trialCount: Integer                            = uninitialized
  var gradingType: GradeType                         = uninitialized
  var subjectToLanguageInspection: java.lang.Boolean = uninitialized
  var internalRef: String                            = uninitialized
  var assessmentInfo: String                         = uninitialized
  var organisations: String                          = uninitialized

  // Aggregate transient fields — explicitly set by Ebean
  @Transient var totalScore: Double       = uninitialized
  @Transient var maxScore: Double         = uninitialized
  @Transient var rejectedAnswerCount: Int = 0
  @Transient var approvedAnswerCount: Int = 0
  @Transient var cloned: Boolean          = false
  @Transient var external: Boolean        = false
  @Transient var externalRef: String      = uninitialized

  // NB: examSections is a java.util.Set, so .asScala yields a Scala Set whose
  // .map would deduplicate equal results (e.g. two sections both worth 3 pts).
  // Convert to a Seq before mapping so duplicate scores/counts are not collapsed.
  def getTotalScore: Double =
    math.max(toFixed(examSections.asScala.toSeq.map(_.getTotalScore).sum), 0.0)
  def getMaxScore: Double = toFixed(examSections.asScala.toSeq.map(_.getMaxScore).sum)

  def setTotalScore(): Unit = totalScore = getTotalScore
  def setMaxScore(): Unit   = maxScore = getMaxScore
  def setRejectedAnswerCount(): Unit =
    rejectedAnswerCount = examSections.asScala.toSeq.map(_.getRejectedCount).sum
  def setApprovedAnswerCount(): Unit =
    approvedAnswerCount = examSections.asScala.toSeq.map(_.getApprovedCount).sum

  def generateHash(): Unit =
    hash = DigestUtils.md5Hex(name + state + new Random().nextDouble())

  def hasState(states: ExamState*): Boolean = states.contains(state)

  def isOwnedOrCreatedBy(user: User): Boolean = isCreatedBy(user) || isOwnedBy(user)

  def isInspectedOrCreatedOrOwnedBy(user: User): Boolean =
    isInspectedBy(user, applyToChildOnly = false) || isOwnedBy(user) || isCreatedBy(user)

  def isChildInspectedOrCreatedOrOwnedBy(user: User): Boolean =
    isInspectedBy(user, applyToChildOnly = true) || isOwnedBy(user) || isCreatedBy(user)

  def isViewableForLanguageInspector(user: User): Boolean =
    isMaturity &&
      user.hasPermission(PermissionType.CAN_INSPECT_LANGUAGE) &&
      languageInspection != null &&
      languageInspection.assignee != null

  /** Who may write the teacher's feedback (text or attachment) on a student's exam copy: the same
    * users who may open its assessment (ReviewService.getReview). Students are kept out by the role
    * checks on the routes, not here.
    */
  def isFeedbackWritableBy(user: User): Boolean =
    user.isAdminOrSupport || isChildInspectedOrCreatedOrOwnedBy(user) ||
      isViewableForLanguageInspector(user)

  // These are derived from fields that are sent themselves, so they stay off the JSON
  @JsonIgnore
  def isPrivate: Boolean =
    executionType != null &&
      executionType.`type` != ExamExecutionType.Type.PUBLIC.toString &&
      !isPrintout

  /** Sets the lock time unless already set, so a later transition such as archiving a registered
    * exam keeps the original time.
    */
  def markLocked(at: Instant): Unit =
    if lockedAt == null then lockedAt = at

  @JsonIgnore
  def isPrintout: Boolean =
    executionType != null && executionType.`type` == ExamExecutionType.Type.PRINTOUT.toString

  @JsonIgnore
  def isMaturity: Boolean =
    executionType != null && executionType.`type` == ExamExecutionType.Type.MATURITY.toString

  /** Whether the student ever gets to choose the optional sections of this exam. The choice is made
    * while reserving a room, and no other implementation has an equivalent step, so elsewhere the
    * flag is something the exam cannot act on - the sections are all part of the exam. A missing
    * implementation (collaborative exams deserialized from a partner) counts as supervised.
    */
  def supportsOptionalSections: Boolean =
    (implementation == null || implementation == ExamImplementation.AQUARIUM) && !isMaturity

  /** Taken outside an exam room: a home exam or one started with SEB. No implementation means an
    * aquarium exam, as in supportsOptionalSections.
    */
  @JsonIgnore
  def isUnsupervised: Boolean =
    implementation != null && implementation != ExamImplementation.AQUARIUM

  /** An LTI question is a live pointer into a tool this installation is registered with as an LTI
    * platform - the registration is installation-global config, not exam content. Only the tool key
    * and parameters travel over IOP, so such a question cannot be launched anywhere but here. See
    * `docs/lti-and-exam-visits.md`.
    */
  def hasLtiQuestions: Boolean =
    examSections.asScala
      .flatMap(_.sectionQuestions.asScala)
      .exists(esq => Option(esq.question).map(_.`type`).contains(QuestionType.LtiQuestion))

  def setDerivedMaxScores(): Unit =
    examSections.asScala
      .flatMap(_.sectionQuestions.asScala)
      .foreach { esq =>
        esq.setDerivedMaxScore()
        val qType = Option(esq.question).map(_.`type`)
        if qType.contains(QuestionType.ClaimChoiceQuestion) || qType.contains(
            QuestionType.WeightedMultipleChoiceQuestion
          )
        then
          esq.setDerivedMinScore()
        esq.options.asScala.foreach(_.score = 0)
      }

  /** Left as in ExamSectionQuestion.copy. The copy is saved as it goes, so callers that can get a
    * Left copy inside a transaction and leave it uncommitted.
    */
  def createCopy(context: ExamCopyContext): Either[String, Exam] =
    val clone = scalarCopy()
    if !context.shouldExcludeExamOwners then clone.examOwners = examOwners
    if context.shouldSetParent then clone.parent = this
    clone.setCreatorWithDate(context.getUser)
    clone.setModifierWithDate(context.getUser)
    clone.generateHash()
    clone.save()

    if autoEvaluationConfig != null then
      val configClone = autoEvaluationConfig.copy()
      configClone.exam = clone
      configClone.save()
      clone.autoEvaluationConfig = configClone

    for ei <- examInspections.asScala do
      val inspection = new ExamInspection
      inspection.user = ei.user
      inspection.assignedBy = ei.assignedBy
      inspection.comment = ei.comment
      inspection.ready = ei.ready
      inspection.exam = clone
      inspection.save()

    selectSectionsToCopy(context).toList
      .traverse_ { es =>
        es.copy(clone, context).map { esCopy =>
          esCopy.setCreatorWithDate(context.getUser)
          esCopy.setModifierWithDate(context.getUser)
          if context.shouldShuffleOptions then
            esCopy.sectionQuestions.asScala.foreach(shuffleQuestionOptions)
          esCopy.save()
          if context.isStudentExam then updateQuestionMetadata(esCopy, context.getUser)
          clone.examSections.add(esCopy)
        }
      }
      .map { _ =>
        if attachment != null then clone.attachment = attachment.copy()
        clone
      }

  def scalarCopy(): Exam =
    val dest = new Exam
    dest.name = name
    dest.state = state
    dest.implementation = implementation
    dest.course = course
    dest.examType = examType
    dest.instruction = instruction
    dest.enrollInstruction = enrollInstruction
    dest.shared = shared
    dest.examinationDates = examinationDates
    dest.examRecord = examRecord
    dest.examFeedbackConfig = examFeedbackConfig
    dest.languageInspection = languageInspection
    dest.periodStart = periodStart
    dest.periodEnd = periodEnd
    dest.duration = duration
    dest.gradeScale = gradeScale
    dest.customCredit = customCredit
    dest.examLanguages = examLanguages
    dest.answerLanguage = answerLanguage
    dest.grade = grade
    dest.softwares = softwares
    dest.gradedByUser = gradedByUser
    dest.gradedTime = gradedTime
    dest.examFeedback = examFeedback
    dest.additionalInfo = additionalInfo
    dest.trialCount = trialCount
    dest.creditType = creditType
    dest.executionType = executionType
    dest.inspectionComments = inspectionComments
    dest.autoEvaluationNotified = autoEvaluationNotified
    dest.lockedAt = lockedAt
    dest.gradingType = gradingType
    dest.subjectToLanguageInspection = subjectToLanguageInspection
    dest.internalRef = internalRef
    dest.assessmentInfo = assessmentInfo
    dest.organisations = organisations
    dest.anonymous = anonymous
    dest.modifier = modifier
    dest.modified = modified
    dest

  private def toFixed(v: Double): Double = Exam.Df.format(v).toDouble

  private def selectSectionsToCopy(context: ExamCopyContext): Iterable[ExamSection] =
    val sections = examSections.asScala
    val filtered =
      if context.shouldIncludeOnlySelectedSections && supportsOptionalSections then
        sections.filter(es => !es.optional || context.getSelectedSections.contains(es.id))
      else sections
    filtered.toList.sorted

  private def updateQuestionMetadata(section: ExamSection, user: User): Unit =
    for esq <- section.sectionQuestions.asScala do
      val q = esq.question
      q.setCreatorWithDate(user)
      q.setModifierWithDate(user)
      q.update()
      esq.save()

  private def shuffleQuestionOptions(esq: ExamSectionQuestion): Unit =
    val shouldShuffle =
      esq.optionShufflingOn &&
        Option(esq.question).map(_.`type`).forall(_ != QuestionType.ClaimChoiceQuestion)
    if shouldShuffle then
      val shuffled = new ArrayList(esq.options)
      Collections.shuffle(shuffled)
      esq.options = shuffled

  def isCreatedBy(user: User): Boolean = creator != null && creator == user

  private def isInspectedBy(user: User, applyToChildOnly: Boolean): Boolean =
    val examToCheck = if parent == null || applyToChildOnly then this else parent
    examToCheck.examInspections.asScala.exists(_.user == user)

  private def isOwnedBy(user: User): Boolean =
    val examToCheck = if parent == null then this else parent
    examToCheck.examOwners.asScala.exists(_ == user)

  override def compare(other: Exam): Int = created.compareTo(other.created)

  override def equals(o: Any): Boolean = o match
    case e: Exam => this.id == e.id
    case _       => false

  override def hashCode: Int = id.toInt

object Exam:
  type State          = ExamState
  type Implementation = ExamImplementation

  private val Df = new DecimalFormat("#.##", new DecimalFormatSymbols(Locale.US))

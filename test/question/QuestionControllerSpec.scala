// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package question

import base.BaseIntegrationSpec
import database.EbeanQueryExtensions
import io.ebean.DB
import models.questions.{ClaimChoiceOptionType, Question, QuestionType}
import models.sections.{ExamSection, ExamSectionQuestion}
import models.user.User
import play.api.http.Status
import play.api.libs.json.*
import play.api.mvc.{Result, Session}
import play.api.test.Helpers.*

import scala.jdk.CollectionConverters.*

class QuestionControllerSpec extends BaseIntegrationSpec with EbeanQueryExtensions:

  "QuestionController" when:
    "adding essay question to exam" should:
      "create, update and add question successfully" in:
        val (user, session) = runIO(loginAsTeacher())
        // Setup
        val examId    = 1L
        val sectionId = 1L

        val section = DB.find(classOf[ExamSection], sectionId)
        section must not be null
        val sectionQuestionCount = section.sectionQuestions.size

        val draft = Json.obj(
          "type"                  -> "EssayQuestion",
          "question"              -> "What is love?",
          "defaultMaxScore"       -> 2,
          "defaultEvaluationType" -> "Points",
          "questionOwners"        -> Json.arr(Json.obj("id" -> JsNumber(BigDecimal(user.id))))
        )

        // Create draft
        val createResult =
          runIO(makeRequest(POST, "/app/questions", Some(draft), session = session))
        statusOf(createResult).must(be(Status.OK))
        val createJson      = contentAsJsonOf(createResult)
        val questionId      = (createJson \ "id").as[Long]
        val createdQuestion = DB.find(classOf[Question], questionId)
        createdQuestion.`type` must be(QuestionType.EssayQuestion)

        // Update it
        val update = Json.obj(
          "type"                  -> "EssayQuestion",
          "question"              -> "What is love now?",
          "defaultMaxScore"       -> 3,
          "defaultEvaluationType" -> "Selection",
          "questionOwners"        -> Json.arr(Json.obj("id" -> JsNumber(BigDecimal(user.id))))
        )
        val updateResult = runIO(put(s"/app/questions/$questionId", update, session = session))
        statusOf(updateResult).must(be(Status.OK))
        val updateJson        = contentAsJsonOf(updateResult)
        val updatedQuestionId = (updateJson \ "id").as[Long]

        // Add to exam
        val addToExamData = Json.obj("sequenceNumber" -> 0)
        val addResult = runIO(
          makeRequest(
            POST,
            s"/app/exams/$examId/sections/$sectionId/questions/$updatedQuestionId",
            Some(addToExamData),
            session = session
          )
        )
        statusOf(addResult).must(be(Status.OK))
        val sectionJson      = contentAsJsonOf(addResult)
        val sectionQuestions = (sectionJson \ "sectionQuestions").as[JsArray]
        sectionQuestions.value must have size (sectionQuestionCount + 1)

        // Check that section now has a reference to the original question
        val examSectionQuestion =
          DB.find(classOf[ExamSectionQuestion]).where().eq(
            "question.id",
            updatedQuestionId
          ).findOne()
        examSectionQuestion must not be null

    "working with weighted multiple choice questions" should:
      "add option to weighted multiple choice question" in:
        val q               = getQuestionWithOwnership
        val (user, session) = runIO(loginAsTeacher())
        assertExamSectionQuestion(q, 4.0, Seq(2.0, 2.0, -2.0), -2.0)

        // Add new option to question
        val updatedQuestion =
          addNewOption(q, Some(0.75), Seq(1.0, 1.0, -1.0, 0.75), -1.0, user, session)

        assertExamSectionQuestion(updatedQuestion, 4, Seq(1.46, 1.46, -2.0, 1.08), -2.0)

      "add null score option to weighted multiple choice question" in:
        val q               = getQuestionWithOwnership
        val (user, session) = runIO(loginAsTeacher())
        assertExamSectionQuestion(q, 4.0, Seq(2.0, 2.0, -2.0), -2.0)

        // Add new option to question
        val updatedQuestion =
          addNewOption(q, None, Seq(1.0, 1.0, -1.0, Double.NaN), -1.0, user, session)

        assertExamSectionQuestion(updatedQuestion, 4.0, Seq(2.0, 2.0, -2.0, 0.0), -2.0)

      "add negative option to weighted multiple choice question" in:
        val q               = getQuestionWithOwnership
        val (user, session) = runIO(loginAsTeacher())
        assertExamSectionQuestion(q, 4.0, Seq(2.0, 2.0, -2.0), -2.0)

        // Add new option to question
        val updatedQuestion =
          addNewOption(q, Some(-0.73), Seq(1.0, 1.0, -1.0, -0.73), -1.73, user, session)

        assertExamSectionQuestion(updatedQuestion, 4.0, Seq(2.0, 2.0, -1.16, -0.84), -2.0)

      "delete option from weighted multiple choice question" in:
        val q               = getQuestionWithOwnership
        val (user, session) = runIO(loginAsTeacher())
        // Add new option to question and then delete it
        assertExamSectionQuestion(q, 4.0, Seq(2.0, 2.0, -2.0), -2.0)
        val questionWithNewOption =
          addNewOption(q, Some(0.75), Seq(1.0, 1.0, -1.0, 0.75), -1.0, user, session)
        assertExamSectionQuestion(
          questionWithNewOption,
          4.0,
          Seq(1.46, 1.46, -2.0, 1.08),
          -2.0
        )

        deleteAddedOption(questionWithNewOption, user, session)

        val finalQuestion = DB.find(classOf[Question], questionWithNewOption.id)
        finalQuestion must not be null
        finalQuestion.options.size must be(3)
        assertExamSectionQuestion(finalQuestion, 4.0, Seq(2.0, 2.0, -2.0), -2.0)

      "delete negative option from weighted multiple choice question" in:
        val q               = getQuestionWithOwnership
        val (user, session) = runIO(loginAsTeacher())
        // Add new option to question and then delete it
        assertExamSectionQuestion(q, 4.0, Seq(2.0, 2.0, -2.0), -2.0)
        val questionWithNewOption =
          addNewOption(q, Some(-0.5), Seq(1.0, 1.0, -1.0, -0.5), -1.5, user, session)
        assertExamSectionQuestion(
          questionWithNewOption,
          4.0,
          Seq(2.0, 2.0, -1.33, -0.67),
          -2.0
        )

        deleteAddedOption(questionWithNewOption, user, session)

        val finalQuestion = DB.find(classOf[Question], questionWithNewOption.id)
        finalQuestion must not be null
        finalQuestion.options.size must be(3)
        assertExamSectionQuestion(finalQuestion, 4.0, Seq(2.0, 2.0, -2.0), -2.0)

    "exporting questions" should:
      def exportableQuestionIds: Seq[java.lang.Long] =
        DB.find(classOf[Question])
          .list
          .filter(q =>
            q.`type` != QuestionType.ClaimChoiceQuestion && q.`type` != QuestionType.ClozeTestQuestion
          )
          .map(_.id)
          .toSeq

      def exportRequest(ids: JsArray, session: Session): Result =
        runIO(
          makeRequest(
            POST,
            "/app/questions/export",
            Some(Json.obj("params" -> Json.obj("ids" -> ids))),
            session = session
          )
        )

      "export questions to Moodle format" in:
        val (_, session) = runIO(loginAsTeacher())
        val questionIds  = exportableQuestionIds
        questionIds must not be empty

        val result =
          exportRequest(JsArray(questionIds.map(id => JsNumber(BigDecimal(id)))), session)
        statusOf(result).must(be(Status.OK))

        val content = contentAsStringOf(result)
        content must include("<quiz>")
        content.split("<question ").length - 1 must be(questionIds.size)

      // The response is chunked, so a failed export still returns OK with an empty body
      "export questions when ids are given as strings" in:
        val (_, session) = runIO(loginAsTeacher())
        val questionIds  = exportableQuestionIds

        val result = exportRequest(JsArray(questionIds.map(id => JsString(id.toString))), session)
        statusOf(result).must(be(Status.OK))

        val content = contentAsStringOf(result)
        content must include("<quiz>")
        content.split("<question ").length - 1 must be(questionIds.size)

    "adding question owners" should:
      "reject question ids that are not numbers" in:
        val (user, session) = runIO(loginAsTeacher())
        val body            = Json.obj("questionIds" -> "1,abc")
        val result = runIO(
          makeRequest(POST, s"/app/questions/owner/${user.id}", Some(body), session = session)
        )
        statusOf(result).must(be(Status.BAD_REQUEST))

    "working with claim choice questions" should:
      "create and update claim choice question" in:
        val (user, session) = runIO(loginAsTeacher())
        val correctOption =
          createClaimChoiceOptionJson("Oikea", 1.0, correct = true, "CorrectOption")
        val incorrectOption =
          createClaimChoiceOptionJson("Väärä", -1.0, correct = false, "IncorrectOption")
        val skipOption = createClaimChoiceOptionJson("EOS", 0.0, correct = false, "SkipOption")

        val options = JsArray(Seq(correctOption, incorrectOption, skipOption))
        val draft   = createClaimChoiceQuestionJson("<p>Testikysymys</p>", options, user.id)

        val createResult =
          runIO(makeRequest(POST, "/app/questions", Some(draft), session = session))
        statusOf(createResult).must(be(Status.OK))

        val saved = parseQuestionFromResponse(createResult)
        saved.`type` must be(QuestionType.ClaimChoiceQuestion)
        saved.options.size must be(3)

        val hasCorrectAnswer = saved.options.asScala.exists { o =>
          o.claimChoiceType == ClaimChoiceOptionType.CorrectOption &&
          o.option == "Oikea" &&
          math.abs(o.defaultScore.doubleValue - 1.0) < 0.01
        }
        val hasIncorrectAnswer = saved.options.asScala.exists { o =>
          o.claimChoiceType == ClaimChoiceOptionType.IncorrectOption &&
          o.option == "Väärä" &&
          math.abs(o.defaultScore.doubleValue - -1.0) < 0.01
        }
        val hasSkipAnswer = saved.options.asScala.exists { o =>
          o.claimChoiceType == ClaimChoiceOptionType.SkipOption &&
          o.option == "EOS" &&
          math.abs(o.defaultScore.doubleValue - 0.0) < 0.01
        }

        (hasCorrectAnswer && hasIncorrectAnswer && hasSkipAnswer) must be(true)

        // Update the question
        val correctOptionUpdated =
          createClaimChoiceOptionJson("Oikea, muokattu", 2.0, correct = true, "CorrectOption")
        val modifiedOptions = JsArray(Seq(correctOptionUpdated, incorrectOption, skipOption))
        val updatedQuestion =
          createClaimChoiceQuestionJson(
            "<p>Testi väittämä-kysymys, muokattu</p>",
            modifiedOptions,
            user.id
          )

        val updateResult =
          runIO(put(s"/app/questions/${saved.id}", updatedQuestion, session = session))
        statusOf(updateResult).must(be(Status.OK))

        val updated = parseQuestionFromResponse(updateResult)
        updated.options.size must be(3)
        updated.question must be("<p>Testi väittämä-kysymys, muokattu</p>")

        val hasModifiedOption = updated.options.asScala.exists { o =>
          o.option == "Oikea, muokattu" &&
          math.abs(o.defaultScore.doubleValue - 2.0) < 0.01 &&
          o.claimChoiceType == ClaimChoiceOptionType.CorrectOption
        }
        hasModifiedOption must be(true)

      "reject empty claim choice question options" in:
        val (user, session) = runIO(loginAsTeacher())
        val options         = JsArray()
        val draft           = createClaimChoiceQuestionJson("Testikysymys", options, user.id)

        val result = runIO(makeRequest(POST, "/app/questions", Some(draft), session = session))
        statusOf(result).must(be(Status.BAD_REQUEST))

      "validate claim choice options correctly" in:
        val (user, session) = runIO(loginAsTeacher())
        // Create set of different kind of possible options
        val correct = createClaimChoiceOptionJson("Oikea", 1.0, correct = true, "CorrectOption")
        val correctWithError =
          createClaimChoiceOptionJson("Oikea", -1.0, correct = true, "CorrectOption")
        val incorrect =
          createClaimChoiceOptionJson("Väärä", -1.0, correct = false, "IncorrectOption")
        val incorrectWithError =
          createClaimChoiceOptionJson("Väärä", 1.0, correct = false, "IncorrectOption")
        val skip = createClaimChoiceOptionJson("EOS", 0.0, correct = false, "SkipOption")

        // Create invalid sets of options
        val invalidOptionSets = Seq(
          JsArray(Seq(correctWithError, incorrect, skip)),
          JsArray(Seq(correct, incorrectWithError, skip)),
          JsArray(Seq(correct, incorrect)),
          JsArray(Seq(correct, correct, incorrect, skip)),
          JsArray(Seq(correct, correct, skip))
        )

        val drafts = invalidOptionSets.map(options =>
          createClaimChoiceQuestionJson("Virheellinen testikysymys", options, user.id)
        )

        // Test that all sets of invalid options return bad request code
        drafts.foreach { draft =>
          val result = runIO(makeRequest(POST, "/app/questions", Some(draft), session = session))
          statusOf(result).must(be(Status.BAD_REQUEST))
        }

    "copying questions" should:
      "copy an owned question" in:
        val q            = getQuestionWithOwnership
        val (_, session) = runIO(loginAsTeacher())
        val result       = runIO(makeRequest(POST, s"/app/question/${q.id}", session = session))
        statusOf(result).must(be(Status.OK))
        val copyId = (contentAsJsonOf(result) \ "id").as[Long]
        copyId must not be q.id
        DB.find(classOf[Question], copyId).question must startWith("<p>**COPY**</p>")

      "return not found for a nonexistent question" in:
        val (_, session) = runIO(loginAsTeacher())
        val result       = runIO(makeRequest(POST, "/app/question/987654321", session = session))
        statusOf(result).must(be(Status.NOT_FOUND))

      "return forbidden for an unshared question the teacher does not own" in:
        val q               = getQuestionWithOwnership
        val (user, session) = runIO(loginAsTeacher())
        q.questionOwners.removeIf(_.id == user.id)
        q.shared = false
        q.update()
        val result = runIO(makeRequest(POST, s"/app/question/${q.id}", session = session))
        statusOf(result).must(be(Status.FORBIDDEN))

    // Helper methods
    /** Fetch the test question fresh from DB and ensure teacher ownership is set up. This avoids
      * test isolation issues where question owners might be cleared between tests.
      */
    "working with LTI questions" should:
      def ltiDraft(user: User, tool: Option[String], custom: JsObject): JsObject =
        Json.obj(
          "type"                  -> "LtiQuestion",
          "question"              -> "Solve the exercise in Moodle",
          "defaultMaxScore"       -> 5,
          "defaultEvaluationType" -> "Points",
          "ltiCustom"             -> custom,
          "questionOwners"        -> Json.arr(Json.obj("id" -> JsNumber(BigDecimal(user.id))))
        ) ++ tool.fold(Json.obj())(t => Json.obj("ltiTool" -> t))

      def create(body: JsObject, session: Session): Result =
        runIO(makeRequest(POST, "/app/questions", Some(body), session = session))

      // conf/integrationtest.conf registers the `moodle` tool, requiring the parameter `id`.
      "save the tool and only the parameters it declares" in:
        val (user, session) = runIO(loginAsTeacher())
        val result = create(
          ltiDraft(user, Some("moodle"), Json.obj("id" -> " r-1 ", "course_slug" -> "x")),
          session
        )
        statusOf(result).must(be(Status.OK))
        val question = DB.find(classOf[Question], (contentAsJsonOf(result) \ "id").as[Long])
        question.ltiTool must be("moodle")
        question.ltiCustomParameters must be(Map("id" -> "r-1"))

      "keep the tool and parameters through an update" in:
        val (user, session) = runIO(loginAsTeacher())
        val id = (contentAsJsonOf(
          create(ltiDraft(user, Some("moodle"), Json.obj("id" -> "r-1")), session)
        ) \ "id").as[Long]
        val update = ltiDraft(user, Some("moodle"), Json.obj("id" -> "r-2"))
        statusOf(runIO(put(s"/app/questions/$id", update, session = session))).must(
          be(Status.OK)
        )
        DB.find(classOf[Question], id).ltiCustomParameters must be(Map("id" -> "r-2"))

      "reject a tool that is not configured" in:
        val (user, session) = runIO(loginAsTeacher())
        Seq(Some("removed-tool"), None).foreach { tool =>
          val result = create(ltiDraft(user, tool, Json.obj("id" -> "r-1")), session)
          withClue(s"tool $tool: ")(statusOf(result).must(be(Status.BAD_REQUEST)))
          contentAsStringOf(result) must include("i18n_lti_tool_not_configured")
        }

      "reject a question missing a parameter its tool requires" in:
        val (user, session) = runIO(loginAsTeacher())
        val result          = create(ltiDraft(user, Some("moodle"), Json.obj("id" -> " ")), session)
        statusOf(result).must(be(Status.BAD_REQUEST))
        contentAsStringOf(result) must include("i18n_lti_parameters_missing")

      "not store LTI fields on other question types" in:
        val (user, session) = runIO(loginAsTeacher())
        val essay = ltiDraft(user, Some("moodle"), Json.obj("id" -> "r-1")) ++
          Json.obj("type" -> "EssayQuestion")
        val result = create(essay, session)
        statusOf(result).must(be(Status.OK))
        val question = DB.find(classOf[Question], (contentAsJsonOf(result) \ "id").as[Long])
        question.ltiTool must be(null)
        question.ltiCustom must be(null)

  private def getQuestionWithOwnership: Question =
    ensureTestDataLoaded()
    val q = DB
      .find(classOf[Question])
      .fetch("questionOwners")
      .list
      .find(q =>
        q.question.contains(
          "Kumpi vai kampi"
        ) && q.`type` == QuestionType.WeightedMultipleChoiceQuestion
      )
      .getOrElse(fail("Question not found"))
    DB.find(classOf[User]).where().eq("eppn", "teacher@funet.fi").find match
      case Some(teacher) =>
        if !q.questionOwners.contains(teacher) then
          q.questionOwners.add(teacher)
          q.update()
        q
      case None => fail("Teacher user not found")

  private def deleteAddedOption(
      question: Question,
      user: User,
      session: play.api.mvc.Session
  ): Unit =
    // Ids come from a sequence Ebean prefetches in batches, so they need not follow insert order
    def idOf(text: String) =
      question.options.asScala.find(_.option == text).getOrElse(fail(s"No option $text")).id
    val json = Json.obj(
      "id"       -> JsNumber(BigDecimal(question.id)),
      "type"     -> "WeightedMultipleChoiceQuestion",
      "question" -> question.question,
      "options" -> JsArray(
        Seq(
          Json.obj(
            "id"           -> JsNumber(BigDecimal(idOf("Kumpi"))),
            "defaultScore" -> 1.0,
            "option"       -> "Kumpi"
          ),
          Json.obj(
            "id"           -> JsNumber(BigDecimal(idOf("Kampi"))),
            "defaultScore" -> 1.0,
            "option"       -> "Kampi"
          ),
          Json.obj(
            "id"           -> JsNumber(BigDecimal(idOf("Molemmat"))),
            "defaultScore" -> -1.0,
            "option"       -> "Molemmat"
          )
        )
      ),
      "questionOwners" -> JsArray(Seq(Json.obj("id" -> JsNumber(BigDecimal(user.id)))))
    )

    val result = runIO(put(s"/app/questions/${question.id}", json, session = session))
    statusOf(result).must(be(Status.OK))

  private def addNewOption(
      question: Question,
      defaultScore: Option[Double],
      expectedDefaultScores: Seq[Double],
      minDefaultScore: Double,
      user: User,
      session: play.api.mvc.Session
  ): Question =
    val options = question.options.asScala.toList.sortBy(_.id)

    val newOptionJson = defaultScore match
      case Some(score) => Json.obj("defaultScore" -> score, "option" -> "Uusi")
      case None        => Json.obj("option" -> "Uusi") // No defaultScore field for null

    val json = Json.obj(
      "id"                          -> JsNumber(question.id.longValue()),
      "type"                        -> "WeightedMultipleChoiceQuestion",
      "question"                    -> question.question,
      "defaultNegativeScoreAllowed" -> true,
      "options" -> JsArray(
        Seq(
          Json.obj(
            "id"           -> JsNumber(options.head.id.longValue()),
            "defaultScore" -> 1.0,
            "option"       -> "Kumpi"
          ),
          Json.obj(
            "id"           -> JsNumber(options(1).id.longValue()),
            "defaultScore" -> 1.0,
            "option"       -> "Kampi"
          ),
          Json.obj(
            "id"           -> JsNumber(options(2).id.longValue()),
            "defaultScore" -> -1.0,
            "option"       -> "Molemmat"
          ),
          newOptionJson
        )
      ),
      "questionOwners" -> JsArray(Seq(Json.obj("id" -> JsNumber(user.id.longValue()))))
    )

    val result = runIO(put(s"/app/questions/${question.id}", json, session = session))
    statusOf(result).must(be(Status.OK))

    val saved = DB.find(classOf[Question], question.id)
    saved must not be null
    saved.options.size must be(4)
    saved.getMinDefaultScore must be(minDefaultScore +- 0.01)

    // Matched by text: the new option's id need not be the highest (see deleteAddedOption)
    val defaultScores = Seq("Kumpi", "Kampi", "Molemmat", "Uusi").map(text =>
      saved.options.asScala.find(_.option == text).getOrElse(fail(s"No option $text")).defaultScore
    )
    // Handle NaN comparison specially
    expectedDefaultScores.zip(defaultScores).foreach { case (expected, actual) =>
      if (expected.isNaN) Option(actual).forall(_ == 0.0) must be(true)
      else if (actual != null)
        actual.doubleValue must be(expected +- 0.01) // Allow small floating point differences
      else fail(s"Expected $expected but got null")
    }

    saved

  private def assertExamSectionQuestion(
      question: Question,
      maxScore: Double,
      expectedScores: Seq[Double],
      minScore: Double
  ): Unit =
    val examSectionQuestions = question.examSectionQuestions
    examSectionQuestions.size must be(1)

    val esq = examSectionQuestions.iterator().next()
    esq.options.size must be(expectedScores.length)
    esq.getMinScore.doubleValue must be(minScore +- 0.01)
    esq.getMaxAssessedScore.doubleValue must be(maxScore +- 0.01)

    // In option text order rather than by id, which need not follow insert order
    val textOrder = Seq("Kumpi", "Kampi", "Molemmat", "Uusi")
    val scores = esq.options.asScala.toList
      .sortBy(o => textOrder.indexOf(o.option.option))
      .map(_.score)
    expectedScores.zip(scores).foreach { case (expected, actual) =>
      if (expected.isNaN) Option(actual).forall(_.isNaN) must be(true)
      else if (actual != null)
        actual.doubleValue must be(expected +- 0.01) // Allow small floating point differences
      else fail(s"Expected $expected but got null")
    }

  private def parseQuestionFromResponse(result: Result): Question =
    val responseJson = contentAsJsonOf(result)
    val questionId   = (responseJson \ "id").as[Long]
    DB.find(classOf[Question], questionId)

  private def createClaimChoiceOptionJson(
      option: String,
      score: Double,
      correct: Boolean,
      optionType: String
  ): JsObject =
    Json.obj(
      "option"          -> option,
      "defaultScore"    -> score,
      "correctOption"   -> correct,
      "claimChoiceType" -> optionType
    )

  private def createClaimChoiceQuestionJson(
      questionText: String,
      options: JsArray,
      userId: Long
  ): JsObject =
    Json.obj(
      "type"           -> "ClaimChoiceQuestion",
      "question"       -> questionText,
      "options"        -> options,
      "questionOwners" -> JsArray(Seq(Json.obj("id" -> JsNumber(BigDecimal(userId)))))
    )

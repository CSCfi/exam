// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package functional

import base.BaseIntegrationSpec
import com.typesafe.config.{Config, ConfigFactory}
import services.config.ConfigReaderImpl
import services.file.FileHandler
import services.xml.{MoodleXmlImporter, MoodleXmlImporterImpl}

import java.nio.file.{Files, Path}
import scala.jdk.CollectionConverters.*

class MoodleImporterSpec extends BaseIntegrationSpec:

  private lazy val moodleXmlImporter = app.injector.instanceOf(classOf[MoodleXmlImporter])

  private def importer(newFeatures: Boolean): MoodleXmlImporter =
    val config = ConfigFactory
      .parseString(s"exam.multichoice.features.640.on = $newFeatures")
      .withFallback(app.injector.instanceOf(classOf[Config]))
    new MoodleXmlImporterImpl(
      app.injector.instanceOf(classOf[FileHandler]),
      new ConfigReaderImpl(config)
    )

  "MoodleXmlImporter" when:
    "importing essay questions" should:
      "import essay question successfully" in:
        val (user, session) = runIO(loginAsAdmin())
        val content         = Files.readString(Path.of("test/resources/essay-quiz.xml"))

        val report    = moodleXmlImporter.convert(content, user)
        val questions = report._1
        val errors    = report._2

        questions must have size 1
        questions.head.tags must have size 2
        errors must be(empty)

      "import essay question with plain text successfully" in:
        val (user, session) = runIO(loginAsAdmin())
        val content         = Files.readString(Path.of("test/resources/essay-quiz2.xml"))

        val report    = moodleXmlImporter.convert(content, user)
        val questions = report._1
        val errors    = report._2

        questions must have size 1
        questions.head.tags must have size 2
        errors must be(empty)

    "importing multiple choice questions" should:
      "import multichoice question successfully" in:
        val (user, session) = runIO(loginAsAdmin())
        val content         = Files.readString(Path.of("test/resources/multichoice-quiz.xml"))

        val report    = moodleXmlImporter.convert(content, user)
        val questions = report._1
        val errors    = report._2

        questions must have size 1
        questions.head.options must have size 4
        errors must be(empty)

      "import weighted multichoice question successfully" in:
        val (user, session) = runIO(loginAsAdmin())
        val content = Files.readString(Path.of("test/resources/weighted-multichoice-quiz.xml"))

        val report    = moodleXmlImporter.convert(content, user)
        val questions = report._1
        val errors    = report._2

        questions must have size 1
        questions.head.options must have size 4
        errors must be(empty)

    "importing option shuffling with the 6.4 multichoice features on" should:
      "turn shuffling on when the file asks for it" in:
        val (user, _) = runIO(loginAsAdmin())
        val content   = Files.readString(Path.of("test/resources/multichoice-quiz.xml"))

        val (questions, errors) = importer(newFeatures = true).convert(content, user)

        errors must be(empty)
        questions.head.defaultOptionShufflingOn must be(true)

      "turn shuffling off when the file says so" in:
        val (user, _) = runIO(loginAsAdmin())
        val content = Files
          .readString(Path.of("test/resources/weighted-multichoice-quiz.xml"))
          .replace("<shuffleanswers>true</shuffleanswers>", "<shuffleanswers>0</shuffleanswers>")

        val (questions, errors) = importer(newFeatures = true).convert(content, user)

        errors must be(empty)
        questions.head.defaultOptionShufflingOn must be(false)

      "turn shuffling on when the file does not say" in:
        val (user, _) = runIO(loginAsAdmin())
        val content = Files
          .readString(Path.of("test/resources/multichoice-quiz.xml"))
          .replace("<shuffleanswers>true</shuffleanswers>", "")

        val (questions, errors) = importer(newFeatures = true).convert(content, user)

        errors must be(empty)
        questions.head.defaultOptionShufflingOn must be(true)

    "importing option shuffling with the 6.4 multichoice features off" should:
      "turn shuffling on even when the file says otherwise" in:
        val (user, _) = runIO(loginAsAdmin())
        val content = Files
          .readString(Path.of("test/resources/weighted-multichoice-quiz.xml"))
          .replace("<shuffleanswers>true</shuffleanswers>", "<shuffleanswers>0</shuffleanswers>")

        val (questions, errors) = importer(newFeatures = false).convert(content, user)

        errors must be(empty)
        questions.head.defaultOptionShufflingOn must be(true)

    "importing tags" should:
      "reuse a lower-case tag for a capitalised one on a later import" in:
        val (user, _) = runIO(loginAsAdmin())
        val content = Files
          .readString(Path.of("test/resources/essay-quiz.xml"))
          .replace("<text>tagi1</text>", "<text>Tagi1</text>")

        val (first, firstErrors)   = moodleXmlImporter.convert(content, user)
        val (second, secondErrors) = moodleXmlImporter.convert(content, user)

        firstErrors must be(empty)
        secondErrors must be(empty)
        val firstIds  = first.head.tags.asScala.map(_.id).toSet
        val secondIds = second.head.tags.asScala.map(_.id).toSet
        secondIds must be(firstIds)
        first.head.tags.asScala.map(_.name).toSet must be(Set("tagi1", "tagi2"))

      "merge tags that differ only in case within a question" in:
        val (user, _) = runIO(loginAsAdmin())
        val content = Files
          .readString(Path.of("test/resources/essay-quiz.xml"))
          .replace("<text>tagi1</text>", "<text>Tagi2</text>")

        val (questions, errors) = moodleXmlImporter.convert(content, user)

        errors must be(empty)
        questions.head.tags.asScala.map(_.name) must be(Seq("tagi2"))

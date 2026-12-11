// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package services.xml

import database.EbeanPaths.path
import database.EbeanQueryExtensions
import io.ebean.DB
import models.attachment.Attachment
import models.questions.QuestionEvaluationType
import models.questions.QuestionType
import models.questions.{MultipleChoiceOption, Question, Tag}
import models.user.User
import org.apache.commons.compress.archivers.tar.*
import org.apache.commons.compress.compressors.CompressorStreamFactory
import org.jsoup.Jsoup
import org.jsoup.nodes.{Element, TextNode}
import play.api.Logging
import services.config.ConfigReader
import services.file.FileHandler

import java.io.{BufferedOutputStream, File}
import java.nio.file.{Files, Path}
import java.util.Base64
import javax.inject.Inject
import scala.util.control.NonFatal
import scala.xml.*

class MoodleXmlImporterImpl @Inject() (fileHandler: FileHandler, configReader: ConfigReader)
    extends MoodleXmlImporter
    with EbeanQueryExtensions
    with Logging:

  import scala.jdk.CollectionConverters.*
  import scala.jdk.StreamConverters.*

  // Tag names are stored in lower case (as the question editor does), so look them up that way
  // too. Otherwise a second import of a capitalised tag misses the stored one and hits the
  // unique constraint on (name, creator).
  private def tags(src: Node, user: User): Seq[Tag] =
    (src \\ "tag" \ "text")
      .map(_.text.trim.toLowerCase.take(32)) // max tag length in exam
      .filter(_.nonEmpty)
      .distinct
      .map(name =>
        DB
          .find(classOf[Tag])
          .where
          .eq(path[Tag]("name"), name)
          .eq(path[Tag]("creator"), user)
          .list match
          case h :: _ => h
          case _ =>
            val t = new Tag
            t.name = name
            t.creator = user
            t
      )

  private def copyFile(srcFile: Path, id: Long) =
    val newFilePath = fileHandler.createFilePath("question", id.toString)
    fileHandler.copyFile(srcFile, new File(newFilePath))
    newFilePath

  private def files(src: Node) =
    (src \\ "file").map(n =>
      val (name, data) = (n \@ "name", n.text)
      val bytes        = Base64.getDecoder.decode(data)
      val ct           = Files.probeContentType(Path.of(name))
      val file         = Files.createTempFile("moodle-attachment", ".tmp")
      Files.write(file, bytes)
      (ct, file, name)
    )

  private def zip(files: Seq[(String, Path, String)]) =
    val tarball = File.createTempFile("moodle-attachments", ".tar.gz").toPath
    val out     = Files.newOutputStream(tarball)
    val bufOut  = new BufferedOutputStream(out)
    val gzOut =
      new CompressorStreamFactory()
        .createCompressorOutputStream(CompressorStreamFactory.GZIP, bufOut)
    val aos = new TarArchiveOutputStream(gzOut)
    aos.setLongFileMode(TarArchiveOutputStream.LONGFILE_POSIX)
    files.foreach(file =>
      val entry = new TarArchiveEntry(file._2.toFile, file._3)
      aos.putArchiveEntry(entry)
      Files.copy(file._2, aos)
      aos.closeArchiveEntry()
    )
    aos.finish()
    aos.close()
    ("application/gzip", tarball, "attachments.tar.gz")

  private def attachment(src: Node, id: Long): Option[Attachment] =
    files(src) match
      case Nil => None
      case files =>
        val (ct, path, name) = if files.length > 1 then zip(files) else files.head
        val newFilePath      = copyFile(path, id)
        Some(fileHandler.createNew(name, ct, newFilePath))

  private def parseFileName(el: Element, attr: String): String =
    s"[Attachment: ${el.attr(attr).dropWhile(_ != '/').tail}]"

  private def parseMedia(html: String, selector: String, attr: String)(
      ff: Element => Boolean
  ): String =
    val doc      = Jsoup.parse(html)
    val elements = doc.select(selector).stream.toScala(List).filter(ff)
    def sourceFn: Element => Element = selector match
      case "audio" | "video" => _.select("source").first
      case "img" | "a"       => identity
    elements.foreach(el => el.replaceWith(new TextNode(parseFileName(sourceFn(el), attr))))
    doc.body.children.toString

  private def stripAttachmentTags(src: String): String =
    val anchorFilter: Element => Boolean = _.attr("href").contains("@@PLUGINFILE@@")
    val mediaFilter: Element => Boolean  = _ => true
    Seq(
      ("img", "src", mediaFilter),
      ("video", "src", mediaFilter),
      ("audio", "src", mediaFilter),
      ("a", "href", anchorFilter)
    ).foldLeft(src) { case (html, (el, attr, fn)) =>
      parseMedia(html, el, attr)(fn)
    }

  private def isHtml(text: String): Boolean =
    val htmlTagPattern = """<[^>]+>""".r
    htmlTagPattern.findFirstIn(text).isDefined

  private def convertCommon(src: Node, user: User, mode: String): Question =
    val srcText  = src \ "questiontext"
    val format   = srcText.head.attribute("format").get.text
    val textNode = srcText \ "text"
    val questionText = format match
      case "html" if isHtml(textNode.text) => textNode.text
      case _                               => "<p>" + textNode.text + "</p>"
    val question = new Question
    question.question = stripAttachmentTags(questionText)
    question.tags = tags(src, user).asJava
    question.setCreatorWithDate(user)
    question.setModifierWithDate(user)
    question.questionOwners = Set(user).asJava
    val questionType = mode match
      case "essay"                => QuestionType.EssayQuestion
      case "multichoice"          => QuestionType.MultipleChoiceQuestion
      case "weighted-multichoice" => QuestionType.WeightedMultipleChoiceQuestion
    question.`type` = questionType
    question.state = "SAVED"
    question.save()
    attachment(src, question.id) match
      case Some(a) =>
        question.attachment = a
        question.save()
        question
      case None => question

  private def convertEssay(src: Node, user: User): Question =
    val question = convertCommon(src, user, mode = "essay")
    val score    = (src \ "defaultgrade").text.toDouble
    question.defaultMaxScore = score
    question.defaultEvaluationType = QuestionEvaluationType.Points
    question.update()
    question

  private def optionText(src: Node): String =
    src.attribute("format").get.text match
      case "html" => Jsoup.parse((src \ "text").text).text()
      case _      => (src \ "text").text

  private def convertOption(src: Node): MultipleChoiceOption =
    val isCorrect = src.attribute("fraction").get.text.toDouble == 100d
    val option    = new MultipleChoiceOption
    option.option = optionText(src)
    option.correctOption = isCorrect
    option

  private def convertWeightedOption(src: Node, maxScore: Double): MultipleChoiceOption =
    val fraction = src.attribute("fraction").get.text.toDouble
    val score    = fraction / 100 * maxScore
    val option   = new MultipleChoiceOption
    option.option = optionText(src)
    option.defaultScore = score
    option

  private def convertNonWeightedMultiChoice(src: Node, question: Question): Question =
    // question should have a single <answer> with fraction 100, others should have fraction zero
    val score = (src \ "defaultgrade").text.toDouble
    question.defaultMaxScore = score
    val (wrong, rest) = (src \ "answer").map(convertOption).span(!_.correctOption)
    // assert that there is only one correct option
    val checkedOptions = (wrong :+ rest.head) ++ rest.tail.map(o =>
      o.correctOption = false
      o
    )
    question.options = checkedOptions.asJava
    question.save()
    question.options.forEach(_.save())
    question

  private def convertWeightedMultiChoice(src: Node, question: Question): Question =
    val maxScore = (src \ "defaultgrade").text.toDouble
    val options  = (src \ "answer").map(node => convertWeightedOption(node, maxScore))
    question.options = options.asJava
    question.save()
    question.options.forEach(_.save())
    question

  // Without the 6.4 multichoice features the shuffle checkbox is hidden, so always shuffle as
  // 6.3 did. With them, follow Moodle (true/false or 1/0), which shuffles by default.
  private def shuffleAnswers(src: Node): Boolean =
    !configReader.areNewMultichoiceFeaturesEnabled ||
      ((src \ "shuffleanswers").text.trim.toLowerCase match
        case "false" | "0" => false
        case _             => true
      )

  private def convertMultiChoice(src: Node, user: User): Question =
    val question = src \ "single" match
      case s if s.nonEmpty && s.text == "true" =>
        convertNonWeightedMultiChoice(src, convertCommon(src, user, mode = "multichoice"))
      case _ =>
        convertWeightedMultiChoice(src, convertCommon(src, user, mode = "weighted-multichoice"))
    question.defaultOptionShufflingOn = shuffleAnswers(src)
    question.update()
    question

  private def convertQuestion(src: Node, user: User): ConversionResult =
    try
      src.attribute("type").get.text match
        case "essay" => ConversionResult(Some(convertEssay(src, user)), None, Some("essay"))
        case "multichoice" =>
          ConversionResult(Some(convertMultiChoice(src, user)), None, Some("multichoice"))
        case "category" => // some moodle oddity
          logger.debug("Skipping question of type \"category\" (not a question)")
          ConversionResult(None, None, Some("category"))
        case t =>
          logger.warn(s"unknown question type: $t")
          ConversionResult(None, Some(s"Unknown question type: $t"), Some(t))
    catch
      case NonFatal(e) =>
        logger.error(s"Error converting question: ${e.getMessage}", e)
        ConversionResult(None, Some(e.getMessage), src.attribute("type").map(_.text))

  override def convert(data: String, user: User): (Seq[Question], Seq[ConversionResult]) =
    val results = (XML.loadString(data) \ "question").map(convertQuestion(_, user))
    (results.flatMap(_.question), results.filter(_.error.isDefined))

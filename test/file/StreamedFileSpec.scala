// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package file

import org.apache.pekko.actor.ActorSystem
import org.apache.pekko.stream.scaladsl.Sink
import org.apache.pekko.util.ByteString
import org.scalatest.BeforeAndAfterAll
import org.scalatest.concurrent.ScalaFutures
import org.scalatest.matchers.must.Matchers
import org.scalatest.time.{Seconds, Span}
import org.scalatest.wordspec.AnyWordSpec
import services.file.StreamedFile

import java.io.OutputStream
import scala.concurrent.{ExecutionContext, Future}

class StreamedFileSpec extends AnyWordSpec with Matchers with ScalaFutures with BeforeAndAfterAll:

  private given system: ActorSystem             = ActorSystem("streamed-file")
  private given ec: ExecutionContext            = ExecutionContext.global
  override given patienceConfig: PatienceConfig = PatienceConfig(Span(10, Seconds))

  override def afterAll(): Unit = system.terminate()

  private def received(write: OutputStream => Unit): Future[ByteString] =
    StreamedFile.source("test")(write).runWith(Sink.fold(ByteString.empty)(_ ++ _))

  "A streamed file" should:
    "have everything that was written" in:
      val content = "x" * 200000
      received(_.write(content.getBytes)).futureValue.utf8String must be(content)

    "break if writing it fails" in:
      received { os =>
        os.write("half".getBytes)
        throw new IllegalStateException("failed")
      }.failed.futureValue.getMessage must include("Incomplete file")

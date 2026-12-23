// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package services.file

import org.apache.pekko.stream.scaladsl.{Source, StreamConverters}
import org.apache.pekko.util.ByteString
import play.api.Logging

import java.io.*
import java.util.concurrent.atomic.AtomicReference
import scala.concurrent.{ExecutionContext, Future}
import scala.util.control.NonFatal

/** Sends a file while it is being written */
object StreamedFile extends Logging:

  private val PipeSize = 64 * 1024

  /** What the given function writes. The response has started by the time writing fails, so an
    * error can't change its status. It breaks the download instead, as the user would otherwise get
    * a file that looks complete but isn't.
    */
  def source(name: String)(write: OutputStream => Unit)(using
      ec: ExecutionContext
  ): Source[ByteString, ?] =
    val failure = new AtomicReference[Option[Throwable]](None)
    val pos     = new PipedOutputStream()
    val pis     = new PipedInputStream(pos, PipeSize)
    Future {
      try write(pos)
      catch
        case NonFatal(e) =>
          logger.error(s"Failed to write $name", e)
          failure.set(Some(e))
      finally pos.close()
    }
    StreamConverters.fromInputStream(() => new FailingInputStream(pis, () => failure.get))

  /** Fails at the end of the stream if writing it did */
  private class FailingInputStream(in: InputStream, failure: () => Option[Throwable])
      extends FilterInputStream(in):

    override def read(): Int = checked(super.read())
    override def read(bytes: Array[Byte], offset: Int, length: Int): Int =
      checked(super.read(bytes, offset, length))

    private def checked(result: Int): Int =
      if result == -1 then failure().foreach(e => throw new IOException("Incomplete file", e))
      result

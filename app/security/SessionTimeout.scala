// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package security

import play.api.mvc.Session

import java.time.{Duration, Instant}
import scala.util.Try

/** A session ends after 30 minutes without activity. `since` holds the time of the last request,
  * renewed by `SystemFilter` on every response except the client's session poll.
  */
object SessionTimeout:
  val Timeout: Duration = Duration.ofMinutes(30)

  def expiresAt(since: String): Option[Instant] =
    Try(Instant.parse(since)).toOption.map(_.plus(Timeout))

  /** A logged-in session whose time is up, or whose `since` is missing or unreadable. */
  def isExpired(session: Session, now: Instant = Instant.now()): Boolean =
    session.get("id").isDefined &&
      session.get("since").flatMap(expiresAt).forall(_.isBefore(now))

// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package integration

import base.BaseIntegrationSpec
import play.api.http.Status

/** Machine-to-machine endpoints reject callers that have a user session (subjectNotPresent). */
class IntegrationSessionGuardSpec extends BaseIntegrationSpec:

  private val guardedPaths = Seq(
    "/integration/rooms",
    "/integration/exams/active",
    "/integration/record/2099-01-01",
    "/integration/iop/reservations/no-such-ref"
  )

  "Integration endpoints" when:
    "called without a session" should:
      "not be blocked by the session guard" in:
        ensureTestDataLoaded()
        guardedPaths.foreach { path =>
          val result = runIO(get(path))
          withClue(path)(statusOf(result) must not be Status.FORBIDDEN)
        }

    "called with a user session" should:
      "be forbidden" in:
        ensureTestDataLoaded()
        val (_, session) = runIO(loginAsStudent())
        guardedPaths.foreach { path =>
          val result = runIO(get(path, session = session))
          withClue(path)(statusOf(result) must be(Status.FORBIDDEN))
        }

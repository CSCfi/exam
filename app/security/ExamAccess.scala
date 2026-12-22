// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package security

import io.ebean.DB
import models.exam.Exam
import models.user.User

/** Who may read an exam's results in bulk: exports, reports and the attachment archive. */
object ExamAccess:

  def mayReadResults(exam: Exam, user: User): Boolean =
    user.isAdminOrSupport || exam.isInspectedOrCreatedOrOwnedBy(user)

  def mayReadResults(examId: Long, user: User): Boolean =
    Option(DB.find(classOf[Exam], examId)).exists(mayReadResults(_, user))

// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package security

import io.ebean.DB
import models.exam.Exam
import models.user.User

/** Who may read an exam's results in bulk: exports, reports and the attachment archive. */
object ExamAccess:

  /** Who may open a student's exam copy for review: its owners, creator and inspectors, admin and
    * support, and language inspectors once the copy is under language inspection.
    */
  def mayReview(copy: Exam, user: User): Boolean =
    user.isAdminOrSupport || copy.isChildInspectedOrCreatedOrOwnedBy(user) ||
      copy.isViewableForLanguageInspector(user)

  def mayReadResults(exam: Exam, user: User): Boolean =
    user.isAdminOrSupport || exam.isInspectedOrCreatedOrOwnedBy(user)

  def mayReadResults(examId: Long, user: User): Boolean =
    Option(DB.find(classOf[Exam], examId)).exists(mayReadResults(_, user))

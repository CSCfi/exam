// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package security

import io.ebean.DB
import models.user.{Role, User}
import play.api.libs.typedmap.TypedKey
import play.api.mvc.*
import play.api.mvc.Results.*

import javax.inject.Inject
import scala.concurrent.{ExecutionContext, Future}
import scala.util.Try

object Auth:
  val ATTR_USER: TypedKey[User]               = TypedKey[User]("authenticatedUser")
  val ATTR_PERMISSIONS: TypedKey[Set[String]] = TypedKey[Set[String]]("userPermissions")

  case class AuthenticatedAction @Inject() (override val parser: BodyParsers.Default)(implicit
      ec: BlockingIOExecutionContext
  ) extends ActionBuilderImpl(parser):
    override def invokeBlock[A](
        request: Request[A],
        block: Request[A] => Future[Result]
    ): Future[Result] =
      val failure =
        Future.successful(Unauthorized(s"Blocked unauthorized access to ${request.path}"))
      val attrs = request.session.data
      // The session is signed, but may predate a change in roles
      val userId = attrs.get("id").flatMap(_.toLongOption)
      val role   = attrs.get("role").flatMap(r => Role.Name.values.find(_.toString == r))
      (userId, role) match
        // SystemFilter already drops expired sessions; this covers any path it does not see
        case _ if SessionTimeout.isExpired(request.session) => failure
        case (Some(id), Some(loginRole)) =>
          Future {
            Option(DB.find(classOf[User], id))
          }(using executionContext).flatMap {
            case Some(user) =>
              user.loginRole = loginRole

              // Parse permissions from the session (comma-separated string)
              val permissions = request.session
                .get("permissions")
                .map(_.split(",").map(_.trim).filter(_.nonEmpty).toSet)
                .getOrElse(Set.empty[String])

              val enrichedRequest =
                request.addAttr(ATTR_USER, user).addAttr(ATTR_PERMISSIONS, permissions)

              block(enrichedRequest)
            case None => failure
          }(using executionContext)
        case _ => failure

  def authorized(roles: Seq[Role.Name])(implicit ec: ExecutionContext): ActionFilter[Request] =
    new ActionFilter[Request] {
      override def executionContext: ExecutionContext = ec

      override def filter[A](input: Request[A]): Future[Option[Result]] = Future.successful {
        // Try to use already-loaded user first (when used with authenticated)
        input.attrs.get(ATTR_USER) match
          case Some(user) if roles.contains(user.loginRole) => None
          case Some(_) =>
            Some(Forbidden("authentication failure"))
          case None =>
            // Fallback: check session directly (when used standalone)
            input.session.get("role").flatMap(r => Try(Role.Name.valueOf(r)).toOption) match
              case Some(role) if roles.contains(role) => None
              case _ => Some(Unauthorized("Authentication required"))
      }
    }

  /** Rejects requests made by a logged-in user, for machine-to-machine endpoints. Used without
    * AuthenticatedAction, so the user attribute is usually absent: the session decides.
    */
  def subjectNotPresent(implicit ec: ExecutionContext): ActionFilter[Request] =
    new ActionFilter[Request] {
      override def executionContext: ExecutionContext = ec
      override def filter[A](input: Request[A]): Future[Option[Result]] = Future.successful(
        Option.when(input.attrs.contains(ATTR_USER) || input.session.get("id").isDefined)(
          Forbidden("User session exists")
        )
      )
    }

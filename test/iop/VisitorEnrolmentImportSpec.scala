// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package iop

import base.BaseIntegrationSpec
import database.EbeanQueryExtensions
import helpers.RemoteServerHelper
import helpers.RemoteServerHelper.ServletDef
import io.ebean.DB
import jakarta.servlet.http.{HttpServlet, HttpServletRequest, HttpServletResponse}
import models.enrolment.{ExamEnrolment, Reservation}
import models.facility.ExamRoom
import models.iop.ExternalExam
import models.user.{Language, User}
import org.eclipse.jetty.server.Server
import org.scalatest.BeforeAndAfterAll
import play.api.http.Status
import services.exam.ExternalExamHandler

import java.time.Instant
import java.time.temporal.ChronoUnit.{HOURS, MINUTES}
import java.util.UUID
import scala.concurrent.duration.*
import scala.concurrent.{Await, Future}

/** A visiting student's first login imports the exam booked here from the home organisation. Two
  * logins at the same time (two windows, a restored browser session) used to import it twice.
  */
class VisitorEnrolmentImportSpec
    extends BaseIntegrationSpec
    with BeforeAndAfterAll
    with EbeanQueryExtensions:

  private val Visitor                = "visitor@other.org"
  private var server: Option[Server] = None

  /** Answers slowly, so that both imports are waiting for it at the same time */
  class SlowEnrolmentServlet extends HttpServlet:
    override def doGet(request: HttpServletRequest, response: HttpServletResponse): Unit =
      Thread.sleep(300)
      RemoteServerHelper.writeResponseFromFile(response, "test/resources/enrolment.json")

  override def beforeAll(): Unit =
    super.beforeAll()
    server = Some(
      RemoteServerHelper.createServer(
        31247,
        false,
        ServletDef.FromInstance(new SlowEnrolmentServlet()) -> List("/api/enrolments/*")
      )
    )

  override def afterAll(): Unit =
    try server.foreach(RemoteServerHelper.shutdownServer)
    finally super.afterAll()

  /** The generated test schema has a unique constraint the production schema does not */
  private def withoutUniqueReservation[A](block: => A): A =
    DB.sqlUpdate("ALTER TABLE exam_enrolment DROP CONSTRAINT uq_exam_enrolment_reservation_id")
      .execute()
    try block
    finally
      // Not through Ebean, whose cascade would delete the reservation
      DB.sqlUpdate("DELETE FROM exam_enrolment").execute()
      DB.sqlUpdate(
        "ALTER TABLE exam_enrolment ADD CONSTRAINT uq_exam_enrolment_reservation_id UNIQUE (reservation_id)"
      ).execute()

  private def visitor(): User =
    ensureTestDataLoaded()
    DB.find(classOf[User]).where().eq("eppn", Visitor).find.getOrElse {
      val u = new User
      u.eppn = Visitor
      u.email = Visitor
      u.language = DB.find(classOf[Language], "en")
      u.save()
      u
    }

  private def reservation(user: Option[User]): Reservation =
    ensureTestDataLoaded()
    DB.sqlUpdate("DELETE FROM exam_enrolment").execute()
    val m = DB.find(classOf[ExamRoom], 1L).examMachines.get(0)
    m.ipAddress = "127.0.0.1"
    m.update()
    val r = new Reservation
    r.machine = m
    r.startAt = Instant.now().minus(10, MINUTES)
    r.endAt = Instant.now().plus(1, HOURS)
    r.externalRef = UUID.randomUUID().toString
    r.externalUserRef = Visitor
    user.foreach(r.user = _)
    r.save()
    r

  private def enrolmentsOf(r: Reservation): List[ExamEnrolment] =
    DB.find(classOf[ExamEnrolment]).where().eq("reservation.id", r.id).list

  "Importing a visit" should:
    "save one enrolment when two logins import it at the same time" in:
      withoutUniqueReservation {
        val user    = visitor()
        val r       = reservation(Some(user))
        val handler = app.injector.instanceOf(classOf[ExternalExamHandler])
        val imports = Future.sequence(Seq.fill(2)(handler.requestEnrolment(user, r)))
        val results = Await.result(imports, 10.seconds)

        results.flatten.map(_.id).distinct must have size 1
        enrolmentsOf(r) must have size 1
        DB.find(classOf[ExternalExam]).where().eq("creator.id", user.id).list must have size 1
      }

    // Visits imported twice before the fix stay in the database
    "let the student log in when the reservation already has two enrolments" in:
      withoutUniqueReservation {
        val user    = visitor()
        val r       = reservation(Some(user))
        val handler = app.injector.instanceOf(classOf[ExternalExamHandler])
        Await.result(handler.requestEnrolment(user, r), 10.seconds)
        val second = new ExamEnrolment
        second.reservation = r
        second.user = user
        second.save()
        enrolmentsOf(r) must have size 2

        statusOf(runIO(loginRaw(Visitor))) must be(Status.OK)
      }

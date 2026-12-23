// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package features.enrolment.services

import cats.data.EitherT
import database.EbeanPaths.{path, props}
import database.{EbeanJsonExtensions, EbeanQueryExtensions}
import features.enrolment.services.ReservationError.*
import features.iop.collaboration.services.CollaborativeExamLoaderService
import features.iop.transfer.services.ExternalReservationHandlerService
import io.ebean.text.PathProperties
import io.ebean.{DB, ExpressionList, FetchConfig}
import models.enrolment.{ExamEnrolment, ExamParticipation, Reservation}
import models.exam.Exam
import models.exam.ExamState
import models.facility.{ExamMachine, ExamRoom}
import models.user.{Role, User}
import org.apache.pekko.NotUsed
import org.apache.pekko.stream.scaladsl.Source
import play.api.Logging
import play.api.libs.json.{JsArray, Json}
import security.BlockingIOExecutionContext
import services.datetime.*
import services.datetime.TimeUtils
import services.mail.EmailComposer
import services.user.UserHandler

import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Date
import javax.inject.Inject
import scala.concurrent.Future
import scala.jdk.CollectionConverters.*
import scala.util.control.NonFatal

object ReservationService:
  private val PageSize = 1000
  // States of the reservation search that are not exam states
  private val SpecialStates = Set("NO_SHOW", "EXTERNAL_UNFINISHED", "EXTERNAL_FINISHED")

class ReservationService @Inject() (
    private val emailComposer: EmailComposer,
    private val collaborativeExamLoader: CollaborativeExamLoaderService,
    private val externalReservationHandler: ExternalReservationHandlerService,
    private val dateTimeHandler: DateTimeHandler,
    private val userHandler: UserHandler,
    private val calendarHandler: CalendarHandler,
    private val clock: AppClock,
    implicit private val ec: BlockingIOExecutionContext
) extends EbeanQueryExtensions
    with EbeanJsonExtensions
    with Logging:
  import ReservationService.{PageSize, SpecialStates}

  def getExams(filter: Option[String], user: User): List[Exam] =
    val pp = props[Exam]("(id, name)")
    val baseQuery = DB.find(classOf[Exam])
      .apply(pp)
      .where()
      .isNull(path[Exam]("parent")) // only Exam prototypes
      .eq(path[Exam]("state"), ExamState.PUBLISHED)

    val withFilter = filter.fold(baseQuery) { f =>
      baseQuery.ilike(path[Exam]("name"), s"%$f%")
    }

    val el =
      if user.hasRole(Role.Name.TEACHER) then
        withFilter
          .gt(path[Exam]("periodEnd"), new Date())
          .disjunction()
          .eq(path[Exam]("creator"), user)
          .eq(path[Exam]("examOwners"), user)
          .eq(path[Exam]("examInspections.user"), user)
          .eq(path[Exam]("shared"), true)
          .endJunction()
      else withFilter

    el.list

  def getExamRooms: List[ExamRoom] =
    DB.find(classOf[ExamRoom]).where().isNotNull(path[ExamRoom]("name")).list

  private def asJsonUsers(users: Seq[User]): JsArray =
    JsArray(users.map { u =>
      val baseName = s"${u.firstName} ${u.lastName}"
      val name = Option(u.userIdentifier).fold(baseName) { identifier =>
        s"$baseName ($identifier)"
      }

      Json.obj(
        "id"             -> u.id.longValue,
        "firstName"      -> u.firstName,
        "lastName"       -> u.lastName,
        "userIdentifier" -> Option(u.userIdentifier),
        "name"           -> name
      )
    })

  def getStudents(filter: Option[String]): JsArray =
    val baseQuery = DB.find(classOf[User]).where().eq(path[User]("roles.name"), "STUDENT")
    val el = filter.fold(baseQuery) { f =>
      val withOr = baseQuery.or().ilike(path[User]("userIdentifier"), s"%$f%")
      userHandler.applyNameSearch(
        path[User]("firstName"),
        path[User]("lastName"),
        withOr,
        f
      ).endOr()
    }
    asJsonUsers(el.list)

  def getTeachers(filter: Option[String]): JsArray =
    val baseQuery = DB.find(classOf[User]).where().eq(path[User]("roles.name"), "TEACHER")
    val el = filter.fold(baseQuery) { f =>
      userHandler.applyNameSearch(
        path[User]("firstName"),
        path[User]("lastName"),
        baseQuery.or(),
        f
      ).endOr()
    }
    asJsonUsers(el.list)

  def removeReservation(
      reservationId: Long,
      message: Option[String]
  ): Future[Either[ReservationError, Unit]] =
    DB.find(classOf[ExamEnrolment])
      .where()
      .eq(path[ExamEnrolment]("reservation.id"), reservationId)
      .find match
      case None =>
        Option(DB.find(classOf[Reservation], reservationId)) match
          case None              => Future.successful(Left(ReservationError.ReservationNotFound))
          case Some(reservation) => removeVisitorReservation(reservation, message)
      // A visiting student has logged in here and has been handed a copy of the exam
      case Some(enrolment) if Option(enrolment.externalExam).isDefined =>
        if Option(enrolment.externalExam.started).isDefined then
          Future.successful(Left(ReservationError.ParticipationExists))
        else removeVisitorReservation(enrolment.reservation, message)
      case Some(enrolment) =>
        DB.find(classOf[ExamParticipation]).where().eq(
          path[ExamParticipation]("exam"),
          enrolment.exam
        ).find match
          case Some(participation) =>
            Future.successful(Left(ReservationError.ParticipationExists))
          case None =>
            val reservation = enrolment.reservation
            // Let's not send emails about historical reservations
            if reservation.endAt.isAfter(Instant.now()) then
              val student = enrolment.user
              emailComposer.composeReservationCancellationNotification(
                student,
                reservation,
                message,
                false,
                enrolment
              )

            if Option(reservation.externalReservation).isDefined then
              externalReservationHandler
                .removeReservation(
                  reservation,
                  enrolment.user,
                  message.getOrElse(""),
                  sendEmail = false
                )
                .map(_ => Right(()))
            else
              enrolment.reservation = null
              enrolment.update()
              reservation.delete()
              Future.successful(Right(()))

  private def hasStarted(reservation: Reservation): Boolean =
    !reservation.startAt.isAfter(clock.now())

  private def findSuitableSlots(
      machine: ExamMachine,
      reservation: Reservation,
      exam: Exam
  ): Seq[Interval] =
    val interval = reservation.toInterval
    // An ongoing reservation can keep its original time: the student is already taking the
    // exam, so the machine change need not shift the time they have left.
    val ongoing = Option.when(hasStarted(reservation))(interval)

    val room       = machine.room
    val searchDate = reservation.startAt.atZone(TimeUtils.zoneIdOf(room.localTimezone)).toLocalDate

    val slots = calendarHandler.gatherSuitableSlots(room, searchDate, exam.duration)
    // Find the first slot that starts at or after the interval's start
    // and ends at or after the interval's end
    // This handles cases where rooms have different slot start times (e.g., 10:00 vs. 10:10)
    // The calendar no longer offers slots that have begun, so for an ongoing reservation this
    // is the next free slot rather than the original one.
    val next = slots
      .filter(!_.start.isBefore(interval.start))
      .filter(!_.end.isBefore(interval.end))
      .find(slot => !ongoing.contains(slot))

    ongoing.toSeq ++ next.toSeq

  private def availableSlots(
      machine: ExamMachine,
      reservation: Reservation,
      exam: Exam
  ): Seq[Interval] =
    if !machine.hasRequiredSoftware(exam) then Seq.empty
    else
      // Slots fit within opening hours by construction
      // Note: Maintenance periods are system-wide, so they were already validated when the reservation was created
      findSuitableSlots(machine, reservation, exam).filter { slot =>
        // Check if a machine is available for the whole slot
        // Exclude the current reservation if it's already assigned to this machine
        machine.reservations.asScala
          .forall(r => r == reservation || !slot.overlaps(r.toInterval))
      }

  def findAvailableMachines(
      reservationId: Long,
      roomId: Long
  ): Future[Either[ReservationError, List[play.api.libs.json.JsValue]]] =
    (for
      reservation <- EitherT.fromOption[Future](
        Option(DB.find(classOf[Reservation], reservationId)),
        ReservationNotFound
      )
      _    <- EitherT.cond[Future](!isExternalReservation(reservation), (), MachineChangeNotAllowed)
      room <- EitherT.fromOption[Future](Option(DB.find(classOf[ExamRoom], roomId)), RoomNotFound)
      exam <- EitherT.fromOptionF(getReservationExam(reservation), ExamNotFound)
      candidates = DB
        .find(classOf[ExamMachine])
        .apply(props[ExamMachine]("(id, name)"))
        .where()
        .eq(path[ExamMachine]("room.id"), roomId)
        .ne(path[ExamMachine]("outOfService"), true)
        .ne(path[ExamMachine]("archived"), true)
        .isNotNull(path[ExamMachine]("ipAddress"))
        .isNotNull(path[ExamMachine]("name"))
        .ne(path[ExamMachine]("id"), reservation.machine.id)
        .list
    yield
      val available =
        candidates.map(machine => machine -> availableSlots(machine, reservation, exam))
      val zoneId    = TimeUtils.zoneIdOf(room.localTimezone)
      val formatter = DateTimeFormatter.ofPattern("HH:mm").withZone(zoneId)
      available.filter(_._2.nonEmpty).map { (machine, slots) =>
        Json.obj(
          "machine" -> machine.asJson,
          "slots" -> JsArray(slots.map { slot =>
            Json.obj(
              // start and end identify the slot when it gets picked,
              // startAt and endAt are for display
              "start"   -> DateTimeFormatter.ISO_INSTANT.format(slot.start),
              "end"     -> DateTimeFormatter.ISO_INSTANT.format(slot.end),
              "startAt" -> formatter.format(slot.start),
              "endAt"   -> formatter.format(slot.end)
            )
          })
        )
      }
    ).value

  // Reservation of a visiting student, made here by their home organisation
  private def removeVisitorReservation(
      reservation: Reservation,
      message: Option[String]
  ): Future[Either[ReservationError, Unit]] =
    if Option(reservation.externalOrgRef).isDefined then
      externalReservationHandler
        .revokeExternalStudentReservation(reservation, message)
        .map {
          case None    => Right(())
          case Some(_) => Left(ReservationError.RemoteCallFailed)
        }
    else
      val notified =
        if reservation.endAt.isAfter(Instant.now()) then
          externalReservationHandler.notifyVisitorOfCancellation(reservation, message)
        else Future.unit
      notified.map { _ =>
        externalReservationHandler.deleteVisitorReservation(reservation)
        Right(())
      }

  // Machines of IOP reservations are assigned by the institution hosting the visit, over IOP
  private def isExternalReservation(reservation: Reservation): Boolean =
    Option(reservation.externalUserRef).isDefined ||
      Option(reservation.externalReservation).isDefined

  def updateMachine(
      reservationId: Long,
      machineId: Long,
      chosenSlot: Option[Interval]
  ): Future[Either[ReservationError, Reservation]] =
    (for
      reservation <- EitherT.fromOption[Future](
        Option(DB.find(classOf[Reservation], reservationId)),
        ReservationNotFound
      )
      _ <- EitherT.cond[Future](!isExternalReservation(reservation), (), MachineChangeNotAllowed)
      machine <- EitherT.fromOption[Future](
        Option(DB.find(classOf[ExamMachine], machineId)),
        MachineNotFound
      )
      exam <- EitherT.fromOptionF(getReservationExam(reservation), ExamNotFound)
      offered = availableSlots(machine, reservation, exam)
      _ <- EitherT.cond[Future](offered.nonEmpty, (), MachineNotEligible)
      // The client picks one of the slots offered by findAvailableMachines. A client that sends
      // no slot gets the first one offered, that is, the ongoing time whenever there is one.
      slot <- EitherT.fromOption[Future](
        chosenSlot.fold(offered.headOption)(chosen => offered.find(_ == chosen)), {
          logger.warn(
            s"Slot $chosenSlot is not among the ones offered for reservation ${reservation.id} on machine ${machine.id}"
          )
          SlotNotAvailable
        }
      )
    yield
      // Capture previous state for email notification (ugly because of java beans)
      val previous = new Reservation
      previous.machine = reservation.machine
      previous.startAt = reservation.startAt
      previous.endAt = reservation.endAt
      // Update reservation times to match the slot that was picked
      reservation.startAt = slot.start
      reservation.endAt = slot.end
      reservation.machine = machine
      reservation.update()
      emailComposer.composeReservationChangeNotification(reservation, previous)
      reservation
    ).value

  private def getReservationExam(reservation: Reservation): Future[Option[Exam]] =
    // A visiting student's reservation has no enrolment on this end
    val enrolment = Option(reservation.enrolment)
    enrolment.flatMap(e => Option(e.exam)) match
      case opt @ Some(exam) => Future.successful(opt)
      case None =>
        enrolment.flatMap(e => Option(e.collaborativeExam)) match
          case Some(collaborativeExam) =>
            collaborativeExamLoader
              .downloadExam(collaborativeExam)
              .recover { case NonFatal(e) =>
                logger.error(
                  s"Could not load collaborative exam for reservation ${reservation.id}",
                  e
                )
                None
              }
          case None =>
            logger.warn(s"Reservation ${reservation.id} has neither exam nor collaborative exam")
            Future.successful(None)

  def listExaminationEvents(
      state: Option[String],
      ownerId: Option[Long],
      studentId: Option[Long],
      examId: Option[Long],
      start: Option[String],
      end: Option[String],
      user: User
  ): List[ExamEnrolment] =
    val baseQuery = DB
      .find(classOf[ExamEnrolment])
      .fetch(path[ExamEnrolment]("user"), "id, firstName, lastName, email, userIdentifier, eppn")
      // duration is what the UI adds to the event start to show when the examination ends.
      // Ebean keeps only the last fetch per path, so all exam props must be listed here.
      .fetch(
        path[ExamEnrolment]("exam"),
        "id, name, state, trialCount, implementation, duration, gradeScale, grade, gradedTime, assessmentInfo, anonymous"
      )
      .fetch(path[ExamEnrolment]("exam.examLanguages"), "name")
      .fetch(path[ExamEnrolment]("exam.grade"), "name")
      .fetch(path[ExamEnrolment]("exam.gradeScale"), "description, displayName")
      .fetch(path[ExamEnrolment]("exam.parent"), "gradeScale")
      .fetch(path[ExamEnrolment]("exam.parent.gradeScale"), "description, displayName")
      .fetch(path[ExamEnrolment]("exam.course"), "code, name, gradeScale")
      .fetch(path[ExamEnrolment]("exam.course.gradeScale"), "description, displayName")
      .fetch(
        path[ExamEnrolment]("exam.examOwners"),
        "id, firstName, lastName, email",
        FetchConfig.ofQuery()
      )
      .fetch(
        path[ExamEnrolment]("exam.parent.examOwners"),
        "id, firstName, lastName, email",
        FetchConfig.ofQuery()
      )
      .fetch(path[ExamEnrolment]("exam.examInspections.user"), "id, firstName, lastName")
      .fetch(path[ExamEnrolment]("exam.executionType"), "type")
      .fetch(path[ExamEnrolment]("exam.examRecord"), "timeStamp")
      .fetch(path[ExamEnrolment]("exam.examRecord.examScore"), "examScore")
      .fetch(path[ExamEnrolment]("examinationEventConfiguration.examinationEvent"))
      .fetch(path[ExamEnrolment]("reservation"))
      .fetch(path[ExamEnrolment]("reservation.participation"), "started, ended, duration")
      .where()
      .isNotNull(path[ExamEnrolment]("examinationEventConfiguration"))
      .isNotNull(path[ExamEnrolment]("exam"))

    val withTeacherFilter =
      if user.hasRole(Role.Name.TEACHER) then
        baseQuery
          .disjunction()
          .eq(path[ExamEnrolment]("exam.parent.examOwners"), user)
          .eq(path[ExamEnrolment]("exam.examOwners"), user)
          .endJunction()
          // A student copy stripped by retention stays listed as deleted until its booking goes
          .or()
          .ne(path[ExamEnrolment]("exam.state"), ExamState.DELETED)
          .isNotNull(path[ExamEnrolment]("exam.parent"))
          .endOr()
      else baseQuery

    val withStartFilter = start.fold(withTeacherFilter) { s =>
      withTeacherFilter.ge(
        path[ExamEnrolment]("examinationEventConfiguration.examinationEvent.start"),
        TimeUtils.parseInstant(s)
      )
    }

    val withStateFilter = state.fold(withStartFilter) {
      case "NO_SHOW" => withStartFilter.eq(path[ExamEnrolment]("noShow"), true)
      case "EXTERNAL_UNFINISHED" | "EXTERNAL_FINISHED" =>
        withStartFilter.isNull(path[ExamEnrolment]("id")) // Force empty result set
      case st => withStartFilter.eq(path[ExamEnrolment]("exam.state"), ExamState.valueOf(st)).eq(
          path[ExamEnrolment]("noShow"),
          false
        )
    }

    val withStudentFilter = studentId.fold(withStateFilter) { sid =>
      val queryWithStudent = withStateFilter.eq(path[ExamEnrolment]("user.id"), sid)
      // Hide reservations for anonymous exams.
      if user.hasRole(Role.Name.TEACHER) then
        queryWithStudent.eq(path[ExamEnrolment]("exam.anonymous"), false)
      else queryWithStudent
    }

    val withExamFilter = examId.fold(withStudentFilter) { eid =>
      withStudentFilter
        .or()
        .ne(path[ExamEnrolment]("exam.state"), ExamState.DELETED)
        .isNotNull(path[ExamEnrolment]("exam.parent"))
        .endOr()
        .disjunction()
        .eq(path[ExamEnrolment]("exam.parent.id"), eid)
        .eq(path[ExamEnrolment]("exam.id"), eid)
        .endJunction()
    }

    val query = if ownerId.isDefined && user.isAdminOrSupport then
      val userId = ownerId.get
      withExamFilter
        .disjunction()
        .eq(path[ExamEnrolment]("exam.examOwners.id"), userId)
        .eq(path[ExamEnrolment]("exam.parent.examOwners.id"), userId)
        .endJunction()
    else withExamFilter

    query
      .orderBy(path[ExamEnrolment]("examinationEventConfiguration.examinationEvent.start"))
      .list
      .filter { ee =>
        end.forall { e =>
          val endDate = TimeUtils.parseInstant(e)
          val eventEnd = ee.examinationEventConfiguration.examinationEvent.start
            .plus(java.time.Duration.ofMinutes(ee.exam.duration.toLong))
          eventEnd.isBefore(endDate)
        }
      }
      .map(hideAnonymousStudent(user))

  /** Anonymous exams hide who the student is from everyone but admins and support, as 6.x did for
    * these lists. They are serialized straight from the loaded rows (the reservations as a stream),
    * so the identity is cleared on the rows themselves; nothing here is saved.
    */
  private def hideAnonymousStudent(user: User)(enrolment: ExamEnrolment): ExamEnrolment =
    if !user.isAdminOrSupport && Option(enrolment.exam).exists(_.anonymous) then
      enrolment.user = null
    enrolment

  private def hideAnonymousStudent(user: User)(reservation: Reservation): Reservation =
    val anonymous = Option(reservation.enrolment).flatMap(e => Option(e.exam)).exists(_.anonymous)
    if !user.isAdminOrSupport && anonymous then
      reservation.user = null
      reservation.externalUserRef = null
    reservation

  /** Reservations matching the filters, ordered by start time and streamed in keyset pages so that
    * an unfiltered search does not load the whole history. Dates and state are parsed up front so
    * that invalid input fails before the response starts.
    */
  def listReservations(
      state: Option[String],
      ownerId: Option[Long],
      studentId: Option[Long],
      roomId: Option[Long],
      machineId: Option[Long],
      examId: Option[Long],
      start: Option[String],
      end: Option[String],
      externalRef: Option[String],
      user: User
  ): Source[List[Reservation], NotUsed] =
    val startDate = start.map(TimeUtils.parseInstant)
    val endDate   = end.map(TimeUtils.parseInstant)
    state.filterNot(SpecialStates.contains).foreach(ExamState.valueOf)

    keysetPages(PageSize, (r: Reservation) => (r.startAt, r.id.longValue)) { after =>
      reservationQuery(
        state,
        ownerId,
        studentId,
        roomId,
        machineId,
        examId,
        startDate,
        endDate,
        externalRef,
        user
      ).after(path[Reservation]("startAt"), after)
        .orderBy(s"${path[Reservation]("startAt")}, ${path[Reservation]("id")}")
        .setMaxRows(PageSize)
        .list
    }(_.distinctBy(_.id)) // Joins through exam owners can repeat a reservation
      .map(_.map(hideAnonymousStudent(user)))

  private def reservationQuery(
      state: Option[String],
      ownerId: Option[Long],
      studentId: Option[Long],
      roomId: Option[Long],
      machineId: Option[Long],
      examId: Option[Long],
      startDate: Option[Instant],
      endDate: Option[Instant],
      externalRef: Option[String],
      user: User
  ): ExpressionList[Reservation] =
    val baseQuery = DB
      .find(classOf[Reservation])
      .fetch(path[Reservation]("enrolment"), "noShow, retrialPermitted, enrolledOn")
      .fetch(path[Reservation]("user"), "id, firstName, lastName, email, userIdentifier, eppn")
      .fetch(path[Reservation]("participation"), "started, ended, duration")
      .fetch(
        path[Reservation]("enrolment.exam"),
        "id, name, state, trialCount, implementation, gradeScale, grade, gradedTime, totalScore, maxScore, examLanguages, assessmentInfo, anonymous"
      )
      .fetch(path[Reservation]("enrolment.exam.examLanguages"), "name")
      .fetch(path[Reservation]("enrolment.exam.examRecord"), "timeStamp")
      .fetch(path[Reservation]("enrolment.exam.examRecord.examScore"), "examScore")
      .fetch(path[Reservation]("enrolment.exam.grade"), "name")
      .fetch(path[Reservation]("enrolment.exam.gradeScale"), "description, displayName")
      .fetch(path[Reservation]("enrolment.exam.parent"), "gradeScale")
      .fetch(path[Reservation]("enrolment.exam.parent.gradeScale"), "description, displayName")
      .fetch(path[Reservation]("enrolment.exam.course"), "code, name, gradeScale")
      .fetch(path[Reservation]("enrolment.exam.course.gradeScale"), "description, displayName")
      .fetch(
        path[Reservation]("enrolment.exam.examOwners"),
        "id, firstName, lastName, email",
        FetchConfig.ofQuery()
      )
      .fetch(
        path[Reservation]("enrolment.exam.parent.examOwners"),
        "id, firstName, lastName, email",
        FetchConfig.ofQuery()
      )
      .fetch(path[Reservation]("enrolment.exam.examInspections.user"), "id, firstName, lastName")
      .fetch(path[Reservation]("enrolment.exam.executionType"), "type")
      .fetch(path[Reservation]("enrolment.collaborativeExam"), "*")
      .fetch(path[Reservation]("externalReservation"))
      .fetch(path[Reservation]("machine"), "id, name, ipAddress, otherIdentifier")
      .fetch(path[Reservation]("machine.room"), "id, name, roomCode, localTimezone")
      .where()

    val withTeacherFilter =
      if user.hasRole(Role.Name.TEACHER) then
        baseQuery
          .isNull(path[Reservation]("enrolment.externalExam"))
          .isNull(path[Reservation]("enrolment.collaborativeExam"))
          // A student copy stripped by retention stays listed as deleted until its booking goes
          .or()
          .ne(path[Reservation]("enrolment.exam.state"), ExamState.DELETED)
          .isNotNull(path[Reservation]("enrolment.exam.parent"))
          .endOr()
          .or()
          .eq(path[Reservation]("enrolment.exam.parent.examOwners"), user)
          .eq(path[Reservation]("enrolment.exam.examOwners"), user)
          .endOr()
      else baseQuery

    val withStartFilter =
      startDate.fold(withTeacherFilter)(withTeacherFilter.ge(path[Reservation]("startAt"), _))
    val withEndFilter =
      endDate.fold(withStartFilter)(withStartFilter.lt(path[Reservation]("endAt"), _))

    val withStateFilter = state.fold(withEndFilter) {
      case "NO_SHOW" => withEndFilter.eq(path[Reservation]("enrolment.noShow"), true)
      case "EXTERNAL_UNFINISHED" =>
        withEndFilter.isNotNull(path[Reservation]("externalUserRef")).isNull(
          path[Reservation]("enrolment.externalExam.finished")
        )
      case "EXTERNAL_FINISHED" =>
        withEndFilter.isNotNull(path[Reservation]("externalUserRef")).isNotNull(
          path[Reservation]("enrolment.externalExam.finished")
        )
      case st =>
        withEndFilter.eq(path[Reservation]("enrolment.exam.state"), ExamState.valueOf(st)).eq(
          path[Reservation]("enrolment.noShow"),
          false
        )
    }

    val withStudentFilter = studentId.fold(withStateFilter) { sid =>
      val queryWithStudent = withStateFilter.eq(path[Reservation]("user.id"), sid)
      // Hide reservations for anonymous exams.
      if user.hasRole(Role.Name.TEACHER) then
        queryWithStudent
          .or()
          .eq(path[Reservation]("enrolment.exam.anonymous"), false)
          .eq(path[Reservation]("enrolment.collaborativeExam.anonymous"), false)
          .endOr()
      else queryWithStudent
    }

    val withRoomFilter = roomId.fold(withStudentFilter) { rid =>
      withStudentFilter.eq(path[Reservation]("machine.room.id"), rid)
    }

    val withMachineFilter = machineId.fold(withRoomFilter) { mid =>
      withRoomFilter.eq(path[Reservation]("machine.id"), mid)
    }

    val withExamFilter = examId.fold(withMachineFilter) { eid =>
      withMachineFilter
        .disjunction()
        .eq(path[Reservation]("enrolment.exam.parent.id"), eid)
        .eq(path[Reservation]("enrolment.exam.id"), eid)
        .endJunction()
    }

    val withExternalRefFilter = externalRef.fold(withExamFilter) { ref =>
      if examId.isEmpty then
        withExamFilter.eq(path[Reservation]("enrolment.collaborativeExam.externalRef"), ref)
      else withExamFilter
    }

    if ownerId.isDefined && user.isAdminOrSupport then
      val userId = ownerId.get
      withExternalRefFilter
        .disjunction()
        .eq(path[Reservation]("enrolment.exam.examOwners.id"), userId)
        .eq(path[Reservation]("enrolment.exam.parent.examOwners.id"), userId)
        .endJunction()
    else withExternalRefFilter

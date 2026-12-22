// SPDX-FileCopyrightText: 2024 The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

package controllers.iop;

import static org.fest.assertions.Assertions.assertThat;

import base.IntegrationTestCase;
import controllers.iop.transfer.api.ExternalExamAPI;
import helpers.RemoteServerHelper;
import io.ebean.DB;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import models.enrolment.ExamEnrolment;
import models.enrolment.Reservation;
import models.facility.ExamMachine;
import models.facility.ExamRoom;
import models.iop.ExternalExam;
import models.user.User;
import org.eclipse.jetty.server.Server;
import org.joda.time.DateTime;
import org.junit.AfterClass;
import org.junit.BeforeClass;
import org.junit.Test;

/**
 * A visiting student's first login imports the exam booked here from the home organisation. Two logins at the same
 * time (two windows, a restored browser session) used to import it twice.
 */
public class VisitorEnrolmentImportTest extends IntegrationTestCase {

    private static Server server;

    /** Answers slowly, so that both imports are waiting for it at the same time */
    public static class SlowEnrolmentServlet extends HttpServlet {

        @Override
        protected void doGet(HttpServletRequest request, HttpServletResponse response) {
            try {
                Thread.sleep(300);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            RemoteServerHelper.writeResponseFromFile(response, "test/resources/enrolment.json");
        }
    }

    @BeforeClass
    public static void startServer() throws Exception {
        server = RemoteServerHelper.createAndStartServer(
            31247,
            Map.of(SlowEnrolmentServlet.class, List.of("/api/enrolments/*"))
        );
    }

    @AfterClass
    public static void shutdownServer() throws Exception {
        RemoteServerHelper.shutdownServer(server);
    }

    private User student() {
        return DB.find(User.class).where().eq("eppn", "student@funet.fi").findOne();
    }

    private Reservation reservation(User user) {
        DB.sqlUpdate("DELETE FROM exam_enrolment").execute();
        ExamMachine machine = DB.find(ExamRoom.class, 1L).getExamMachines().getFirst();
        machine.setIpAddress("127.0.0.1");
        machine.update();
        Reservation r = new Reservation();
        r.setMachine(machine);
        r.setUser(user);
        r.setStartAt(DateTime.now().minusMinutes(10));
        r.setEndAt(DateTime.now().plusHours(1));
        r.setExternalRef(UUID.randomUUID().toString());
        r.setExternalUserRef(user.getEppn());
        r.save();
        return r;
    }

    private List<ExamEnrolment> enrolmentsOf(Reservation r) {
        return DB.find(ExamEnrolment.class).where().eq("reservation.id", r.getId()).findList();
    }

    // The generated test schema has a unique constraint the production schema does not
    private void dropUniqueReservation() {
        DB.sqlUpdate("ALTER TABLE exam_enrolment DROP CONSTRAINT uq_exam_enrolment_reservation_id").execute();
    }

    private void restoreUniqueReservation() {
        // Not through Ebean, whose cascade would delete the reservation
        DB.sqlUpdate("DELETE FROM exam_enrolment").execute();
        DB.sqlUpdate(
            "ALTER TABLE exam_enrolment ADD CONSTRAINT uq_exam_enrolment_reservation_id UNIQUE (reservation_id)"
        ).execute();
    }

    @Test
    public void testTwoImportsAtTheSameTimeSaveOneEnrolment() throws Exception {
        dropUniqueReservation();
        try {
            User user = student();
            Reservation r = reservation(user);
            ExternalExamAPI api = app.injector().instanceOf(ExternalExamAPI.class);
            CompletableFuture<ExamEnrolment> first = api.requestEnrolment(user, r).toCompletableFuture();
            CompletableFuture<ExamEnrolment> second = api.requestEnrolment(user, r).toCompletableFuture();
            ExamEnrolment a = first.get(10, TimeUnit.SECONDS);
            ExamEnrolment b = second.get(10, TimeUnit.SECONDS);

            assertThat(a.getId()).isEqualTo(b.getId());
            assertThat(enrolmentsOf(r)).hasSize(1);
            assertThat(DB.find(ExternalExam.class).where().eq("creator.id", user.getId()).findList()).hasSize(1);
        } finally {
            restoreUniqueReservation();
        }
    }

    // Visits imported twice before the fix stay in the database
    @Test
    public void testLoginWhenReservationAlreadyHasTwoEnrolments() throws Exception {
        dropUniqueReservation();
        try {
            User user = student();
            Reservation r = reservation(user);
            ExternalExamAPI api = app.injector().instanceOf(ExternalExamAPI.class);
            api.requestEnrolment(user, r).toCompletableFuture().get(10, TimeUnit.SECONDS);
            ExamEnrolment second = new ExamEnrolment();
            second.setReservation(r);
            second.setUser(user);
            second.save();
            assertThat(enrolmentsOf(r)).hasSize(2);

            login(user.getEppn()); // asserts 200
        } finally {
            restoreUniqueReservation();
        }
    }
}

// SPDX-FileCopyrightText: 2024 The members of the EXAM Consortium

// SPDX-License-Identifier: EUPL-1.2

package controllers.iop.transfer.impl;

import be.objectify.deadbolt.java.actions.SubjectNotPresent;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import controllers.admin.SettingsController;
import controllers.base.BaseController;
import controllers.exam.copy.ExamCopyContext;
import controllers.examination.ExaminationController;
import controllers.iop.collaboration.api.CollaborativeExamLoader;
import controllers.iop.transfer.api.ExternalAttachmentLoader;
import controllers.iop.transfer.api.ExternalExamAPI;
import impl.AutoEvaluationHandler;
import impl.NoShowHandler;
import impl.mail.EmailComposer;
import io.ebean.DB;
import io.ebean.Query;
import io.ebean.Transaction;
import io.ebean.text.PathProperties;
import io.ebean.text.json.EJson;
import java.io.IOException;
import java.net.MalformedURLException;
import java.net.URI;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import javax.inject.Inject;
import miscellaneous.config.ConfigReader;
import miscellaneous.json.JsonDeserializer;
import models.admin.GeneralSettings;
import models.assessment.AutoEvaluationConfig;
import models.assessment.ExamInspection;
import models.attachment.Attachment;
import models.enrolment.ExamEnrolment;
import models.enrolment.ExamParticipation;
import models.enrolment.Reservation;
import models.exam.Exam;
import models.exam.Grade;
import models.iop.ExternalExam;
import models.questions.Question;
import models.sections.ExamSection;
import models.sections.ExamSectionQuestion;
import models.sections.ExamSectionQuestionOption;
import models.user.User;
import org.apache.pekko.actor.ActorSystem;
import org.joda.time.DateTime;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.BeanUtils;
import play.db.ebean.Transactional;
import play.libs.Json;
import play.libs.ws.WSClient;
import play.libs.ws.WSRequest;
import play.libs.ws.WSResponse;
import play.mvc.Http;
import play.mvc.Result;
import play.mvc.Results;
import scala.concurrent.duration.Duration;

public class ExternalExamController extends BaseController implements ExternalExamAPI {

    @Inject
    private WSClient wsClient;

    @Inject
    private AutoEvaluationHandler autoEvaluationHandler;

    @Inject
    private NoShowHandler noShowHandler;

    @Inject
    private ExternalAttachmentLoader externalAttachmentLoader;

    @Inject
    private ActorSystem actor;

    @Inject
    private EmailComposer emailComposer;

    @Inject
    private CollaborativeExamLoader collaborativeExamLoader;

    @Inject
    private ConfigReader configReader;

    private final Logger logger = LoggerFactory.getLogger(ExternalExamController.class);

    private Exam createCopy(Exam src, Exam parent, User user) {
        Exam clone = new Exam();
        BeanUtils.copyProperties(
            src,
            clone,
            "id",
            "parent",
            "attachment",
            "examSections",
            "examEnrolments",
            "examParticipation",
            "examInspections",
            "autoEvaluationConfig",
            "creator",
            "created",
            "examOwners"
        );
        clone.setParent(parent);
        if (src.getAttachment() != null) {
            final Attachment copy = src.getAttachment().copy();
            copy.save();
            clone.setAttachment(copy);
        }
        clone.setCreatorWithDate(user);
        clone.setModifierWithDate(user);
        clone.generateHash();
        clone.setGradingType(Grade.Type.GRADED);
        clone.save();

        if (src.getAutoEvaluationConfig() != null) {
            AutoEvaluationConfig configClone = src.getAutoEvaluationConfig().copy();
            configClone.setExam(clone);
            configClone.save();
            clone.setAutoEvaluationConfig(configClone);
        }
        for (ExamInspection ei : src.getExamInspections()) {
            ExamInspection inspection = new ExamInspection();
            BeanUtils.copyProperties(ei, inspection, "id", "exam");
            inspection.setExam(clone);
            inspection.save();
        }
        Set<ExamSection> sections = new TreeSet<>(src.getExamSections());
        ExamCopyContext context =
            parent == null
                ? ExamCopyContext.forCollaborativeCopyWithAnswers(user).build()
                : ExamCopyContext.forCopyWithAnswers(user).withLocalQuestionIds(getLocalQuestionIds(sections)).build();
        for (ExamSection es : sections) {
            ExamSection esCopy = es.copy(clone, context);
            esCopy.setCreatorWithDate(user);
            esCopy.setModifierWithDate(user);
            esCopy.save();
            for (ExamSectionQuestion esq : esCopy.getSectionQuestions()) {
                Question questionCopy = esq.getQuestion();
                questionCopy.setCreatorWithDate(user);
                questionCopy.setModifierWithDate(user);
                questionCopy.update();
                esq.save();
            }
            clone.getExamSections().add(esCopy);
        }
        clone.save();
        return clone;
    }

    private Set<Long> getLocalQuestionIds(Set<ExamSection> sections) {
        Set<Long> ids = sections
            .stream()
            .flatMap(es -> es.getSectionQuestions().stream())
            .map(esq -> esq.getQuestion().getId())
            .collect(Collectors.toSet());
        return ids.isEmpty() ? ids : new HashSet<>(DB.find(Question.class).where().idIn(ids).findIds());
    }

    @SubjectNotPresent
    @Transactional
    public CompletionStage<Result> addExamForAssessment(String ref, Http.Request request) throws IOException {
        Optional<ExamEnrolment> option = getPrototype(ref);
        if (option.isEmpty()) {
            return CompletableFuture.completedFuture(notFound());
        }
        ExamEnrolment enrolment = option.get();
        JsonNode body = request.body().asJson();
        ExternalExam ee = JsonDeserializer.deserialize(ExternalExam.class, body);
        if (ee == null) {
            return wrapAsPromise(badRequest());
        }
        Exam parent = DB.find(Exam.class).where().eq("hash", ee.getExternalRef()).findOne();
        if (parent == null && enrolment.getCollaborativeExam() == null) {
            return wrapAsPromise(notFound());
        }
        Exam clone = createCopy(ee.deserialize(), parent, enrolment.getUser());
        enrolment.setExam(clone);
        enrolment.update();

        ExamParticipation ep = new ExamParticipation();
        ep.setExam(clone);
        ep.setCollaborativeExam(enrolment.getCollaborativeExam());
        ep.setUser(enrolment.getUser());
        ep.setStarted(ee.getStarted());
        ep.setEnded(ee.getFinished());
        ep.setReservation(enrolment.getReservation());
        ep.setDuration(new DateTime(ee.getFinished().getMillis() - ee.getStarted().getMillis()));

        if (clone.getState().equals(Exam.State.REVIEW)) {
            GeneralSettings settings = SettingsController.getOrCreateSettings("review_deadline", null, "14");
            int deadlineDays = Integer.parseInt(settings.getValue());
            DateTime deadline = ee.getFinished().plusDays(deadlineDays);
            ep.setDeadline(deadline);
            if (clone.isPrivate()) {
                notifyTeachers(clone);
            }
            autoEvaluationHandler.autoEvaluate(clone);
        }
        ep.save();
        if (enrolment.getCollaborativeExam() != null) {
            return collaborativeExamLoader
                .createAssessment(ep)
                .thenComposeAsync(ok ->
                    CompletableFuture.supplyAsync(ok ? Results::created : Results::internalServerError)
                );
        } else {
            // Fetch external attachments to local exam.
            externalAttachmentLoader.fetchExternalAttachmentsAsLocal(clone);
            return wrapAsPromise(created());
        }
    }

    private void notifyTeachers(Exam exam) {
        Set<User> recipients = Stream.concat(
            exam.getParent().getExamOwners().stream(),
            exam.getExamInspections().stream().map(ExamInspection::getUser)
        ).collect(Collectors.toSet());
        actor.scheduler().scheduleOnce(
            Duration.create(1, TimeUnit.SECONDS),
            () -> {
                recipients.forEach(r -> {
                    emailComposer.composePrivateExamEnded(r, exam);
                    logger.info("Email sent to {}", r.getEmail());
                });
            },
            actor.dispatcher()
        );
    }

    private PathProperties getPath() {
        String path =
            "(id, name, state, instruction, hash, duration, cloned, subjectToLanguageInspection, " +
            "implementation, trialCount, anonymous, " +
            "course(id, code, name, gradeScale(id, displayName, grades(id, name))), executionType(id, type), " + // (
            "autoEvaluationConfig(releaseType, releaseDate, amountDays, gradeEvaluations(percentage, grade(id, gradeScale(id)))), " +
            "examLanguages(code), attachment(*), examOwners(firstName, lastName)" +
            "examInspections(*, user(id, firstName, lastName)), " +
            "examType(id, type), creditType(id, type), gradeScale(id, displayName, grades(id, name)), " +
            "examSections(id, name, sequenceNumber, description, lotteryOn, optional, lotteryItemCount," + // ((
            "sectionQuestions(id, sequenceNumber, maxScore, answerInstructions, evaluationCriteria, " +
            "expectedWordCount, evaluationType, derivedMaxScore, negativeScoreAllowed, optionShufflingOn, " + // (((
            "question(id, type, question, attachment(*), options(id, option, correctOption, defaultScore, claimChoiceType)), " +
            "options(id, answered, score, option(id, option)), " +
            "essayAnswer(id, answer, objectVersion, attachment(*)), " +
            "clozeTestAnswer(id, question, answer, objectVersion)" +
            ")))";
        return PathProperties.parse(path);
    }

    @SubjectNotPresent
    public CompletionStage<Result> provideEnrolment(String ref) {
        Optional<ExamEnrolment> option = getPrototype(ref);
        if (option.isEmpty()) {
            return CompletableFuture.completedFuture(notFound());
        }
        ExamEnrolment enrolment = option.get();
        if (enrolment.getCollaborativeExam() != null) {
            return collaborativeExamLoader.downloadExam(enrolment.getCollaborativeExam()).thenApplyAsync(oe -> {
                if (oe.isPresent()) {
                    return ok(oe.get(), getPath());
                } else {
                    return internalServerError("could not download collaborative exam");
                }
            });
        } else {
            final Exam exam = enrolment.getExam();

            final List<CompletableFuture<Void>> futures = new ArrayList<>();
            if (exam.getAttachment() != null) {
                futures.add(externalAttachmentLoader.createExternalAttachment(exam.getAttachment()));
            }
            exam.getExamSections()
                .stream()
                .flatMap(examSection -> examSection.getSectionQuestions().stream())
                .map(ExamSectionQuestion::getQuestion)
                .filter(question -> question.getAttachment() != null)
                .distinct()
                .forEach(question ->
                    futures.add(externalAttachmentLoader.createExternalAttachment(question.getAttachment()))
                );
            return CompletableFuture.allOf(futures.toArray(new CompletableFuture[0]))
                .thenComposeAsync(aVoid -> wrapAsPromise(ok(exam, getPath())))
                .exceptionally(t -> {
                    logger.error(String.format("Could not provide enrolment [id=%s]", enrolment.getId()), t);
                    return internalServerError();
                });
        }
    }

    @SubjectNotPresent
    public Result addNoShow(String ref) {
        return getPrototype(ref)
            .map(e -> {
                noShowHandler.handleNoShowAndNotify(e);
                return ok();
            })
            .orElse(notFound());
    }

    @Override
    public CompletionStage<ExamEnrolment> requestEnrolment(User user, Reservation reservation)
        throws MalformedURLException {
        URL url = parseUrl(reservation.getExternalRef());
        WSRequest request = wsClient.url(url.toString());
        Function<WSResponse, ExamEnrolment> onSuccess = response -> {
            if (response.getStatus() != Http.Status.OK) {
                logger.warn("Bad status {} received while requesting external enrolment data", response.getStatus());
                return null;
            }
            JsonNode root = response.asJson();
            // Create external exam!
            Exam document = JsonDeserializer.deserialize(Exam.class, root);
            // Set references so that:
            // - external ref is the reference we got from outside. Must not be changed.
            // - local ref is a UUID X. It is used locally for referencing the exam
            // - content's hash is set to X in order to simplify things with frontend

            String externalRef = document.getHash();
            String ref = UUID.randomUUID().toString();
            document.setHash(ref);

            // Filter out optional sections
            ArrayNode optionalSectionsNode = root.has("optionalSections")
                ? (ArrayNode) root.get("optionalSections")
                : Json.newArray();
            Set<Long> ids = StreamSupport.stream(optionalSectionsNode.spliterator(), false)
                .map(JsonNode::asLong)
                .collect(Collectors.toSet());
            document.setExamSections(
                document
                    .getExamSections()
                    .stream()
                    .filter(es -> !es.isOptional() || ids.contains(es.getId()))
                    .collect(Collectors.toSet())
            );

            // Shuffle multi-choice options
            document
                .getExamSections()
                .stream()
                .flatMap(es -> es.getSectionQuestions().stream())
                .forEach(esq -> {
                    Optional<Question.Type> questionType = Optional.ofNullable(esq.getQuestion()).map(
                        Question::getType
                    );
                    if (questionType.isPresent() && questionType.get() == Question.Type.ClaimChoiceQuestion) {
                        // For ClaimChoiceQuestion, ensure options are sorted by ID
                        // (needed because JSON deserialization doesn't apply @OrderBy)
                        List<ExamSectionQuestionOption> sorted = esq
                            .getOptions()
                            .stream()
                            .sorted(Comparator.comparingLong(esqo -> esqo.getOption().getId()))
                            .toList();
                        esq.setOptions(sorted);
                    } else if (esq.isOptionShufflingOn()) {
                        // Shuffle options for non-claim-choice questions
                        List<ExamSectionQuestionOption> shuffled = new ArrayList<>(esq.getOptions());
                        Collections.shuffle(shuffled);
                        esq.setOptions(shuffled);
                    }
                });

            // Shuffle section questions if lottery on
            document.getExamSections().stream().filter(ExamSection::isLotteryOn).forEach(ExamSection::shuffleQuestions);

            Map<String, Object> content;
            try {
                ObjectMapper om = new ObjectMapper();
                String txt = om.writeValueAsString(document);
                content = EJson.parseObject(txt);
            } catch (IOException e) {
                return null;
            }
            return saveEnrolment(user, reservation, externalRef, ref, content);
        };
        return request.get().thenApplyAsync(onSuccess);
    }

    // Two logins at the same time (two windows, a restored browser session) both get here, so the
    // reservation is locked and checked again before saving. Without that both saved an enrolment,
    // and the second one broke the student's logins and exam for the rest of the reservation.
    private ExamEnrolment saveEnrolment(
        User user,
        Reservation reservation,
        String externalRef,
        String ref,
        Map<String, Object> content
    ) {
        try (Transaction tx = DB.beginTransaction()) {
            // Plain SQL: loading a Reservation joins its enrolments, and Postgres refuses FOR UPDATE there
            DB.sqlQuery("SELECT id FROM reservation WHERE id = :id FOR UPDATE")
                .setParameter("id", reservation.getId())
                .findOne();
            List<ExamEnrolment> existing = DB.find(ExamEnrolment.class)
                .where()
                .eq("reservation.id", reservation.getId())
                .setMaxRows(1)
                .findList();
            if (!existing.isEmpty()) {
                tx.commit();
                return existing.getFirst();
            }
            ExternalExam ee = new ExternalExam();
            ee.setExternalRef(externalRef);
            ee.setHash(ref);
            ee.setContent(content);
            ee.setCreator(user);
            ee.setCreated(DateTime.now());
            ee.save();

            ExamEnrolment enrolment = new ExamEnrolment();
            enrolment.setExternalExam(ee);
            enrolment.setReservation(reservation);
            enrolment.setUser(user);
            enrolment.setRandomDelay();
            enrolment.save();
            tx.commit();
            return enrolment;
        }
    }

    private static Query<ExamEnrolment> createQuery() {
        Query<ExamEnrolment> query = DB.find(ExamEnrolment.class);
        PathProperties props = ExaminationController.getPath(true);
        props.apply(query);
        return query;
    }

    private static Optional<ExamEnrolment> getPrototype(String ref) {
        return createQuery()
            .where()
            .eq("reservation.externalRef", ref)
            .or()
            .isNull("exam.parent")
            .isNotNull("collaborativeExam")
            .endOr()
            .orderBy("exam.examSections.id, exam.examSections.sectionQuestions.sequenceNumber")
            .findOneOrEmpty();
    }

    private URL parseUrl(Object... args) throws MalformedURLException {
        final String path = args.length < 1 ? "/api/enrolments/%s" : String.format("/api/enrolments/%s", args);
        return URI.create(configReader.getIopHost() + path).toURL();
    }
}

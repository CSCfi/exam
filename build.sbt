// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

name                   := "exam"
version                := "7.1.0"
licenses += "EUPL 1.2" -> url("https://joinup.ec.europa.eu/software/page/eupl/licence-eupl")
scalaVersion           := "3.8.3"
scalacOptions ++= Seq(
  "-deprecation",
  "-feature",
  "-Wunused:imports",
  "-Wconf:src=routes/.*:silent"
)

lazy val root = (project in file(".")).enablePlugins(PlayScala, PlayEbean)

libraryDependencies ++= Seq(
  javaJdbc,
  ws,
  evolutions,
  filters,
  guice,
  caffeine,
  "com.google.code.gson"     % "gson"               % "2.13.2",
  "com.opencsv"              % "opencsv"            % "5.12.0",
  "net.sf.biweekly"          % "biweekly"           % "0.6.8",
  "org.apache.commons"       % "commons-compress"   % "1.28.0",
  "org.apache.commons"       % "commons-email"      % "1.6.0",
  "org.dhatim"               % "fastexcel"          % "0.20.4",
  "org.cryptonode.jncryptor" % "jncryptor"          % "1.2.0",
  "org.typelevel"           %% "cats-core"          % "2.13.0",
  "org.typelevel"           %% "cats-effect"        % "3.7.0",
  "org.jsoup"                % "jsoup"              % "1.23.2",
  "org.postgresql"           % "postgresql"         % "42.7.14",
  "com.nimbusds"             % "nimbus-jose-jwt"    % "10.5",
  "com.icegreen"             % "greenmail"          % "2.1.8"  % Test,
  "com.icegreen"             % "greenmail-junit4"   % "2.1.8"  % Test,
  "org.apache.poi"           % "poi-ooxml"          % "5.5.1"  % Test,
  "org.eclipse.jetty"        % "jetty-server"       % "12.1.7" % Test,
  "org.eclipse.jetty.ee10"   % "jetty-ee10-servlet" % "12.1.7" % Test,
  "org.yaml"                 % "snakeyaml"          % "2.6"    % Test,
  "org.scalatest"           %% "scalatest"          % "3.2.20" % Test,
  "org.scalatestplus.play"  %% "scalatestplus-play" % "7.0.2"  % Test
)

// Ebean pulls in Joda support transitively; keep it off the classpath so stray Joda imports fail
excludeDependencies += "io.ebean" % "ebean-joda-time"

// Security fixes for transitive dependencies (Play / Pekko / commons-email)
dependencyOverrides ++= Seq(
  "com.fasterxml.jackson.core"    % "jackson-databind"     % "2.21.7",
  "com.fasterxml.jackson.core"    % "jackson-core"         % "2.21.7",
  "com.fasterxml.jackson.core"    % "jackson-annotations"  % "2.21",
  "com.fasterxml.jackson.module" %% "jackson-module-scala" % "2.21.7",
  "ch.qos.logback"                % "logback-core"         % "1.5.38",
  "ch.qos.logback"                % "logback-classic"      % "1.5.38",
  "com.sun.mail"                  % "jakarta.mail"         % "1.6.8",
  "com.google.guava"              % "guava"                % "33.8.0-jre",
  "at.yawk.lz4"                   % "lz4-java"             % "1.11.4",
  "org.apache.logging.log4j"      % "log4j-api"            % "2.25.5"
)

javacOptions ++= Seq("-Xlint:unchecked", "-Xlint:deprecation", "-proc:full")
Test / testOptions += Tests.Argument(TestFrameworks.ScalaTest, "-oD")
// CI splits the specs over several runners: TEST_SHARD=1/2 runs every other spec, starting from the
// first, and 2/2 the rest. New specs join a shard by themselves. Unset, all specs run.
Test / testOptions ++= Def.taskDyn {
  sys.env.get("TEST_SHARD").filter(_.nonEmpty) match {
    case None => Def.task(Seq.empty[TestOption])
    case Some(shard) =>
      val Array(index, count) = shard.split("/").map(_.toInt)
      require(1 <= index && index <= count, s"Bad TEST_SHARD: $shard")
      Def.task {
        val specs = (Test / definedTestNames).value.sorted.zipWithIndex.collect {
          case (name, i) if i % count == index - 1 => name
        }.toSet
        Seq[TestOption](Tests.Filter(specs.contains))
      }
  }
}.value
// Pin the test configuration for every forked test JVM. Without this, a spec that boots a
// Play app without extending BaseIntegrationSpec (which sets this property, but only once it
// has been constructed) falls back to conf/application.conf and therefore to the DEV database.
// Play applies evolutions unconditionally in Test mode - downs included, ignoring autoApply -
// so such a run can wipe the dev database.
Test / javaOptions += "-Dconfig.resource=integrationtest.conf"
// Coverage only applies after `sbt coverage` (see `pnpm coverage:backend`); skip the generated routes
coverageExcludedFiles                  := ".*/routes/main/.*"
routesGenerator                        := InjectedRoutesGenerator
PlayKeys.fileWatchService              := play.dev.filewatch.FileWatchService.polling(500)
Compile / doc / sources                := Seq.empty
Compile / packageDoc / publishArtifact := false

inThisBuild(
  List(
    scalaVersion      := scalaVersion.value,
    semanticdbEnabled := true
  )
)

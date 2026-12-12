import dotenv from "dotenv";
import path from "path";
// Resolve .env relative to this file, not process.cwd() — pm2 restarts can
// run with a different working directory, which otherwise makes dotenv
// silently find nothing.
dotenv.config({ path: path.resolve(__dirname, "../.env") });

import config from "./config";
import logger from "./utils/logger";
import app from "./app";
import { tenantJob } from "./tenancy/jobs";

// Graceful shutdown: flush buffered activity first (pm2 kill_timeout allows ~8 s).
const shutdown = (signal: string) => {
  logger.info(`${signal} received, shutting down gracefully`);
  const done = () => process.exit(0);
  import("./services/activity/engine")
    .then((m) => Promise.race([m.flushOnShutdown(), new Promise((r) => setTimeout(r, 5_000))]))
    .then(done, done);
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

const server = app.listen(config.port, () => {
  logger.info(
    `Server running on port ${config.port} in ${config.nodeEnv} mode`,
  );
});

// Node's default 5-minute socket inactivity timeout was aborting large
// document uploads (Materials tab, lesson notes, etc.) partway through on
// slow connections. Disabling it (0 = no timeout) lets those requests run
// as long as they need to; headersTimeout stays finite so a client that
// never sends headers can't hold a socket open forever.
server.timeout = 0;

// E-learning sweeps (ELEARNING_MODULE_IMPLEMENTATION_PLAN.md §3.2 / §3.6). Auto-publish is
// also applied lazily on every course read, so this only exists for notifications and to
// keep sections current while nobody is looking. Skipped under test.
// Every loop below runs once per active school (MIS-A15): tenantJob() enters each
// tenant's context, isolates failures, locks per (job, tid) and adds a small jitter.
if (config.nodeEnv !== "test") {
  const runSweeps = tenantJob("elearning-sweeps", async (tenant) => {
    try {
      const { publishDueSections } = await import("./services/elearning/courseSeeding");
      const { sweepDueSoon, sweepEmptyPublishedSections } = await import("./services/elearning/courseNotifications");
      await publishDueSections();
      const due = await sweepDueSoon();
      const empty = await sweepEmptyPublishedSections();
      if (due || empty) logger.info(`[elearning] t${tenant.tid} sweep: ${due} due-soon, ${empty} empty-week notifications`);
    } catch (error) {
      logger.error("[elearning] sweep failed", { error, tid: tenant.tid });
    }
  });
  // Lesson Studio generation worker (ELEARNING_AI_LESSON_STUDIO_IMPLEMENTATION_PLAN.md §8.5):
  // durable, claim-guarded, resumes after a restart. ELEARNING_STUDIO_WORKER=false switches it off.
  if (process.env.ELEARNING_STUDIO_WORKER !== "false") {
    import("./services/elearning/generation/worker")
      .then((m) => m.startGenerationWorker())
      .catch((error) => logger.error("[studio] worker failed to start", { error }));
  }
  // File previews (office → PDF, thumbnails, text): one job at a time, durable.
  import("./services/jobs/backgroundJobs")
    .then((m) => m.startJobWorker())
    .catch((error) => logger.error("[jobs] worker failed to start", { error }));
  // Live-presence sweep: expires watchers and keeps SSE streams warm.
  import("./services/elearning/livePresence").then((m) => m.startLiveSweep()).catch(() => undefined);
  // Weekly family summary (Friday afternoon; services/familiesScheduler.ts).
  import("./services/familiesScheduler").then((m) => m.startFamiliesScheduler()).catch(() => undefined);
  setTimeout(runSweeps, 30_000);
  setInterval(runSweeps, 6 * 60 * 60 * 1000).unref();

  // Mentee check-ins nobody opened: nudge the mentor once, escalate an
  // unanswered concern/wellbeing check-in to the coordinators once.
  const runMentorshipSweep = tenantJob("mentorship-sweep", async (tenant) => {
    try {
      const { sweepWaitingCheckIns } = await import("./services/mentorship/notify");
      const r = await sweepWaitingCheckIns();
      if (r.nudged || r.escalated) logger.info(`[mentorship] t${tenant.tid} sweep: ${r.nudged} nudged, ${r.escalated} escalated`);
    } catch (error) {
      logger.error("[mentorship] sweep failed", { error, tid: tenant.tid });
    }
  });
  setTimeout(runMentorshipSweep, 90_000);
  setInterval(runMentorshipSweep, 3 * 60 * 60 * 1000).unref();

  // Student side projects: stale-project nudges and concept reminders (idempotent; each
  // nudge is an event row, so twice a day never sends twice).
  const runSideProjectsSweep = tenantJob("side-projects-sweep", async (tenant) => {
    try {
      const { sweepSideProjects } = await import("./services/sideProjects/sweep");
      const r = await sweepSideProjects();
      if (r.stale || r.conceptPending) logger.info(`[side-projects] t${tenant.tid} sweep: ${r.stale} stale, ${r.conceptPending} concept pending`);
    } catch (error) {
      logger.error("[side-projects] sweep failed", { error, tid: tenant.tid });
    }
  });
  setTimeout(runSideProjectsSweep, 4 * 60_000);
  setInterval(runSideProjectsSweep, 12 * 60 * 60 * 1000).unref();

  // Git reporting: retry webhook deliveries, Friday "your report is ready", auto-submit,
  // nightly reconcile with GitHub (GIT_AUTOMATED_REPORTING_ANALYSIS.md §7, §9.1).
  const runGitHousekeeping = tenantJob("side-projects-git", async (tenant) => {
    try {
      const { gitHousekeeping } = await import("./services/sideProjects/git/jobs");
      const r = await gitHousekeeping();
      if (r.pending || r.notified || r.auto || r.reconciled) logger.info(`[side-projects] t${tenant.tid} git: ${r.pending} events, ${r.notified} drafts sent, ${r.auto} auto-submitted, ${r.reconciled} repos reconciled`);
    } catch (error) {
      logger.error("[side-projects] git housekeeping failed", { error, tid: tenant.tid });
    }
  });
  setTimeout(runGitHousekeeping, 5 * 60_000);
  setInterval(runGitHousekeeping, 10 * 60 * 1000).unref();

  // Automatic strict tenancy (TENANT_SWITCHING_PLAN.md Appendix A.6): report MIS's
  // own fallbacks to school 1, decide per app after 7 clean days, apply MIS's flag.
  const runTenancyStrict = async () => {
    const { tenancyStrictTick } = await import("./services/tenancy/strictMode");
    await tenancyStrictTick();
  };
  setTimeout(() => void runTenancyStrict(), 60_000);
  setInterval(() => void runTenancyStrict(), 60 * 60 * 1000).unref();

  // My AI: once a day, re-check people's own AI keys used in the last 30 days, so a revoked
  // key or an empty account shows up in My AI before the next call fails.
  const runKeySweep = tenantJob("my-ai-key-sweep", async (tenant) => {
    try {
      const { sweepCredentials } = await import("./services/ai/personal/credentials");
      const r = await sweepCredentials();
      if (r.checked) logger.info(`[my-ai] t${tenant.tid} key sweep: ${r.checked} checked, ${r.changed} changed`);
    } catch (error) {
      logger.error("[my-ai] key sweep failed", { error, tid: tenant.tid });
    }
  });
  setTimeout(runKeySweep, 5 * 60_000);
  setInterval(runKeySweep, 24 * 60 * 60 * 1000).unref();

  // Access control v2 (ACCESS_LEVELS_RBAC_IMPLEMENTATION_PLAN.md): register
  // the MIS capability manifest, seed presets/rules (insert-only), then keep
  // rule-owned grants converged with placements once a day. Never throws;
  // ACCESS_V2_BOOTSTRAP=false switches it off.
  import("./services/access/registry")
    .then(async ({ ensureAccessRegistry, accessTablesPresent }) => {
      // Each school's database has its own registry copy (manifest, presets, rules).
      await tenantJob("access-registry", () => ensureAccessRegistry())();
      if (process.env.ACCESS_V2_BOOTSTRAP === "false") return;
      const reconcile = tenantJob("access-reconcile", async (tenant) => {
        try {
          if (!(await accessTablesPresent())) return;
          const { syncRuleGrants } = await import("./services/access/ruleEngine");
          const r = await syncRuleGrants();
          if (r.created + r.ended + r.reactivated + r.repointed > 0) {
            logger.info(`[access] t${tenant.tid} reconcile: +${r.created} ~${r.reactivated + r.repointed} -${r.ended}`);
          }
        } catch (error) {
          logger.error("[access] reconcile failed", { error, tid: tenant.tid });
        }
      });
      setTimeout(reconcile, 60_000);
      setInterval(reconcile, 24 * 60 * 60 * 1000).unref();
    })
    .catch(() => undefined);
}
// Platform activity engine (USAGE_ANALYTICS_IMPLEMENTATION_PLAN.md §9): buffered writes,
// presence, sessions and rollups. Fails soft when migration 095 is absent.
// ACTIVITY_JOBS=false switches the timers off (collection still answers 202).
if (config.nodeEnv !== "test" && process.env.ACTIVITY_JOBS !== "false") {
  import("./services/activity/engine")
    .then(({ startActivityEngine }) => startActivityEngine())
    .catch((error) => logger.error("[activity] engine failed to start", { error }));
}
// Reminder Hub (REMINDERS_SOLUTION_PROPOSAL.md §4): a one-minute dispatcher
// plus a half-hourly re-plan of everyone who has reminders on. Both are
// idempotent and claim-guarded, so an overlapping tick or a second process
// can't double-send. REMINDERS_SCHEDULER=false switches both off.
if (config.nodeEnv !== "test" && process.env.REMINDERS_SCHEDULER !== "false") {
  import("./services/reminders/scheduler")
    .then(({ startReminderScheduler }) => startReminderScheduler())
    .catch((error) => logger.error("[reminders] scheduler failed to start", { error }));
}
// Parent Help Desk sweep (services/parentDesk/sweep.ts): overdue notices, auto-escalation,
// auto-close, anonymisation, delivery retries. Control plane only; PARENT_DESK_SWEEP=false stops it.
if (config.nodeEnv !== "test") {
  import("./services/parentDesk/sweep")
    .then(({ startParentDeskScheduler }) => startParentDeskScheduler())
    .catch((error) => logger.error("[parentDesk] scheduler failed to start", { error }));
}
// Tenant management daily jobs (MULTI_TENANCY_TENANT_MANAGEMENT_PLAN.md §6.7-6.8): renewals,
// GRACE / SUSPENDED moves, retention digest, application expiry, usage fan-out.
// Control plane only; TENANT_MGMT_JOBS=false switches it off.
if (config.nodeEnv !== "test") {
  import("./services/tenantMgmt/jobs")
    .then(({ startTenantMgmtScheduler }) => startTenantMgmtScheduler())
    .catch((error) => logger.error("[tenantMgmt] scheduler failed to start", { error }));
}
// Mandatory office hours (OFFICE_HOURS_IMPLEMENTATION_PLAN.md §7.4): session materialisation,
// register reminders, escalations, digests and the nightly reconcile. Idempotent and keyed.
// OFFICE_HOURS_SCHEDULER=false switches it off.
if (config.nodeEnv !== "test" && process.env.OFFICE_HOURS_SCHEDULER !== "false" && process.env.OFFICE_HOURS_ENABLED !== "false") {
  import("./services/officeHours/scheduler")
    .then(({ startOfficeHoursScheduler }) => startOfficeHoursScheduler())
    .catch((error) => logger.error("[office-hours] scheduler failed to start", { error }));
}
server.headersTimeout = 60000;
server.keepAliveTimeout = 65000;

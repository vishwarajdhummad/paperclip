import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  companies,
  createDb,
  heartbeatRuns,
  issues,
  issueThreadInteractions,
  type Db,
} from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { HttpError } from "../errors.js";
import {
  assertIssueCompletionActorAllowed,
  assertIssueReviewVerdictActorAllowed,
  isIssueReviewVerdictInteraction,
} from "../services/issue-review-policy.js";
import { issueService } from "../services/issues.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("issue review verdict policy", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-issue-review-policy-");
    db = createDb(tempDb.connectionString);
  }, 30_000);

  afterEach(async () => {
    await db.delete(activityLog);
    await db.delete(issueThreadInteractions);
    await db.delete(heartbeatRuns);
    await db.delete(issues);
    await db.delete(agents);
    await db.delete(companies);
  });

  afterAll(async () => {
    await tempDb?.cleanup();
  });

  async function seedReview(policy: "not_creator" | "human_only") {
    const companyId = randomUUID();
    const requesterAgentId = randomUUID();
    const peerAgentId = randomUUID();
    const issueId = randomUUID();
    await db.insert(companies).values({
      id: companyId,
      name: "Review Policy Company",
      issuePrefix: "RPC",
      requireBoardApprovalForNewAgents: false,
    });
    await db.insert(agents).values([
      {
        id: requesterAgentId,
        companyId,
        name: "Requester",
        role: "engineer",
        status: "idle",
        adapterType: "codex_local",
        adapterConfig: {},
        runtimeConfig: {},
        permissions: {},
      },
      {
        id: peerAgentId,
        companyId,
        name: "Peer reviewer",
        role: "engineer",
        status: "idle",
        adapterType: "codex_local",
        adapterConfig: {},
        runtimeConfig: {},
        permissions: {},
      },
    ]);
    const [issue] = await db.insert(issues).values({
      id: issueId,
      companyId,
      title: "Review this",
      status: "in_review",
      priority: "medium",
      reviewPolicy: policy,
      createdByAgentId: requesterAgentId,
    }).returning();
    return { issue, companyId, requesterAgentId, peerAgentId };
  }

  it("does no database work for the default anyone policy", async () => {
    const noQueryDb = new Proxy({}, {
      get() {
        throw new Error("default policy must not query");
      },
    }) as Db;

    await expect(assertIssueReviewVerdictActorAllowed(noQueryDb, {
      issue: { id: randomUUID(), companyId: randomUUID(), reviewPolicy: null },
      actor: { type: "agent", id: randomUUID() },
    })).resolves.toBeUndefined();
  });

  it("blocks the in-review requester under not_creator and admits another agent", async () => {
    const seeded = await seedReview("not_creator");
    expect(seeded.issue.reviewPolicy).toBe("not_creator");
    await db.insert(activityLog).values({
      companyId: seeded.companyId,
      actorType: "agent",
      actorId: seeded.requesterAgentId,
      agentId: seeded.requesterAgentId,
      action: "issue.updated",
      entityType: "issue",
      entityId: seeded.issue.id,
      details: { status: "in_review", _previous: { status: "in_progress" } },
    });

    const denied = assertIssueReviewVerdictActorAllowed(db, {
      issue: seeded.issue,
      actor: { type: "agent", id: seeded.requesterAgentId },
    });
    await expect(denied).rejects.toMatchObject<Partial<HttpError>>({
      status: 403,
      details: expect.objectContaining({
        code: "review_policy_denied",
        policy: "not_creator",
        allowedActor: "writer_other_than_review_requester",
      }),
      message: "Whoever sent this task for review cannot also approve or reject it; someone else must submit the verdict.",
    });
    await expect(assertIssueReviewVerdictActorAllowed(db, {
      issue: seeded.issue,
      actor: { type: "agent", id: seeded.peerAgentId },
    })).resolves.toBeUndefined();
  });

  it("ignores later in-review snapshots that did not record a status transition", async () => {
    const seeded = await seedReview("not_creator");
    await db.insert(activityLog).values([
      {
        companyId: seeded.companyId,
        actorType: "agent",
        actorId: seeded.requesterAgentId,
        agentId: seeded.requesterAgentId,
        action: "issue.updated",
        entityType: "issue",
        entityId: seeded.issue.id,
        details: { status: "in_review", _previous: { status: "in_progress" } },
        createdAt: new Date("2026-08-06T00:00:00.000Z"),
      },
      {
        companyId: seeded.companyId,
        actorType: "agent",
        actorId: seeded.peerAgentId,
        agentId: seeded.peerAgentId,
        action: "issue.updated",
        entityType: "issue",
        entityId: seeded.issue.id,
        details: { status: "in_review", priority: "high" },
        createdAt: new Date("2026-08-06T00:01:00.000Z"),
      },
    ]);

    await expect(assertIssueReviewVerdictActorAllowed(db, {
      issue: seeded.issue,
      actor: { type: "agent", id: seeded.requesterAgentId },
    })).rejects.toMatchObject<Partial<HttpError>>({
      status: 403,
      details: expect.objectContaining({ code: "review_policy_denied" }),
    });
    await expect(assertIssueReviewVerdictActorAllowed(db, {
      issue: seeded.issue,
      actor: { type: "agent", id: seeded.peerAgentId },
    })).resolves.toBeUndefined();
  });

  it("classifies only confirmations created by the review requester as review verdicts", async () => {
    const seeded = await seedReview("not_creator");
    await db.insert(activityLog).values({
      companyId: seeded.companyId,
      actorType: "agent",
      actorId: seeded.requesterAgentId,
      agentId: seeded.requesterAgentId,
      action: "issue.updated",
      entityType: "issue",
      entityId: seeded.issue.id,
      details: {
        status: "in_review",
        reviewInteractionId: "review-confirmation",
        _previous: { status: "in_progress" },
      },
    });

    await expect(isIssueReviewVerdictInteraction(db, {
      issue: seeded.issue,
      interaction: { id: "review-confirmation", createdByAgentId: seeded.requesterAgentId },
    })).resolves.toBe(true);
    await expect(isIssueReviewVerdictInteraction(db, {
      issue: seeded.issue,
      interaction: { id: "review-confirmation", createdByAgentId: seeded.peerAgentId },
    })).resolves.toBe(false);
    await expect(isIssueReviewVerdictInteraction(db, {
      issue: seeded.issue,
      interaction: { id: "requester-sibling", createdByAgentId: seeded.requesterAgentId },
    })).resolves.toBe(false);
  });

  it("classifies an unbound legacy confirmation only when the review requester created it", async () => {
    const seeded = await seedReview("not_creator");
    await db.insert(activityLog).values({
      companyId: seeded.companyId,
      actorType: "agent",
      actorId: seeded.requesterAgentId,
      agentId: seeded.requesterAgentId,
      action: "issue.updated",
      entityType: "issue",
      entityId: seeded.issue.id,
      details: { status: "in_review", _previous: { status: "in_progress" } },
    });

    await expect(isIssueReviewVerdictInteraction(db, {
      issue: seeded.issue,
      interaction: { id: "legacy-review", createdByAgentId: seeded.requesterAgentId },
    })).resolves.toBe(true);
    await expect(isIssueReviewVerdictInteraction(db, {
      issue: seeded.issue,
      interaction: { id: "unrelated-confirmation", createdByAgentId: seeded.peerAgentId },
    })).resolves.toBe(false);
  });

  it("uses authenticated principal type for human_only", async () => {
    const seeded = await seedReview("human_only");
    expect(seeded.issue.reviewPolicy).toBe("human_only");
    const denied = assertIssueReviewVerdictActorAllowed(db, {
      issue: seeded.issue,
      actor: { type: "agent", id: seeded.requesterAgentId },
    });
    await expect(denied).rejects.toMatchObject<Partial<HttpError>>({
      status: 403,
      details: expect.objectContaining({
        code: "review_policy_denied",
        policy: "human_only",
        allowedActor: "authenticated_user_with_issue_write_access",
        remediation: "Ask a person with access to this task to approve or reject it in Paperclip.",
      }),
      message: "Only a signed-in person can approve or reject this review; an agent cannot submit the verdict.",
    });
    await expect(assertIssueReviewVerdictActorAllowed(db, {
      issue: seeded.issue,
      actor: { type: "user", id: "board-user" },
    })).resolves.toBeUndefined();
  });

  describe("closing a task outside review", () => {
    type Seeded = Awaited<ReturnType<typeof seedReview>>;
    let logSequence = 0;

    async function seedTaskInProgress(policy: "not_creator" | "human_only") {
      const seeded = await seedReview(policy);
      await db.update(issues)
        .set({ status: "in_progress", createdByAgentId: null, createdByUserId: "author" })
        .where(eq(issues.id, seeded.issue.id));
      return seeded;
    }

    async function log(seeded: Seeded, entry: Partial<typeof activityLog.$inferInsert>) {
      logSequence += 1;
      await db.insert(activityLog).values({
        companyId: seeded.companyId,
        actorType: "agent",
        actorId: seeded.requesterAgentId,
        action: "issue.updated",
        entityType: "issue",
        entityId: seeded.issue.id,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, logSequence)),
        ...entry,
      });
    }

    async function sendForReview(seeded: Seeded, reviewInteractionId?: string) {
      await log(seeded, {
        details: {
          status: "in_review",
          changes: { status: { from: "in_progress", to: "in_review" } },
          ...(reviewInteractionId ? { reviewInteractionId } : {}),
          _previous: { status: "in_progress" },
        },
      });
    }

    async function seedCard(
      seeded: Seeded,
      card: Partial<typeof issueThreadInteractions.$inferInsert> = {},
    ) {
      const [row] = await db.insert(issueThreadInteractions).values({
        companyId: seeded.companyId,
        issueId: seeded.issue.id,
        kind: "request_confirmation",
        status: "accepted",
        createdByAgentId: seeded.requesterAgentId,
        resolvedByUserId: "board-user",
        payload: { version: 1, prompt: "Approve this work?" },
        ...card,
      }).returning();
      return row!.id;
    }

    function update(seeded: Seeded, patch: Parameters<ReturnType<typeof issueService>["update"]>[1]) {
      return issueService(db).update(seeded.issue.id, patch);
    }

    async function expectRefused(
      seeded: Seeded,
      patch: Parameters<ReturnType<typeof issueService>["update"]>[1] = {
        status: "done",
        actorAgentId: seeded.requesterAgentId,
      },
    ) {
      const read = () => db
        .select({ status: issues.status, reviewPolicy: issues.reviewPolicy })
        .from(issues)
        .where(eq(issues.id, seeded.issue.id));
      const before = await read();
      const denial = await update(seeded, patch).then(() => null, (error: HttpError) => error);
      expect(denial).toMatchObject({
        status: 403,
        details: {
          code: "review_policy_denied",
          policy: seeded.issue.reviewPolicy,
          issueId: seeded.issue.id,
        },
      });
      const { remediation } = denial!.details as { remediation: string };
      expect(`${denial!.message} ${remediation}`).not.toMatch(/_|[a-z][A-Z]|[0-9a-f]{8}-/);
      expect(await read()).toEqual(before);
    }

    it("refuses an agent when a human_only task was never reviewed", async () => {
      await expectRefused(await seedTaskInProgress("human_only"));
    });

    it("admits an agent after a person accepts the review card it named", async () => {
      const seeded = await seedTaskInProgress("human_only");
      await sendForReview(seeded, await seedCard(seeded));

      await expect(update(seeded, { status: "done", actorAgentId: seeded.requesterAgentId }))
        .resolves.toMatchObject({ status: "done" });
    });

    it.each([
      ["is pending", { status: "pending", resolvedByUserId: null }],
      ["was rejected", { status: "rejected" }],
      ["approved a plan", {
        payload: {
          version: 1 as const,
          prompt: "Approve this plan?",
          target: { type: "issue_document" as const, key: "plan", revisionId: randomUUID() },
        },
      }],
      ["chose a repository connection", {
        payload: {
          version: 1 as const,
          prompt: "Choose a connection",
          projectGitAuthorization: { version: 1 as const, projectId: randomUUID() },
        },
      }],
    ])("refuses an agent when the named card %s", async (_label, card) => {
      const seeded = await seedTaskInProgress("human_only");
      await sendForReview(seeded, await seedCard(seeded, card));

      await expectRefused(seeded);
    });

    it("refuses an agent when another agent accepted a human_only review", async () => {
      const seeded = await seedTaskInProgress("human_only");
      await sendForReview(seeded, await seedCard(seeded, {
        resolvedByUserId: null,
        resolvedByAgentId: seeded.peerAgentId,
      }));

      await expectRefused(seeded);
    });

    it("does not count an accepted card that the review did not name", async () => {
      const seeded = await seedTaskInProgress("human_only");
      await seedCard(seeded);
      await sendForReview(seeded, await seedCard(seeded, { status: "pending", resolvedByUserId: null }));

      await expectRefused(seeded);
    });

    it("does not reuse an approval in a later review", async () => {
      const seeded = await seedTaskInProgress("human_only");
      await sendForReview(seeded, await seedCard(seeded));
      await sendForReview(seeded);

      await expectRefused(seeded);
    });

    it.each<[string, Partial<typeof activityLog.$inferInsert>]>([
      ["a task update", { details: { status: "done", _previous: { status: "in_progress" } } }],
      ["a native run", {
        actorType: "system",
        details: { fromStatus: "in_progress", toStatus: "done" },
      }],
      ["a plugin", { details: { patch: { status: "done" }, _previous: { status: "in_progress" } } }],
      ["a claim completion", { action: "issue.completed", details: { claimEpoch: 1 } }],
      ["a stalled review decision", {
        action: "issue.stalled_review_decided",
        details: { action: "approve", status: "done", _previous: { status: "in_review" } },
      }],
      ["a comment that reopened it", {
        details: { status: "todo", reopened: true, reopenedFrom: "done" },
      }],
      ["a headless reopen", {
        action: "issue.reopened",
        details: { previousStatus: "done", status: "todo" },
      }],
      ["a cancellation", { details: { status: "cancelled", _previous: { status: "in_progress" } } }],
    ])("does not reuse an approval once %s shows the task was closed", async (_label, entry) => {
      const seeded = await seedTaskInProgress("human_only");
      await sendForReview(seeded, await seedCard(seeded));
      await log(seeded, entry);

      await expectRefused(seeded);
    });

    it("refuses an agent when a not_creator task was never sent for review", async () => {
      const seeded = await seedTaskInProgress("not_creator");
      await expectRefused(seeded);
      await expectRefused(seeded, { status: "done", actorAgentId: seeded.peerAgentId });
    });

    it("admits a not_creator reviewer that checked the task out", async () => {
      const seeded = await seedTaskInProgress("not_creator");
      await sendForReview(seeded);

      await expectRefused(seeded);
      await expect(update(seeded, { status: "done", actorAgentId: seeded.peerAgentId }))
        .resolves.toMatchObject({ status: "done" });
    });

    it("admits the not_creator requester only after someone else accepts its card", async () => {
      const seeded = await seedTaskInProgress("not_creator");
      await sendForReview(seeded, await seedCard(seeded, {
        resolvedByUserId: null,
        resolvedByAgentId: seeded.requesterAgentId,
      }));
      await expectRefused(seeded);

      await sendForReview(seeded, await seedCard(seeded, {
        resolvedByUserId: null,
        resolvedByAgentId: seeded.peerAgentId,
      }));
      await expect(update(seeded, { status: "done", actorAgentId: seeded.requesterAgentId }))
        .resolves.toMatchObject({ status: "done" });
    });

    it.each(["in_progress", "in_review"])(
      "treats the agent of a native run as the review requester from %s",
      async (status) => {
        const seeded = await seedTaskInProgress("not_creator");
        const [run] = await db.insert(heartbeatRuns).values({
          companyId: seeded.companyId,
          agentId: seeded.requesterAgentId,
          status: "succeeded",
        }).returning();
        await log(seeded, {
          actorType: "system",
          actorId: "native-status-committer",
          runId: run!.id,
          details: { fromStatus: "in_progress", toStatus: "in_review" },
        });
        await db.update(issues).set({ status }).where(eq(issues.id, seeded.issue.id));

        await expectRefused(seeded);
        await expect(update(seeded, { status: "done", actorAgentId: seeded.peerAgentId }))
          .resolves.toMatchObject({ status: "done" });
      },
    );

    it("does not let an agent drop a review policy that refuses it", async () => {
      const seeded = await seedTaskInProgress("not_creator");
      await expectRefused(seeded, {
        reviewPolicy: "anyone",
        actorAgentId: seeded.requesterAgentId,
      });

      await sendForReview(seeded);
      await expect(update(seeded, { reviewPolicy: "anyone", actorAgentId: seeded.peerAgentId }))
        .resolves.toMatchObject({ reviewPolicy: "anyone" });
    });

    it("lets a person close the task and change its policy", async () => {
      const seeded = await seedTaskInProgress("human_only");
      await expect(update(seeded, { reviewPolicy: "not_creator", actorUserId: "board-user" }))
        .resolves.toMatchObject({ reviewPolicy: "not_creator" });
      await expect(update(seeded, { status: "done", actorUserId: "board-user" }))
        .resolves.toMatchObject({ status: "done" });
    });

    it("does no database work for the default policy or a person", async () => {
      const noQueryDb = new Proxy({}, {
        get() {
          throw new Error("this completion must not query");
        },
      }) as Db;
      const issue = { id: randomUUID(), companyId: randomUUID(), status: "in_progress" };

      const agent = { type: "agent" as const, id: randomUUID() };

      await expect(assertIssueCompletionActorAllowed(noQueryDb, {
        issue: { ...issue, reviewPolicy: "human_only" },
        actor: agent,
      })).rejects.toThrow("this completion must not query");
      await expect(assertIssueCompletionActorAllowed(noQueryDb, {
        issue: { ...issue, reviewPolicy: null },
        actor: agent,
      })).resolves.toBeUndefined();
      await expect(assertIssueCompletionActorAllowed(noQueryDb, {
        issue: { ...issue, reviewPolicy: "human_only" },
        actor: { type: "user", id: "board-user" },
      })).resolves.toBeUndefined();
    });
  });
});

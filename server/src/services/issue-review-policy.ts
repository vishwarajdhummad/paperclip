import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { activityLog, heartbeatRuns, issueThreadInteractions, type Db } from "@paperclipai/db";
import type { IssueReviewPolicy, RequestConfirmationPayload } from "@paperclipai/shared";
import { forbidden, type HttpError } from "../errors.js";

export interface IssueReviewVerdictActor {
  type: "agent" | "user";
  id: string;
}

export interface IssueReviewRequester extends IssueReviewVerdictActor {
  reviewInteractionId: string | null;
}

interface ReviewPolicyIssue {
  id: string;
  companyId: string;
  reviewPolicy?: IssueReviewPolicy | null;
  createdByAgentId?: string | null;
  createdByUserId?: string | null;
}

interface IssueReviewRound {
  requester: IssueReviewVerdictActor | null;
  reviewInteractionId: string | null;
}

const HEADLESS_REVIEW_ENTRY_ACTIONS = ["issue.claim_released", "issue.handed_off"];
const STATUS_CHANGE_ACTIONS = [
  "issue.updated",
  "issue.checked_out",
  "issue.reopened",
  "issue.stalled_review_decided",
  ...HEADLESS_REVIEW_ENTRY_ACTIONS,
];

function resolveIssueCreator(issue: ReviewPolicyIssue): IssueReviewVerdictActor | null {
  if (issue.createdByAgentId && !issue.createdByUserId) {
    return { type: "agent", id: issue.createdByAgentId };
  }
  if (issue.createdByUserId && !issue.createdByAgentId) {
    return { type: "user", id: issue.createdByUserId };
  }
  return null;
}

function isSameActor(left: IssueReviewVerdictActor, right: IssueReviewVerdictActor) {
  return left.type === right.type && left.id === right.id;
}

async function readCurrentReviewRound(
  db: Db,
  issue: ReviewPolicyIssue,
): Promise<IssueReviewRound | null> {
  const statusBefore = sql<string | null>`coalesce(
    ${activityLog.details} #>> '{changes,status,from}',
    ${activityLog.details} #>> '{_previous,status}',
    ${activityLog.details} ->> 'fromStatus',
    ${activityLog.details} ->> 'previousStatus',
    ${activityLog.details} ->> 'reopenedFrom'
  )`;
  const statusAfter = sql<string | null>`coalesce(
    ${activityLog.details} #>> '{changes,status,to}',
    ${activityLog.details} #>> '{patch,status}',
    ${activityLog.details} ->> 'toStatus',
    ${activityLog.details} ->> 'status'
  )`;
  const [latest] = await db
    .select({
      actorType: activityLog.actorType,
      actorId: activityLog.actorId,
      agentId: sql<string | null>`coalesce(${activityLog.agentId}, ${heartbeatRuns.agentId})`,
      details: activityLog.details,
      statusAfter,
    })
    .from(activityLog)
    .leftJoin(heartbeatRuns, eq(heartbeatRuns.id, activityLog.runId))
    .where(and(
      eq(activityLog.companyId, issue.companyId),
      eq(activityLog.entityType, "issue"),
      eq(activityLog.entityId, issue.id),
      or(
        eq(activityLog.action, "issue.completed"),
        and(
          inArray(activityLog.action, STATUS_CHANGE_ACTIONS),
          or(
            sql`${statusBefore} in ('done', 'cancelled')`,
            sql`${statusAfter} in ('done', 'cancelled')`,
            and(
              sql`${statusAfter} = 'in_review'`,
              or(
                sql`${statusBefore} <> 'in_review'`,
                inArray(activityLog.action, HEADLESS_REVIEW_ENTRY_ACTIONS),
              ),
            ),
          ),
        ),
      ),
    ))
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(1);
  if (latest?.statusAfter !== "in_review") return null;

  const reviewInteractionId = latest.details?.reviewInteractionId;
  return {
    requester: latest.actorType === "agent" || latest.actorType === "user"
      ? { type: latest.actorType, id: latest.actorId }
      : latest.agentId
        ? { type: "agent", id: latest.agentId }
        : null,
    reviewInteractionId: typeof reviewInteractionId === "string" ? reviewInteractionId : null,
  };
}

export async function resolveIssueReviewRequester(
  db: Db,
  issue: ReviewPolicyIssue,
): Promise<IssueReviewRequester | null> {
  const transition = await db
    .select({
      actorType: activityLog.actorType,
      actorId: activityLog.actorId,
      details: activityLog.details,
    })
    .from(activityLog)
    .where(and(
      eq(activityLog.companyId, issue.companyId),
      eq(activityLog.entityType, "issue"),
      eq(activityLog.entityId, issue.id),
      eq(activityLog.action, "issue.updated"),
      sql`(
        (
          ${activityLog.details} ->> 'status' = 'in_review'
          AND ${activityLog.details} -> '_previous' ->> 'status' IS NOT NULL
          AND ${activityLog.details} -> '_previous' ->> 'status' <> 'in_review'
        )
        OR
        (
          ${activityLog.details} -> 'changes' -> 'status' ->> 'to' = 'in_review'
          AND ${activityLog.details} -> 'changes' -> 'status' ->> 'from' IS NOT NULL
          AND ${activityLog.details} -> 'changes' -> 'status' ->> 'from' <> 'in_review'
        )
      )`,
    ))
    .orderBy(desc(activityLog.createdAt), desc(activityLog.id))
    .limit(1)
    .then((rows) => rows[0] ?? null);

  if (transition?.actorType === "agent" || transition?.actorType === "user") {
    const reviewInteractionId = typeof transition.details?.reviewInteractionId === "string"
      ? transition.details.reviewInteractionId
      : null;
    return { type: transition.actorType, id: transition.actorId, reviewInteractionId };
  }
  const creator = resolveIssueCreator(issue);
  return creator ? { ...creator, reviewInteractionId: null } : null;
}

export async function isIssueReviewVerdictInteraction(
  db: Db,
  input: {
    issue: ReviewPolicyIssue;
    interaction: {
      id: string;
      createdByAgentId?: string | null;
      createdByUserId?: string | null;
    };
  },
): Promise<boolean> {
  const requester = await resolveIssueReviewRequester(db, input.issue);
  if (!requester) return false;
  if (requester.reviewInteractionId && requester.reviewInteractionId !== input.interaction.id) return false;
  // Older review transitions did not persist the interaction binding. In that
  // case, an unattributed confirmation is ambiguous and must fail closed.
  // Confirmations attributed to an unrelated writer remain independently
  // resolvable, while requester-created confirmations inherit the issue policy.
  if (!requester.reviewInteractionId
    && !input.interaction.createdByAgentId
    && !input.interaction.createdByUserId) {
    return true;
  }
  return requester.type === "agent"
    ? input.interaction.createdByAgentId === requester.id
    : input.interaction.createdByUserId === requester.id;
}

const ALLOWED_VERDICT_ACTOR = {
  human_only: "authenticated_user_with_issue_write_access",
  not_creator: "writer_other_than_review_requester",
} as const;

function reviewPolicyDenial(
  issue: ReviewPolicyIssue,
  policy: keyof typeof ALLOWED_VERDICT_ACTOR,
  message: string,
  remediation: string,
) {
  return forbidden(message, {
    code: "review_policy_denied",
    policy,
    allowedActor: ALLOWED_VERDICT_ACTOR[policy],
    remediation,
    issueId: issue.id,
  });
}

async function findReviewVerdictDenial(
  db: Db,
  input: {
    issue: ReviewPolicyIssue;
    actor: IssueReviewVerdictActor;
    reviewPolicy?: IssueReviewPolicy | null;
  },
): Promise<HttpError | null> {
  const policy = input.reviewPolicy ?? input.issue.reviewPolicy ?? "anyone";
  if (policy === "anyone") return null;

  if (policy === "human_only") {
    return input.actor.type === "user" ? null : reviewPolicyDenial(
      input.issue,
      policy,
      "Only a signed-in person can approve or reject this review; an agent cannot submit the verdict.",
      "Ask a person with access to this task to approve or reject it in Paperclip.",
    );
  }

  const round = await readCurrentReviewRound(db, input.issue);
  const requester = round?.requester ?? resolveIssueCreator(input.issue);
  if (!requester) {
    return reviewPolicyDenial(
      input.issue,
      policy,
      "Someone other than whoever sent this task for review must decide it, and Paperclip could not tell who sent it.",
      "Move the task out of review and back into review so Paperclip records who sent it, then have someone else submit the verdict.",
    );
  }
  return isSameActor(requester, input.actor) ? reviewPolicyDenial(
    input.issue,
    policy,
    "Whoever sent this task for review cannot also approve or reject it; someone else must submit the verdict.",
    "Have someone else with access to this task submit the verdict.",
  ) : null;
}

export async function assertIssueReviewVerdictActorAllowed(
  db: Db,
  input: Parameters<typeof findReviewVerdictDenial>[1],
): Promise<void> {
  const denial = await findReviewVerdictDenial(db, input);
  if (denial) throw denial;
}

async function readReviewApprover(
  db: Db,
  issue: ReviewPolicyIssue,
  reviewInteractionId: string,
): Promise<IssueReviewVerdictActor | null> {
  const [card] = await db
    .select({
      payload: issueThreadInteractions.payload,
      agentId: issueThreadInteractions.resolvedByAgentId,
      userId: issueThreadInteractions.resolvedByUserId,
    })
    .from(issueThreadInteractions)
    .where(and(
      eq(issueThreadInteractions.id, reviewInteractionId),
      eq(issueThreadInteractions.companyId, issue.companyId),
      eq(issueThreadInteractions.issueId, issue.id),
      eq(issueThreadInteractions.status, "accepted"),
    ));
  if (!card) return null;
  const { target, projectGitAuthorization } = card.payload as Partial<RequestConfirmationPayload>;
  const approvesFinishedWork = !projectGitAuthorization
    && !(target?.type === "issue_document" && target.key === "plan");
  if (!approvesFinishedWork) return null;
  if (card.agentId) return { type: "agent", id: card.agentId };
  return card.userId ? { type: "user", id: card.userId } : null;
}

export async function findIssueCompletionDenial(
  db: Db,
  input: {
    issue: ReviewPolicyIssue & { status: string };
    actor: IssueReviewVerdictActor;
  },
): Promise<HttpError | null> {
  const { issue, actor } = input;
  const policy = issue.reviewPolicy ?? "anyone";
  if (policy === "anyone") return null;
  if (issue.status === "in_review") return findReviewVerdictDenial(db, input);
  if (actor.type === "user") return null;

  const round = await readCurrentReviewRound(db, issue);
  const requester = round?.requester ?? resolveIssueCreator(issue);
  const mayDecide = (candidate: IssueReviewVerdictActor) => policy === "human_only"
    ? candidate.type === "user"
    : requester !== null && !isSameActor(candidate, requester);
  if (round && mayDecide(actor)) return null;
  const approver = round?.reviewInteractionId
    ? await readReviewApprover(db, issue, round.reviewInteractionId)
    : null;
  if (approver && mayDecide(approver)) return null;

  return reviewPolicyDenial(
    issue,
    policy,
    policy === "human_only"
      ? "A person must approve this task before an agent can close it or change its review policy."
      : "Someone other than whoever sends this task for review must approve it before an agent can close it or change its review policy.",
    "Ask for approval with a confirmation card, send the task for review with that card, and close the task after the card is accepted.",
  );
}

export async function assertIssueCompletionActorAllowed(
  db: Db,
  input: Parameters<typeof findIssueCompletionDenial>[1],
): Promise<void> {
  const denial = await findIssueCompletionDenial(db, input);
  if (denial) throw denial;
}

// A full run through the Tsenta sandbox with the SDK: usage, a job URL check, the member's
// application password, three applications (answered, reviewed and approved, reviewed and
// rejected), recommendations, the member's inbox, Gmail connection and mail source, credit
// purchases, the jobs database, tools and customer payments. It deletes the member it made, even
// when a step fails.
//
// It runs only with a sandbox key, so it can never apply to a real job:
//
//   TSENTA_PARTNER_KEY=sk_test_... bun examples/sandbox_flow.ts
//
// It prints one line per step and nothing sensitive: no key, password, link or message content.
import {
  APIError,
  type ApplicationEvent,
  type ApplicationStatus,
  type Candidate,
  type FieldValue,
  type InboxMessage,
  NotFoundError,
  openFields,
  type ReviewEdit,
  type ReviewField,
  SANDBOX_BASE_URL,
  Tsenta,
  unansweredFields,
} from "../src/index.js";

/** What the example reads from the runtime, where it has a `process` global. */
interface Runtime {
  env?: Record<string, string | undefined>;
  exitCode?: number;
}

/** What the steps share. */
interface Run {
  /** The applications the run made. */
  applicationIds: string[];
  failures: number;
  /** The member the run applies for, made by its first call and deleted at the end. */
  member: string;
  tsenta: Tsenta;
}

const runtime = (globalThis as { process?: Runtime }).process;
const SANDBOX_KEY_PREFIX = "sk_test_";
const POLL_EVERY_MS = 3000;
const POLL_FOR_MS = 90_000;
const SANDBOX_JOBS = "https://jobs.example.com/tsenta-partner-sandbox";
const DELIVERY_DRIVER = `${SANDBOX_JOBS}/delivery-driver-san-francisco`;
const WAREHOUSE_ASSOCIATE = `${SANDBOX_JOBS}/warehouse-associate-night-oakland`;
const FORKLIFT_OPERATOR = `${SANDBOX_JOBS}/forklift-operator-day-south-san-francisco`;
const RECOMMENDATIONS_SHOWN = 5;
const ENDED: readonly ApplicationStatus[] = ["SUBMITTED", "FAILED"];
const MULTIPLE_CHOICE_KINDS = new Set(["checkbox", "multi_select"]);

function memberId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `sdk-e2e-ts-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** A synthetic candidate: an example.com email, a 555 phone number and a San Francisco ZIP. */
function candidate(member: string): Candidate {
  return { authorizedToWorkInUS: true, email: `${member}@example.com`, firstName: "Sandbox", lastName: "Candidate", phone: "+14155550123", zip: "94103" };
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** An error as one short line: an API error's status and code, or another error's message. */
function failureOf(error: unknown): string {
  if (error instanceof APIError) {
    return `${error.status} ${error.code ?? "with no code"}`;
  }
  return error instanceof Error ? error.message : String(error);
}

async function step(run: Run, number: number, name: string, action: (run: Run) => Promise<string>): Promise<void> {
  try {
    const outcome = await action(run);
    console.log(`${number}. ${name}: ok, ${outcome}`);
  } catch (error) {
    run.failures += 1;
    console.log(`${number}. ${name}: failed, ${failureOf(error)}`);
  }
}

/** Reads the application every 3 seconds, for up to 90, until it has `status`. */
async function waitFor(run: Run, applicationId: string, status: ApplicationStatus, deadline = Date.now() + POLL_FOR_MS): Promise<ApplicationEvent> {
  const application = await run.tsenta.applications.get(applicationId);
  if (application.status === status) {
    return application;
  }
  if (ENDED.includes(application.status)) {
    throw new Error(`the application ended ${application.status} (${application.failureReason ?? "no reason"}), not ${status}`);
  }
  if (Date.now() + POLL_EVERY_MS > deadline) {
    throw new Error(`the application was still ${application.status} after ${POLL_FOR_MS / 1000} s`);
  }
  await pause(POLL_EVERY_MS);
  return waitFor(run, applicationId, status, deadline);
}

async function apply(run: Run, jobUrl: string, reviewBeforeSubmit: boolean): Promise<string> {
  const { applicationId } = await run.tsenta.applications.create({ candidate: candidate(run.member), externalUserId: run.member, jobUrl, reviewBeforeSubmit });
  run.applicationIds.push(applicationId);
  return applicationId;
}

/** An answer for an open review field: the first option's value where it has options, else "yes". */
function answerFor(field: ReviewField): FieldValue {
  const [first] = field.options ?? [];
  if (!first) {
    return "yes";
  }
  return MULTIPLE_CHOICE_KINDS.has(field.kind) ? [first.value] : first.value;
}

async function usage({ tsenta }: Run): Promise<string> {
  const { balanceCents } = await tsenta.usage.get();
  return `balance ${balanceCents} cents`;
}

async function checkJobUrl({ tsenta }: Run): Promise<string> {
  const { results } = await tsenta.applications.check({ urls: [DELIVERY_DRIVER] });
  const [result] = results;
  if (!result?.supported) {
    throw new Error(`the job is not supported (${result?.reason ?? "no reason"})`);
  }
  return "supported";
}

/** Comes before the first application: after it, the password can't change (`409 password_in_use`). */
async function applicationPassword({ member, tsenta }: Run): Promise<string> {
  await tsenta.members.applicationPassword.set(member, { generate: true });
  await tsenta.members.applicationPassword.get(member);
  return "a generated password is set and reads back";
}

async function applyAndAnswer(run: Run): Promise<string> {
  const applicationId = await apply(run, DELIVERY_DRIVER, false);
  const { questions = [] } = await waitFor(run, applicationId, "NEEDS_ANSWERS");
  const answers = questions.map(({ questionId }) => ({ questionId, value: "yes" }));
  await run.tsenta.applications.answer(applicationId, { answers });
  const { submission } = await waitFor(run, applicationId, "SUBMITTED");
  return `SUBMITTED after ${answers.length} answer(s), proof ${submission?.proof ?? "not given"}`;
}

async function applyReviewAndApprove(run: Run): Promise<string> {
  const applicationId = await apply(run, WAREHOUSE_ASSOCIATE, true);
  const { review } = await waitFor(run, applicationId, "NEEDS_REVIEW");
  if (!review) {
    throw new Error("the application needs review but has no form");
  }
  const open = openFields(review);
  const edits: ReviewEdit[] = open.map((field) => ({ fieldId: field.fieldId, value: answerFor(field) }));
  if (unansweredFields(review, edits).length > 0) {
    throw new Error("an open field has no answer");
  }
  const decision = { decision: "approve", edits, reviewId: review.reviewId } as const;
  await run.tsenta.applications.review(applicationId, { ...decision, validateOnly: true });
  await run.tsenta.applications.review(applicationId, decision);
  await waitFor(run, applicationId, "SUBMITTED");
  const labels = open.map((field) => `"${field.label}"`).join(", ");
  return `SUBMITTED, open fields ${labels || "none"} answered and validated first`;
}

async function applyReviewAndReject(run: Run): Promise<string> {
  const applicationId = await apply(run, FORKLIFT_OPERATOR, true);
  const { review } = await waitFor(run, applicationId, "NEEDS_REVIEW");
  if (!review) {
    throw new Error("the application needs review but has no form");
  }
  await run.tsenta.applications.review(applicationId, { decision: "reject", reviewId: review.reviewId });
  const { failureReason, refunded } = await waitFor(run, applicationId, "FAILED");
  return `FAILED (${failureReason ?? "no reason"}), refunded ${refunded}`;
}

async function recommendations({ member, tsenta }: Run): Promise<string> {
  const titles: string[] = [];
  for await (const job of tsenta.recommendations.searchAll({ externalUserId: member, limit: RECOMMENDATIONS_SHOWN, zip: "94103" })) {
    titles.push(job.title);
    if (titles.length === RECOMMENDATIONS_SHOWN) {
      break;
    }
  }
  return titles.length > 0 ? titles.join("; ") : "no jobs";
}

/** The member's inbox messages, read again every 3 seconds for up to 90 until there is one. */
async function listedMessages(run: Run, deadline = Date.now() + POLL_FOR_MS): Promise<InboxMessage[]> {
  const messages: InboxMessage[] = [];
  for await (const message of run.tsenta.inbox.messages.listAll({ externalUserId: run.member })) {
    messages.push(message);
  }
  if (messages.length > 0 || Date.now() + POLL_EVERY_MS > deadline) {
    return messages;
  }
  await pause(POLL_EVERY_MS);
  return listedMessages(run, deadline);
}

async function inbox(run: Run): Promise<string> {
  const { member, tsenta } = run;
  await tsenta.members.inbox.create(member, { firstName: "Sandbox", lastName: "Candidate" });
  await tsenta.members.inbox.sendSandboxMessage(member, { kind: "verification_code" });
  const messages = await listedMessages(run);
  const [first] = messages;
  if (!first) {
    throw new Error("the inbox lists no message");
  }
  const message = await tsenta.inbox.messages.get(first.messageId);
  return `${messages.length} message(s), the first ${message.verification ? "a verification email" : "not a verification email"}`;
}

async function gmail({ member, tsenta }: Run): Promise<string> {
  await tsenta.members.gmail.createConnectLink(member);
  const { status } = await tsenta.members.gmail.get(member);
  await tsenta.members.gmail.disconnect(member);
  return `connect link made, status ${status}, disconnected`;
}

async function mailSource({ member, tsenta }: Run): Promise<string> {
  await tsenta.members.mailSource.set(member, { mailSource: "tsenta_inbox" });
  const { mailSource: source } = await tsenta.members.mailSource.get(member);
  return `mail source ${source}`;
}

async function creditPurchases({ tsenta }: Run): Promise<string> {
  const { data } = await tsenta.credit.purchases.list();
  return `${data.length} purchase(s)`;
}

async function catalogUsage({ tsenta }: Run): Promise<string> {
  try {
    const { enabled, remaining } = await tsenta.catalog.usage();
    return enabled ? `${remaining} job(s) of quota left` : "no jobs database access";
  } catch (error) {
    if (error instanceof APIError) {
      return `refused, ${failureOf(error)}`;
    }
    throw error;
  }
}

async function tools({ member, tsenta }: Run): Promise<string> {
  const { tools: listed } = await tsenta.tools.list(member);
  return `${listed.length} tool(s)`;
}

async function customerPayments({ applicationIds, tsenta }: Run): Promise<string> {
  const [applicationId = "app_sdk_e2e"] = applicationIds;
  try {
    const { payments } = await tsenta.customers.payments.get("sdk-e2e", { applicationIds: [applicationId] });
    return `${payments.length} payment(s) recorded`;
  } catch (error) {
    if (error instanceof APIError) {
      return `refused, as for any account that doesn't resell, ${failureOf(error)}`;
    }
    throw error;
  }
}

async function deleteMember({ member, tsenta }: Run): Promise<string> {
  try {
    await tsenta.members.delete(member);
    return "deleted";
  } catch (error) {
    if (error instanceof NotFoundError) {
      return "nothing to delete: no step made the member";
    }
    throw error;
  }
}

/** Runs every step and answers the exit code: 0 when every step passed, 1 when one failed, 2 when it refused to run. */
async function main(): Promise<number> {
  const apiKey = runtime?.env?.TSENTA_PARTNER_KEY ?? "";
  if (!apiKey.startsWith(SANDBOX_KEY_PREFIX)) {
    console.error("Refusing to run: this example applies to jobs, so it runs only in the sandbox. Set TSENTA_PARTNER_KEY to an sk_test_ key.");
    return 2;
  }
  const run: Run = { applicationIds: [], failures: 0, member: memberId(), tsenta: new Tsenta({ apiKey, baseUrl: SANDBOX_BASE_URL }) };
  try {
    await step(run, 1, "usage", usage);
    await step(run, 2, "check the job URL", checkJobUrl);
    await step(run, 3, "application password", applicationPassword);
    await step(run, 4, "apply and answer its question", applyAndAnswer);
    await step(run, 5, "apply with review, then approve", applyReviewAndApprove);
    await step(run, 6, "apply with review, then reject", applyReviewAndReject);
    await step(run, 7, "recommendations near 94103", recommendations);
    await step(run, 8, "member inbox", inbox);
    await step(run, 9, "member Gmail", gmail);
    await step(run, 10, "mail source", mailSource);
    await step(run, 11, "credit purchases", creditPurchases);
    await step(run, 12, "jobs database usage", catalogUsage);
    await step(run, 13, "tools", tools);
    await step(run, 14, "customer payments", customerPayments);
  } finally {
    await step(run, 15, "delete the member", deleteMember);
  }
  return run.failures > 0 ? 1 : 0;
}

const exitCode = await main();
if (runtime) {
  runtime.exitCode = exitCode;
}

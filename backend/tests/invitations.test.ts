import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import { env } from "../src/config/env";
import type { AuthEmailJob } from "../src/modules/auth/auth-email.queue";
import { processAuthEmail } from "../src/modules/auth/auth-email.worker";
import { type ApiError, call, callJson, DEMO_OWNER, DEMO_SALES, freshSeed, signedIn } from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails, queuedToken, recordingSender } from "./helpers/auth-email";
import { captureLogs } from "./helpers/capture-logs";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Invitations, business side + the invite email (step 1.4, D-028).

const [demoId] = SEED_TENANT_IDS as [string, string];
const base = `/api/v1/t/${demoId}/invitations`;
const TEAM = seedId("8001", "team");
const NEW_EMAIL = "new.person@example.com";
const BAD_LINK = "This link has expired or was already used.";

interface Invitation {
  id: string;
  email: string;
  role: string;
  team: { id: string; name: string } | null;
  invitedByName: string | null;
}

let admin: Client;
let owner: string;

const invite = (
  body: Record<string, unknown> = { email: NEW_EMAIL, roleKey: "salesperson", teamId: TEAM },
  key?: string,
) =>
  callJson<Invitation & ApiError>("POST", base, {
    cookie: owner,
    body,
    headers: key ? { "Idempotency-Key": key } : {},
  });
const lookup = (token: string) =>
  callJson<ApiError & { email: string }>("POST", "/api/v1/auth/invitations/lookup", { body: { token } });

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  await clearAuthEmailJobs();
  owner = await signedIn(DEMO_OWNER);
});

afterEach(async () => {
  await clearAuthEmailJobs();
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("POST /invitations", () => {
  test("creates, queues one invite email, and the worker sends it once", async () => {
    const res = await invite();
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: NEW_EMAIL, role: "salesperson", invitedByName: "Demo Owner" });
    expect(res.body.team).toEqual({ id: TEAM, name: "Sales Team" });

    const jobs = await queuedAuthEmails();
    expect(jobs.map((j) => j.id)).toEqual([`invite-${res.body.id}`]);
    const job = jobs[0]?.data as AuthEmailJob;
    const { send, sent } = recordingSender();
    expect(await processAuthEmail(job, send)).toBe("sent");
    expect(await processAuthEmail(job, send)).toBe("skipped");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(NEW_EMAIL);
    expect(sent[0]?.text).toContain("Demo Owner invited you to join Demo Business on Click 72 CRM as Salesperson.");
    expect(sent[0]?.text).toContain(`${env.PUBLIC_APP_URL}/accept-invite?token=`);
    expect(sent[0]?.subject).not.toContain("@");
    const { rows } = await admin.query(
      "SELECT sent_at, expires_at - now() > interval '6 days' AS week FROM invitations WHERE id = $1",
      [res.body.id],
    );
    expect(rows[0]?.sent_at).not.toBeNull();
    expect(rows[0]?.week).toBe(true);
    expect((await admin.query("SELECT 1 FROM audit_logs WHERE action = 'invitation.created'")).rowCount).toBe(1);
  });

  test("an Idempotency-Key replay returns the same invitation and queues nothing more", async () => {
    const first = await invite(undefined, "invite-key-1");
    const again = await invite(undefined, "invite-key-1");
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(await queuedAuthEmails()).toHaveLength(1);
  });

  test("a second invite for the same email replaces the first, whose link stops working", async () => {
    await invite();
    const old = await queuedToken("invite");
    await clearAuthEmailJobs();
    const second = await invite({ email: NEW_EMAIL, roleKey: "manager" });
    expect(second.status).toBe(201);
    expect((await lookup(old.token)).status).toBe(422);
    const list = await callJson<{ items: Invitation[] }>("GET", base, { cookie: owner });
    expect(list.body.items.filter((i) => i.email === NEW_EMAIL).map((i) => i.role)).toEqual(["manager"]);
  });

  test("owner role → 422; an active member's email → 409; a deactivated one → 409; a foreign team → 422", async () => {
    const ownerRole = await invite({ email: NEW_EMAIL, roleKey: "owner" });
    expect(ownerRole.status).toBe(422);
    expect(ownerRole.body.error.fields?.[0]?.path).toBe("roleKey");
    expect((await invite({ email: DEMO_SALES, roleKey: "salesperson" })).status).toBe(409);
    await admin.query("UPDATE tenant_users SET status = 'deactivated' WHERE id = $1", [seedId("8001", "member", 4)]);
    const gone = await invite({ email: "sales2@demo.click72.test", roleKey: "salesperson" });
    expect(gone.status).toBe(409);
    expect(gone.body.error.message).toContain("Reactivate");
    const team = await invite({ email: NEW_EMAIL, roleKey: "salesperson", teamId: seedId("8002", "team") });
    expect(team.status).toBe(422);
    expect(await queuedAuthEmails()).toHaveLength(0);
  });

  test("only user.invite: a salesperson gets 403", async () => {
    const sales = await signedIn(DEMO_SALES);
    expect(
      (await callJson("POST", base, { cookie: sales, body: { email: NEW_EMAIL, roleKey: "salesperson" } })).status,
    ).toBe(403);
    expect((await callJson("GET", base, { cookie: sales })).status).toBe(403);
  });
});

describe("list, resend, revoke", () => {
  test("list shows open invitations, the seeded one included", async () => {
    const list = await callJson<{ items: Invitation[] }>("GET", base, { cookie: owner });
    expect(list.body.items.map((i) => i.email)).toEqual(["sales3@demo.click72.test"]);
  });

  test("resend: new invitation and link, the old link is dead, the new one emails", async () => {
    const first = await invite();
    const old = await queuedToken("invite");
    await clearAuthEmailJobs();
    const res = await callJson<Invitation>("POST", `${base}/${first.body.id}/resend`, { cookie: owner });
    expect(res.status).toBe(201);
    expect(res.body.id).not.toBe(first.body.id);
    expect(res.body.team?.id).toBe(TEAM);
    const fresh = await queuedToken("invite");
    expect(fresh.tokenId).toBe(res.body.id);
    expect((await lookup(old.token)).status).toBe(422);
    expect((await lookup(fresh.token)).status).toBe(200);
    expect((await callJson("POST", `${base}/${first.body.id}/resend`, { cookie: owner })).status).toBe(409);
    expect((await admin.query("SELECT 1 FROM audit_logs WHERE action = 'invitation.resent'")).rowCount).toBe(1);
  });

  test("revoke: the link stops working; twice → 409", async () => {
    const first = await invite();
    const { token } = await queuedToken("invite");
    expect((await call("POST", `${base}/${first.body.id}/revoke`, { cookie: owner })).status).toBe(204);
    expect((await lookup(token)).status).toBe(422);
    expect((await call("POST", `${base}/${first.body.id}/revoke`, { cookie: owner })).status).toBe(409);
    // A revoked invite isn't sent.
    const job = (await queuedAuthEmails())[0]?.data as AuthEmailJob;
    expect(await processAuthEmail(job, recordingSender().send)).toBe("skipped");
  });
});

describe("bad links all look the same", () => {
  test("wrong, expired, used and revoked → one 422 on lookup and accept", async () => {
    const accept = (token: string) =>
      callJson<ApiError>("POST", "/api/v1/auth/invitations/accept", {
        body: { token, name: "New Person", password: "a long passphrase 123" },
      });
    const bodies: ApiError[] = [];
    const record = async (token: string) => {
      for (const res of [await lookup(token), await accept(token)]) {
        expect(res.status).toBe(422);
        bodies.push(res.body);
      }
    };

    await record("not-a-real-token");

    await invite();
    const expired = await queuedToken("invite");
    await admin.query("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [
      expired.tokenId,
    ]);
    await record(expired.token);

    await clearAuthEmailJobs();
    await invite({ email: "used@example.com", roleKey: "salesperson" });
    const used = await queuedToken("invite");
    expect((await accept(used.token)).status).toBe(200);
    await record(used.token);

    await clearAuthEmailJobs();
    const revokedInvite = await invite({ email: "revoked@example.com", roleKey: "salesperson" });
    const revoked = await queuedToken("invite");
    await call("POST", `${base}/${revokedInvite.body.id}/revoke`, { cookie: owner });
    await record(revoked.token);

    const shapes = new Set(bodies.map((b) => JSON.stringify({ ...b.error, requestId: undefined })));
    expect([...shapes]).toEqual([
      JSON.stringify({ code: "VALIDATION_FAILED", message: BAD_LINK, fields: [{ path: "token", message: BAD_LINK }] }),
    ]);
  });
});

describe("logs (docs/04 §8)", () => {
  test("hold no invited email and no token", async () => {
    let token = "";
    const lines = await captureLogs(async () => {
      await invite();
      token = (await queuedToken("invite")).token;
      await lookup(token);
      await callJson("POST", "/api/v1/auth/invitations/accept", {
        body: { token, name: "New Person", password: "a long passphrase 123" },
      });
    });
    expect(lines.filter((l) => l.includes('"HTTP request"')).length).toBe(3);
    const all = lines.join("\n");
    expect(token.length).toBeGreaterThan(20);
    for (const secret of [token, NEW_EMAIL, "new.person", "a long passphrase 123"]) expect(all).not.toContain(secret);
  });
});

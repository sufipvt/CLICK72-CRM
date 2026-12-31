import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { DuplicateLeadSummary } from "@click72/shared";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import type { LeadDto } from "../src/modules/leads/leads.schemas";
import {
  type ApiError,
  call,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  DEMO_SALES,
  freshSeed,
  SECOND_OWNER,
  signedIn,
} from "./helpers/auth";
import { captureLogs } from "./helpers/capture-logs";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

type DupApiError = { error: ApiError["error"] & { existing?: DuplicateLeadSummary } };

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
const demoManualSource = seedId("8001", "source", 1);
const demoWebsiteSource = seedId("8001", "source", 2);
const secondManualSource = seedId("8002", "source", 1);
const SALES1 = seedId("8001", "member", 3);
const leadsUrl = (t = demoId) => `/api/v1/t/${t}/leads`;

let admin: Client;
let owner: string;
let manager: string;
let sales1: string;
let secondOwner: string;

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  owner = await signedIn(DEMO_OWNER);
  manager = await signedIn(DEMO_MANAGER);
  sales1 = await signedIn(DEMO_SALES);
  secondOwner = await signedIn(SECOND_OWNER);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("POST /t/{tenantId}/leads & GET /t/{tenantId}/leads/{id}", () => {
  test("creates a lead with 201 + ETag, opens with GET 200 + ETag, and writes enquiry, activity, and audit", async () => {
    const rawRes = await call("POST", leadsUrl(), {
      cookie: owner,
      body: {
        customerName: "  Ananya Sharma  ",
        phone: "+91 98765 55001",
        altPhone: "09876555002",
        email: "Ananya.Sharma@Example.com",
        city: "Hyderabad",
        state: "Telangana",
        interestedIn: "CRM Pro",
        message: "Interested in a demo next week.",
        sourceId: demoWebsiteSource,
      },
    });
    const res = { status: rawRes.status, body: (await rawRes.json()) as LeadDto };
    expect(res.status).toBe(201);
    expect(rawRes.headers.get("ETag")).toBe('"1"');
    expect(res.body).toMatchObject({
      leadNumber: 9,
      displayNumber: "C72-LEAD-000009",
      customerName: "Ananya Sharma",
      phone: { raw: "+91 98765 55001", e164: "+919876555001", valid: true },
      altPhone: { raw: "09876555002", e164: "+919876555002", valid: true },
      email: "ananya.sharma@example.com",
      city: "Hyderabad",
      state: "Telangana",
      interestedIn: "CRM Pro",
      message: "Interested in a demo next week.",
      source: { id: demoWebsiteSource, name: "Website", type: "website" },
      status: "new",
      assignee: null,
      possibleDuplicate: false,
      duplicateOfLeadId: null,
      enquiryCount: 1,
      nextFollowUpAt: null,
      version: 1,
      archivedAt: null,
    });

    const rawOpened = await call("GET", `${leadsUrl()}/${res.body.id}`, { cookie: owner });
    const opened = { status: rawOpened.status, body: (await rawOpened.json()) as LeadDto };
    expect(opened.status).toBe(200);
    expect(rawOpened.headers.get("ETag")).toBe('"1"');
    expect(opened.body).toEqual(res.body);

    const enquiries = await admin.query("SELECT * FROM lead_enquiries WHERE lead_id = $1", [res.body.id]);
    expect(enquiries.rowCount).toBe(1);
    const activities = await admin.query("SELECT type FROM lead_activities WHERE lead_id = $1", [res.body.id]);
    expect(activities.rows.map((r) => r.type)).toEqual(["created"]);
    const audits = await admin.query("SELECT action, metadata FROM audit_logs WHERE entity_id = $1", [res.body.id]);
    expect(audits.rows[0]).toMatchObject({
      action: "lead.created",
      metadata: { possibleDuplicate: false, forced: false },
    });
    expect(JSON.stringify(audits.rows[0]?.metadata)).not.toContain("Ananya");
    expect(JSON.stringify(audits.rows[0]?.metadata)).not.toContain("98765");
  });

  test("salesperson creates lead auto-assigned to self and can open it; manager lead starts unassigned", async () => {
    const sRes = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: sales1,
      body: { customerName: "Salesperson Lead", phone: "9876555010", sourceId: demoManualSource },
    });
    expect(sRes.status).toBe(201);
    expect(sRes.body.assignee).toEqual({ userId: SALES1, name: "Demo Salesperson One" });
    expect((await callJson<LeadDto>("GET", `${leadsUrl()}/${sRes.body.id}`, { cookie: sales1 })).status).toBe(200);

    const assignments = await admin.query("SELECT new_user_id, method FROM lead_assignments WHERE lead_id = $1", [
      sRes.body.id,
    ]);
    expect(assignments.rows).toEqual([{ new_user_id: SALES1, method: "manual" }]);
    const activities = await admin.query("SELECT type FROM lead_activities WHERE lead_id = $1 ORDER BY id", [
      sRes.body.id,
    ]);
    expect(activities.rows.map((r) => r.type)).toEqual(["created", "assignment"]);

    const mRes = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: manager,
      body: { customerName: "Manager Lead", phone: "9876555011", sourceId: demoManualSource },
    });
    expect(mRes.status).toBe(201);
    expect(mRes.body.assignee).toBeNull();
  });

  test("unparseable phone is still saved with phone_valid = false and e164 = null", async () => {
    const res = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Bad Phone Lead", phone: "ext 442", sourceId: demoManualSource },
    });
    expect(res.status).toBe(201);
    expect(res.body.phone).toEqual({ raw: "ext 442", e164: null, valid: false });
  });

  test("inactive or other-business sourceId → 422", async () => {
    await admin.query("UPDATE lead_sources SET status = 'inactive' WHERE id = $1", [demoWebsiteSource]);
    const inactive = await callJson<ApiError>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Inactive Source", phone: "9876555020", sourceId: demoWebsiteSource },
    });
    expect(inactive.status).toBe(422);
    expect(inactive.body.error.fields?.[0]?.path).toBe("sourceId");

    const foreign = await callJson<ApiError>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Foreign Source", phone: "9876555021", sourceId: secondManualSource },
    });
    expect(foreign.status).toBe(422);
    expect(foreign.body.error.fields?.[0]?.path).toBe("sourceId");
  });

  test("leadNumber increments independently per tenant and creates counter row if missing", async () => {
    const d1 = await callJson<LeadDto>("POST", leadsUrl(demoId), {
      cookie: owner,
      body: { customerName: "Demo Next", phone: "9876555030", sourceId: demoManualSource },
    });
    expect(d1.body.leadNumber).toBe(9);

    const s1 = await callJson<LeadDto>("POST", leadsUrl(secondId), {
      cookie: secondOwner,
      body: { customerName: "Second Next", phone: "9876555030", sourceId: secondManualSource },
    });
    expect(s1.status).toBe(201);
    expect(s1.body.leadNumber).toBe(3);

    await admin.query("DELETE FROM tenant_counters WHERE tenant_id = $1 AND key = 'lead_number'", [secondId]);
    const s2 = await callJson<LeadDto>("POST", leadsUrl(secondId), {
      cookie: secondOwner,
      body: { customerName: "Second After Missing Counter", phone: "9876555031", sourceId: secondManualSource },
    });
    expect(s2.status).toBe(201);
    expect(s2.body.leadNumber).toBe(4);
  });

  test("10 parallel creates produce 10 distinct sequential lead numbers", async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        callJson<LeadDto>("POST", leadsUrl(), {
          cookie: owner,
          body: {
            customerName: `Parallel Lead ${i}`,
            phone: `98765660${String(i).padStart(2, "0")}`,
            sourceId: demoManualSource,
          },
        }),
      ),
    );
    expect(responses.every((r) => r.status === 201)).toBe(true);
    const numbers = responses.map((r) => r.body.leadNumber).sort((a, b) => a - b);
    expect(numbers).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  test("Idempotency-Key replay returns 200 with identical body; different payload with same key → 409", async () => {
    const key = "lead-create-idem-1234";
    const body = { customerName: "Idem Lead", phone: "9876555040", sourceId: demoManualSource };

    const first = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: owner,
      headers: { "Idempotency-Key": key },
      body,
    });
    expect(first.status).toBe(201);

    const rawReplay = await call("POST", leadsUrl(), {
      cookie: owner,
      headers: { "Idempotency-Key": key },
      body,
    });
    const replay = { status: rawReplay.status, body: (await rawReplay.json()) as LeadDto };
    expect(replay.status).toBe(200);
    expect(rawReplay.headers.get("ETag")).toBe('"1"');
    expect(replay.body).toEqual(first.body);

    const diff = await callJson<ApiError>("POST", leadsUrl(), {
      cookie: owner,
      headers: { "Idempotency-Key": key },
      body: { ...body, customerName: "Changed Name" },
    });
    expect(diff.status).toBe(409);
    expect(diff.body.error.code).toBe("CONFLICT");
  });
});

describe("Duplicate phone & email detection", () => {
  test("same phone in another format → 409 with details for owner, without `existing` key for out-of-scope salesperson", async () => {
    // Seed lead #3 belongs to sales2 (+919876500003). Owner can see it; sales1 cannot.
    const ownerDup = await callJson<DupApiError>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Dup By Owner", phone: "09876500003", sourceId: demoManualSource },
    });
    expect(ownerDup.status).toBe(409);
    expect(ownerDup.body.error.code).toBe("DUPLICATE_LEAD");
    expect(ownerDup.body.error.existing).toEqual({
      id: seedId("8001", "lead", 3),
      leadNumber: 3,
      displayNumber: "C72-LEAD-000003",
      customerName: "Priya Nair",
      status: "new",
      assigneeName: "Demo Salesperson Two",
    });

    const salesDup = await callJson<DupApiError>("POST", leadsUrl(), {
      cookie: sales1,
      body: { customerName: "Dup By Sales1", phone: "(98765) 00003", sourceId: demoManualSource },
    });
    expect(salesDup.status).toBe(409);
    expect(salesDup.body.error.code).toBe("DUPLICATE_LEAD");
    expect(salesDup.body.error.message).toBe("A lead with this number already exists. Ask your manager.");
    expect("existing" in salesDup.body.error).toBe(false);
  });

  test("altPhone matches existing primary phone and vice versa", async () => {
    const primaryRes = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: owner,
      body: {
        customerName: "Alt Match Owner",
        phone: "9876555050",
        altPhone: "9876555051",
        sourceId: demoManualSource,
      },
    });
    expect(primaryRes.status).toBe(201);

    // Matching existing lead's altPhone via new primary phone → 409
    const hitAlt = await callJson<ApiError>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Hit Alt", phone: "+91 98765 55051", sourceId: demoManualSource },
    });
    expect(hitAlt.status).toBe(409);
    expect(hitAlt.body.error.code).toBe("DUPLICATE_LEAD");

    // Matching existing lead's primary phone via new altPhone → 409
    const hitPrimaryViaAlt = await callJson<ApiError>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Hit Primary", phone: "9876555052", altPhone: "09876555050", sourceId: demoManualSource },
    });
    expect(hitPrimaryViaAlt.status).toBe(409);
    expect(hitPrimaryViaAlt.body.error.code).toBe("DUPLICATE_LEAD");
  });

  test("force: true allowed for owner (sets duplicateOfLeadId + audits), forbidden for salesperson (403)", async () => {
    const forbidden = await callJson<ApiError>("POST", leadsUrl(), {
      cookie: sales1,
      body: { customerName: "Force Sales", phone: "9876500001", sourceId: demoManualSource, force: true },
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");

    const forced = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "Force Owner", phone: "+91 98765 00001", sourceId: demoManualSource, force: true },
    });
    expect(forced.status).toBe(201);
    expect(forced.body.duplicateOfLeadId).toBe(seedId("8001", "lead", 1));

    const audits = await admin.query("SELECT action, metadata FROM audit_logs WHERE entity_id = $1 ORDER BY action", [
      forced.body.id,
    ]);
    expect(audits.rows.map((r) => r.action)).toEqual(["lead.created", "lead.duplicate_forced"]);
  });

  test("two concurrent creates with identical phone: one 201 and one 409 DUPLICATE_LEAD", async () => {
    const [a, b] = await Promise.all([
      call("POST", leadsUrl(), {
        cookie: owner,
        body: { customerName: "Race A", phone: "+91 98765 55060", sourceId: demoManualSource },
      }),
      call("POST", leadsUrl(), {
        cookie: owner,
        body: { customerName: "Race B", phone: "00919876555060", sourceId: demoManualSource },
      }),
    ]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([201, 409]);
    const errRes = a.status === 409 ? a : b;
    const errBody = (await errRes.json()) as ApiError;
    expect(errBody.error.code).toBe("DUPLICATE_LEAD");
  });

  test("email-only match (case-insensitive) sets possibleDuplicate: true", async () => {
    const res = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: owner,
      body: {
        customerName: "Email Dup",
        phone: "9876555070",
        email: "ASHA.RAO@EXAMPLE.COM",
        sourceId: demoManualSource,
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.possibleDuplicate).toBe(true);
  });

  test("archived lead with same phone does not block create", async () => {
    await admin.query("UPDATE leads SET archived_at = now() WHERE id = $1", [seedId("8001", "lead", 1)]);
    const res = await callJson<LeadDto>("POST", leadsUrl(), {
      cookie: owner,
      body: { customerName: "After Archive", phone: "9876500001", sourceId: demoManualSource },
    });
    expect(res.status).toBe(201);
    expect(res.body.duplicateOfLeadId).toBeNull();
  });
});

describe("Transaction atomicity and log privacy", () => {
  test("a forced failure after lead insert rolls back lead, counter, enquiry, activity, assignment, and audit", async () => {
    const countRows = async () => {
      const [l, c, e, a, asg, aud] = await Promise.all([
        admin.query<{ n: number }>("SELECT count(*)::int AS n FROM leads WHERE tenant_id = $1", [demoId]),
        admin.query<{ value: string }>(
          "SELECT value::text FROM tenant_counters WHERE tenant_id = $1 AND key = 'lead_number'",
          [demoId],
        ),
        admin.query<{ n: number }>("SELECT count(*)::int AS n FROM lead_enquiries WHERE tenant_id = $1", [demoId]),
        admin.query<{ n: number }>("SELECT count(*)::int AS n FROM lead_activities WHERE tenant_id = $1", [demoId]),
        admin.query<{ n: number }>("SELECT count(*)::int AS n FROM lead_assignments WHERE tenant_id = $1", [demoId]),
        admin.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id = $1", [demoId]),
      ]);
      return {
        leads: l.rows[0]?.n,
        counter: c.rows[0]?.value,
        enquiries: e.rows[0]?.n,
        activities: a.rows[0]?.n,
        assignments: asg.rows[0]?.n,
        audits: aud.rows[0]?.n,
      };
    };
    const before = await countRows();

    await admin.query(`
      CREATE OR REPLACE FUNCTION test_fail_enquiry_insert() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Simulated failure after lead insert';
      END
      $$;
      CREATE TRIGGER trg_test_fail_enquiry BEFORE INSERT ON lead_enquiries FOR EACH ROW EXECUTE FUNCTION test_fail_enquiry_insert();
    `);

    try {
      const res = await callJson<ApiError>("POST", leadsUrl(), {
        cookie: sales1,
        body: { customerName: "Should Rollback", phone: "9876555099", sourceId: demoManualSource },
      });
      expect(res.status).toBe(500);
    } finally {
      await admin.query(`
        DROP TRIGGER IF EXISTS trg_test_fail_enquiry ON lead_enquiries;
        DROP FUNCTION IF EXISTS test_fail_enquiry_insert();
      `);
    }

    expect(await countRows()).toEqual(before);
    expect((await admin.query("SELECT 1 FROM leads WHERE phone_raw = '9876555099'")).rowCount).toBe(0);
  });

  test("captured logs never contain phone, altPhone, email, or customerName", async () => {
    const lines = await captureLogs(async () => {
      const res = await call("POST", leadsUrl(), {
        cookie: owner,
        body: {
          customerName: "PrivatePersonUnique",
          phone: "9876599123",
          altPhone: "9876599124",
          email: "private.person.unique@example.com",
          sourceId: demoManualSource,
        },
      });
      expect(res.status).toBe(201);
    });
    const combined = lines.join("\n");
    expect(combined).not.toContain("PrivatePersonUnique");
    expect(combined).not.toContain("9876599123");
    expect(combined).not.toContain("9876599124");
    expect(combined).not.toContain("private.person.unique@example.com");
  });
});

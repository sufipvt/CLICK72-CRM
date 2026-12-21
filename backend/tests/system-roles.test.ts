import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SYSTEM_ROLE_PERMISSIONS } from "@click72/shared";
import type { Client } from "pg";
import { connectAdminClient } from "./helpers/test-db";

let admin: Client;

beforeAll(async () => {
  admin = await connectAdminClient();
});

afterAll(async () => {
  await admin.end();
});

describe("system roles (D-023)", () => {
  test("the database rows match SYSTEM_ROLE_PERMISSIONS exactly", async () => {
    const { rows } = await admin.query<{ key: string; permissions: string[]; is_system: boolean }>(
      "SELECT key, permissions, is_system FROM roles WHERE tenant_id IS NULL OR is_system ORDER BY key",
    );

    // Compared as sorted lists, so an extra, missing or duplicated row or permission fails.
    const inDatabase = rows.map((r) => ({ key: r.key, isSystem: r.is_system, permissions: [...r.permissions].sort() }));
    const inShared = Object.entries(SYSTEM_ROLE_PERMISSIONS)
      .map(([key, permissions]) => ({ key, isSystem: true, permissions: [...permissions].sort() as string[] }))
      .sort((a, b) => a.key.localeCompare(b.key));

    expect(inDatabase).toEqual(inShared);
  });
});

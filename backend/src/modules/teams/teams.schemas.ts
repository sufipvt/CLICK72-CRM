import { z } from "@hono/zod-openapi";
import { paginatedResponseSchema } from "../../lib/pagination";

export const TeamSchema = z.object({ id: z.uuid(), name: z.string(), memberCount: z.number().int() }).openapi("Team");

export type Team = z.infer<typeof TeamSchema>;

export const TeamListSchema = paginatedResponseSchema(TeamSchema).openapi("TeamList");

const name = z.string().trim().min(1, "Enter a team name.").max(80, "Use at most 80 characters.");

export const TeamCreateSchema = z.strictObject({ name }).openapi("TeamCreate");
export const TeamPatchSchema = z.strictObject({ name }).openapi("TeamUpdate");

export const TeamMembersPutSchema = z
  .strictObject({
    members: z
      .array(z.strictObject({ membershipId: z.uuid(), isManager: z.boolean() }))
      .max(200)
      .openapi({ description: "The whole list after this call. Active members of this business only." }),
  })
  .openapi("TeamMembersReplace");

export type TeamMembersPut = z.infer<typeof TeamMembersPutSchema>;

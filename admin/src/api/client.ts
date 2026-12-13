import createClient from "openapi-fetch";
import type { paths } from "./schema";

export const adminApiClient = createClient<paths>({
  baseUrl: "/",
  credentials: "include",
  headers: {
    "X-C72-Client": "1",
  },
});

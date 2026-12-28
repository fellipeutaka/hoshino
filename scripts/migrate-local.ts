import { execFileSync } from "node:child_process";

import { localDatabaseId } from "../src/config/local-d1.ts";

execFileSync(
  "cf",
  ["d1", "migrations", "apply", localDatabaseId, "--dir", "drizzle", "--local"],
  { stdio: "inherit" }
);

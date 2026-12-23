import { loadTestEnv } from "../scripts/lib/test-env";

// Preloaded by bunfig.toml before every test file (D-027), so plain `bun run --cwd backend test` works in any
// shell, Windows cmd included, without typing NODE_ENV=test.
loadTestEnv();

// The 30 s test/hook timeout lives in package.json (`bun test --timeout 30000`): seeding hashes with Argon2 and
// most suites sign in, so hooks are slow on purpose. setDefaultTimeout here would only reach the first file.

# Prompts

One file per step, named `<step>-<short-name>.md` (for example `0.5-frontend-shells.md`). Copy [`TEMPLATE.md`](TEMPLATE.md) to start one.

- **Backend prompts** are written by the backend developer for Claude Code.
- **Frontend prompts** are written by the backend developer after the backend step is merged, from the real `docs/openapi.json`, and given to the frontend developer for Antigravity.
- A prompt never contains secrets, real `.env` values or customer data.
- If the prompt and `AGENTS.md` disagree, `AGENTS.md` wins; fix the prompt in the same pull request.

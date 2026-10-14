# ShikshaBharat AI Company v8

v8 keeps the v7 demo but adds a real LIVE model adapter, role-specific instructions, structured handoffs, per-employee workspace artifacts, and a configurable LIVE employee limit.

Run:
```bash
npm install
npm start
```
Open http://localhost:3000

DEMO runs without an API key. LIVE makes real Responses API calls. Set `OPENAI_API_KEY` and `OPENAI_MODEL` only in a local `.env` file. Never paste a secret into chat. Start LIVE with 1–3 employees because each employee creates a model request.

The app does not automatically publish, deploy, purchase, message, or otherwise perform consequential external actions. Those should be added later as explicit permissioned tools with human approval gates.

Keep v7 as a backup; v8 is a separate project.

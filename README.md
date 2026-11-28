# ShikshaBharat AI Company v8

v8 preserves the existing company demo, employee profiles, 3D headquarters, approval controls, workspace safeguards, and run history.

## Run locally

```bash
npm install
npm test
npm start
```

Open http://localhost:3000

## AI configuration

DEMO runs without an API key. It creates role-specific draft artifacts for the 52 original employees; it does not perform real AI execution or modify project source code.

LIVE uses the Google Gemini `generateContent` API. Copy `.env.example` to `.env`, then set `GEMINI_API_KEY` locally. `GEMINI_MODEL` is optional and defaults to `gemini-2.5-flash`. Never paste API keys or admin tokens into chat or commit them to source control.

Admin-protected API routes require `ADMIN_TOKEN`. Set a long, unique random value for `ADMIN_TOKEN` in your local `.env` file. Send it only through the app's admin authentication field; requests use the `Authorization: Bearer` header. Do not use the example placeholder as a real token.

The current Company Run LIVE mode is deliberately limited to one employee per run. A successful model response is not proof that external work was performed. The app does not automatically publish, deploy, purchase, message, or perform other consequential external actions.

Planning and capability review remain separate from execution. Consequential actions require explicit permissioned tools and human approval gates.

Keep v7 as a backup; v8 is a separate project.

# Self-host Orange Code

Use Node.js 24 and npm. Each private workspace supports one Cloudflare Access identity and one personal GitHub owner. Use a fresh Worker name and a separate staging account or resources for your first deployment.

## 1. Try the demo

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sycu8/ai-coding-workspace)

The button creates a UI demo in your account. Only the sample page and mock status endpoint are available. Try “orange” to change the sample button, then open Diff. This does not call a model. A local developer preview is available through `npm ci`, `npm run build` and `npm run dev`.

## 2. Configure the private build

Clone your own fork. Use a domain you control. Create an Access application for the exact workspace host and restrict the policy to your email. Create an authenticated AI Gateway and enable Workers AI, D1, Durable Objects and Containers. Check account eligibility and costs.

For optional GitHub OAuth, register a dedicated OAuth App in GitHub developer settings. Use your workspace origin as the homepage and set the authorization callback URL to `https://code.example.org/api/oauth/callback` with your hostname. Use a new app without previous grants. Keep the client secret out of the repository.

```sh
npm ci
npm run setup -- your-github-login code.example.org example.org YOUR_OAUTH_CLIENT_ID
npm run typecheck
npm run build
npx cf build
```

Omit the final argument to use public access or a fine-grained token instead. The setup command verifies the public GitHub account and generates `workspace.json` with the login, numeric ID, hostname, deployment domain and optional public client ID. It refuses to replace an existing configuration. Keep it local or in a private fork. Do not put credentials in that file. The presence of the file switches the build to private mode. Without it the demo is built.

## 3. Deploy and connect

Review the private Worker name and bindings in [cloudflare.config.ts](cloudflare.config.ts). Run `npx cf deploy` while authenticated to your target Cloudflare account. Configure the following secrets in the target Worker through the deployment prompts or dashboard.

| Secret | Required value |
| --- | --- |
| ISSUER | Access team origin including https, no trailing slash |
| AUD | Audience tag of your Access application |
| OWNER | Email allowed by your Access policy |
| ACCOUNT | Cloudflare account ID |
| GATEWAY | AI Gateway identifier |
| VAULT | Unique 32-byte base64 key. Generate with `openssl rand -base64 32` and keep a secure backup. Changing it makes stored keys unreadable. |
| GITHUB_CLIENT_SECRET | Required only when OAuth is enabled |

Attach the configured custom hostname to that Worker behind Access. Public workers.dev and preview URLs are disabled for private builds. Verify signed-out requests cannot read data. A missing configuration returns 503 and an invalid Access identity returns 403.

The first authenticated request initializes the bound D1 tables from [schema.sql](schema.sql). The setup panel opens for a fresh browser without a GitHub connection. Reopen it under **Projects → Sync GitHub**.

- **Connect GitHub** requests only `read:user` and verifies both the configured login and numeric account ID. The callback imports public repository metadata and stores the token encrypted. Only one pending sign-in is allowed per workspace for ten minutes.
- **Private repos** require a separate fine-grained token limited to selected repositories. Start with read access to contents and metadata. Add write permissions only if draft PRs are needed. Remove the saved credential before switching to OAuth. Revoke the app in GitHub to invalidate a grant.
- **Workers AI** can run without OpenAI or xAI keys. Configure those separately in API keys if needed. The chat subscription and the API account may be billed separately.

## Browser Preview

The private build includes a Browser Run binding named `BROWSER`. For existing deployments managed outside the project config, add a binding of type `browser` with the same name. The public demo does not require it. UI drafts need four successful viewport checks. Preview sends the candidate HTML and inline assets to Browser Run. Use a disposable sample to verify layout repair before enabling automated drafts.

## Optional services

Add a 1024-dimensional cosine Vectorize index as `MEMORY` for semantic search. To enable automatic indexing, also bind a dedicated private R2 bucket as `REPOSITORIES`. Keep public access disabled. The saved GitHub connection must have read access to the active repositories, including private ones. The scheduled sync starts background processing. This stores eligible code in R2, sends excerpts to Workers AI for embedding and can incur charges. Remove the binding to stop automatic indexing. Removing the binding does not delete stored data. For child site publishing configure `ZONE_ID` as a secret in the private Worker env and use your own zone. Enable a `*/15 * * * *` trigger only after checking schedules and repository scope. For a cost-controlled pilot, keep scheduled AI reviews disabled. The historical [stage script](tools/stage.mjs) is for an existing reference environment and is not part of setup.

Test one disposable public repository, a sandbox command and a provider request before granting private access. Keep merges and production deployment subject to approval.

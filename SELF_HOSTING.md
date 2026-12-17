# Tự triển khai · Self-hosting

[Tiếng Việt](README.md) · [English](README.en.md)

## Demo

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sycu8/ai-coding-workspace)

Chọn tài khoản và tên Worker mới. Giữ lệnh build và deploy do Cloudflare đề xuất. Mở URL Worker để xem giao diện mẫu. Không nhập khóa thật trên trang demo. Để chạy AI, hãy hoàn thành các bước bên dưới trên bản fork của bạn.

Choose a new Worker name in your own account. Keep the Cloudflare build and deployment defaults. The default entry point serves the sample UI and a mock status endpoint. Other API requests return 403. No D1, AI, container or secrets are bound to the demo. Test the same bundle locally with Node 24.

```sh
npm ci
npx cf build
node tools/check-demo.mjs
```

## Workspace riêng · Private workspace

**Tạo staging riêng trước.** Thay chủ repo, ID và tên miền. Cấu hình Access, D1, AI Gateway, khóa bảo mật và sandbox. Bật backend bằng cách đổi `const demo = false` trong [cloudflare.config.ts](cloudflare.config.ts). Thiếu cấu hình trả về 503. Thiếu quyền Access trả về 403. Không đưa secret vào Git.

1. **Ownership.** Run `git grep -nE 'sycu8|74501360|orangecloud|Cloudspace' -- src web tests tools`. Replace the GitHub login, numeric user ID, domain allowlists, escaped domain patterns, benchmark hostname and corresponding fixtures. Keep the ownership checks intact. Start with read-only GitHub permissions.
2. **Isolation.** Use a separate staging Worker and account resources. Protect the exact hostname with Cloudflare Access, restrict the policy to your identity and disable public workers.dev and preview routes for private use. Enable Workers AI, Durable Objects and Containers on the target account. Create an authenticated BYOK AI Gateway. Review service costs first.
3. **Backend.** Set `const demo = false` in the config. Set the Worker name for staging. The private config declares D1 as `DB`, Workers AI as `AI`, the Agent and Runner classes and the Runner container. Run `npm run typecheck && npm run build && npm test && npx cf build`. Use `npx cf deploy` in the authenticated target account. Supply secrets when prompted or via the Worker settings. Initialize the bound D1 database with [schema.sql](schema.sql) before using the app.
4. **Identity and secrets.** Set the following Worker secrets on the private deployment. Never commit real values or copy another deployment’s vault key.

| Name | Value |
| --- | --- |
| HOST | Exact workspace hostname without a scheme |
| ISSUER | Access team origin including https, without a trailing slash |
| AUD | Access application audience tag |
| OWNER | Allowed user email in the Access token |
| ACCOUNT | Your Cloudflare account ID |
| GATEWAY | AI Gateway identifier |
| VAULT | A unique 32-byte base64 key generated with `openssl rand -base64 32`. Back it up securely before storing any provider credentials. |

5. **Optional features.** For semantic retrieval create a 1024-dimensional cosine Vectorize index and add `MEMORY: bindings.vectorize({ name: 'your-index' })` to the private Worker env. For child site publishing add `ZONE_ID: bindings.secret()` and configure the matching zone. Enable a `*/15 * * * *` trigger only after checking GitHub scope and scheduled jobs. The reference [staging script](tools/stage.mjs) maintains an existing environment with its own bindings and names. It is independent of the demo button.
6. **Verification.** Check that signed-out requests cannot read data, the owner can open the dashboard and other identities are denied. Test a disposable repo and a sandbox command before enabling writes. Only enter provider keys behind Access. Keep production deployment and merges subject to explicit approval.

[Cloudflare deployment button documentation](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

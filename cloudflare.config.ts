import { bindings, defineConfig, exports as classes, defineContainer } from 'cf/config'
import './tools/build.mjs'
import fs from 'node:fs'
const setup = fs.existsSync('workspace.json')
  ? JSON.parse(fs.readFileSync('workspace.json', 'utf8'))
  : null
const demo = !setup

const runner = defineContainer({ name: 'orange-code-runner', schedulingPolicy: 'durable-object' })
export default defineConfig(
  demo
    ? {
        worker: {
          name: 'ai-coding-workspace',
          compatibilityDate: '2026-12-10',
          entrypoint: './tools/demo.js',
          previewUrls: false,
        },
      }
    : {
        worker: {
          name: 'ai-coding-workspace',
          compatibilityDate: '2026-12-10',
          entrypoint: './tools/community.js',
          workersDev: false,
          previewUrls: false,
          exports: {
            Runner: classes.durableObject({ storage: 'sqlite', container: runner }),
            Agent: classes.durableObject({ storage: 'sqlite' }),
          },
          env: {
            ...(setup?.clientId
              ? {
                  GITHUB_CLIENT_ID: bindings.text(setup.clientId),
                  GITHUB_CLIENT_SECRET: bindings.secret(),
                }
              : {}),
            HOST: bindings.text(setup.host),
            DEMO: bindings.text('no'),
            ...Object.fromEntries(
              ['ISSUER', 'AUD', 'OWNER', 'ACCOUNT', 'GATEWAY', 'VAULT'].map((key) => [
                key,
                bindings.secret(),
              ]),
            ),
            DB: bindings.d1(),
            AI: bindings.ai(),
            BROWSER: bindings.browser(),
          },
        },
        containers: [runner],
      },
)

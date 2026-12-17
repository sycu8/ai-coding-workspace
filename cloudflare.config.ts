import { bindings, defineConfig, exports as classes, defineContainer } from 'cf/config'
import './tools/build.mjs'
const demo = true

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
          previewUrls: false,
          exports: {
            Runner: classes.durableObject({ storage: 'sqlite', container: runner }),
            Agent: classes.durableObject({ storage: 'sqlite' }),
          },
          env: {
            DEMO: bindings.text('no'),
            ...Object.fromEntries(
              ['HOST', 'ISSUER', 'AUD', 'OWNER', 'ACCOUNT', 'GATEWAY', 'VAULT'].map((key) => [
                key,
                bindings.secret(),
              ]),
            ),
            DB: bindings.d1(),
            AI: bindings.ai(),
          },
        },
        containers: [runner],
      },
)

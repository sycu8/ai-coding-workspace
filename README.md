<div align="center">

# Orange Code

A nonprofit project by [OrangeCloud.vn](https://orangecloud.vn) · [Star on GitHub](https://github.com/sycu8/ai-coding-workspace) · [Buy Me a Coffee](https://buymeacoffee.com/sycule)

**Open-source, self-hosted AI coding workspace built entirely on Cloudflare**

Đọc mã nguồn, giao một thay đổi cụ thể cho trợ lý, chạy kiểm thử và xem lại bản sửa trước khi mở pull request.

[![MIT](https://img.shields.io/badge/License-MIT-18765D)](LICENSE)
[![Release](https://img.shields.io/github/v/release/sycu8/ai-coding-workspace)](https://github.com/sycu8/ai-coding-workspace/releases/latest)
[![Checks](https://github.com/sycu8/ai-coding-workspace/actions/workflows/checks.yml/badge.svg)](https://github.com/sycu8/ai-coding-workspace/actions/workflows/checks.yml)
![Cloudflare Workers](https://img.shields.io/badge/Workers-F38020?logo=cloudflare&logoColor=white)
![Workers AI](https://img.shields.io/badge/Workers_AI-24292f?logo=cloudflare&logoColor=orange)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-24-3C873A?logo=nodedotjs&logoColor=white)

[Website](https://workspace.orangecloud.vn/) · **[Try the live demo](https://workspace.orangecloud.vn/demo)** · [Changelog](CHANGELOG.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sycu8/ai-coding-workspace)

Deploy the **UI demo** to your account. [Configure a private workspace](SELF_HOSTING.md)

</div>

[From a prompt to a pull request](#from-a-prompt-to-a-pull-request) · [Browser Preview](#browser-preview) · [Local preview](#local-preview)

> **Try it** · Try a small layout change on the sample project. Compare the preview with the diff and inspect test results before opening a pull request.

![Orange Code with a file explorer, task composer and live preview of the Grove sample site](docs/images/workspace.png)

## From a prompt to a pull request

Each GitHub repository gets its own project. Pick a file and try a focused request like this one.

> At 390 px wide, keep the headline to two lines and the main button visible without scrolling. Preserve the desktop layout. Show the diff and preview before opening a pull request.

| Feature | What you can do |
| --- | --- |
| GitHub projects | Sync repository metadata every 15 minutes when the schedule is enabled. Explore imports and retrieve context for the current revision. |
| Coding agent | Run jobs in the background, inspect diffs and previews, and run sandboxed tests with an optional repair attempt. Review changes before merging or releasing. |
| Model routing | Route requests across OpenAI, Grok and Workers AI. When a quota error occurs before streaming begins, a configured alternative can take over. |
| Cost controls | Compare first-token latency, output throughput and estimated costs. Monitor budgets, reuse answers and retrieve relevant context through Vectorize. |
| AI Studio | Choose 4, 8 or 12 frames from a local video or Reel, optionally include speech, and turn observations into an agent task. Sampling can miss brief motion. Video limits are 250 MB and 10 minutes. Speech processing has separate limits of 50 MB and 120 seconds. |
| Documents | Add context from PDF, DOCX, XLSX, CSV, Figma or dictation. Use read-only MCP behind Access. |
| Operations | Review PRs and checks, schedule work, follow HTTP health, configure Web Push or Telegram alerts and confirm rollbacks. |

![Control Center showing nine project tools](docs/images/control-center.png)

## Auto routing

**Auto** is the default for chat, project edits and the parallel task queue. Type the outcome you want. On an uncached request Clef 2 considers the task, recent conversation, project notes, available files and relevant excerpts. It chooses a direct answer, investigation, synthesis, focused edit or planned edit. A generation model writes the response or proposes the patch. Clef 2 selects the planning and coding models together. A focused edit can skip the planning call. All automatic patches still go through review. Routing cannot grant write or merge permissions.

**Auto → Advanced** lets you select a model or keep generation on Workers AI. Complex requests in Auto may send context to connected external providers. Simple or uncertain tasks stay on Workers AI. When a choice is unavailable, recent cost, latency and ratings inform the fallback. Project savings mode skips extra checks and uses Gemma with a smaller context window. New edit requests stay read-only if intent cannot be confirmed. Cached answers skip inference. Quota failures before output can switch to another eligible provider.

| Task | Default model | USD / million input | USD / million output |
| --- | --- | ---: | ---: |
| Code editing | GLM 4.7 Flash | 0.0605 | 0.40 |
| Planning and review | Gemma 4 26B A4B | 0.10 | 0.30 |
| Everyday conversation outside repos | Granite 4.0 H Micro | 0.017 | 0.112 |
| Image text extraction | Gemma 4 26B A4B | 0.10 | 0.30 |
| Transcription | Whisper Large V3 Turbo | $0.000513 / audio minute | Included |

These are routing defaults, not benchmark results. Use the [cost estimator](https://workspace.orangecloud.vn/#cost) for list-price estimates. Image tokens, reasoning, retries and additional agent steps affect total usage. Check [Cloudflare rates](https://developers.cloudflare.com/workers-ai/platform/pricing/) and the model cards for current pricing. Review OCR output against the original, especially for numbers and tables.

## Cloudflare inventory and media

Open **Control center → Cloudflare → Workers and Pages** and paste a token with Workers Scripts Read or Pages Read. Leave Account ID blank for discovery. With Account Settings Read, one account loads automatically and multiple accounts open a picker. If discovery is unavailable the app tries the workspace account. You can also enter an account ID directly.

Select **Encrypt and save for future reads** before loading the list to save the account and token together after at least one service succeeds. The workspace keeps one encrypted credential in D1 using the existing AES-GCM vault. Leave the token blank to reuse it for inventory, history and Cloudflare resource reads. **Remove saved token** deletes the local copy. Replacing or deleting it does not revoke it at Cloudflare. Deployment and rollback still require a fresh token. Other accounts are read-only.

### Research workspace

Use **+ → Standard research** in the composer to open a separate workspace. Clef 2 decides whether the public topic needs a live lookup. A blank public topic keeps the analysis on Workers AI. In AI Studio, enable **AI Web Search** and check **Auto** for the same behavior on images and video. The ordinary chat flow does not start a web search.

Choose **Deep Research** for two parallel searches covering primary sources and independent checks. Review the public topic, then press **Run Deep Research**. The report identifies partial results and single-domain coverage, combines the evidence with private materials on Workers AI and lists links with retrieval times. Use **Print / Save PDF** to export only the report. Closing the dialog discards unsaved results. Requests already sent may still incur charges.

Select **Save to library** to keep the named report, findings and source links in D1. Each project has a separate library. Reports saved outside a project are in the workspace library. The app excludes the original files and private question from storage, though the generated report may quote them. Use **Library** to search titles, reopen or delete a report. Opening and printing a saved report makes no model calls. **Reuse as context** includes up to 16,000 characters of the dated report and its links in the next private analysis, leaving room for four additional documents.

For private document comparisons, use **Control center → Documents → Analyze together**. Select up to five PDF, DOCX, XLSX or CSV files, each up to 8 MB. The Worker extracts up to 16,000 characters per file and marks truncated entries. A scanned or encrypted document may have no readable text. Only the public topic and fixed search instructions are sent to OpenAI. File contents, names and the private question are excluded from the search request.

### AI Web Search

Choose an image or video in **AI Studio**, enable **AI Web Search** and enter a separate public query. For example, use `VN-Index latest close, trading date and market news`. Keep account numbers and private context out of this field. The app sends the public query to OpenAI Responses via AI Gateway with live web access. It uses the saved OpenAI API key and allows one search tool call per request. Search fees and model token charges apply. The app records estimated cost in the web category.

Workers AI receives the preview, private prompt and dated briefing for synthesis. Review the linked sources and observation dates. Retrieval time does not imply a live price or real-time market feed. Missing citations stop the combined analysis. Turn off search for ordinary media analysis. Search stays off by default and requires no separate search service key.

Media previews use multipart JPEG and WAV uploads. Access, origin, size and format checks still apply. If Cloudflare challenges an upload, keep the dialog open, open the workspace in a separate tab and retry. The app does not automatically resend media.

## Output budgets and benchmarks

Generation budgets apply per call. Short replies use up to 512 tokens, ordinary questions 1,536, complex questions 3,072 and prompt writing or detailed answers 8,192. Edits use up to 4,096 tokens. Planning and review use up to 1,024 each. On a provider length stop, the same model continues in the same reply for up to four parts per attempt. Savings mode limits ordinary replies to 1,024 tokens per part and allows two parts. Additional calls count toward project costs. Stop, filters, budget limits and repeated output end continuation. Partial replies stay visible and skip caching and project learning. Incomplete patches are discarded.

**Performance & costs → Model benchmarks** shows the most recent comparison. The optional four-model suite uses three public prompts, a 512-token limit per request and no fallback. It saves metrics and exact-match results. Generated code is never executed or scored. The suite stays off unless explicitly armed by an operator for one run. An atomic claim prevents duplicate runs. It reserves at least $0.15 per request against a $2 estimated budget and checks remaining capacity before each round. Provider billing is separate. A missing usage field means unknown cost.

## Context compression and semantic cache

To opt all existing projects into semantic caching once, run the following statement in the workspace D1 database. It replaces existing cache choices. Users can change their project preferences afterward.

```sql
INSERT OR REPLACE INTO settings(key,value) SELECT 'cacheMode:'||id,'semantic' FROM projects;
```

In a GitHub project, use **ok continue** or **tiếp tục** to resume an edit. If the conversation only discussed a change, check the original request in **Run Agent** and select **Edit only** or **Run & draft PR**. A simple **yes** in automatic mode continues the discussion in Ask. An explicit edit request runs directly in a connected project. Without a saved test command it stays in the workspace. With automatic drafts enabled, passing checks and a clean starting snapshot, Agent may open a draft. Open the source list under a response to check the revision, workspace file names, character counts and incomplete reads. Local changes take precedence over the GitHub snapshot. Automatic retrieval is limited to the current file tree and one level of imports. Only the displayed workspace changes and test results confirm execution.

Open **Control center → Cache and MCP**. Compression is on by default. Ask can narrow long files around explicit identifiers, marking omitted lines and keeping nearby declarations. Broad requests keep the normal context window. Compression removes repeated prose and duplicate memory entries. Edit requests keep original source windows. The response label reports removed characters, not billed tokens. Disable compression when examining distant dependencies.

Newly synced projects default to semantic and exact caching. Existing projects retain their settings. Use the cache controls to disable either semantic matching or all caching. The cache can reuse project Ask responses for one hour, including manually selected models. Follow-ups require identical supplied history. Exact hits require no model call. Matching includes the selected model mode, repo, revision, open file digest, focus, compression setting, notes, relevant project history and vector snapshot revision. Cacheable exchanges stay out of subsequent cache lookup history. Clear project cache removes cached responses and embeddings for that project. It does not delete project history.

**Reuse close paraphrases automatically** applies to supported English and Vietnamese explanation requests. The subject must match, including identifiers, paths and numbers. BGE-M3 cosine similarity must reach 0.96. This is a heuristic. Embeddings are metered and stored lazily in D1. A missing or invalid embedding falls back to normal generation. Manual search shows broader matches for review. Follow-ups only allow exact matches. Attachments, background agents, edits and publishing bypass automatic answer replay.

Control center → Costs shows cache performance by repository for today, 7 days or 30 days in Vietnam time. Hit rate counts exact and semantic hits divided by eligible lookups. Reused tokens sum original provider input and output usage once per hit. Hits missing either count contribute only to hit rate. Embedding tokens are separate. These figures do not predict the exact size or price of a fresh generation.

## Workers AI savings

The cache report estimates avoided generation USD by the model that produced the original response. It uses recorded provider costs where available or configured rates and original usage. Net savings subtract reported automatic lookup embedding costs, including misses. Missing pricing or embedding usage hides the net figure. Older records are never backfilled with guessed model names. Keep this estimate separate from comparative Workers AI savings.

Open **Control center → Costs** in the private workspace. Compare the last 24 hours across the workspace or this month's project calls in Vietnam time. These periods overlap. Switch between Grok 4.7 and GPT-6.3 Astra without sending prompts or making any model requests.

The estimate subtracts recorded Workers AI text costs from the cost of the same input and output token counts at the selected uncached rates in [core.ts](src/core.ts). It skips incomplete records and excludes media, routing, embeddings, infrastructure and free allowances. Different models may produce different token counts and quality. Use this comparison for planning, not invoice reconciliation.

### Project history

Filter by repository and choose monthly totals or daily bars for a selected month. Spend includes priced calls across providers. Savings cover eligible Workers AI text calls only. Starting with this version, the 15-minute maintenance schedule retains the current Vietnam calendar month and 11 previous months of project usage metadata. Previously deleted records cannot be restored. Project budgets still reset monthly.

## Parallel agents

For a complex project edit, **Auto** lets Clef 2 select up to ten independent file assignments. Each specialist receives one editable file, the same project memory and a shared plan. The coordinator reserves available execution slots, combines exact patches in assignment order, then runs configured tests and review on the combined result. A failed specialist stops the patch. Simple changes, coupled work, uncertain assignments and budget savings use the single-editor path. The Activity timeline shows each group of files.

## Browser Preview

For UI edits, open an HTML entry and its local dependencies. Orange Code tries to load the entry and up to six referenced assets from the selected revision. Static HTML supports local scripts and CSS. Module-based projects need a root `index.html` and a successful single-file Vite build in the sandbox.

Browser Run measures the candidate page at 320, 390, 820 and 1440 px. The Activity timeline reports empty pages, horizontal overflow, clipped or overlapping controls and script errors. The preview uses an isolated frame with external requests blocked. It checks the initial layout and each interaction. With no saved flow, an additional 390 px preview finds the first eligible control of each supported kind in the rendered page, including controls created by JavaScript. Clef 2 receives only the available control categories and focus labels derived from the task. It can combine two interactions into a test of up to eight steps.

- Check a search field retains sample text, select and clear a checkbox, or open and close a native disclosure.
- Check that an inactive tab shows its panel or a disclosure button toggles the associated panel. These checks require matching ARIA state and visibility.
- Replay the chosen steps by control type and position. Widths with a different layout can fall back to basic checks. Activity shows which widths exercised the plan. A repair must retain coverage and pass the same steps.

Savings mode or no supported controls use basic checks. If planning fails or is uncertain, the preview replays applicable regression checks or uses basic checks. These try an empty search field and a native toggle when present. Missing browser measurements still block a draft. Discovery adds at most one browser call and one Clef decision per page, including any automatic repair. Use a saved flow for exact element IDs, repeated controls or journeys specific to your project. Saved flows take priority on the entry page across devices. Other pages plan their own checks.

### Linked pages and project regressions

Browser Preview checks up to three HTML pages in sequence, each in a fresh isolated frame at all four widths. Changed entries come first. If space permits, a recently failing page from the same project can take one slot. The preview follows local HTML links to fill remaining slots, avoids cycles and checks up to 100 links per page. More than three changed HTML entries block a draft.

With a connected GitHub credential the Worker can resolve up to eight additional HTML, stylesheet or script files from the exact commit. Open files override those copies. Autonomous Agent stays within its configured files. A missing explicit HTML destination in a complete tree or a missing static anchor blocks a draft. Activity lists each page and its link counts. External URLs, unresolved dynamic routes, unknown files without a tree and uncertain script-created anchors remain unverified. Each page starts fresh. The check does not carry login or interaction state between pages.

Project memory uses D1 to retain the latest failure categories, viewport widths and up to two control types for each of 12 pages. Only records from the last 90 days for the same project and repository are eligible. It stores no page text, form values, selectors or URL parameters. Clef 2 gets priority control types when available. Saved steps still win on the entry page. Activity reports missing controls. A repaired patch must cover the same pages and exercised widths.

### Saved browser flows

In **Pull request settings → Browser flow**, save up to eight steps per project, one action and one unique element ID per line. For example, use these steps for a local filter that reveals a results panel.

```text
hidden #results
fill #search
click #filter
visible #results
```

Use `fill` on text, search or email inputs. The preview supplies `Orange` or `preview@example.invalid`. Use `click` on a native button, checkbox, radio or summary. Links, form submission, passwords and file uploads are excluded. Finish with `visible`, `hidden`, `checked` or `unchecked`. Even a hidden element must exist. Clear the field to return to automatic checks.

The browser uses scripted DOM events inside an isolated copy. It cannot verify trusted pointer or keyboard events, authenticated journeys, external services or visual fidelity. A failed check identifies the viewport, step and action. Page text and entered values stay out of the measurement report.

The Agent may attempt one UI repair in UI files it already changed, then repeat all viewport checks and configured tests. Turn off repairs to keep the original patch. A missing browser binding, an incomplete preview or remaining layout or interaction problems block the UI draft. Manual draft requests recheck the current files without automatic repair. Browser Run time and model calls can incur charges.

### Queue modes

Open a repository, load the relevant files and choose **Control center → Queue**.

- **Read tasks** accepts up to ten independent prompts, one per line. Workers AI processes the submitted snapshots.
- **Agent Orchestrator · Clef 2** accepts one brief, including multiple lines. Clef 2 classifies the required work across ten roles. A role with probability at least 0.55 receives a scoped subtask. If none pass, the highest ranked role runs. An unavailable router falls back to one Workers AI analysis. Architecture uses GPT and implementation uses Grok when their keys are available. The remaining specialists use Workers AI. The coordinator combines multiple findings with Workers AI and labels partial results. It returns advice and never edits files. A full run can make one routing call, ten specialist calls and one synthesis call, plus any quota fallbacks.
- **Three specialists** sends one brief to an architect (GPT), developer (Grok) and reviewer (Workers AI). Missing keys use Workers AI. Each agent returns a separate analysis. Configured providers receive project context and may bill for each call.
- **Propose edits** runs the existing planning, implementation and review workflow with Workers AI or the provider pair. Each proposal starts from the submitted files. Review each result against the latest code before applying it. This mode does not publish changes.

D1 admits up to 24 outstanding background tasks. Durable Object alarms claim up to ten execution slots across the workspace. Orchestrated specialists and standalone jobs share the same slots. At 80% of monthly project spend, new work for that project is limited to two slots and orchestration prefers Workers AI. A quota or rate-limit response temporarily reduces new background admission to two slots across the workspace for 60 seconds. In-flight work can finish. Interactive chat is separate. Read-only tasks can overlap. Edits for the same project run in submission order. A project budget is checked before inference. Concurrent calls may finish above the remaining budget. Cancellation stops subsequent stages and discards late results, while an in-flight request may still be billed. Interrupted runs fail without automatically repeating inference. Completed project edits are retained for 30 days from submission. Other jobs expire after 24 hours.

## Team coding and live dashboard

Choose **Control center → Queue → Team coding** with a saved GitHub credential and clean files from the default branch. Supply a test command that works on the open files in the isolated sandbox and confirm draft creation. Clef 2 selects specialties. The coordinator assigns each file to one editor. Other specialists can review the brief.

The coordinator checks the combined files once, verifies the GitHub snapshot and creates a separate branch per contributor with changes. A multi-parent commit joins the patches on an integration branch and opens one draft PR. Partial results, conflicting ownership, local changes and failed checks block publication. A GitHub failure or cancellation after publication starts may leave branches for review. GitHub workflows can run on branch creation. Merge and deployment remain owner decisions.

The active chat streams agent stages over SSE and falls back to polling on disconnect. The queue overview refreshes every two seconds during active work. Each specialist shows its assignment, state, model, reported tokens and estimated cost. Separate routing, embedding and synthesis calls are excluded from the specialist totals. Open Costs for project usage.

## Workspace navigation

Press **Ctrl/⌘ + Shift + P** or open the search icon to find a command or a file by name. Use the arrow keys and Enter to choose a result. On a phone, tap **More** for the same search, including Terminal and Changes & diff. Use **+** beside the prompt for attachments and on-demand Standard or Deep research.

Switch projects from the repository name. Each open project keeps its draft, selected model, mode, terminal output and editor tab in this browser session. Save edits before reloading or signing out.

## Attach files in chat

Drop files into the composer, paste from the clipboard, or choose **+ → Attach files**. Remove individual files with ×. Attach up to five items per draft. Code and UTF-8 text files can be up to 55 KB each. PDF, DOCX, XLSX and CSV files can be up to 8 MB each. Documents are extracted on the Worker after you press Send. The selected model receives excerpts, the question and recent chat context. Use a new conversation to avoid sending earlier turns.

Requests with attachments use read-only Ask. The app divides 8,000 characters across the files, or 3,600 in savings mode. Longer texts are shortened from the end. For longer document comparisons use Standard or Deep research. Media opens in AI Studio for individual review. Remove media from a mixed batch before sending the text files.

When a project is selected, attached-file questions include that project’s instructions, active memory and recent context. For a standalone file question, use a chat outside the project. Attachment requests skip repository file retrieval, vector search, automatic memory capture, project history writes and response caching. Usage is metered. The original files stay out of the repository and browser session storage. Answers can quote the files and remain in the conversation. To edit code, choose **+ → Import code into workspace** separately.

## Smart Composer

Type an instruction in English or Vietnamese. The composer has a single Auto control. For a new edit request, local rules check the lead instruction and Clef 2 confirms edit intent. Questions, attachments, bare confirmations and ambiguous requests stay read-only. Try “Plan a migration”, “Fix the failing tests”, “Research Workers AI” or “OCR this image”.

Expand **Activity** to see actual source reads, model switches, edits, test outcomes, reviews and draft creation. Completed project edits retain their steps in Agent tasks. Auto checks generated answers and proposed edits with Clef 2. A clear defect can trigger one revision or repair. The replacement answer must pass rechecking. Draft publication still requires the configured tests and review. You can turn off the retry under **Allow one repair attempt**.

**Project Brain** learns coding conventions from default-branch merges by the owner and merges with an active owner approval for the final head. Every GitHub sync checks up to four eligible repositories, sampling up to three unseen merges per repository from the latest 12 closed PRs. It keeps up to 12 examples per repository and branch, saving PR numbers, head IDs and fixed pattern labels such as regression tests and type-only imports. It skips large PRs over 100 files. Only aggregate patterns and PR numbers enter project context. These examples cannot grant permissions.

Plan is read-only. On a new GitHub project, choose **Edit only** or supply a sandbox test command and choose **Run & draft PR**. The latter requests a draft for this run. Automatic drafts are enabled by default for all projects. Uncheck the option in PR settings to opt out. The project test command and preference sync across devices. Never put credentials in a command. Configure tests through **PR settings** or use **Draft PR** after reviewing changes. Tests run against the open workspace files. Repositories without a configured command skip testing and automatic drafts. Research opens with a private question and a blank public topic. AI Studio waits for a file and your confirmation. Research and media analysis may incur fees when started.

## Continue an Agent task

Use **Continue**, or send “Continue” or “Tiếp tục” after an edit. The Agent runs another job with the original request, current files, previous summary and test status. **Resume edit** asks before resuming a different conversation in this project. Recent completed jobs can restore their changed files for up to 30 days on the same commit. Local conflicts block restoration. Review the diff before requesting a draft. Existing drafts are linked for review and are not automatically updated or merged.

### Recover after a disconnection

Project edits get a random checkpoint ID before submission. If the connection drops, Orange Code checks for that ID on the same project and commit. It retries status reads with a delay of up to 30 seconds and checks again when the browser comes online. If submission remains unconfirmed, check **Agent tasks** before sending another request.

After closing a tab, reopen the project on the same commit. Choose **Follow task** to watch the running job or **Recover edit** to inspect the completed change. **Stop following** leaves the server job running. Confirm before restoring changed files. Save conflicting edits first. Recovery never resubmits the prompt or creates a new draft. A draft already requested on the server may still finish.

The browser keeps only the latest checkpoint ID per project in local storage. Signing out clears those IDs. The server retains eligible completed edits for 30 days. Live chat streams and interrupted server inferences cannot be recovered this way.

### Continue on another device

After a job starts, the Cloudflare Durable Object runs it independently of the browser. Open the same repository and commit under the same authenticated workspace and select **Agent tasks**. The list refreshes while work is queued or running. Open a completed run to restore its changes, original goal, model and test status. Add an instruction and tap **Continue**, or tap it with an empty composer. Opening the result alone makes no inference call. Browse eligible single-Agent edits in pages of 20 for up to 30 days from submission. The queue and performance views cover the last 24 hours. The server accepts one active or successful continuation per parent. Reopen the latest result if another device has already continued it.

Background drafts require a server-side GitHub connection with write permissions and passing sandbox checks. Browser-only tokens require the tab to stay open for publication. Previously edited files can be included with confirmation. Merge and deployment require separate approval. Tasks stop after completion, cancellation or failure. No model runs on idle projects.

## Long-term project memory

Select **Memory** to open **Project Brain**. The overview shows goals, architecture, decisions, milestones, the latest exchange and Agent activity for the previous 24 hours. Task counts describe run status, not test results. Choose **+ Add** to record a goal or decision. The **Memory** tab contains the editor and history. Use **Remember last answer** to review an excerpt before saving. Search saved tasks and answers in **Project history** and promote useful excerpts to entries. Entries stay with the GitHub repository ID across renames.

D1 stores up to 40 entries per project, each up to 600 characters. Project chat and coding prompts include all saved entries, project instructions and recent context. All entries can reach the selected model providers and increase input cost. After eligible completed outputs, Clef 2 selects a short excerpt of a goal, decision or outcome, or skips it. This background call uses the project budget. The latest exchange is recorded separately while selection completes. A full memory replaces the oldest automatic entry first and preserves manual notes. Edit a Clef excerpt to keep it as a manual entry. Check excerpts for accuracy. Attachment-only analysis, independent web research, failed checks and cached replays do not trigger automatic capture. Keep credentials out of notes. Deleting a note leaves past tasks and answers intact. Concurrent edits require reopening memory to avoid overwriting a newer version.

### Commit tracking

**Memory → Overview** shows the latest ten observed GitHub default-branch heads with links, change counts and up to eight filtered paths per head. Scheduled sync checks every 15 minutes, processing up to 12 repositories per batch. Push timestamps, branch and policy changes trigger a head check. A daily recheck covers unchanged metadata. The first sync can span several batches. Commits between polls may be grouped into one observed head. Counts describe that commit only. Matching project prompts include the verified short SHA, line counts and recognized file types. Commit messages and raw paths stay out of automatic prompt notes. This tracker does not run inference by itself.

### Memory Intelligence

**Memory → Insights** reports today, seven days or 30 days in Vietnam time. Compression estimates divide duplicate memory characters removed by four. These estimates exclude ordinary file compression. Metering starts with this release. Cache reuse counts original input and output tokens only on metered hits. It is separate from memory compression. Clef 2 memory cost sums priced selection and consolidation calls using the configured estimates. Coverage shows how many calls have pricing. Rate current automatic entries as useful or needing correction. Quality is the share marked useful among rated current entries, independent of the reporting period. Changing a rating replaces the previous vote. Unrated entries do not count and feedback never deletes content.

### Autonomous Agent

Open **Memory → Agent** in the intended project. The Agent starts off. Choose up to eight eligible committed paths including source and any tests or fixtures, enter an offline sandbox test command, and confirm draft-only access. A saved GitHub connection with the required repository permissions is needed. This setting is separate from interactive draft preferences and read-only schedules. Disable it with **Turn off**. Changing repository identity or default branch requires a fresh confirmation.

The next eligible sync reviews the current head and later default-branch changes. Up to four reviews enter the queue per sync. The most recent 64 reviewed SHAs per repository are deduplicated. Each job uses only the configured snapshot and normal project context, with Workers AI and existing project budget checks. The review covers a bounded context and can miss problems. Inspect the latest finding and proposal in **Agent** while the job is retained for 24 hours. Tests run only on the selected files. Supply a command supported by the isolated runtime.

A candidate must modify one eligible source file, pass model review and return exit code zero on the owner-specified sandbox command. The service rechecks the job, scope, budget and policy before GitHub writes. It verifies the default head and creates a new branch and a draft PR. The Agent cannot approve, merge, update the base branch or deploy. GitHub Actions may run on branch creation. A stopped or failed publication may leave a branch. Review GitHub CI and the diff before making a merge decision.

### Automatic consolidation

After an eligible answer, Clef 2 selects an excerpt, including a project goal or an architectural decision. For a new goal, architecture note or decision, a second budget-checked call compares up to four automatic entries with at least two matching terms. Clef can keep the original, retain separate facts or select a newer excerpt to replace duplicates and obsolete decisions. The reviewer cannot generate free-form text or modify manual entries. Milestones are excluded from comparison. A concurrent memory edit invalidates a pending consolidation. Review the timeline to undo a mistaken replacement. This runs on new activity, without an idle scan.

### Global Memory

In a public, active source project open **Memory → Global Memory → Share a technical note**. Write a reusable rule, review it and confirm. You can also open a manual decision or architecture entry and select **Prepare shared note** to start a draft. Keep names, personal details, links and credentials out of the draft. Sharing creates an independent copy of the reviewed text in this workspace. Updating or deleting a local entry does not edit the copy.

In a receiving project open **Global Memory** and choose **Use in this project**. No shared notes enter prompts by default. Only selected text travels to the model. Repository names, files, task history and private entries are excluded from the shared library. A private project can receive guidance but cannot publish notes. A source marked private or archived by repository sync pauses distribution. Up to 40 notes are available in the workspace, with 320 characters each and up to 8 enabled per recipient.

Use **Disable** at a recipient or **Revoke** at the source to stop new injections. These actions change cache eligibility. They do not erase existing conversations, previous answers, copied excerpts or requests already in progress. Project timeline restores leave Global Memory unchanged.

### Memory timeline

Open **Memory → Memory timeline** to see changes by Clef 2 and manual edits. Select a version to preview its entries. **Restore version** creates a new version and leaves code, chat history and project instructions unchanged. The last 30 versions per repository include the active version. The starting point is captured on the first write after upgrading. Removed entries remain available in earlier snapshots until they rotate out. Only active entries accompany project prompts.

D1 commits the current memory and timeline together with a version check. If another device updates the memory, reopen it before restoring. Durable Objects continue to run the jobs. Memory versioning uses the existing D1 schema.

## Shared agent memory

The coordinator sends one retrieval request per brief when eligible vectors exist. Specialists reuse a compact D1 history entry and up to two Vectorize matches scoped to the repository and commit. Later waves receive short findings from earlier waves. Successful team runs can embed a short summary using BGE-M3 and keep the last eight summaries per repository. Embedding calls may incur usage charges. Without Vectorize the workspace still uses D1 history.

### Automatic repository index

With a saved GitHub connection, a private R2 binding named `REPOSITORIES` and a Vectorize binding named `MEMORY`, a single Durable Object rotates through recently synced, active repositories including private ones. The 15-minute sync checks for changes. Each batch reads up to six files at a pinned default-branch commit, reuses unchanged blobs and retires replaced vectors. R2 stores the eligible source files and the manifest. D1 stores the cursor and status. BGE-M3 embeds overlapping source excerpts into separate project namespaces. Project budget savings pause background indexing. The initial pass continues after you close the tab.

See **Memory → Repository index** for the current revision, progress and retries. Indexing covers recognized UTF-8 source files up to 50,000 bytes each. It skips hidden files, dependencies, generated bundles, binary files and suspected credentials. Keep secrets out of repositories. A truncated GitHub tree triggers a retry. Matches must belong to the same project and commit. Unsaved edits take precedence. Auto can load up to two relevant source files into an editing session when space allows. Advanced manual snapshots and team summaries remain separate. Clearing them leaves the automatic index intact.

## Mobile

| Task composer | Live preview | Control Center |
| :---: | :---: | :---: |
| <img width="240" src="docs/images/mobile-chat.png" alt="Chat with a file selected"> | <img width="240" src="docs/images/mobile-preview.png" alt="Mobile landing page"> | <img width="240" src="docs/images/mobile-center.png" alt="Project tools"> |

The English interface is shown with the Grove sample project.

## Local preview

Use Node.js 24 and npm.

```sh
git clone https://github.com/sycu8/ai-coding-workspace.git
cd ai-coding-workspace
npm ci
npm run typecheck
npm run build
npm test
npm run dev
```

Open [127.0.0.1:4118](http://127.0.0.1:4118). Rebuild after editing the UI. The local preview and Cloudflare demo use sample data and have no live model, GitHub or terminal access.

## Architecture of the private workspace

```mermaid
flowchart TD
  UI["Trình duyệt"] --> Access["Cloudflare Access"]
  Access --> W["Worker API"]
  W --> GH["GitHub"]
  W --> Agent["Agent · Durable Object"]
  W --> DB["D1"]
  Agent --> DB
  Agent --> Runner["Runner · Sandbox"]
  Agent --> V["Vectorize"]
  Agent --> AI["Workers AI"]
  Agent --> GW["AI Gateway"]
  GW --> GPT["OpenAI"]
  GW --> Grok["xAI"]
```

See [Self-hosting](SELF_HOSTING.md) for account isolation, Cloudflare configuration and deployment checks. Run `npm run setup` with your own GitHub identity and domain before connecting credentials. API usage may be billed separately from chat subscriptions.

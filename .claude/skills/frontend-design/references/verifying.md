# Verifying a UI change

Typechecking proves the props line up. It does not prove anything rendered.
A page that compiles can still be an empty box, a stuck spinner, or a form whose
submit never fires — so look at the result before saying it works.

## Typecheck

```bash
npx --yes pnpm@9.12.0 --filter @agent-os/web typecheck
```

`pnpm` is not on PATH on every machine here; `npx --yes pnpm@9.12.0` always
works. Run the whole workspace with `-r typecheck` if you touched
`packages/types` or `packages/llm`, since the web app consumes both.

## When a CSS change produces a module-not-found

`Module not found: Can't resolve './...'` pointing at `app/globals.css` means
Tailwind compiled an arbitrary utility containing a `url()` into a real rule.
Tailwind scans raw file text, so this happens even when the utility only
appears inside a comment. Remove it, then clear the cache — Next holds the
broken CSS after the source is fixed:

```bash
# stop the dev server first
rm -rf apps/web/.next
```

## Never build while the dev server is running

`next build` and `next dev` share `.next`. Running the build against a live dev
server overwrites what it is serving and **every route 404s** until the dev
server is restarted. If you need a production build, stop the dev server first.

## Running the stack

Four processes plus Docker. From the repo root, with Docker Desktop running:

```bash
docker compose -f infrastructure/docker/docker-compose.yml up -d postgres redis
npx --yes pnpm@9.12.0 db:migrate

# each in its own background process
services/agent-runtime/.venv/Scripts/python.exe -m uvicorn main:app --port 8000 --host 127.0.0.1
apps/api/node_modules/.bin/tsx watch src/server.ts
apps/worker/node_modules/.bin/tsx watch src/main.ts
apps/web/node_modules/.bin/next dev --port 3000
```

Health check before you touch the browser — `/health/ready` reports on the
database and the runtime together:

```bash
curl -s http://localhost:4000/health/ready
# {"status":"ok","database":"ok","agentRuntime":"ok"}
```

Redis is required: runs execute in the worker, so nothing runs without the
queue. A run that sits at `queued` forever usually means the worker is down, not
that the UI is broken — check `worker.log` before debugging the page.

## Driving it in a browser

Playwright with Chromium is already installed in the runtime's venv
(`services/agent-runtime/.venv`), so there is no extra setup. Sign up a fresh
user rather than hunting for credentials — it is faster and it exercises the
real path from nothing.

```python
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 1100})
    page.set_default_timeout(30_000)

    problems = []
    page.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)

    page.goto("http://localhost:3000/sign-up", wait_until="networkidle")
    page.fill("#name", "Demo User")
    page.fill("#email", "demo@example.test")
    page.fill("#password", "demo-password-1234")
    page.get_by_role("button", name="Create account").click()
    page.wait_for_url("**/workspaces", timeout=30_000)

    page.fill("#workspace-name", "Live Demo")
    page.get_by_role("button", name="Create", exact=True).click()
    page.wait_for_timeout(2000)

    page.screenshot(path="shot.png", full_page=True)
    browser.close()
```

Then **read the screenshot**. A blank frame is a failure, not a pass.

### Dark mode

The theme class is applied by an inline script in `app/layout.tsx` before first
paint, reading `localStorage['agent-os.theme']`. Setting the class on a live
page therefore does not survive the next navigation. Seed it instead:

```python
page.add_init_script("try{localStorage.setItem('agent-os.theme','dark')}catch(e){}")
```

### Selector notes for this app

- Form controls all have ids: `#name`, `#email`, `#password`, `#workspace-name`,
  `#agent-name`, `#agent-model`, `#agent-prompt`. Use them.
- `<option>` elements are never "visible" to Playwright. `wait_for_selector`
  on an option times out even when the select is populated — wait for the
  `<select>` and poll `locator("#agent-model option").count()` instead.
- Tabs on the agent detail page are a segmented control: `get_by_role("tab", name="Tools")`.
- The agent create form is collapsed behind a `New agent` button.
- The chat composer is `get_by_placeholder("Send a message")`; the submit button
  is `Send`, and it is replaced by a red `Stop` while a run is in flight.
- Two console 401s on the signed-out landing page (`/api/auth/get-session` and
  `/api/workspaces`) are expected — that is how the app decides to redirect.

### What to actually check

Drive to the point where a user would see something, then confirm:

- the four states render — force each one (no workspace, a failing request, an
  empty list, a populated list) rather than assuming;
- both themes, seeded as above, if you touched colour;
- the page at a narrow viewport if you touched layout;
- no new `pageerror` or `console.error` entries.

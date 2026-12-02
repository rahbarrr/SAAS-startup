const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises");
const base = new URL(process.env.QA_BASE_URL || "http://127.0.0.1:3102").origin;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))
  throw Error("Only an isolated loopback QA server is supported");
const org = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const workdir = process.argv[2];
if (!workdir?.startsWith("/tmp/fieldtrack-supabase."))
  throw Error("Provide a disposable FieldTrack stack directory.");
const baseApi = base + "/api/orgs/" + org;
(async () => {
  const accounts = JSON.parse(
    await fs.readFile(require("node:path").join(workdir, "accounts.json"), "utf8")
  );
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const role of ["employee", "manager", "admin"]) {
      const c = await browser.newContext({
        viewport: { width: 390, height: 900 },
        acceptDownloads: true,
        reducedMotion: "reduce",
      });
      const p = await c.newPage();
      try {
        await p.goto(base + "/login");
        await p.getByLabel("Work Email").fill(accounts[role].email);
        await p.getByLabel("Password", { exact: true }).fill(accounts[role].password);
        await p.getByRole("button", { name: "Sign In to Workspace" }).click();
        await p.waitForURL("**/dashboard");
      } catch {
        throw Error(role + " local QA sign-in unsuccessful");
      }
      const home = p.locator(".field-overview");
      await home.waitFor();
      const menu = p.getByLabel("More dashboard actions");
      await menu.focus();
      await p.keyboard.press("Enter");
      assert.equal(await menu.evaluate((e) => e.parentElement.open), true);
      await p.getByRole("link", { name: "Detailed dashboard" }).click();
      await p.waitForURL("**/dashboard?view=details");
      await p.getByRole("link", { name: "Overview", exact: true }).last().click();
      await home.waitFor();
      console.log(
        "PASS " + role + " keyboard overview menu and detailed dashboard round trip"
      );
      for (const theme of ["light", "dark"]) {
        await p.emulateMedia({ colorScheme: theme });
        await p.waitForFunction(
          (t) => document.documentElement.dataset.theme === t,
          theme
        );
        for (const width of [390, 1440]) {
          await p.setViewportSize({ width, height: 900 });
          await home.waitFor();
          if (!process.env.QA_AXE_PATH) continue;
          await p.addScriptTag({ path: process.env.QA_AXE_PATH });
          const misses = await p.evaluate(async () =>
            (
              await window.axe.run({
                runOnly: {
                  type: "tag",
                  values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
                },
              })
            ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)])
          );
          console.log("AXE " + JSON.stringify({ role, theme, width, misses }));
        }
      }
      await p.setViewportSize({ width: 1920, height: 1000 });
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
      const overviewWidth = await home.evaluate(
        (element) => element.getBoundingClientRect().width
      );
      assert.ok(
        overviewWidth > 1440,
        role + " overview wide layout measured " + Math.round(overviewWidth) + " px"
      );
      console.log(
        "PASS " +
          role +
          " wide desktop overview uses " +
          Math.round(overviewWidth) +
          " px"
      );
      await p.setViewportSize({ width: 390, height: 900 });
      const report = await c.request.get(baseApi + "/reports?range=ytd");
      if (role === "employee") {
        assert.ok([401, 403, 404].includes(report.status()));
        console.log("PASS employee cannot fetch team report");
      } else {
        assert.equal(report.status(), 200);
        const data = (await report.json()).data;
        assert.equal(
          data.weeklyVisitsTrend.reduce((s, w) => s + w.target, 0),
          data.rows.length
        );
        assert.equal(
          data.weeklyVisitsTrend.reduce((s, w) => s + w.visits, 0),
          data.rows.filter(
            (r) =>
              r.actualVisitStatus === "submitted" || r.actualVisitStatus === "reviewed"
          ).length
        );
        await p.goto(base + "/reports");
        await Promise.all([
          p.waitForResponse((r) => r.url().includes("/reports?range=ytd") && r.ok()),
          p.getByRole("button", { name: "YTD", exact: true }).click(),
        ]);
        await p.getByText(/Showing Year to Date/).waitFor();
        await p.locator(".report-activity svg.recharts-surface").first().waitFor();
        const chart = p.getByRole("region", { name: "Visit activity" });
        const week = data.weeklyVisitsTrend.at(-1);
        await chart.getByLabel("Inspect a week").selectOption(week.week);
        assert.equal(await chart.locator(".report-week-records li").count(), week.target);
        await chart.getByText("View activity data", { exact: true }).click();
        assert.equal(
          await chart.getByRole("table").locator("tbody tr").count(),
          data.weeklyVisitsTrend.length
        );
        const dot = p.locator(".report-chart .recharts-line-dot").last();
        await dot.hover();
        await p.waitForFunction(
          () =>
            /Week of|Planned stops|Completed stops/i.test(
              document.querySelector(".recharts-tooltip-wrapper")?.textContent || ""
            ),
          null,
          { timeout: 5000 }
        );
        const filter = p.getByLabel("Filter performance by territory");
        const territories = await filter
          .locator("option")
          .evaluateAll((options) => options.map((x) => x.value).slice(1));
        if (territories.length) {
          await Promise.all([
            p.waitForResponse((r) => r.url().includes("territory=") && r.ok()),
            filter.selectOption(territories[0]),
          ]);
          await p
            .getByText(
              "Showing " + data.timeWindow.label + " · " + territories[0] + " · UTC"
            )
            .waitFor();
          if (await p.getByRole("button", { name: "Export CSV" }).isEnabled()) {
            const [download] = await Promise.all([
              p.waitForEvent("download"),
              p.getByRole("button", { name: "Export CSV" }).click(),
            ]);
            const csv = await fs.readFile(await download.path(), "utf8");
            const expected = await c.request.get(
              baseApi +
                "/reports/export?" +
                new URLSearchParams({ range: "ytd", territory: territories[0] })
            );
            assert.equal(expected.status(), 200);
            assert.equal(csv, await expected.text());
            assert.doesNotMatch(csv, /Beta Austin shelf survey/);
          }
        }
        console.log(
          "PASS " +
            role +
            " authorized totals, settled chart, tooltip, weekly drill-down, table, territory filter and matching CSV"
        );
        await p.route(
          (url) =>
            url.pathname.endsWith("/reports") && url.searchParams.get("range") === "7d",
          (route) => route.abort(),
          { times: 1 }
        );
        await p.getByRole("button", { name: "7 Days", exact: true }).click();
        await p
          .getByText(/Previous results; requested filters could not be applied/)
          .waitFor();
        assert.equal(
          await p.getByRole("button", { name: "Export CSV" }).isEnabled(),
          false
        );
        const retry = p.getByRole("button", { name: "Try Again", exact: true });
        await Promise.all([
          p.waitForResponse((r) => r.url().includes("/reports?range=7d") && r.ok()),
          retry.click(),
        ]);
        await p.getByText(/Showing Last 7 Days/).waitFor();
        console.log(
          "PASS " +
            role +
            " report failed request retained applied data, disabled stale export and recovered on retry"
        );
      }
      await c.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});

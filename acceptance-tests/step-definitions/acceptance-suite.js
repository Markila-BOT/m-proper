"use strict";

// Step definitions for the acceptance-suite capability: the harness's own
// scenarios. Each describes the suite itself and is implemented honestly —
// a child run proves the single command, a throwaway probe proves the
// unfenced-spec failure, a dry run proves supersession, the live run proves
// the app lifecycle, and the recorded ADR plus the OpenSpec config carry the
// archive gate.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { Given, When, Then } = require("@cucumber/cucumber");

const { extractAll, extractFile } = require("../extract-gherkin.cjs");
const { effectivePaths, requestedScope } = require("../openspec-effective-paths.cjs");
const { globSync } = require("glob");
const {
  REPO_ROOT,
  state,
  delay,
  isProbeName,
  probeTcpPort,
  runCommand,
  registerPostTeardownCheck,
  tailOf,
} = require("../support/harness");
const {
  parseMessages,
  summarizeCases,
} = require("../support/cucumber-messages");
const {
  removeScenarioSmokeRows,
  removeScenarioTransactions,
  clearScenarioBrowserState,
} = require("../support/cleanup");
const { acceptanceEnv } = require("../support/env");
const authState = require("../support/auth-state");
const identities = require("../support/identities");
const api = require("../support/api-client");
const { assertTransactionRow } = require("../support/api-shapes");
const { requirePage } = require("../pages/browser");
const signInPage = require("../pages/sign-in");
const shell = require("../pages/app-shell");
const ledgerView = require("../pages/ledger-view");

const HARNESS_DIR = path.join(REPO_ROOT, "acceptance-tests");
// The suite's own capability is a main spec now (adopt-acceptance-suite was
// archived), so the self feature lives under .extracted/specs/, not under a
// change's delta path.
const SELF_FEATURE_MARKER = "specs/acceptance-suite/";

async function git(args) {
  return runCommand("git", args, { cwd: REPO_ROOT, timeoutMs: 30_000 });
}

// Scenario headings of the given effective path entries, honoring the
// line-targeted entries (feature:line:line…) that supersession produces.
function scenarioSummaries(featurePathEntries) {
  const summaries = [];
  for (const entry of featurePathEntries) {
    const match = /^(.*\.feature)(?::([\d:]+))?$/.exec(entry);
    assert.ok(match, `unrecognized feature path entry: ${entry}`);
    const [, featurePath, linesPart] = match;
    const keepLines = linesPart
      ? new Set(linesPart.split(":").filter(Boolean).map(Number))
      : null;
    const featureText = fs.readFileSync(
      path.join(HARNESS_DIR, featurePath),
      "utf8",
    );
    const lines = featureText.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const heading = /^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/.exec(line);
      if (!heading) return;
      if (keepLines && !keepLines.has(idx + 1)) return;
      const summary = `${featurePath}::${heading[1]}`;
      // A plain Scenario is one test case. A Scenario Outline is one test
      // case per Examples data row (the first table row is the header), so
      // the expected set must expand it the same way cucumber does.
      if (!/^\s*Scenario\s+Outline:/.test(line)) {
        summaries.push(summary);
        return;
      }
      let inExamples = false;
      let headerSeen = false;
      let dataRows = 0;
      for (let next = idx + 1; next < lines.length; next += 1) {
        const row = lines[next];
        if (/^\s*Scenario(?:\s+Outline)?:/.test(row)) break;
        if (/^\s*Examples:/.test(row)) {
          inExamples = true;
          continue;
        }
        if (!inExamples || !/^\s*\|/.test(row)) continue;
        if (!headerSeen) {
          headerSeen = true;
          continue;
        }
        dataRows += 1;
      }
      for (let n = 0; n < dataRows; n += 1) summaries.push(summary);
    });
  }
  return summaries.sort();
}

// ---------------------------------------------------------------------------
// One command runs every committed behavior
// ---------------------------------------------------------------------------

Given("the main specs are fenced and committed", async function () {
  // Every main spec, including this suite's own capability (it became a main
  // spec when adopt-acceptance-suite was archived).
  const mainSpecs = [
    "properties",
    "web-app",
    "dependency-maintenance",
    "acceptance-suite",
  ].map((capability) => path.join("openspec", "specs", capability, "spec.md"));
  for (const relativePath of mainSpecs) {
    const absolutePath = path.join(REPO_ROOT, relativePath);
    assert.ok(fs.existsSync(absolutePath), `${relativePath} is missing`);
    const dirty = await git(["status", "--porcelain", "--", relativePath]);
    assert.strictEqual(
      dirty.code,
      0,
      `git status failed:\n${tailOf(dirty.stderr)}`,
    );
    assert.strictEqual(
      dirty.stdout.trim(),
      "",
      `${relativePath} must be at its committed state; git reports:\n${dirty.stdout.trim()}`,
    );
    // Fenced: extracting this very spec succeeds — an unfenced scenario
    // heading is a hard extraction error — and its steps reach the output.
    const feature = extractFile(absolutePath);
    assert.match(
      feature,
      /^Feature: /,
      `${relativePath} must extract a Feature heading`,
    );
    assert.ok(
      /^(?:Given|When|Then|And|But) /m.test(feature),
      `${relativePath} extracted no gherkin steps — is it fenced?`,
    );
  }
});

When("the landlord runs the single test command", async function () {
  // The suite-minus-self child run: the single test command's effective
  // scenario set minus this acceptance-suite feature itself (a suite cannot
  // verify itself by recursing), booted on offset ports so the child cannot
  // collide with this parent run. suite-minus-self.cjs holds the exact
  // composition; the README documents the doubled runtime cost.
  const childPorts = {
    web: state.webPort + 10,
  };
  const startedAt = Date.now();
  const child = await runCommand(
    "npx",
    ["cucumber-js", "--config", "suite-minus-self.cjs"],
    {
      cwd: HARNESS_DIR,
      timeoutMs: 20 * 60_000,
      env: {
        ...process.env,
        // The child inherits this run's composition scope: under
        // HARNESS_SCOPE=specs (the `test:specs` profile) it must execute the
        // main specs too, not reintroduce the active deltas the parent left out.
        HARNESS_SCOPE: requestedScope(),
        HARNESS_WEB_PORT: String(childPorts.web),
      },
    },
  );
  const messagesPath = path.join(
    HARNESS_DIR,
    "reports",
    "suite-minus-self-messages.ndjson",
  );
  const reportPath = path.join(
    HARNESS_DIR,
    "reports",
    "suite-minus-self-report.html",
  );
  const cases = parseMessages(fs.readFileSync(messagesPath, "utf8"));

  this.suiteMinusSelfRun = {
    child,
    cases,
    messagesPath,
    reportPath,
    childPorts,
    durationMs: Date.now() - startedAt,
  };
  // Stash for the later self-scenarios in this feature (they run after this
  // scenario; cucumber executes a feature's scenarios in order).
  state.suiteMinusSelf = this.suiteMinusSelfRun;
  console.log(
    `[self] suite-minus-self child run: ${summarizeCases(cases)} in ` +
      `${Math.round(this.suiteMinusSelfRun.durationMs / 1000)}s ` +
      `(parent port ${state.webPort}, child port ${childPorts.web})`,
  );
});

Then(
  "every scenario of the effective spec executes with no pending or undefined steps",
  async function () {
    const { child, cases } = this.suiteMinusSelfRun;

    // Every scenario of the effective spec (minus this self feature)
    // executes — nothing lost, nothing extra.
    const expected = scenarioSummaries(
      effectivePaths().filter((entry) => !entry.includes(SELF_FEATURE_MARKER)),
    );
    const executed = cases
      .map((testCase) => `${testCase.uri}::${testCase.name}`)
      .sort();
    assert.deepStrictEqual(
      executed,
      expected,
      "the child run must execute exactly the effective spec minus this self feature",
    );

    // No pending or undefined steps anywhere.
    for (const testCase of cases) {
      assert.ok(
        !["UNDEFINED", "PENDING", "AMBIGUOUS"].includes(testCase.status),
        `"${testCase.name}" ended ${testCase.status} — every step must be defined ` +
          `(step statuses: ${testCase.stepStatuses.join(", ")})`,
      );
    }

    // Nothing fails: the archived redesign-ledger-passbook scenarios (running
    // balance, column sorting) run green from the main spec like everything
    // else, so the single command must exit clean.
    const failed = cases
      .filter((testCase) => testCase.status === "FAILED")
      .map((testCase) => testCase.name);
    assert.deepStrictEqual(
      failed,
      [],
      `the child run must fail on nothing — the archived redesign-ledger-passbook scenarios ` +
        `run green from the main spec, and any failure is a regression (failures were: ${failed.join(", ")})`,
    );
    assert.strictEqual(
      child.code,
      0,
      `the child run's exit code must be clean (got ${child.code})`,
    );
  },
);

Then("a run report records what ran", async function () {
  const { reportPath, cases } = this.suiteMinusSelfRun;
  assert.ok(
    fs.existsSync(reportPath),
    `the child run must write its report at ${path.relative(REPO_ROOT, reportPath)}`,
  );
  const report = fs.readFileSync(reportPath, "utf8");
  assert.ok(
    report.length > 100_000,
    "the report must carry the full run, not a stub",
  );
  // Records what ran: the kept web-app scenarios and the redesign's
  // running-balance scenario alike.
  assert.ok(
    report.includes("View properties from API"),
    "the report must record the executed web-app scenarios",
  );
  assert.ok(
    report.includes("The ledger shows a running balance"),
    "the report must record the archived redesign-ledger-passbook scenarios too " +
      "(they run from the main spec)",
  );
  const summaryLine = summarizeCases(cases);
  console.log(`[self] the child report records the run — ${summaryLine}`);
});

// ---------------------------------------------------------------------------
// An unfenced scenario fails the run loudly
// ---------------------------------------------------------------------------

Given("a spec whose scenario heading has no gherkin fence", async function () {
  // A throwaway change dir holding one spec whose scenario heading has no
  // gherkin fence. It is created here and removed completely in the When's
  // finally — the committed tree never carries it.
  const changeDir = path.join(
    REPO_ROOT,
    "openspec",
    "changes",
    "__unfenced_probe__",
  );
  this.unfencedProbe = {
    changeDir,
    specPath: path.join(changeDir, "specs", "probe-capability", "spec.md"),
    relativeSpecPath: path.join(
      "openspec",
      "changes",
      "__unfenced_probe__",
      "specs",
      "probe-capability",
      "spec.md",
    ),
    scenarioLine: 7,
    outDir: path.join(HARNESS_DIR, ".extracted", "unfenced-probe"),
  };
  fs.mkdirSync(path.dirname(this.unfencedProbe.specPath), { recursive: true });
  fs.writeFileSync(
    this.unfencedProbe.specPath,
    [
      "# probe-capability",
      "",
      "## ADDED Requirements",
      "",
      "### Requirement: Probe requirement",
      "",
      "#### Scenario: Unfenced probe",
      "",
      "This scenario heading deliberately has no gherkin fence after it, so the",
      "extractor must refuse the whole tree and name this file and line.",
      "",
    ].join("\n"),
  );
});

When("extraction runs", async function () {
  try {
    // Extract the openspec tree (the probe included) into a scratch outDir
    // of its own, so the parent run's .extracted is never the casualty. A
    // fully fenced tree would extract cleanly; the probe must break it.
    this.unfencedExtraction = await runCommand(
      "node",
      ["extract-gherkin.cjs", "../openspec", ".extracted/unfenced-probe"],
      { cwd: HARNESS_DIR, timeoutMs: 60_000 },
    );
  } finally {
    // The throwaway probe never survives the scenario — not even when the
    // assertions below fail (which would itself be a harness bug).
    fs.rmSync(this.unfencedProbe.changeDir, { recursive: true, force: true });
    fs.rmSync(this.unfencedProbe.outDir, { recursive: true, force: true });
  }
});

Then("the run fails naming that spec file and line", async function () {
  const { code, stderr, stdout } = this.unfencedExtraction;
  assert.notStrictEqual(
    code,
    0,
    "extraction must fail when a scenario heading has no gherkin fence — it exited 0",
  );
  const output = `${stderr}\n${stdout}`;
  assert.ok(
    output.includes(this.unfencedProbe.relativeSpecPath) &&
      output.includes(`:${this.unfencedProbe.scenarioLine}:`),
    `the failure must name the spec file and line ` +
      `("${this.unfencedProbe.relativeSpecPath}:${this.unfencedProbe.scenarioLine}"), got:\n${tailOf(output)}`,
  );
  assert.ok(
    output.includes("gherkin fence"),
    `the failure must say what is wrong (a missing gherkin fence), got:\n${tailOf(output)}`,
  );
  console.log(
    "[self] an unfenced scenario fails extraction loudly — the probe is removed again",
  );
});

// ---------------------------------------------------------------------------
// Superseded rules never reach the runner
// ---------------------------------------------------------------------------

// Scenario names under one requirement of a main spec, in order.
function scenarioNamesOfRequirement(specPath, requirementName) {
  const lines = fs.readFileSync(specPath, "utf8").split(/\r?\n/);
  const names = [];
  let inRequirement = false;
  for (const line of lines) {
    const requirement = /^###\s+Requirement:\s*(.+?)\s*$/.exec(line);
    if (requirement) {
      inRequirement = requirement[1] === requirementName;
      continue;
    }
    // Any other heading ends the requirement; a #### Scenario is matched below.
    if (/^#{1,3}\s+/.test(line)) {
      inRequirement = false;
      continue;
    }
    if (!inRequirement) continue;
    const scenario = /^####\s+Scenario(?:\s+Outline)?:\s*(.+?)\s*$/.exec(line);
    if (scenario) names.push(scenario[1]);
  }
  return names;
}

Given(
  "an active change replaces a requirement of a main spec",
  async function () {
    // Supersession is a mechanism, not a property of whichever change happens
    // to be active. The suite builds a throwaway active change that marks a
    // real main requirement MODIFIED, so the proof never depends on a change's
    // name — and the probe is removed in the When's finally, before any
    // assertion runs, so a failing assertion cannot leak it into the tree.
    const requirement = "Client-side transactions retained";
    const deltaScenario = "Transactions survive reload (superseded probe)";
    const mainPath = path.join(
      REPO_ROOT,
      "openspec",
      "specs",
      "web-app",
      "spec.md",
    );
    const changeDir = path.join(
      REPO_ROOT,
      "openspec",
      "changes",
      "__superseded_probe__",
    );
    const deltaPath = path.join(changeDir, "specs", "web-app", "spec.md");

    assert.ok(fs.existsSync(mainPath), "the main web-app spec is missing");
    const mainNames = requirementNames(mainPath, {});
    assert.ok(
      mainNames.includes(requirement),
      `the probe must supersede a real main-spec rule (missing: ${requirement})`,
    );
    const mainScenarioNames = scenarioNamesOfRequirement(mainPath, requirement);
    assert.ok(
      mainScenarioNames.length > 0,
      `the superseded rule "${requirement}" must carry a scenario`,
    );

    this.supersededProbe = {
      changeDir,
      requirement,
      deltaScenario,
      mainScenarioNames,
      mainUri: ".extracted/specs/web-app/spec.feature",
      deltaUri:
        ".extracted/changes/__superseded_probe__/specs/web-app/spec.feature",
    };

    fs.rmSync(changeDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(deltaPath), { recursive: true });
    fs.writeFileSync(
      deltaPath,
      [
        "# web-app",
        "",
        "## MODIFIED Requirements",
        "",
        `### Requirement: ${requirement}`,
        "",
        "Transactions are retained client-side. This throwaway delta exists only",
        "to prove the supersession mechanism: the suite rewrites this rule,",
        "extracts the tree, and checks that the main version never reaches the",
        "runner.",
        "",
        `#### Scenario: ${deltaScenario}`,
        "",
        "```gherkin",
        "Given the user has recorded transactions and reloads the application",
        "Then those transactions are still available in the UI",
        "```",
        "",
      ].join("\n"),
    );
  },
);

function requirementNames(specPath, { section }) {
  const lines = fs.readFileSync(specPath, "utf8").split(/\r?\n/);
  const names = [];
  let inSection = !section;
  for (const line of lines) {
    const deltaHeading =
      /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements\s*$/i.exec(line);
    if (deltaHeading) {
      inSection = section ? deltaHeading[1].toUpperCase() === section : true;
      continue;
    }
    const requirement = /^###\s+Requirement:\s*(.+?)\s*$/.exec(line);
    if (requirement && inSection) names.push(requirement[1]);
  }
  return names;
}

When("the suite runs", async function () {
  // A dry run discovers exactly what a real run would execute — same
  // effective paths, no boots, no steps. Its message stream is joined to
  // the composition report on stderr.
  //
  // The probe proves the supersession mechanism itself, so it composes a
  // change-scoped effective spec around its own throwaway delta. Running it
  // unfiltered would let another active change's MODIFIED rule collide with
  // the probe on the same source requirement — the probe's scope is its own
  // change, whatever scope the caller's run uses.
  const probe = this.supersededProbe;
  const messagesPath = path.join(
    HARNESS_DIR,
    "reports",
    "superseded-check-messages.ndjson",
  );
  let dryRun;
  let discovered;
  let leftOut;
  let expected;
  try {
    dryRun = await runCommand(
      "npx",
      ["cucumber-js", "--config", "suite-discovery.cjs", "--dry-run"],
      {
        cwd: HARNESS_DIR,
        timeoutMs: 120_000,
        env: { ...process.env, HARNESS_CHANGE: "__superseded_probe__" },
      },
    );
    discovered = parseMessages(fs.readFileSync(messagesPath, "utf8"));

    // The composition report names each superseded rule and every left-out
    // scenario with its spec.md file:line.
    leftOut = [];
    for (const line of `${dryRun.stderr}\n${dryRun.stdout}`.split(/\r?\n/)) {
      const entry =
        /\[effective-spec\]\s+left out:\s+(.*?)\s+\((.*?spec\.md):(\d+)\)/.exec(
          line,
        );
      if (entry)
        leftOut.push({
          name: entry[1],
          specMd: entry[2],
          line: Number(entry[3]),
        });
    }

    // Captured while the probe is still in the tree, in the same
    // change-scoped mode the child discovered: the delta version is part of
    // the effective set and the main version is not. The Thens compare the
    // dry run against this snapshot after cleanup.
    expected = scenarioSummaries(
      effectivePaths({ changeId: "__superseded_probe__" }),
    );
  } finally {
    // The throwaway probe never survives the scenario — not even when an
    // assertion below fails. Re-extracting restores .extracted to the
    // committed tree's composition.
    fs.rmSync(probe.changeDir, { recursive: true, force: true });
    extractAll();
  }
  this.supersededCheck = { dryRun, discovered, leftOut, expected };
});

// The composition report prints the left-out scenarios relative to
// acceptance-tests (../openspec/...); the runner's feature uris are the
// extracted counterparts (.extracted/...).
function featureUriOfSpecMd(specMd) {
  return specMd
    .replace(/^(\.\.\/)?openspec\//, ".extracted/")
    .replace(/spec\.md$/, "spec.feature");
}

Then(
  "the replaced version of that requirement is not executed",
  async function () {
    const { discovered, leftOut } = this.supersededCheck;
    const probe = this.supersededProbe;
    assert.ok(
      leftOut.length > 0,
      "the composition report must name the superseded scenarios it left out",
    );

    // Every main scenario of the superseded rule is named as left out...
    for (const name of probe.mainScenarioNames) {
      assert.ok(
        leftOut.some(
          (entry) =>
            entry.name === name &&
            entry.specMd.endsWith("specs/web-app/spec.md"),
        ),
        `the composition report must name the superseded main scenario "${name}" ` +
          `(left out: ${leftOut.map((entry) => entry.name).join(", ") || "none"})`,
      );
    }

    // ...and none of them reaches the runner, under any status.
    for (const name of probe.mainScenarioNames) {
      assert.deepStrictEqual(
        discovered.filter(
          (testCase) =>
            testCase.uri === probe.mainUri && testCase.name === name,
        ),
        [],
        `the superseded scenario "${name}" (${probe.mainUri}) must not be executed by the suite`,
      );
    }

    // The delta version is what runs instead.
    assert.ok(
      discovered.some(
        (testCase) =>
          testCase.uri === probe.deltaUri &&
          testCase.name === probe.deltaScenario,
      ),
      `the replacement scenario "${probe.deltaScenario}" must run from the active change's delta`,
    );

    // And the generic left-out set is absent too.
    for (const { name, specMd } of leftOut) {
      const uri = featureUriOfSpecMd(specMd);
      assert.deepStrictEqual(
        discovered.filter(
          (testCase) => testCase.uri === uri && testCase.name === name,
        ),
        [],
        `the superseded scenario "${name}" (${uri}) must not be executed by the suite`,
      );
    }
    console.log(
      `[self] ${leftOut.length} superseded scenario(s) stayed out of the runner`,
    );
  },
);

Then("it is not reported as skipped", async function () {
  const { discovered, leftOut, dryRun, expected } = this.supersededCheck;
  // Absent, not skipped: no test case exists for any left-out scenario —
  // under any status.
  for (const { name, specMd } of leftOut) {
    const uri = featureUriOfSpecMd(specMd);
    const present = discovered.filter(
      (testCase) => testCase.uri === uri && testCase.name === name,
    );
    assert.deepStrictEqual(
      present,
      [],
      `"${name}" must not appear as a skipped (or any-status) scenario — supersession excludes it entirely`,
    );
  }
  // The runner's discovered set is exactly the effective scenario set
  // captured while the probe was in the tree: nothing superseded, nothing
  // lost.
  const discoveredSummaries = discovered
    .map((testCase) => `${testCase.uri}::${testCase.name}`)
    .sort();
  assert.deepStrictEqual(
    discoveredSummaries,
    expected,
    "the dry run must discover exactly the effective scenario set",
  );
  // The stderr composition report states the exclusions itself.
  assert.ok(
    /\d+ source-of-truth scenario\(s\) excluded/.test(dryRun.stderr),
    "the composition report must state how many source-of-truth scenarios were excluded",
  );
});

// ---------------------------------------------------------------------------
// The app is alive for the scenarios and gone after
// ---------------------------------------------------------------------------

Given("the web application is not running", async function () {
  // Before this suite booted anything, its BeforeAll recorded that the harness
  // port was free: the app was not running, and what runs now is this suite's
  // own, booted from scratch.
  assert.strictEqual(
    state.portsFreeBeforeBoot,
    true,
    "the harness must have found its port free before boot — something was already " +
      "listening on the harness port when the suite started",
  );
  assert.ok(
    state.webProcess && state.webProcess.exitCode === null,
    "the app running now must be this suite’s own process",
  );
  this.suiteStartMode = "current-run";
});

// Shared between the lifecycle scenario (this very run is the started
// suite) and the missing-configuration scenarios (a child suite with an
// incomplete server environment). Each Given records which start this is.
When("the landlord starts the acceptance suite", async function () {
  if (this.suiteStartMode === "preflight-child") {
    // The suite's pre-boot gate as a child process: the same preflight the
    // suite's own BeforeAll runs, with the chosen configuration removed from
    // the child's environment and its .env fallback aimed at a file that does
    // not exist. It must fail before any scenario and before any boot.
    this.preflightProbe = await runCommand(
      process.execPath,
      ["support/preflight.js", this.preflightEnvFile],
      { cwd: HARNESS_DIR, timeoutMs: 30_000, env: this.preflightChildEnv },
    );
    return;
  }
  assert.strictEqual(
    this.suiteStartMode,
    "current-run",
    "this When needs a recorded suite start (one of the Given steps must set the mode)",
  );
  // This run is the started suite: the BeforeAll booted the app, and the Then
  // below asserts it answers right now.
});

Then("the app is running while the scenarios execute", async function () {
  // Right now, mid-suite: one process serves /api/health (which tells the
  // truth about the database) and the document root.
  const health = await fetch(`${state.webBaseUrl}/api/health`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.strictEqual(
    health.status,
    200,
    `expected /api/health to answer 200 mid-suite, got ${health.status}`,
  );
  const healthBody = await health.json();
  assert.strictEqual(
    healthBody.success,
    true,
    "the app must be healthy while the scenarios execute",
  );

  const web = await fetch(state.webBaseUrl, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.strictEqual(
    web.status,
    200,
    `the app at ${state.webBaseUrl} must answer 200 mid-suite, got ${web.status}`,
  );
  const webBody = await web.text();
  assert.ok(
    /^<!DOCTYPE html>/i.test(webBody.trim()),
    "the app must serve its document root while the scenarios execute",
  );
});

Then("it is shut down when the run finishes", async function () {
  // The proof lands after the last scenario: this step registers a
  // post-teardown check the harness runs once AfterAll has stopped the app. It
  // PASSes only when the port is closed after the teardown; a FAIL prints and
  // marks the run's exit code non-zero (see support/harness.js and the
  // README's post-run verification note).
  registerPostTeardownCheck({
    label: `after teardown the harness port is closed (${state.webPort} web)`,
    check: async () => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (!(await probeTcpPort(state.webPort))) return true;
        await delay(250);
      }
      return false;
    },
  });
  console.log(
    "[self] registered the post-teardown port check — the harness prints PASS after the run",
  );
});

Then("no separate API process is started or stopped", async function () {
  // One process serves the pages and /api. The harness booted exactly one
  // child, labelled "web"; no process exists for a second service.
  // Probe instances (built app, sabotaged config, JWKS outage) are spawned by
  // their own scenarios and stopped there; only the boot process is the subject.
  const labels = state.spawned
    .filter((entry) => !entry.probe)
    .map((entry) => entry.label);
  assert.deepStrictEqual(
    labels,
    ["web"],
    `the harness must boot exactly one app process, saw: ${labels.join(", ") || "(none)"}`,
  );
  assert.strictEqual(
    Object.prototype.hasOwnProperty.call(state, "apiProcess"),
    false,
    "the harness state must carry no separate API process handle",
  );
  console.log(
    "[self] one process under test; no separate API process was started or stopped",
  );
});

// ---------------------------------------------------------------------------
// The ledger's browser scenarios run for real
// ---------------------------------------------------------------------------

Given(
  "scenarios that record and reload transactions in the browser",
  async function () {
    // The suite-minus-self child run executed the web-app feature's current
    // scenarios — the ones that drive the live application through a real
    // browser, recording and reloading transactions along the way.
    const stash = state.suiteMinusSelf;
    assert.ok(
      stash,
      "the suite-minus-self child run must have executed earlier in this feature " +
        '(scenario "One command runs every committed behavior" runs first)',
    );
    // One of these is added by an active change, so match by name across the
    // effective spec rather than by the main spec's file. The main spec's
    // "Transactions survive reload" is superseded by server-transactions
    // (the ledger moved to the server), so its replacement — the ledger
    // listing the owner's entries after a reload — is the browser scenario
    // the child run must have executed.
    this.browserScenarioNames = [
      "View properties from API",
      "Create property from UI",
      "Delete property from UI",
      "The ledger lists the owner's entries after a reload",
      "Same-origin calls need no configured host",
    ];
    for (const name of this.browserScenarioNames) {
      assert.ok(
        stash.cases.some((testCase) => testCase.name === name),
        `the child run must have executed "${name}"`,
      );
    }
  },
);

When("the suite runs them", async function () {
  // The child run already executed them — every step defined, none left
  // undefined or pending.
  const stash = state.suiteMinusSelf;
  assert.ok(
    stash.cases.every(
      (testCase) =>
        testCase.status !== "UNDEFINED" && testCase.status !== "PENDING",
    ),
    "no scenario in the child run may end undefined or pending — every step must be defined",
  );
});

Then(
  "each executes against the real web application in a real browser",
  async function () {
    // The child run booted its own copies of the real applications on its own
    // ports (the same hooks that booted this run) and drove them with a real
    // headless chromium; a passing result proves the execution was real.
    const stash = state.suiteMinusSelf;
    for (const name of this.browserScenarioNames) {
      const found = stash.cases.find((testCase) => testCase.name === name);
      assert.ok(found, `"${name}" must be in the child run's results`);
      assert.strictEqual(
        found.status,
        "PASSED",
        `"${name}" must pass against the real web application in a real browser (status ${found.status})`,
      );
    }
  },
);

Then("no browser session remains open after the run", async function () {
  // The child run closed its browser and stopped its applications in its
  // own AfterAll before it exited; its ports must be closed right now. A
  // listening port would mean a browser session or a dev server survived.
  const { childPorts } = state.suiteMinusSelf;
  const deadline = Date.now() + 5000;
  let closed = false;
  while (Date.now() < deadline) {
    closed = !(await probeTcpPort(childPorts.web));
    if (closed) break;
    await delay(250);
  }
  assert.ok(
    closed,
    `the child run must leave no listener behind (port ${childPorts.web}) — ` +
      "a browser session or dev server survived the child run",
  );
});

// ---------------------------------------------------------------------------
// Smoke rows and stored state are gone after the run
// ---------------------------------------------------------------------------

Given(
  "the suite has recorded its own smoke property and seeded browser storage during the run",
  async function () {
    // Record a smoke property through the API exactly like the suite's other
    // scenarios do — the After-hook cleanup is registered for it.
    const created = await this.postProbeProperty();
    assert.ok(
      created.status === 201 &&
        created.body &&
        created.body.data &&
        created.body.data.id,
      `the smoke property must be recorded through the API (got ${created.status})`,
    );
    this.smokeProperty = {
      id: created.body.data.id,
      name: created.body.data.name,
    };

    // Seed the app's browser storage from the page, like the browser
    // scenarios do.
    const page = requirePage(this);
    await shell.open(page);
    this.seededStorage = [
      {
        id: `probe-storage-${Date.now()}`,
        date: "2026-11-05",
        description: "Probe storage sweep transaction",
        category: "Rent",
        amount: 1000,
        type: "income",
        property: this.smokeProperty.id,
      },
    ];
    await ledgerView.seedTransactions(page, this.seededStorage);
    assert.deepStrictEqual(
      await ledgerView.storedTransactions(page),
      this.seededStorage,
      "the browser must hold the seeded storage before the cleanup runs",
    );
  },
);

When("the run finishes", async function () {
  // The same cleanup helpers the After hooks run when the run finishes —
  // invoked here so the assertions below prove the real mechanism, not a
  // copy of it.
  await clearScenarioBrowserState(this);
  await removeScenarioSmokeRows(this);
});

Then("the smoke property no longer exists in the ledger", async function () {
  const list = await this.fetchPropertiesListQuiet();
  const rows = list.body && Array.isArray(list.body.data) ? list.body.data : [];
  assert.ok(
    !rows.some((row) => row.id === this.smokeProperty.id),
    `the smoke property "${this.smokeProperty.name}" must be gone from the ledger`,
  );
});

Then("the browser's stored state is empty", async function () {
  const page = requirePage(this);
  const stored = await ledgerView.storedTransactions(page);
  assert.strictEqual(
    stored,
    null,
    "the app’s transaction storage key must be cleared after the run — the browser’s stored state is empty",
  );
  const surviving = await ledgerView.storedLedgerKeys(page);
  assert.deepStrictEqual(
    surviving,
    [],
    `no landlord-transactions* key may survive the run, but storage still holds: ${surviving.join(", ")}`,
  );
});

// ---------------------------------------------------------------------------
// Missing configuration fails before any scenario
// ---------------------------------------------------------------------------
//
// Both scenarios run the suite's own pre-boot gate as a child process. The
// child inherits the complete environment except the one variable the scenario
// removes, and its env-file fallback points at a path that does not exist, so
// the removed value cannot be supplied silently.

function preflightChildEnvironmentWithout(variables) {
  const env = { ...process.env };
  for (const name of variables) delete env[name];
  return env;
}

Given(
  "the web application has no database connection configured",
  async function () {
    // The contrast: this suite itself resolved a connection at boot. The child
    // below gets none — DATABASE_URL absent, and its .env fallback aimed at a
    // file that does not exist.
    assert.ok(
      state.databaseUrl,
      "this suite resolved a database connection at boot — the contrast that makes the child failure meaningful",
    );
    this.preflightEnvFile = path.join(
      HARNESS_DIR,
      ".extracted",
      "no-such-app.env",
    );
    assert.ok(
      !fs.existsSync(this.preflightEnvFile),
      "the probe env-file path must not exist",
    );
    this.preflightChildEnv = preflightChildEnvironmentWithout(["DATABASE_URL"]);
    assert.ok(
      !this.preflightChildEnv.DATABASE_URL,
      "the child environment must carry no DATABASE_URL",
    );
    this.suiteStartMode = "preflight-child";
  },
);

Given(
  "the app has a database connection but no JWKS location configured",
  async function () {
    // The same pre-boot gate, with the connection intact and the JWKS location
    // removed. The failure must name the variable, not the unrelated database.
    const env = acceptanceEnv();
    assert.ok(
      env.DATABASE_URL,
      "the contrast needs a database connection to be configured",
    );
    this.preflightEnvFile = path.join(
      HARNESS_DIR,
      ".extracted",
      "no-such-app-jwks.env",
    );
    assert.ok(
      !fs.existsSync(this.preflightEnvFile),
      "the probe env-file path must not exist",
    );
    this.preflightChildEnv = preflightChildEnvironmentWithout([
      "SUPABASE_JWKS_URL",
    ]);
    assert.ok(
      !this.preflightChildEnv.SUPABASE_JWKS_URL,
      "the child environment must carry no SUPABASE_JWKS_URL",
    );
    this.suiteStartMode = "preflight-child";
  },
);

Then("the run fails before any scenario executes", async function () {
  const { code, stderr } = this.preflightProbe;
  assert.notStrictEqual(
    code,
    0,
    "the preflight must fail the run when configuration is missing",
  );
  assert.ok(
    /refuses to run any scenario/i.test(stderr),
    "the failure must state that the suite refuses to run any scenario",
  );
  // Before booting anything: the preflight is the pre-boot gate, and its
  // output must show no harness boot happened at all.
  assert.ok(
    !stderr.includes("[harness]"),
    "the preflight must fail before the harness boots anything — its output shows a boot line",
  );
});

Then("the failure names the missing configuration", async function () {
  const { stderr } = this.preflightProbe;
  assert.ok(
    /database connection/i.test(stderr),
    "the failure must name the missing database connection",
  );
  assert.ok(
    /DATABASE_URL/.test(stderr),
    "the failure must name the missing configuration variable",
  );
  console.log(
    "[self] the missing-configuration failure names what is absent and nothing runs",
  );
});

// ---------------------------------------------------------------------------
// Archive waits for green
// ---------------------------------------------------------------------------

Given("a change whose effective suite runs green", async function () {
  // The precondition the archive gate waits for, proven by the
  // suite-minus-self child run earlier in this feature: every scenario of
  // the effective spec passes, nothing pending or undefined. (The run that
  // once failed on the redesign-ledger-passbook pair went green when that
  // change landed and its delta was absorbed into the main spec.)
  const stash = state.suiteMinusSelf;
  assert.ok(
    stash,
    "the suite-minus-self child run must have executed earlier in this feature",
  );
  const failing = stash.cases.filter(
    (testCase) => testCase.status !== "PASSED",
  );
  assert.deepStrictEqual(
    failing.map((testCase) => testCase.name),
    [],
    "the effective suite must run green — every scenario passes, nothing pending or undefined",
  );
});

When("the landlord considers a change ready to archive", async function () {
  // Considering an archive consults the standing gate: the accepted ADR
  // that states it, and the archive guidance the OpenSpec config carries.
  const adrPath = path.join(
    REPO_ROOT,
    "adr",
    "0002-specs-are-executable-source-of-truth.md",
  );
  const configPath = path.join(REPO_ROOT, "openspec", "config.yaml");
  this.archiveGate = {
    adrPath,
    adr: fs.readFileSync(adrPath, "utf8"),
    configPath,
    config: fs.readFileSync(configPath, "utf8"),
  };
});

Then(
  "archiving waits until the suite runs green with zero pending steps",
  async function () {
    const { adr, adrPath, config, configPath } = this.archiveGate;
    assert.match(
      adr,
      /^- Status: accepted$/m,
      `${path.relative(REPO_ROOT, adrPath)} must be accepted`,
    );
    assert.ok(
      /green run with zero pending or undefined steps gates sync and archive/.test(
        adr,
      ),
      `${path.relative(REPO_ROOT, adrPath)} must state the green-run gate`,
    );
    assert.ok(
      config.includes("Must run OpenSpec Sync before archiving"),
      `${path.relative(REPO_ROOT, configPath)} archive guidance must carry the sync-before-archive step`,
    );
    console.log(
      "[self] the archive gate is recorded and loadable: ADR-0002 accepted, config guidance present",
    );
  },
);

// ---------------------------------------------------------------------------
// The suite runs signed in
// ---------------------------------------------------------------------------
//
// The harness signs the primary owner (test owner A) in once through the
// real sign-in page at boot, caches the Playwright storage state per origin,
// and gives every scenario context that state. These three scenarios are the
// harness's own proof of the contract in
// openspec/changes/landlord-accounts/specs/acceptance-suite/spec.md.

Given("the suite starts", async function () {
  assert.ok(
    state.auth,
    "the suite must have signed its primary owner in during BeforeAll — no scenario runs unsigned",
  );
  assert.ok(
    state.webProcess && state.webProcess.exitCode === null,
    "the app must be the one this run booted",
  );
  this.primaryOwner = identities.identityFor("primary");
});

Then("it signs in the seeded test identity once", async function () {
  const primary = this.primaryOwner;
  const origin = authState.originOf(state.webBaseUrl);

  assert.strictEqual(
    authState.signInCount({ origin, identity: "primary" }),
    1,
    "the primary owner must sign in exactly once per origin for the run — every scenario reuses the cache",
  );

  const sessionsAtThisOrigin = authState
    .sessionSummaries()
    .filter(
      (session) => session.origin === origin && session.identity === "primary",
    );
  assert.strictEqual(
    sessionsAtThisOrigin.length,
    1,
    "the parent origin must hold exactly one primary owner session — every scenario reuses it",
  );
  assert.strictEqual(
    sessionsAtThisOrigin[0].email,
    primary.email,
    `the cached session must belong to the seeded primary owner ${primary.email}`,
  );
  assert.strictEqual(
    sessionsAtThisOrigin[0].userId,
    primary.userId,
    "the cached session must carry the seeded primary owner id (the API scopes data by its subject)",
  );
  console.log(`[self] one sign-in at ${origin}, reused for the whole run`);
});

Then("every browser scenario runs as that landlord", async function () {
  const page = requirePage(this);
  const primary = this.primaryOwner;
  await shell.open(page);

  // The guard let the page through and the header names the landlord —
  // the same shell every browser scenario drives.
  await page
    .getByText(primary.email, { exact: true })
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });

  // The scenario's context carries the cached cookie session, not a fresh
  // signed-out one.
  const cookies = await page.context().cookies();
  const sessionCookie = cookies.find((cookie) =>
    /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name),
  );
  assert.ok(
    sessionCookie,
    "the scenario context must hold the Supabase session cookie written by the one sign-in",
  );
  console.log(
    `[self] the scenario page is signed in as ${primary.email} from the cached storage state`,
  );
});

// ---------------------------------------------------------------------------
// The child run signs in on its own ports
// ---------------------------------------------------------------------------

Given("the suite-minus-self child run starts", async function () {
  this.suiteMinusSelf = state.suiteMinusSelf;
  assert.ok(
    this.suiteMinusSelf,
    "the suite-minus-self child run must have executed earlier in this feature " +
      '(scenario "One command runs every committed behavior" runs first)',
  );
});

Then(
  "it signs in its own test session against its own ports",
  async function () {
    const run = this.suiteMinusSelf;
    const primary = identities.identityFor("primary");
    const parentOrigin = authState.originOf(state.webBaseUrl);
    const childOrigin = `http://localhost:${run.childPorts.web}`;

    assert.notStrictEqual(
      childOrigin,
      parentOrigin,
      "the child run must use its own web port — a shared origin would hide the per-origin sign-in",
    );
    const childStderr = run.child.stderr || "";
    assert.ok(
      childStderr.includes(
        `[harness] signed in ${primary.email} on ${childOrigin}`,
      ),
      "the child run must sign the primary owner in against its own web origin " +
        `(expected a harness log line naming ${primary.email} at ${childOrigin})`,
    );
    console.log(`[self] the child signed in on its own origin ${childOrigin}`);
  },
);

Then("it executes the same authenticated scenarios", async function () {
  const run = this.suiteMinusSelf;
  // The existing shell/browser scenarios the child re-ran. They only pass if
  // its browser contexts carried a signed-in session; the guard sends an
  // unsigned page to /sign-in. One of them is added by an active change, so
  // the lookup is by name across the effective spec rather than by file.
  const authenticatedScenarios = [
    "View properties from API",
    "Create property from UI",
    "Delete property from UI",
    "Same-origin calls need no configured host",
    "The unreachable state speaks where the silent zero used to",
  ];

  for (const name of authenticatedScenarios) {
    const found = run.cases.find((testCase) => testCase.name === name);
    assert.ok(found, `the child run must have executed "${name}"`);
    assert.strictEqual(
      found.status,
      "PASSED",
      `"${name}" must pass in the child run — it is an authenticated browser scenario`,
    );
  }
  console.log(
    `[self] the child ran ${authenticatedScenarios.length} authenticated browser scenario(s)`,
  );
});

// ---------------------------------------------------------------------------
// Disposable accounts are removed
// ---------------------------------------------------------------------------

Given(
  "a scenario signs up, signs out, or resets a password",
  async function () {
    // Both shapes a disposable identity can take: confirmed (sign-in and
    // sign-out flows) and unconfirmed (the confirmation refusal).
    this.confirmedDisposable = await this.createDisposableIdentity({
      confirmed: true,
    });
    this.unconfirmedDisposable =
      await this.createUnconfirmedDisposableIdentity();
  },
);

Then("it uses a disposable identity", async function () {
  const confirmed = this.confirmedDisposable;
  const unconfirmed = this.unconfirmedDisposable;

  for (const identity of [confirmed, unconfirmed]) {
    assert.ok(
      identities.isDisposableEmail(identity.email),
      `${identity.email} must carry the disposable prefix ${identities.DISPOSABLE_EMAIL_PREFIX}`,
    );
    assert.strictEqual(
      identities.isSeededEmail(identity.email),
      false,
      `${identity.email} must not be a seeded identity`,
    );
  }

  // The confirmed account signs in through the real page, in a context of its
  // own (never the shared owner's).
  const signedIn = await authState.signInWithCredentials({
    browser: state.browser,
    origin: state.webBaseUrl,
    email: confirmed.email,
    password: confirmed.password,
  });
  assert.strictEqual(
    signedIn.email,
    confirmed.email,
    "the confirmed disposable must sign in",
  );

  // The unconfirmed account is refused with the confirmation message and the
  // resend control. Confirmation is enabled in the project.
  const context = await state.browser.newContext();
  const page = await context.newPage();
  try {
    await signInPage.open(page, state.webBaseUrl);
    await signInPage.submit(page, {
      email: unconfirmed.email,
      password: unconfirmed.password,
    });
    const message = await signInPage.expectConfirmationRequired(
      page,
      unconfirmed.email,
    );
    assert.match(
      message,
      /not been confirmed/i,
      "the unconfirmed sign-in must name the confirmation step",
    );
  } finally {
    await context.close().catch(() => {});
  }
  console.log(
    "[self] a confirmed disposable signs in; an unconfirmed one is refused by the confirmation rule",
  );
});

Then("the suite removes every account it created", async function () {
  const created = [this.confirmedDisposable, this.unconfirmedDisposable];

  // Keep the guard exercised for every seeded address: a wrong argument can
  // never remove one of the operator's accounts.
  for (const seeded of Object.values(identities.seededIdentities())) {
    assert.throws(
      () => identities.assertDisposableEmail(seeded.email),
      /seeded identity|Refusing to delete/i,
      `the delete guard must refuse the seeded address ${seeded.email}`,
    );
  }

  // The same helper the After hook runs; it deletes each account and removes
  // it from the run-wide registry.
  const summary = await this.removeDisposableIdentities();
  assert.deepStrictEqual(
    summary.failed,
    [],
    "every disposable account must be removed without failure",
  );
  assert.strictEqual(
    summary.deleted.length,
    created.length,
    "both disposable accounts must be deleted",
  );

  for (const identity of created) {
    assert.strictEqual(
      await identities.getAdminUser(identity.id),
      null,
      `the disposable account ${identity.email} must no longer exist in Auth`,
    );
  }

  // The seeded owners survived: never delete the three identities the
  // operator provisioned.
  for (const seeded of [
    identities.identityFor("primary"),
    identities.identityFor("second"),
  ]) {
    const user = await identities.getAdminUser(seeded.userId);
    assert.ok(
      user,
      `the seeded identity ${seeded.email} must still exist after cleanup`,
    );
    assert.strictEqual(
      user.email,
      seeded.email,
      "the seeded identity must be unchanged",
    );
  }

  assert.deepStrictEqual(
    identities.registeredDisposableUsers(),
    [],
    "the run-wide registry must hold no disposable account after cleanup",
  );
  console.log("[self] every created account is gone; the seeded owners remain");
});

// ---------------------------------------------------------------------------
// Every account ledger is cleared
// ---------------------------------------------------------------------------
//
// The harness's per-scenario Before and After sweep every
// `landlord-transactions*` key (the legacy key and the retired per-account
// keys) plus the persisted property selection. This scenario writes all three
// shapes, invokes the same cleanup helper the After hook runs, and asserts
// nothing survives — the acceptance-suite requirement "Every account ledger is
// cleared" proven against the real mechanism.

Given("a scenario recorded browser transactions", async function () {
  const page = requirePage(this);
  await shell.open(page);

  const primary = identities.identityFor("primary");
  const stamp = Date.now();
  this.ledgerKeyProbes = {
    legacy: ledgerView.STORAGE_KEY,
    perAccount: `${ledgerView.LEDGER_KEY_PREFIX}:${primary.userId}`,
    selection: ledgerView.SELECTED_PROPERTY_KEY,
  };
  this.ledgerProbeEntries = [
    {
      id: `probe-ledger-sweep-${stamp}`,
      date: "2026-11-05",
      description: "Probe ledger sweep transaction",
      category: "Rent",
      amount: 1000,
      type: "income",
      property: "all",
    },
  ];

  // The legacy store's shape, the retired per-account shape, and the
  // persisted property selection — all written from the page, like the
  // browser scenarios do.
  await ledgerView.seedTransactions(page, this.ledgerProbeEntries);
  await page.evaluate(
    ({ perAccount, selection, entries }) => {
      window.localStorage.setItem(perAccount, JSON.stringify(entries));
      window.localStorage.setItem(
        selection,
        JSON.stringify({ state: { selectedId: "all" }, version: 0 }),
      );
    },
    {
      perAccount: this.ledgerKeyProbes.perAccount,
      selection: this.ledgerKeyProbes.selection,
      entries: this.ledgerProbeEntries,
    },
  );

  const present = await ledgerView.storedLedgerKeys(page);
  for (const key of Object.values(this.ledgerKeyProbes)) {
    assert.ok(
      present.includes(key),
      `the arrangement must write "${key}" before the cleanup runs`,
    );
  }
});

When("the scenario finishes", async function () {
  // The very helper the After hook runs — invoked here so the assertions
  // below prove the mechanism the suite actually uses, not a copy of it.
  this.ledgerSweep = await clearScenarioBrowserState(this);
});

Then("every account-scoped ledger key is cleared", async function () {
  const page = requirePage(this);
  const surviving = await ledgerView.storedLedgerKeys(page);
  assert.deepStrictEqual(
    surviving,
    [],
    `every account-scoped ledger key must be cleared, but storage still holds: ${surviving.join(", ")}`,
  );
  console.log(
    `[self] cleaned ${this.ledgerSweep.removed.length} ledger key(s): ${this.ledgerSweep.removed.join(", ")}`,
  );
});

Then("no landlord's entries survive the run", async function () {
  const page = requirePage(this);
  const descriptions = this.ledgerProbeEntries.map(
    (entry) => entry.description,
  );
  const carrying = await page.evaluate((needles) => {
    const survivors = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      const value = window.localStorage.getItem(key) || "";
      if (needles.some((needle) => value.includes(needle))) survivors.push(key);
    }
    return survivors;
  }, descriptions);
  assert.deepStrictEqual(
    carrying,
    [],
    `no landlord's ledger entries may survive, but these storage keys still carry them: ${carrying.join(", ")}`,
  );
  // The persisted property selection is part of the account's browser state
  // and is gone with the ledger keys.
  const selection = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    this.ledgerKeyProbes.selection,
  );
  assert.strictEqual(
    selection,
    null,
    `the persisted property selection "${this.ledgerKeyProbes.selection}" must be cleared with the ledger`,
  );
});

// ---------------------------------------------------------------------------
// The ledger scenarios use the server (server-transactions)
// ---------------------------------------------------------------------------
//
// The acceptance-suite delta states the policy this harness follows:
//   - ledger entries are created and read through the API as the seeded
//     test identity, never through browser storage;
//   - cleanup lists and deletes the probe rows, and the second owner's
//     entries are untouched;
//   - the legacy-notice scenarios are the only ones that seed the retired
//     browser key, and they clear it themselves — the After sweep still
//     runs for them and names any survivor.
//
// Each scenario below proves one clause with the same helpers the suite
// actually uses (the World's API seeding, `removeScenarioTransactions`,
// the exempt legacy writer, and `clearScenarioBrowserState`).

Given("the acceptance suite starts with its seeded test identity", async function () {
  const primary = identities.identityFor("primary");
  assert.ok(state.auth, "the suite must have signed its primary owner in during BeforeAll");
  assert.strictEqual(
    state.auth.primaryUserId,
    primary.userId,
    "the signed-in session must be the seeded primary owner",
  );
  assert.strictEqual(
    authState.signInCount({ origin: authState.originOf(state.webBaseUrl), identity: "primary" }),
    1,
    "the seeded identity signs in once per origin; every scenario reuses that session",
  );
  this.seededIdentity = primary;

  // A property the identity owns, so the entries have a real owner-visible
  // home. The After hook deletes it.
  const property = await this.postProbeProperty({
    address: "Acceptance Probe Way Ledger API Seed",
  });
  assert.ok(
    property.status === 201 && property.body && property.body.data && property.body.data.id,
    `arrangement failed: the seeded owner's property was not created (${property.status})`,
  );
  this.apiSeedProperty = property.body.data;
});

When("a ledger scenario needs entries", async function () {
  // The World's API seeding path: a cookie session, a POST per entry, and
  // the rows registered for the After hook's list-and-delete cleanup.
  this.apiSeedEntries = [];
  for (const overrides of [
    { date: "2026-06-01", amount: 780.5, type: "income", category: "Rental Income" },
    { date: "2026-06-04", amount: 45.75, type: "expense", category: "Utilities" },
  ]) {
    const created = await this.postProbeTransaction({
      propertyId: this.apiSeedProperty.id,
      ...overrides,
    });
    assert.ok(
      created.status === 201 && created.body && created.body.data && created.body.data.id,
      `the ledger scenario's entry was not created through the API (${created.status})`,
    );
    this.apiSeedEntries.push(assertTransactionRow(created.body.data, { label: "API-seeded entry" }));
  }
});

Then("it creates them through the API as that owner", async function () {
  // The rows are read back through the seeded owner's own session...
  const own = await this.fetchTransactionsListQuiet();
  const ownRows = own.body && Array.isArray(own.body.data) ? own.body.data : [];
  for (const entry of this.apiSeedEntries) {
    assert.ok(
      ownRows.some((row) => row.id === entry.id),
      `the entry ${entry.id} must be listed for the seeded owner who created it`,
    );
  }

  // ...and not for the second owner: the create ran as the seeded identity,
  // not as a suite-wide back door.
  const secondSubject = await this.seededSubject("second");
  const second = await this.fetchTransactionsListQuiet(secondSubject);
  const secondRows = second.body && Array.isArray(second.body.data) ? second.body.data : [];
  for (const entry of this.apiSeedEntries) {
    assert.ok(
      !secondRows.some((row) => row.id === entry.id),
      `the second owner must not see the primary owner's seeded entry ${entry.id}`,
    );
  }

  // The ledger step definitions never write the retired browser key: the
  // local-ledger seeding (and its cleanup) is retired for these scenarios.
  const ledgerSteps = fs.readFileSync(
    path.join(HARNESS_DIR, "step-definitions", "transactions.js"),
    "utf8",
  );
  for (const writer of ["seedTransactions(", "seedLegacyLedger(", "ledger-transactions"]) {
    assert.ok(
      !ledgerSteps.includes(writer),
      `the ledger scenarios must seed through the API, but transactions.js still names "${writer}"`,
    );
  }
  console.log(
    `[self] ${this.apiSeedEntries.length} ledger entries were seeded and read through the API as ${this.seededIdentity.email}`,
  );
});

Then("the ledger reads them from the server", async function () {
  const page = requirePage(this);
  await shell.open(page);
  await ledgerView.open(page);
  for (const entry of this.apiSeedEntries) {
    await ledgerView.expectTransactionVisible(page, entry);
  }
  assert.strictEqual(
    await ledgerView.storedTransactions(page),
    null,
    "the ledger must read the entries from the server, never from browser storage",
  );
  assert.deepStrictEqual(
    await ledgerView.storedTransactionKeys(page),
    [],
    "no ledger key may exist for an API-seeded scenario",
  );
  console.log("[self] the ledger displayed the API-seeded rows with no browser ledger key present");
});

Given("a ledger scenario created probe entries", async function () {
  const property = await this.postProbeProperty({
    address: "Acceptance Probe Way Ledger Cleanup",
  });
  assert.ok(
    property.status === 201 && property.body && property.body.data && property.body.data.id,
    `arrangement failed: the probe property was not created (${property.status})`,
  );
  this.cleanupProperty = property.body.data;
  this.cleanupProbeEntries = [];
  for (const overrides of [
    { date: "2026-06-10", amount: 500, type: "income", category: "Rental Income" },
    { date: "2026-06-11", amount: 25.25, type: "expense", category: "Utilities" },
  ]) {
    const created = await this.postProbeTransaction({
      propertyId: this.cleanupProperty.id,
      ...overrides,
    });
    assert.ok(
      created.status === 201 && created.body && created.body.data && created.body.data.id,
      `arrangement failed: a probe entry was not created (${created.status})`,
    );
    this.cleanupProbeEntries.push(created.body.data);
  }

  // The second owner's own row, created outside the World so the scenario's
  // cleanup has no record of it: the sweep only ever removes probe-stamped
  // rows in the ledgers it visits, so this row is the contrast.
  const secondProperty = await this.postProbePropertyAs("second", {
    address: "Acceptance Probe Way Ledger Cleanup Other",
  });
  assert.ok(
    secondProperty.status === 201 &&
      secondProperty.body &&
      secondProperty.body.data &&
      secondProperty.body.data.id,
    `arrangement failed: the second owner's property was not created (${secondProperty.status})`,
  );
  this.secondOwnerSubject = await this.seededSubject("second");
  const secondRow = await api.postTransaction(
    {
      propertyId: secondProperty.body.data.id,
      date: "2026-06-12",
      description: `Second owner ledger line ${Date.now()}`,
      category: "Rental Income",
      type: "income",
      amount: 640.25,
    },
    this.secondOwnerSubject,
  );
  assert.ok(
    secondRow.status === 201 && secondRow.body && secondRow.body.data && secondRow.body.data.id,
    `arrangement failed: the second owner's row was not created (${secondRow.status})`,
  );
  this.secondOwnerFixture = assertTransactionRow(secondRow.body.data, {
    label: "the second owner's row",
  });

  // This scenario read the second owner's ledger, so the cleanup will visit
  // it — and must still leave the non-probe row alone.
  this.noteLedgerSubject(this.secondOwnerSubject);
  const second = await this.fetchTransactionsListQuiet(this.secondOwnerSubject);
  const secondRows = second.body && Array.isArray(second.body.data) ? second.body.data : [];
  this.secondOwnerBeforeIds = secondRows.map((row) => row.id).sort();
  assert.ok(
    this.secondOwnerBeforeIds.includes(this.secondOwnerFixture.id),
    "the second owner's row must be present before the cleanup runs",
  );
});

Then("its probe entries are deleted", async function () {
  // The helper the After hook runs when the scenario finishes.
  await removeScenarioTransactions(this);

  const list = await this.fetchTransactionsListQuiet();
  const rows = list.body && Array.isArray(list.body.data) ? list.body.data : [];
  const probeRows = rows.filter(
    (row) => typeof row.description === "string" && isProbeName(row.description),
  );
  assert.deepStrictEqual(
    probeRows,
    [],
    `the cleanup must leave no probe ledger row behind, found: ${probeRows
      .map((row) => row.description)
      .join(", ")}`,
  );
  for (const entry of this.cleanupProbeEntries) {
    assert.ok(
      !rows.some((row) => row.id === entry.id),
      `the probe entry ${entry.id} must be deleted by the cleanup`,
    );
  }
  console.log("[self] the ledger cleanup deleted every probe row by listing and deleting");
});

Then("the second owner's entries are untouched", async function () {
  try {
    const list = await this.fetchTransactionsListQuiet(this.secondOwnerSubject);
    const rows = list.body && Array.isArray(list.body.data) ? list.body.data : [];

    const surviving = rows.find((row) => row.id === this.secondOwnerFixture.id);
    assert.ok(
      surviving,
      `the second owner's row ${this.secondOwnerFixture.id} must survive the primary owner's cleanup`,
    );
    assert.strictEqual(surviving.description, this.secondOwnerFixture.description);
    assert.strictEqual(surviving.amount, this.secondOwnerFixture.amount);
    assert.deepStrictEqual(
      rows.map((row) => row.id).sort(),
      this.secondOwnerBeforeIds,
      "the second owner's ledger must be exactly as it was",
    );
  } finally {
    // The fixture was never the suite's to keep: register it for the After
    // hook so it is removed with the scenario's other rows.
    this.createdTransactions.push({
      id: this.secondOwnerFixture.id,
      subject: this.secondOwnerSubject,
    });
  }
});

Given("a legacy-ledger scenario runs", async function () {
  // The exemption the legacy-notice scenarios hold: they may seed the
  // retired key, and they clear it themselves.
  this.legacyLedgerExempt = true;
  const page = requirePage(this);
  await shell.open(page);
  const stamp = Date.now();
  this.acceptanceLegacyEntries = [
    {
      id: `probe-legacy-policy-${stamp}`,
      date: "2026-08-01",
      description: "Old ledger policy probe",
      category: "Rental Income",
      type: "income",
      amount: 300,
      property: `probe-property-${stamp}`,
    },
  ];
});

Then("it seeds the old browser key", async function () {
  const page = requirePage(this);

  // The exemption is narrow: the writer refuses a scenario that has not
  // declared itself a legacy-notice scenario.
  await assert.rejects(
    () => ledgerView.seedLegacyLedger(page, this.acceptanceLegacyEntries, { exempt: false }),
    /legacy-notice/,
    "the old key may only be seeded by an exempt legacy-notice scenario",
  );

  await ledgerView.seedLegacyLedger(page, this.acceptanceLegacyEntries, {
    exempt: this.legacyLedgerExempt,
  });
  assert.deepStrictEqual(
    await ledgerView.storedTransactions(page),
    this.acceptanceLegacyEntries,
    "the exempt scenario must be able to seed the old browser key",
  );

  // Seeding it never imports it.
  await ledgerView.open(page);
  await ledgerView.expectLegacyNotice(page, "readable");
  const rows = await this.fetchTransactionsListQuiet();
  const serverRows = rows.body && Array.isArray(rows.body.data) ? rows.body.data : [];
  for (const entry of this.acceptanceLegacyEntries) {
    assert.ok(
      !serverRows.some((row) => row.description === entry.description),
      "the old browser entry must never reach the server ledger",
    );
  }
  console.log("[self] the exempt legacy scenario seeded the retired key; nothing was imported");
});

Then("it clears the key when the scenario finishes", async function () {
  const page = requirePage(this);

  // The scenario's own clear: the explicit discard, through the notice.
  await ledgerView.discardLegacyLedger(page, { readable: true });
  assert.strictEqual(
    await ledgerView.storedTransactions(page),
    null,
    "the legacy-notice scenario must clear the old key itself",
  );

  // And the After sweep still runs: it finds nothing left to remove and
  // names no survivor. The exemption never weakens it.
  const sweep = await clearScenarioBrowserState(this);
  assert.deepStrictEqual(
    sweep.removed.filter((key) => key === ledgerView.STORAGE_KEY),
    [],
    "the sweep must find the old key already cleared by the scenario",
  );
  assert.deepStrictEqual(sweep.remaining, [], "the sweep must still leave no ledger key behind");
  console.log("[self] the legacy scenario cleared its own key; the storage sweep found nothing left");
});

// The main-spec profile the release gate runs
// ---------------------------------------------------------------------------
//
// `npm run test:specs` is the profile a release can trust while other active
// changes are still unimplemented: HARNESS_SCOPE=specs composes
// openspec/specs only, the composition report names every active change it
// left out, and the self-check child inherits the same scope. The composition
// is read from the profile's own message stream; a dry run discovers exactly
// what the run would execute without booting anything, which is how the
// supersession self-check above proves its own composition too.

const SPECS_PROFILE_MESSAGES = path.join(
  HARNESS_DIR,
  "reports",
  "test-specs-messages.ndjson",
);

const SELF_FEATURE = "specs/acceptance-suite/";

function activeChangeIds() {
  const ids = new Set();
  for (const deltaPath of globSync(
    ".extracted/changes/*/specs/**/*.feature",
    { cwd: HARNESS_DIR, posix: true },
  )) {
    if (deltaPath.includes("changes/archive/")) continue;
    // .extracted/changes/<change-id>/specs/<capability>/spec.feature
    ids.add(deltaPath.split("/")[2]);
  }
  return [...ids].sort();
}

// The env a child `npm run test:specs` must see: the parent's own scope and
// change selection are removed, so the profile's own script has to set
// HARNESS_SCOPE=specs. If it did not, the child would compose the parent's
// scope and the assertions below would catch it.
function specsProfileEnvironment(overrides = {}) {
  const env = { ...process.env };
  delete env.HARNESS_SCOPE;
  delete env.HARNESS_CHANGE;
  return { ...env, ...overrides };
}

function discoveredSummaries(cases) {
  return cases
    .map((testCase) => `${testCase.uri}::${testCase.name}`)
    .sort();
}

Given(
  String.raw`active changes have delta scenarios under openspec\/changes`,
  async function () {
    this.activeChanges = activeChangeIds();
    assert.ok(
      this.activeChanges.length > 0,
      "this scenario needs at least one active change with a delta under " +
        "openspec/changes/<change-id>/specs/ — the specs profile's exclusions " +
        "have nothing to name otherwise",
    );
    assert.ok(
      !this.activeChanges.includes("archive"),
      "archived changes must never appear in the active-change set",
    );
  },
);

When("the landlord runs the specs profile", async function () {
  if (this.profileProbe) {
    // A main spec was deliberately made to fail (see the Given below). The
    // profile really runs, filtered to the probe scenario so the failure
    // arrives without executing the whole main suite; its own hooks run
    // (preflight, migrate, boot), which is what makes this a real run. The
    // probe gets an offset port so it never collides with this run's app.
    const port = state.webPort + 20;
    let run;
    try {
      run = await runCommand(
        "npm",
        ["run", "test:specs", "--", "--name", this.profileProbe.scenarioName],
        {
          cwd: HARNESS_DIR,
          timeoutMs: 15 * 60_000,
          env: specsProfileEnvironment({ HARNESS_WEB_PORT: String(port) }),
        },
      );
    } finally {
      // The throwaway probe never survives the scenario — not even when the
      // child run throws. Re-extracting restores .extracted to the committed
      // tree.
      fs.rmSync(this.profileProbe.dir, { recursive: true, force: true });
      extractAll();
    }
    this.specsProfileRun = { run, mode: "live", port };
    return;
  }

  // Composition only: a dry run of the profile discovers exactly what the
  // run would execute (same paths, same profile, no hooks, no boot).
  const run = await runCommand(
    "npm",
    ["run", "test:specs", "--", "--dry-run"],
    {
      cwd: HARNESS_DIR,
      timeoutMs: 5 * 60_000,
      env: specsProfileEnvironment(),
    },
  );
  const cases = parseMessages(fs.readFileSync(SPECS_PROFILE_MESSAGES, "utf8"));
  this.specsProfileRun = { run, cases, mode: "dry-run" };
  // Stash for the child-scope scenario, which compares against this set.
  state.specsProfile = this.specsProfileRun;
  console.log(
    `[self] specs profile discovery: ${summarizeCases(cases)} ` +
      `(exit ${run.code})`,
  );
});

Then("only main-spec scenarios execute", async function () {
  const { run, cases, mode } = this.specsProfileRun;
  const output = `${run.stdout || ""}\n${run.stderr || ""}`;
  assert.strictEqual(
    run.code,
    0,
    `npm run test:specs must compose cleanly; it exited ${run.code}.\n` +
      `Output:\n${tailOf(output)}`,
  );
  assert.strictEqual(mode, "dry-run", "the composition check must be a dry run");
  const foreign = cases
    .map((testCase) => testCase.uri)
    .filter((uri) => !uri.startsWith(".extracted/specs/"));
  assert.deepStrictEqual(
    foreign,
    [],
    `the specs profile must execute only openspec/specs; these features are not ` +
      `main specs: ${foreign.join(", ")}`,
  );
  assert.deepStrictEqual(
    discoveredSummaries(cases),
    scenarioSummaries(effectivePaths({ scope: "specs", changeId: null })),
    "the specs profile must discover exactly the main-spec scenario set",
  );
  console.log(
    `[self] the specs profile executes ${cases.length} main-spec scenario(s) and no delta`,
  );
});

Then(
  "every excluded active change is named in the composition report",
  async function () {
    const { run } = this.specsProfileRun;
    const report = `${run.stderr || ""}\n${run.stdout || ""}`;
    for (const id of this.activeChanges) {
      assert.ok(
        report.includes(`excluded active change: ${id}`),
        `the composition report must name the excluded active change "${id}".\n` +
          `Report:\n${tailOf(report)}`,
      );
    }
    assert.match(
      report,
      new RegExp(
        `${this.activeChanges.length} active change\\(s\\) excluded from this run`,
      ),
      `the composition report must state how many active changes it excluded.\n` +
        `Report:\n${tailOf(report)}`,
    );
  },
);

Given("the specs profile starts its suite-minus-self child", async function () {
  // The child config is the parent's composition minus the acceptance-suite
  // feature itself. The parent passes its resolved scope in the child's
  // environment (acceptance-suite.js's single-command step does the same), so
  // the child cannot widen the composition.
  const parentScope = state.specsProfile ? "specs" : requestedScope();
  const run = await runCommand(
    "npx",
    ["cucumber-js", "--config", "suite-minus-self.cjs", "--dry-run"],
    {
      cwd: HARNESS_DIR,
      timeoutMs: 5 * 60_000,
      env: specsProfileEnvironment({
        HARNESS_SCOPE: parentScope,
        HARNESS_WEB_PORT: String(state.webPort + 30),
      }),
    },
  );
  const cases = parseMessages(
    fs.readFileSync(
      path.join(HARNESS_DIR, "reports", "suite-minus-self-messages.ndjson"),
      "utf8",
    ),
  );
  this.specsScopeChild = { run, cases, parentScope };
});

When("the child composes its scenario set", async function () {
  assert.ok(
    this.specsScopeChild,
    "the child composition must be read first (the Given runs it)",
  );
  const { run } = this.specsScopeChild;
  const output = `${run.stdout || ""}\n${run.stderr || ""}`;
  assert.strictEqual(
    run.code,
    0,
    `the suite-minus-self child must compose cleanly; it exited ${run.code}.\n` +
      `Output:\n${tailOf(output)}`,
  );
  assert.match(
    output,
    /scope=specs: main specs only/,
    `the child must compose the main-spec scope, but its report does not say so.\n` +
      `Output:\n${tailOf(output)}`,
  );
});

Then(
  "it uses the same main-spec scope as its parent",
  async function () {
    const child = this.specsScopeChild;
    assert.strictEqual(
      child.parentScope,
      "specs",
      "the parent run's composition scope must be the main-spec scope",
    );
    const parent = state.specsProfile;
    assert.ok(
      parent && parent.cases,
      "the specs profile must have been composed earlier in this feature " +
        '(scenario "The specs profile excludes active deltas" runs first)',
    );
    const parentWithoutSelf = parent.cases
      .map((testCase) => `${testCase.uri}::${testCase.name}`)
      .filter((summary) => !summary.includes(SELF_FEATURE))
      .sort();
    assert.deepStrictEqual(
      discoveredSummaries(child.cases),
      parentWithoutSelf,
      "the child must compose exactly the parent's main-spec scenarios minus " +
        "the acceptance-suite feature itself",
    );
  },
);

Then("no active-change delta executes in the child", async function () {
  const deltas = this.specsScopeChild.cases
    .map((testCase) => testCase.uri)
    .filter((uri) => uri.includes(".extracted/changes/"));
  assert.deepStrictEqual(
    deltas,
    [],
    `no active-change delta may execute in the child, but these did: ` +
      `${deltas.join(", ")}`,
  );
});

Given("a main spec whose scenario fails", async function () {
  // A throwaway main spec, created here and removed in the When's finally, so
  // the committed tree never carries it. Its scenario uses a step definition
  // whose only purpose is to fail (below), which makes the profile fail with a
  // named scenario rather than an undefined step.
  const dir = path.join(REPO_ROOT, "openspec", "specs", "__profile_probe__");
  const specPath = path.join(dir, "spec.md");
  const scenarioName = "A main-spec probe fails the profile";
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    specPath,
    [
      "# __profile_probe__",
      "",
      "## Purpose",
      "",
      "A throwaway main spec. It exists only while the self-check scenario runs",
      "and is removed again before the scenario ends.",
      "",
      "### Requirement: The main-spec profile fails when a main spec fails",
      "",
      "The probe requirement exists only to make the profile fail.",
      "",
      `#### Scenario: ${scenarioName}`,
      "",
      "```gherkin",
      "Given the main-spec probe scenario deliberately fails",
      "```",
      "",
    ].join("\n"),
  );
  this.profileProbe = {
    dir,
    specPath,
    scenarioName,
    relativeSpecPath: path.join(
      "openspec",
      "specs",
      "__profile_probe__",
      "spec.md",
    ),
  };
});

Given("the main-spec probe scenario deliberately fails", async function () {
  // Reached only from the throwaway probe spec above: the run must fail
  // because a main spec failed, not because a step was undefined.
  throw new Error(
    "the main-spec probe scenario deliberately fails: the specs profile must " +
      "report this scenario and fail the run",
  );
});

Then("the run fails", async function () {
  const { run, mode } = this.specsProfileRun;
  assert.strictEqual(
    mode,
    "live",
    "a failing main spec needs a real run, not a composition dry run",
  );
  assert.notStrictEqual(
    run.code,
    0,
    "the specs profile must fail when a main spec fails; it exited 0.\n" +
      `Output:\n${tailOf(`${run.stdout}\n${run.stderr}`)}`,
  );
});

Then("the failure names the failing main-spec scenario", async function () {
  const { run } = this.specsProfileRun;
  const output = `${run.stdout || ""}\n${run.stderr || ""}`;
  assert.ok(
    output.includes(this.profileProbe.scenarioName),
    `the failure must name the failing main-spec scenario ` +
      `"${this.profileProbe.scenarioName}".\nOutput:\n${tailOf(output)}`,
  );
  // And it must fail because that main spec failed, not because a step was
  // undefined or the profile could not boot.
  assert.match(
    output,
    /deliberately fails/i,
    `the failure must be the probe scenario's own failure, not an undefined ` +
      `step or a boot error.\nOutput:\n${tailOf(output)}`,
  );
  assert.doesNotMatch(
    output,
    /Undefined scenarios/,
    `no step may be undefined in the specs profile.\nOutput:\n${tailOf(output)}`,
  );
  console.log(
    `[self] the specs profile failed naming "${this.profileProbe.scenarioName}"; ` +
      "the probe main spec is removed again",
  );
});

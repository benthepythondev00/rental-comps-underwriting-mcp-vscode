"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const Module = require("module");

const rootDir = path.resolve(__dirname, "..");
const serverPath = path.join(rootDir, "server", "mcp-server.js");
const server = require(serverPath);

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test("normalize_rental_comps deduplicates addresses and computes gross yield % and rent/sqft", () => {
  const sample = JSON.parse(
    fs.readFileSync(
      path.join(rootDir, "sample-payloads", "normalize-rental-comps-sample.json"),
      "utf8"
    )
  );
  const res = server.handleNormalizeRentalComps(sample.params.arguments);
  assert.strictEqual(res.input_count, 3);
  assert.strictEqual(res.unique_count, 2);
  assert.strictEqual(res.duplicates_removed, 1);

  const austin = res.comps[0];
  assert.strictEqual(austin.address, "1420 Barton Springs Rd #204");
  assert.strictEqual(austin.district, "South Austin");
  assert.strictEqual(austin.gross_yield_pct, 9.19);
  assert.strictEqual(austin.rent_per_sqft, 2.5);

  const raleigh = res.comps[1];
  assert.strictEqual(raleigh.address, "812 Glenwood Ave #3B");
  assert.strictEqual(raleigh.district, "Downtown Raleigh");
  assert.strictEqual(raleigh.gross_yield_pct, 8.86);
  assert.strictEqual(raleigh.rent_per_sqft, 2.18);
});

test("compute_district_yield aggregates comps by district and calculates gross yield and net cap rate", () => {
  const sample = JSON.parse(
    fs.readFileSync(
      path.join(rootDir, "sample-payloads", "compute-district-yield-sample.json"),
      "utf8"
    )
  );
  const res = server.handleComputeDistrictYield(sample.params.arguments);
  assert.strictEqual(res.expense_ratio_pct, 30);
  assert.strictEqual(res.districts.length, 2);

  const raleigh = res.districts[0];
  assert.strictEqual(raleigh.district, "Downtown Raleigh");
  assert.strictEqual(raleigh.comp_count, 1);
  assert.strictEqual(raleigh.avg_price_usd, 310000);
  assert.strictEqual(raleigh.avg_monthly_rent_usd, 2290);
  assert.strictEqual(raleigh.gross_yield_pct, 8.86);
  assert.strictEqual(raleigh.net_cap_rate_pct, 6.2);

  const austin = res.districts[1];
  assert.strictEqual(austin.district, "South Austin");
  assert.strictEqual(austin.comp_count, 2);
  assert.strictEqual(austin.avg_price_usd, 340000);
  assert.strictEqual(austin.avg_monthly_rent_usd, 2550);
  assert.strictEqual(austin.gross_yield_pct, 9);
  assert.strictEqual(austin.net_cap_rate_pct, 6.3);
});

test("flag_price_drops filters by min_drop_pct and sorts by largest percentage discount", () => {
  const sample = JSON.parse(
    fs.readFileSync(
      path.join(rootDir, "sample-payloads", "flag-price-drops-sample.json"),
      "utf8"
    )
  );
  const res = server.handleFlagPriceDrops(sample.params.arguments);
  assert.strictEqual(res.listings_checked, 4);
  assert.strictEqual(res.drops_flagged, 2);

  assert.strictEqual(res.price_drops[0].address, "410 Peachtree St NE #908");
  assert.strictEqual(res.price_drops[0].drop_usd, 38000);
  assert.strictEqual(res.price_drops[0].drop_pct, 9.05);

  assert.strictEqual(res.price_drops[1].address, "1420 Barton Springs Rd #204");
  assert.strictEqual(res.price_drops[1].drop_usd, 25000);
  assert.strictEqual(res.price_drops[1].drop_pct, 7.25);
});

test("stdio subprocess handles NDJSON initialize -> tools/list -> tools/call for all 3 tools", () => {
  const payloads = [
    { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 10, method: "tools/list", params: {} },
    JSON.parse(
      fs.readFileSync(
        path.join(rootDir, "sample-payloads", "normalize-rental-comps-sample.json"),
        "utf8"
      )
    ),
    JSON.parse(
      fs.readFileSync(
        path.join(rootDir, "sample-payloads", "compute-district-yield-sample.json"),
        "utf8"
      )
    ),
    JSON.parse(
      fs.readFileSync(
        path.join(rootDir, "sample-payloads", "flag-price-drops-sample.json"),
        "utf8"
      )
    ),
  ];
  const input = payloads.map((p) => JSON.stringify(p)).join("\n") + "\n";
  const proc = spawnSync(process.execPath, [serverPath], {
    input,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.strictEqual(proc.status, 0, proc.stderr);
  const lines = proc.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.strictEqual(lines.length, 5);
  assert.strictEqual(lines[0].result.serverInfo.name, "rental-comps-underwriting-mcp");
  assert.strictEqual(lines[1].result.tools.length, 3);
  assert.strictEqual(lines[2].result.structuredContent.duplicates_removed, 1);
  assert.strictEqual(lines[3].result.structuredContent.districts.length, 2);
  assert.strictEqual(lines[4].result.structuredContent.drops_flagged, 2);
});

test("stdio subprocess handles Content-Length framed JSON-RPC messages", () => {
  const req = JSON.stringify({ jsonrpc: "2.0", id: 99, method: "ping", params: {} });
  const framed = `Content-Length: ${Buffer.byteLength(req, "utf8")}\r\n\r\n${req}`;
  const proc = spawnSync(process.execPath, [serverPath], {
    input: framed,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.strictEqual(proc.status, 0, proc.stderr);
  assert.ok(proc.stdout.startsWith("Content-Length:"));
  const body = proc.stdout.split("\r\n\r\n")[1];
  const parsed = JSON.parse(body);
  assert.strictEqual(parsed.id, 99);
  assert.deepStrictEqual(parsed.result, {});
});

test("VS Code extension activates and registers matching mcpServerDefinitionProvider", async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const declaredProviderId = pkg.contributes.mcpServerDefinitionProviders[0].id;

  const registeredProviders = [];
  const registeredCommands = [];

  class MockEventEmitter {
    constructor() {
      this.event = () => {};
    }
    fire() {}
    dispose() {}
  }

  class MockMcpStdioServerDefinition {
    constructor(label, command, args, env, version) {
      this.label = label;
      this.command = command;
      this.args = args;
      this.env = env;
      this.version = version;
    }
  }

  const mockVscode = {
    EventEmitter: MockEventEmitter,
    McpStdioServerDefinition: MockMcpStdioServerDefinition,
    lm: {
      registerMcpServerDefinitionProvider(id, provider) {
        registeredProviders.push({ id, provider });
        return { dispose() {} };
      },
    },
    workspace: {
      getConfiguration() {
        return { get: (_k, def) => def };
      },
      onDidChangeConfiguration() {
        return { dispose() {} };
      },
    },
    commands: {
      registerCommand(name, cb) {
        registeredCommands.push({ name, cb });
        return { dispose() {} };
      },
    },
    window: {
      createOutputChannel() {
        return { show() {}, appendLine() {} };
      },
      showErrorMessage() {},
    },
    env: {
      openExternal: async () => true,
    },
    Uri: {
      parse: (u) => u,
    },
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "vscode") return mockVscode;
    return origLoad.apply(this, arguments);
  };

  try {
    const ext = require(path.join(rootDir, "extension.js"));
    const context = { extensionPath: rootDir, subscriptions: [] };
    ext.activate(context);

    assert.strictEqual(registeredProviders.length, 1);
    assert.strictEqual(registeredProviders[0].id, declaredProviderId);
    const defs = await registeredProviders[0].provider.provideMcpServerDefinitions();
    assert.strictEqual(defs.length, 1);
    assert.strictEqual(defs[0].args[0], serverPath);
    assert.strictEqual(defs[0].env.ELECTRON_RUN_AS_NODE, "1");
    assert.strictEqual(defs[0].version, pkg.version);
    assert.ok(fs.existsSync(defs[0].args[0]));
    assert.strictEqual(registeredCommands.length, 2);
  } finally {
    Module._load = origLoad;
  }
});

setTimeout(() => {
  if (!process.exitCode) {
    console.log(`\nAll ${passed} tests passed.`);
  }
}, 50);

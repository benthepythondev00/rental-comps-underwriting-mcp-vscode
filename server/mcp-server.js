#!/usr/bin/env node
"use strict";

/**
 * Multi-Portal Rental Comps & Yield MCP Server (stdio, JSON-RPC 2.0)
 *
 * Zero external dependencies. Runs locally inside VS Code / GitHub Copilot
 * Agent Mode, Copilot CLI, or any MCP-compatible client.
 *
 * Full starter pack (Python server + Notion workspace blueprint + test fixtures):
 * https://getfeedrail.com/store/packs/rental-comps-underwriting-mcp-pack
 */

const SERVER_NAME = "rental-comps-underwriting-mcp";
const SERVER_VERSION = "0.1.0";
const PROTOCOL_VERSION = "2024-11-05";

const DEFAULT_EXPENSE_RATIO_PCT = Math.min(
  100,
  Math.max(
    0,
    Number.parseFloat(process.env.RENTAL_COMPS_DEFAULT_EXPENSE_RATIO_PCT || "30") || 30
  )
);
const DEFAULT_MIN_DROP_PCT = Math.min(
  100,
  Math.max(
    0,
    Number.parseFloat(process.env.RENTAL_COMPS_DEFAULT_MIN_DROP_PCT || "3") || 3
  )
);

const TOOLS = [
  {
    name: "normalize_rental_comps",
    description:
      "Normalize multi-portal rental listings, deduplicate by address, and calculate rent/sqft and gross yield %.",
    inputSchema: {
      type: "object",
      properties: {
        listings: {
          type: "array",
          description: "Raw multi-portal rental listing rows.",
          items: {
            type: "object",
            properties: {
              address: { type: "string" },
              district: { type: "string" },
              price_usd: { type: "number" },
              monthly_rent_usd: { type: "number" },
              sqft: { type: "number" },
            },
            required: ["address", "price_usd", "monthly_rent_usd"],
          },
        },
      },
      required: ["listings"],
    },
  },
  {
    name: "compute_district_yield",
    description:
      "Aggregate rental comps by district to compute average price, average monthly rent, gross yield %, and net cap rate %.",
    inputSchema: {
      type: "object",
      properties: {
        listings: {
          type: "array",
          description: "Normalized or raw rental listing rows with district, price_usd, and monthly_rent_usd.",
          items: {
            type: "object",
            properties: {
              address: { type: "string" },
              district: { type: "string" },
              price_usd: { type: "number" },
              monthly_rent_usd: { type: "number" },
            },
          },
        },
        expense_ratio_pct: {
          type: "number",
          default: 30.0,
          description: "Operating expense ratio percentage used to compute net cap rate (default 30.0).",
        },
      },
      required: ["listings"],
    },
  },
  {
    name: "flag_price_drops",
    description:
      "Identify listings with price reductions meeting min_drop_pct and rank by largest percentage discount.",
    inputSchema: {
      type: "object",
      properties: {
        listings: {
          type: "array",
          description: "Listings with previous and current asking prices.",
          items: {
            type: "object",
            properties: {
              address: { type: "string" },
              previous_price_usd: { type: "number" },
              current_price_usd: { type: "number" },
            },
            required: ["address", "previous_price_usd", "current_price_usd"],
          },
        },
        min_drop_pct: {
          type: "number",
          default: 3.0,
          description: "Minimum percentage drop required to flag a listing (default 3.0).",
        },
      },
      required: ["listings"],
    },
  },
];

function toNum(val, fallback = 0) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number.parseFloat(val);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function round2(val) {
  return Math.round(val * 100) / 100;
}

function handleNormalizeRentalComps(args) {
  const listings = Array.isArray(args && args.listings) ? args.listings : [];
  const seen = new Set();
  const normalized = [];
  let dupes = 0;

  for (const item of listings) {
    const rawAddr = String((item && item.address) || "").trim();
    const addrKey = rawAddr.replace(/\s+/g, " ").toLowerCase();
    if (seen.has(addrKey)) {
      dupes += 1;
      continue;
    }
    seen.add(addrKey);

    const price = toNum(item && item.price_usd, 0);
    const rent = toNum(item && item.monthly_rent_usd, 0);
    const sqft = toNum(item && item.sqft, 0);
    const grossYield = price > 0 ? round2(((rent * 12) / price) * 100) : 0;
    const rentPsf = sqft > 0 ? round2(rent / sqft) : null;

    normalized.push({
      address: rawAddr,
      district: String((item && item.district) || "Unknown"),
      price_usd: price,
      monthly_rent_usd: rent,
      gross_yield_pct: grossYield,
      rent_per_sqft: rentPsf,
    });
  }

  return {
    input_count: listings.length,
    unique_count: normalized.length,
    duplicates_removed: dupes,
    comps: normalized,
  };
}

function handleComputeDistrictYield(args) {
  const listings = Array.isArray(args && args.listings) ? args.listings : [];
  const rawExpRatio =
    args && args.expense_ratio_pct !== undefined
      ? toNum(args.expense_ratio_pct, DEFAULT_EXPENSE_RATIO_PCT)
      : DEFAULT_EXPENSE_RATIO_PCT;
  const clampedExpPct = Math.min(100, Math.max(0, rawExpRatio));
  const expRatio = clampedExpPct / 100;

  const groups = new Map();
  for (const item of listings) {
    const dist = String((item && item.district) || "Unknown");
    if (!groups.has(dist)) {
      groups.set(dist, []);
    }
    groups.get(dist).push(item);
  }

  const districts = [];
  const sortedNames = Array.from(groups.keys()).sort((a, b) => a.localeCompare(b));
  for (const dist of sortedNames) {
    const rows = groups.get(dist);
    const avgPrice =
      rows.reduce((acc, r) => acc + toNum(r && r.price_usd, 0), 0) / rows.length;
    const avgRent =
      rows.reduce((acc, r) => acc + toNum(r && r.monthly_rent_usd, 0), 0) / rows.length;
    const gross = avgPrice > 0 ? round2(((avgRent * 12) / avgPrice) * 100) : 0;
    const netCap = round2(gross * (1 - expRatio));
    districts.push({
      district: dist,
      comp_count: rows.length,
      avg_price_usd: round2(avgPrice),
      avg_monthly_rent_usd: round2(avgRent),
      gross_yield_pct: gross,
      net_cap_rate_pct: netCap,
    });
  }

  return {
    expense_ratio_pct: round2(clampedExpPct),
    districts,
  };
}

function handleFlagPriceDrops(args) {
  const listings = Array.isArray(args && args.listings) ? args.listings : [];
  const minDrop =
    args && args.min_drop_pct !== undefined
      ? toNum(args.min_drop_pct, DEFAULT_MIN_DROP_PCT)
      : DEFAULT_MIN_DROP_PCT;

  const drops = [];
  for (const item of listings) {
    const prev = toNum(item && item.previous_price_usd, 0);
    const curr = toNum(item && item.current_price_usd, 0);
    if (prev > 0 && curr < prev) {
      const dropUsd = round2(prev - curr);
      const dropPct = round2((dropUsd / prev) * 100);
      if (dropPct >= minDrop) {
        drops.push({
          address: String((item && item.address) || ""),
          previous_price_usd: prev,
          current_price_usd: curr,
          drop_usd: dropUsd,
          drop_pct: dropPct,
        });
      }
    }
  }

  drops.sort((a, b) => b.drop_pct - a.drop_pct);

  return {
    listings_checked: listings.length,
    drops_flagged: drops.length,
    price_drops: drops,
  };
}

function dispatchTool(name, args) {
  switch (name) {
    case "normalize_rental_comps":
      return handleNormalizeRentalComps(args || {});
    case "compute_district_yield":
      return handleComputeDistrictYield(args || {});
    case "flag_price_drops":
      return handleFlagPriceDrops(args || {});
    default:
      return null;
  }
}

function handleRpcMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid JSON-RPC request" },
    };
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? msg.id : null;
  const method = msg.method;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    const requestedVersion =
      msg.params && typeof msg.params.protocolVersion === "string"
        ? msg.params.protocolVersion
        : PROTOCOL_VERSION;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: SERVER_NAME,
          version: SERVER_VERSION,
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    const params = msg.params || {};
    const toolName = String(params.name || "");
    const toolArgs = params.arguments || {};
    const result = dispatchTool(toolName, toolArgs);
    if (result === null) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
        isError: false,
      },
    };
  }

  if (!hasId) {
    return null;
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${String(method || "")}` },
  };
}

function startStdioServer() {
  let buffer = Buffer.alloc(0);

  function writeResponse(resp, framed) {
    if (!resp) return;
    const body = JSON.stringify(resp);
    if (framed) {
      const byteLen = Buffer.byteLength(body, "utf8");
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
    } else {
      process.stdout.write(`${body}\n`);
    }
  }

  function processBuffer() {
    while (buffer.length > 0) {
      const textStart = buffer.slice(0, Math.min(buffer.length, 32)).toString("utf8");
      if (/^Content-Length:/i.test(textStart)) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) return;
        const headerText = buffer.slice(0, headerEnd).toString("utf8");
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.slice(headerEnd + 4);
          continue;
        }
        const contentLen = Number.parseInt(match[1], 10);
        const totalLen = headerEnd + 4 + contentLen;
        if (buffer.length < totalLen) return;
        const jsonBuf = buffer.slice(headerEnd + 4, totalLen);
        buffer = buffer.slice(totalLen);
        try {
          const msg = JSON.parse(jsonBuf.toString("utf8"));
          writeResponse(handleRpcMessage(msg), true);
        } catch (err) {
          writeResponse(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: `Parse error: ${err.message}` },
            },
            true
          );
        }
        continue;
      }

      const nlIndex = buffer.indexOf("\n");
      if (nlIndex === -1) return;
      const line = buffer.slice(0, nlIndex).toString("utf8").trim();
      buffer = buffer.slice(nlIndex + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        writeResponse(handleRpcMessage(msg), false);
      } catch (err) {
        writeResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: `Parse error: ${err.message}` },
          },
          false
        );
      }
    }
  }

  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([
      buffer,
      Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8"),
    ]);
    processBuffer();
  });

  process.stdin.on("end", () => {
    if (buffer.length > 0) {
      const trailing = buffer.toString("utf8").trim();
      if (trailing) {
        try {
          const msg = JSON.parse(trailing);
          writeResponse(handleRpcMessage(msg), false);
        } catch {
          // Ignore incomplete trailing bytes on EOF
        }
      }
    }
  });
}

function runSelfTest() {
  const sample = {
    listings: [
      {
        address: "1420 Barton Springs Rd #204",
        district: "South Austin",
        price_usd: 320000,
        monthly_rent_usd: 2450,
        sqft: 980,
      },
      {
        address: "812 Glenwood Ave #3B",
        district: "Downtown Raleigh",
        price_usd: 310000,
        monthly_rent_usd: 2290,
        sqft: 1050,
      },
      {
        address: "1420  Barton Springs Rd #204",
        district: "South Austin",
        price_usd: 320000,
        monthly_rent_usd: 2450,
        sqft: 980,
      },
    ],
  };
  const out = handleNormalizeRentalComps(sample);
  if (
    out.input_count !== 3 ||
    out.unique_count !== 2 ||
    out.duplicates_removed !== 1 ||
    out.comps[0].gross_yield_pct !== 9.19 ||
    out.comps[0].rent_per_sqft !== 2.5 ||
    out.comps[1].gross_yield_pct !== 8.86 ||
    out.comps[1].rent_per_sqft !== 2.18
  ) {
    console.error("Self-test failed:", JSON.stringify(out));
    process.exit(1);
  }
  console.log(
    JSON.stringify(
      { ok: true, server: SERVER_NAME, version: SERVER_VERSION, sampleResult: out },
      null,
      2
    )
  );
}

if (require.main === module) {
  if (process.argv.includes("--self-test")) {
    runSelfTest();
  } else {
    startStdioServer();
  }
}

module.exports = {
  SERVER_NAME,
  SERVER_VERSION,
  TOOLS,
  handleNormalizeRentalComps,
  handleComputeDistrictYield,
  handleFlagPriceDrops,
  handleRpcMessage,
};

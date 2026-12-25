# Multi-Portal Rental Comps & Yield MCP for VS Code & GitHub Copilot

**Multi-Portal Rental Comps & Yield MCP** is a zero-config Visual Studio Code extension that registers a local JSON-RPC 2.0 Model Context Protocol (MCP) server for GitHub Copilot Agent Mode, GitHub Copilot CLI, and VS Code. It deduplicates multi-portal rental listings by address, computes district-level gross yield and net cap rates, and flags price reductions locally with zero external dependencies.

Full starter pack (Python JSON-RPC 2.0 MCP server, relational Notion underwriting workspace blueprint, and synthetic test fixtures): [Multi-Portal Rental Comps & Yield MCP Starter Pack on FeedRail](https://getfeedrail.com/store/packs/rental-comps-underwriting-mcp-pack).

---

## What tools does this MCP extension provide?

Once installed in VS Code, the extension registers its local stdio MCP server through `vscode.lm.registerMcpServerDefinitionProvider`. GitHub Copilot Agent Mode discovers all three deterministic real-estate underwriting tools without manual `mcp.json` configuration.

| Tool Name | Purpose | Required Input | Deterministic Output |
| :--- | :--- | :--- | :--- |
| `normalize_rental_comps` | Normalizes multi-portal rental listings, deduplicates by case-insensitive collapsed address, and computes `gross_yield_pct` and `rent_per_sqft`. | `listings[]` (`address`, `price_usd`, `monthly_rent_usd`) | Input count, unique count, duplicates removed, normalized comp array |
| `compute_district_yield` | Groups rental comps by district to calculate average price, average monthly rent, gross yield %, and net cap rate % after operating expenses. | `listings[]` (`district`, `price_usd`, `monthly_rent_usd`) | Applied `expense_ratio_pct`, alphabetically sorted district yield rollups |
| `flag_price_drops` | Identifies listings with asking-price cuts meeting `min_drop_pct` and ranks them by largest percentage discount. | `listings[]` (`address`, `previous_price_usd`, `current_price_usd`) | Listings checked, drops flagged count, ranked `price_drops` array |

---

## How do I install and run it in VS Code?

### Option 1: Install the VSIX in VS Code (Recommended)

1. Download the latest `.vsix` from [GitHub Releases](https://github.com/benthepythondev00/rental-comps-underwriting-mcp-vscode/releases) (or install from VS Code Marketplace once published as `getfeedrail.rental-comps-underwriting-mcp`).
2. Install via CLI or the Extensions view (`...` -> **Install from VSIX...**):

```bash
code --install-extension rental-comps-underwriting-mcp-0.1.0.vsix
```

3. Open **GitHub Copilot Chat** in **Agent Mode** and ask Copilot to normalize rental comps, compute district gross yield and net cap rates, or flag price drops from your listing data.
4. To verify immediately without writing a prompt, run **Rental Comps & Yield MCP: Run Sample Underwriting Check** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).

### Option 2: Manual `.vscode/mcp.json` or Copilot CLI

To run the bundled stdio server directly in GitHub Copilot CLI, Cursor, Windsurf, or Claude Desktop, point your MCP config to `server/mcp-server.js`:

```json
{
  "servers": {
    "rental-comps-underwriting": {
      "type": "stdio",
      "command": "node",
      "args": ["./server/mcp-server.js"]
    }
  }
}
```

### Verify locally in one command

```bash
node server/mcp-server.js --self-test
```

Verified sample output on `sample-payloads/normalize-rental-comps-sample.json`:

```json
{
  "ok": true,
  "server": "rental-comps-underwriting-mcp",
  "version": "0.1.0",
  "sampleResult": {
    "input_count": 3,
    "unique_count": 2,
    "duplicates_removed": 1,
    "comps": [
      {
        "address": "1420 Barton Springs Rd #204",
        "district": "South Austin",
        "price_usd": 320000,
        "monthly_rent_usd": 2450,
        "gross_yield_pct": 9.19,
        "rent_per_sqft": 2.5
      },
      {
        "address": "812 Glenwood Ave #3B",
        "district": "Downtown Raleigh",
        "price_usd": 310000,
        "monthly_rent_usd": 2290,
        "gross_yield_pct": 8.86,
        "rent_per_sqft": 2.18
      }
    ]
  }
}
```

---

## Configuration

| Setting | Default | Description |
| :--- | :--- | :--- |
| `rentalCompsUnderwritingMcp.defaultExpenseRatioPct` | `30` | Default operating expense ratio (%) used by `compute_district_yield` when `expense_ratio_pct` is omitted. |
| `rentalCompsUnderwritingMcp.defaultMinDropPct` | `3` | Default minimum price reduction (%) used by `flag_price_drops` when `min_drop_pct` is omitted. |

---

## Frequently Asked Questions

### Does this extension send property listings or underwriting data to any external server?
No. The bundled MCP server runs 100% locally over stdio. It requires no external API keys and makes zero outbound network requests.

### Which VS Code and GitHub Copilot versions are supported?
The extension targets Visual Studio Code `^1.99.0` and uses the standard `mcpServerDefinitionProviders` contribution point shared across VS Code Copilot Agent Mode, GitHub Copilot CLI, and the GitHub Copilot app.

### What is included in the full Multi-Portal Rental Comps & Yield MCP Starter Pack?
This MIT-licensed VS Code extension provides the zero-config VS Code/Copilot wrapper and Node.js stdio server. The full commercial starter pack at [getfeedrail.com/store/packs/rental-comps-underwriting-mcp-pack](https://getfeedrail.com/store/packs/rental-comps-underwriting-mcp-pack) ($59 one-time) adds the Python JSON-RPC 2.0 MCP server (`mcp_server.py`), relational Notion workspace blueprint (rental comps database, district yield rollup views, and price-drop alert gallery with formulas), and synthetic test fixtures.

---

## Development & Testing

```bash
npm test
npm run self-test
npm run package
```

## License

MIT — see [LICENSE](./LICENSE).

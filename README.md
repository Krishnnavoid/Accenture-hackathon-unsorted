# BusinessIntelligence.ai

A retail decision-support prototype for the Accenture Round 2 challenge. Run four connected KPIs on local files, inspect the inputs, compare stock observations and test changes to discounts or freight. The original proposal describes a future enterprise deployment. This repository runs locally.

## Run

Use Python 3.11+ and a modern browser. From the project directory run `python server.py` and open http://127.0.0.1:18761. Install `python -m pip install -r requirements.txt` only for Excel import. No cloud account is needed for the core demo.

Select **Sample data**. The default synthetic week has 21 region-days, $2,705,400 net sales, 40.79% gross margin, $57.30 acquisition cost and 3.6% stockout time. These are calculated results. The sample adds synthetic landed costs, freight, sales history, campaign acquisitions, operating hours and matched store counts to the original illustrative inputs. The weekly sales plan is $2.85 million with West, East and Midwest allocations of 45%, 35% and 20%. The original fixtures remain in Git commit 0a9a6fb.

### Three-minute demo

1. Expand **Show calculation**. Compare the sales and cost inputs with the sequential margin bridge. The first effect measures pre-discount, pre-freight margin against plan. The next two add freight and discounts in order. This is an accounting identity, not causal attribution.
2. Select West and the last sales day. Net sales should be $166,000. Set discount reduction to 50%. With no demand change, $16,900 of discounts are recovered. This sensitivity analysis assumes fixed units, returns and other costs.
3. Return to ALL. Open the inventory view. The same physical and ledger observation differs by 84 units. Save a recount assignment and open decision history. Review the launch view and the manager preview. Leaving the preview restores the previous persona and region.
4. Choose **Change data**, check the sample variant, then load the sample again. It reduces landed costs by 10% and replaces ledger observations with matching physical records. The conflict disappears and the margin changes without changing any analysis code.

## Input contract

Use the four included files as templates. The v3 contract supplies the four known KPI IDs, their labels, role rules, targets, thresholds, refresh windows and policy parameters. Formula text documents the implemented functions. It is not executed. Older contracts need the v3 policy and updated input fields. A missing required collection or invalid record rejects the upload. Missing numeric inputs yield unavailable results where needed.

- POS JSON uses regions → region key → daily_aggregates, one row per region and ISO date. Revenue sums gross_sales minus returns and discounts. The legacy net_sales field is ignored. cogs includes freight. A budget_weight is the fraction of the weekly plan belonging to that region and day. Assign weights summing to one per full week. Targets scale to the supplied rows. Check coverage before relying on partial totals.
- POS CSV or XLSX uses the active sheet with the following headers. Use one UTC last_sync for all rows. These flat files contain sales only, so counts and launches are unavailable. Server upload limit is 5 MB.

```csv
region,date,gross_sales,returns,discounts,cogs,freight,budget_weight,last_sync
WEST,2026-08-21,205000,5200,33800,101924,4150,0.06428571428571428,2026-08-21T23:59:59Z
```

- CRM campaigns supply spend_to_date and new_customers. CAC is total spend divided by total acquisitions, company-wide.
- ERP logistics_and_cogs.regional_distribution_centers supply region, dc_id, unfulfilled_hours and operating_hours. The rate is total unfulfilled time over total operating time in scope. Only reporting centers contribute.
- Both POS and ERP can include counts keyed by region, location, SKU (sku), stock state (state) and identical UTC timestamp (at). Compare units only for matched keys. Unmatched observations lower the agreement score. A conflict, no matches, stale feeds or inadequate agreement holds ordering. The prototype never submits orders.
- POS sku_movements uses cumulative units, days_active and category. The Gamma–Poisson model uses category prior mean times prior days as pseudo-counts. The posterior rate is combined units divided by combined days. The interval uses a normal approximation and is less reliable for small counts.

Sales date filters affect only sales and margin. Region filters apply to POS and inventory. Launch categories filter launch records only. Sample freshness is evaluated at the sample POS sync. Uploaded data uses load time. Stale records remain visible with a warning. Alerts rank by the larger of adverse target deviation and latest daily drop, each divided by its threshold. Sales and margin compare the last complete day with at least five earlier days using median absolute deviation. The historical check skips missing days and zero dispersion. Scores are uncalibrated evidence heuristics. Decisions and actuals are saved in this browser per dataset, role, filters and scenario. Export downloads a local text report.

## Optional Gemini

Set GEMINI_MODEL and GEMINI_API_KEY in the server environment. Choose an available generateContent model supporting JSON output. Optional INPUT_USD_M and OUTPUT_USD_M specify estimated dollars per million tokens. No key belongs in the repository. Only clicking **Prioritize briefing** sends the displayed fact list and role to Gemini via the local server. It may reorder those statements only. Invalid responses fall back to local text. Usage refers to the last request. Chat uses local topic matching. Persona controls simulate visibility in one browser, with no authenticated isolation. Use synthetic or approved demo inputs only.

## Verification

Run `node --test` with Node 24. For browser tests install `python -m pip install playwright openpyxl` and run `python tests/browser.py` with Chrome installed. Tests use local port 18762 and disable live Gemini. The server is a local demo service. Enterprise identity, shared durable workflow, production data connectors, calibrated forecasts and continuous monitoring remain future work.

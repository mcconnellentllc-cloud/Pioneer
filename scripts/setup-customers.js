/**
 * Setup Customer Cards from Operation Product Units Report
 * Reads CSV, creates Airtable customer records with magic link tokens
 * and seed order summaries.
 *
 * Run: node scripts/setup-customers.js
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AT_BASE = process.env.AIRTABLE_BASE || 'app1NuXlsl0KMFbxW';
const AT_TOKEN = process.env.AIRTABLE_TOKEN || 'patHIt2PyWkCWV1cz.f237c55211f452d9778946cac976bea1752fb173ecff3c81225fb1b2a1288120';
const AT_TABLE = 'Customers';
const AT_URL = `https://api.airtable.com/v0/${AT_BASE}/${encodeURIComponent(AT_TABLE)}`;

const CSV_PATH = process.argv[2] || path.join(__dirname, '..', 'data', 'operations-report.csv');

function generateToken() {
    return crypto.randomBytes(12).toString('hex');
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function airtableFetch(pathOrUrl, opts) {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : AT_URL + pathOrUrl;
    const res = await fetch(url, {
        ...opts,
        headers: {
            'Authorization': `Bearer ${AT_TOKEN}`,
            'Content-Type': 'application/json',
            ...(opts?.headers || {})
        }
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Airtable ${res.status}: ${text}`);
    }
    return res.json();
}

async function getExistingCustomers() {
    const existing = new Map();
    let offset = null;
    do {
        const params = new URLSearchParams({ pageSize: '100' });
        if (offset) params.set('offset', offset);
        const data = await airtableFetch(`?${params}`);
        for (const r of (data.records || [])) {
            existing.set(r.fields.Name, { id: r.id, fields: r.fields });
        }
        offset = data.offset || null;
    } while (offset);
    return existing;
}

function parseCSV(csvPath) {
    const raw = fs.readFileSync(csvPath, 'utf-8');
    const lines = raw.trim().split('\n');
    const header = lines[0].split(',');
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const vals = lines[i].split(',');
        if (vals.length < 2 || !vals[1].trim()) continue;
        rows.push({
            year: vals[0].trim(),
            operation: vals[1].trim(),
            productLine: vals[2].trim(),
            product: vals[3].trim(),
            subproduct: vals[4].trim(),
            invoiced: parseInt(vals[5]) || 0,
            delivered: parseInt(vals[6]) || 0,
            staged: parseInt(vals[7]) || 0,
            yetToDeliver: parseInt(vals[8]) || 0
        });
    }
    return rows;
}

function buildOperations(rows) {
    const ops = new Map();
    for (const r of rows) {
        if (!ops.has(r.operation)) {
            ops.set(r.operation, []);
        }
        ops.get(r.operation).push(r);
    }
    return ops;
}

function formatSeedOrders(orders) {
    const lines = [];
    let totalUnits = 0;
    const byProduct = new Map();

    for (const o of orders) {
        const key = o.product;
        if (!byProduct.has(key)) {
            byProduct.set(key, { line: o.productLine, subs: [] });
        }
        byProduct.get(key).subs.push(o);
        totalUnits += o.invoiced;
    }

    lines.push(`2027 Seed Orders — ${totalUnits} total units`);
    lines.push('');

    for (const [product, data] of byProduct) {
        const prodTotal = data.subs.reduce((s, o) => s + o.invoiced, 0);
        lines.push(`${product} (${data.line}) — ${prodTotal} units`);
        for (const s of data.subs) {
            const status = s.delivered > 0 ? `Delivered: ${s.delivered}` :
                           s.staged > 0 ? `Staged: ${s.staged}` :
                           `Yet to deliver: ${s.yetToDeliver}`;
            lines.push(`  ${s.subproduct}: ${s.invoiced} — ${status}`);
        }
    }

    return lines.join('\n');
}

async function main() {
    console.log('=== Customer Card Setup ===\n');

    if (!fs.existsSync(CSV_PATH)) {
        console.error(`CSV not found: ${CSV_PATH}`);
        process.exit(1);
    }

    const rows = parseCSV(CSV_PATH);
    console.log(`Parsed ${rows.length} order lines`);

    const ops = buildOperations(rows);
    console.log(`Found ${ops.size} operations\n`);

    console.log('Checking existing customers...');
    const existing = await getExistingCustomers();
    console.log(`  ${existing.size} existing records\n`);

    const toCreate = [];
    const toUpdate = [];

    for (const [name, orders] of ops) {
        const seedOrders = formatSeedOrders(orders);
        const ex = existing.get(name);

        if (ex) {
            toUpdate.push({
                id: ex.id,
                fields: {
                    SeedOrders: seedOrders,
                    Status: 'Active'
                }
            });
            console.log(`  Update: ${name}`);
        } else {
            const token = generateToken();
            toCreate.push({
                fields: {
                    Name: name,
                    Token: token,
                    SeedOrders: seedOrders,
                    Status: 'Active'
                }
            });
            console.log(`  Create: ${name} (token: ${token})`);
        }
    }

    // Batch create (10 at a time, Airtable limit)
    if (toCreate.length > 0) {
        console.log(`\nCreating ${toCreate.length} new customers...`);
        for (let i = 0; i < toCreate.length; i += 10) {
            const batch = toCreate.slice(i, i + 10);
            await airtableFetch('', {
                method: 'POST',
                body: JSON.stringify({ records: batch })
            });
            console.log(`  Batch ${Math.floor(i/10) + 1}: ${batch.length} created`);
            if (i + 10 < toCreate.length) await sleep(250);
        }
    }

    // Batch update (10 at a time)
    if (toUpdate.length > 0) {
        console.log(`\nUpdating ${toUpdate.length} existing customers...`);
        for (let i = 0; i < toUpdate.length; i += 10) {
            const batch = toUpdate.slice(i, i + 10);
            await airtableFetch('', {
                method: 'PATCH',
                body: JSON.stringify({ records: batch })
            });
            console.log(`  Batch ${Math.floor(i/10) + 1}: ${batch.length} updated`);
            if (i + 10 < toUpdate.length) await sleep(250);
        }
    }

    // Print magic links
    console.log('\n=== Magic Links ===\n');
    for (const rec of toCreate) {
        console.log(`${rec.fields.Name}`);
        console.log(`  https://youraginfo.com/my.html?k=${rec.fields.Token}`);
        console.log('');
    }

    console.log('Done!');
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});

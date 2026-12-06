/**
 * 4 The Field Pioneer Merchandise Crawler
 * Uses the Four51 JSON API to fetch product data reliably.
 *
 * Run via GitHub Actions or: node scripts/crawl-4thefield.js
 * Requires env vars: AIRTABLE_TOKEN, AIRTABLE_BASE
 */

const { chromium } = require('playwright');

const AT_BASE = process.env.AIRTABLE_BASE || 'app1NuXlsl0KMFbxW';
const AT_TOKEN = process.env.AIRTABLE_TOKEN;
const AT_TABLE = 'Merchandise';
const AT_URL = `https://api.airtable.com/v0/${AT_BASE}/${encodeURIComponent(AT_TABLE)}`;
const SITE = 'https://4thefield.pioneer.com';
const SOURCE = '4 The Field';

if (!AT_TOKEN) {
    console.error('AIRTABLE_TOKEN env var required');
    process.exit(1);
}

async function airtableFetch(path, opts) {
    const url = path.startsWith('http') ? path : AT_URL + path;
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

async function getExistingProducts() {
    const existing = new Map();
    let offset = null;
    do {
        const params = new URLSearchParams({
            filterByFormula: `{Source}='${SOURCE}'`,
            pageSize: '100'
        });
        if (offset) params.set('offset', offset);
        const data = await airtableFetch(`?${params}`);
        for (const r of (data.records || [])) {
            existing.set(r.fields.SKU || r.fields.Name, r.id);
        }
        offset = data.offset || null;
    } while (offset);
    return existing;
}

async function upsertProducts(products, existing) {
    let created = 0, updated = 0;

    const deduped = new Map();
    for (const p of products) {
        const key = p.SKU || p.Name;
        if (!key) continue;
        deduped.set(key, p);
    }
    const unique = Array.from(deduped.values());
    console.log(`  Unique products after dedup: ${unique.length} (from ${products.length})`);

    const toCreate = [];
    const toUpdate = [];

    for (const p of unique) {
        const key = p.SKU || p.Name;
        const recordId = existing.get(key);
        const fields = {
            Name: p.Name,
            SKU: p.SKU || '',
            Category: p.Category || '',
            Price: p.Price || null,
            ImageURL: p.ImageURL || '',
            URL: p.URL || '',
            Description: p.Description || '',
            Source: SOURCE,
            InStock: p.InStock !== false,
            LastCrawled: new Date().toISOString().split('T')[0],
            Options: p.Options || '',
            Images: p.Images || ''
        };

        if (recordId) {
            toUpdate.push({ id: recordId, fields });
        } else {
            toCreate.push({ fields });
        }
    }

    for (let i = 0; i < toCreate.length; i += 10) {
        const batch = toCreate.slice(i, i + 10);
        await airtableFetch('', {
            method: 'POST',
            body: JSON.stringify({ records: batch })
        });
        created += batch.length;
        if (i + 10 < toCreate.length) await sleep(250);
    }

    const seenIds = new Set();
    const dedupedUpdates = toUpdate.filter(r => {
        if (seenIds.has(r.id)) return false;
        seenIds.add(r.id);
        return true;
    });
    for (let i = 0; i < dedupedUpdates.length; i += 10) {
        const batch = dedupedUpdates.slice(i, i + 10);
        await airtableFetch('', {
            method: 'PATCH',
            body: JSON.stringify({ records: batch })
        });
        updated += batch.length;
        if (i + 10 < dedupedUpdates.length) await sleep(250);
    }

    console.log(`  Created: ${created}, Updated: ${updated}`);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function stripHtml(html) {
    if (!html) return '';
    return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 500);
}

async function fetchApi(page, path) {
    return page.evaluate(async (p) => {
        const r = await fetch(p);
        if (!r.ok) throw new Error(`API ${r.status}`);
        return r.json();
    }, path);
}

async function crawlCatalog() {
    console.log('Launching browser...');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    try {
        console.log('Loading catalog to establish session...');
        await page.goto(`${SITE}/store/catalog`, {
            waitUntil: 'networkidle', timeout: 60000
        });
        await sleep(2000);
        console.log('Session established at:', page.url());

        // Build category map from the API
        console.log('\nFetching categories...');
        const categories = await fetchApi(page, '/api/store/categories');
        const categoryMap = new Map();
        for (const cat of categories) {
            for (const sub of (cat.SubCategories || [])) {
                categoryMap.set(sub.InteropID, sub.Name);
            }
            categoryMap.set(cat.InteropID, cat.Name);
        }
        console.log(`  ${categoryMap.size} categories loaded`);

        // Fetch all products from the list API (paginated, max 100 per page)
        console.log('\nFetching product list...');
        const allRaw = [];
        let pg = 1;
        while (true) {
            const data = await fetchApi(page, `/api/store/Products?page=${pg}&pagesize=100`);
            allRaw.push(...(data.List || []));
            console.log(`  Page ${pg}: ${data.List?.length || 0} products (total so far: ${allRaw.length}/${data.Count})`);
            if (allRaw.length >= data.Count || !data.List?.length) break;
            pg++;
        }
        console.log(`  Total products from API: ${allRaw.length}`);

        // For products with specs (Color/Size), fetch detail for options
        const needsDetail = allRaw.filter(p => p.SpecCount > 0);
        console.log(`\nFetching specs for ${needsDetail.length} products with options...`);
        const specMap = new Map();
        const BATCH = 5;
        for (let i = 0; i < needsDetail.length; i += BATCH) {
            const batch = needsDetail.slice(i, i + BATCH);
            const results = await Promise.all(batch.map(p =>
                fetchApi(page, `/api/store/Products/${p.InteropID}?page=1&pagesize=10`)
                    .catch(err => {
                        console.log(`    Spec error ${p.InteropID}: ${err.message}`);
                        return null;
                    })
            ));
            for (let j = 0; j < batch.length; j++) {
                if (results[j]?.Specs) specMap.set(batch[j].InteropID, results[j].Specs);
            }
            const done = Math.min(i + BATCH, needsDetail.length);
            if (done % 25 === 0 || done === needsDetail.length) {
                console.log(`  ${done}/${needsDetail.length} done`);
            }
        }

        // Build product objects
        console.log('\nBuilding product records...');
        const products = [];
        for (const raw of allRaw) {
            const sku = raw.InteropID || raw.ExternalID || '';
            const price = raw.StandardPriceSchedule?.PriceBreaks?.[0]?.Price || null;

            // Build options from specs
            const specs = specMap.get(sku);
            const options = [];
            if (specs) {
                for (const [specName, spec] of Object.entries(specs)) {
                    if (!spec.Options || spec.Options.length === 0) continue;
                    if (/color|colour|size|style|fit/i.test(specName)) {
                        const values = spec.Options
                            .sort((a, b) => a.ListOrder - b.ListOrder)
                            .map(o => {
                                if (o.Markup > 0) return `${o.Value} (+$${o.Markup.toFixed(2)})`;
                                return o.Value;
                            })
                            .filter(v => v);
                        if (values.length > 0) {
                            options.push({ name: spec.Label || specName, values });
                        }
                    }
                }
            }

            // Collect images
            const images = [];
            if (raw.LargeImageUrl) images.push(raw.LargeImageUrl);
            if (raw.SmallImageUrl && raw.SmallImageUrl !== raw.LargeImageUrl) images.push(raw.SmallImageUrl);

            products.push({
                Name: raw.Name || '',
                SKU: sku,
                Category: '',
                Price: price,
                ImageURL: images[0] || '',
                URL: `${SITE}/store/product/${sku}`,
                Description: stripHtml(raw.Description),
                InStock: raw.AllowStdOrders !== false,
                Options: options.length > 0 ? JSON.stringify(options) : '',
                Images: images.length > 1 ? JSON.stringify(images) : ''
            });
        }

        // Map categories by fetching each category's product list
        console.log('\nMapping product categories...');
        const skuToProduct = new Map(products.map(p => [p.SKU, p]));
        for (const [catId, catName] of categoryMap) {
            try {
                const catData = await fetchApi(page, `/api/store/Products?page=1&pagesize=200&categoryInteropID=${catId}`);
                if (catData.List) {
                    for (const item of catData.List) {
                        const prod = skuToProduct.get(item.InteropID);
                        if (prod && !prod.Category) prod.Category = catName;
                    }
                }
            } catch (e) {
                console.log(`    Category error ${catId}: ${e.message}`);
            }
        }

        return products;
    } finally {
        await browser.close();
    }
}

async function main() {
    console.log('=== 4 The Field Crawler (API mode) ===');
    console.log(`${new Date().toISOString()}\n`);

    const products = await crawlCatalog();
    console.log(`\nTotal products found: ${products.length}`);

    // Log some samples
    const withPrice = products.filter(p => p.Price);
    const withOptions = products.filter(p => p.Options);
    const withImages = products.filter(p => p.ImageURL);
    console.log(`  With price: ${withPrice.length}`);
    console.log(`  With options: ${withOptions.length}`);
    console.log(`  With images: ${withImages.length}`);
    console.log('\nSample products:');
    for (const p of products.slice(0, 3)) {
        console.log(`  ${p.Name} | $${p.Price} | ${p.Options ? 'Has options' : 'No options'} | ${p.ImageURL ? 'Has image' : 'No image'}`);
    }

    if (products.length === 0) {
        console.log('No products found. Check if the site structure has changed.');
        process.exit(1);
    }

    console.log('\nSyncing to Airtable...');
    const existing = await getExistingProducts();
    console.log(`  Existing records: ${existing.size}`);
    await upsertProducts(products, existing);

    console.log('\nDone!');
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});

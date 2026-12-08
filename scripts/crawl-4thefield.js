/**
 * 4 The Field Pioneer Merchandise Crawler
 * Uses the Four51 JSON API to fetch product data reliably.
 * Phase 2 captures per-color product images via DOM interaction.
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
    const byKey = new Map();
    const allIds = [];
    let offset = null;
    do {
        const params = new URLSearchParams({
            filterByFormula: `{Source}='${SOURCE}'`,
            pageSize: '100'
        });
        if (offset) params.set('offset', offset);
        const data = await airtableFetch(`?${params}`);
        for (const r of (data.records || [])) {
            const key = r.fields.SKU || r.fields.Name;
            byKey.set(key, r.id);
            allIds.push(r.id);
        }
        offset = data.offset || null;
    } while (offset);
    return { byKey, allIds };
}

async function deleteStaleRecords(allExistingIds, matchedIds) {
    const stale = allExistingIds.filter(id => !matchedIds.has(id));
    if (stale.length === 0) {
        console.log('  No stale records to clean up');
        return;
    }
    console.log(`  Deleting ${stale.length} stale records...`);
    for (let i = 0; i < stale.length; i += 10) {
        const batch = stale.slice(i, i + 10);
        const params = batch.map(id => `records[]=${id}`).join('&');
        await airtableFetch(`?${params}`, { method: 'DELETE' });
        if (i + 10 < stale.length) await sleep(250);
    }
    console.log(`  Deleted: ${stale.length}`);
}

async function upsertProducts(products, existingByKey) {
    let created = 0, updated = 0;
    const matchedIds = new Set();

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
        const recordId = existingByKey.get(key);
        if (recordId) matchedIds.add(recordId);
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
        if (p.ColorImages) fields.ColorImages = p.ColorImages;

        if (recordId) {
            toUpdate.push({ id: recordId, fields });
        } else {
            toCreate.push({ fields });
        }
    }

    async function sendBatch(method, batch) {
        try {
            await airtableFetch('', {
                method,
                body: JSON.stringify({ records: batch })
            });
        } catch (e) {
            if (e.message.includes('UNKNOWN_FIELD_NAME') && e.message.includes('ColorImages')) {
                console.log('    ColorImages field not in table, retrying without it...');
                for (const rec of batch) {
                    delete rec.fields.ColorImages;
                }
                await airtableFetch('', {
                    method,
                    body: JSON.stringify({ records: batch })
                });
            } else {
                throw e;
            }
        }
    }

    for (let i = 0; i < toCreate.length; i += 10) {
        const batch = toCreate.slice(i, i + 10);
        await sendBatch('POST', batch);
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
        await sendBatch('PATCH', batch);
        updated += batch.length;
        if (i + 10 < dedupedUpdates.length) await sleep(250);
    }

    console.log(`  Created: ${created}, Updated: ${updated}`);
    return matchedIds;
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

async function captureColorImagesForProduct(page, sku) {
    try {
        await page.goto(`${SITE}/store/product/${sku}`, {
            waitUntil: 'networkidle', timeout: 20000
        });
        await page.waitForSelector('select', { timeout: 8000 });
        await sleep(1500);

        const colorOptions = await page.evaluate(() => {
            const selects = document.querySelectorAll('select');
            if (!selects.length || typeof angular === 'undefined') return null;
            let scope = angular.element(selects[0]).scope();
            while (scope && !scope.customfield) scope = scope.$parent;
            if (!scope?.customfield) return null;
            const cf = scope.customfield;
            if (!cf.DefinesVariant || !/color|colour/i.test(cf.Name)) return null;
            return cf.Options.map((o, i) => ({ index: i, value: o.Value }));
        });
        if (!colorOptions || colorOptions.length === 0) return null;

        const colorMap = {};
        const selects = await page.$$('select');
        for (const opt of colorOptions) {
            await selects[0].selectOption({ value: String(opt.index) });
            await sleep(1500);
            const imgUrl = await page.evaluate(() => {
                let found = null;
                function walk(scope) {
                    if (!scope || found) return;
                    if (scope.LineItem?.Variant?.LargeImageUrl) { found = scope.LineItem.Variant.LargeImageUrl; return; }
                    walk(scope.$$childHead);
                    walk(scope.$$nextSibling);
                }
                walk(angular.element(document.body).scope().$root);
                return found;
            });
            if (imgUrl) colorMap[opt.value] = imgUrl;
        }

        const uniqueUrls = new Set(Object.values(colorMap));
        if (uniqueUrls.size <= 1) return null;
        return colorMap;
    } catch (e) {
        console.log(`    Color image error ${sku}: ${e.message}`);
        return null;
    }
}

async function captureColorImages(products, browser) {
    const withColors = products.filter(p => {
        if (!p.Options) return false;
        try {
            const opts = JSON.parse(p.Options);
            return opts.some(o => /color|colour/i.test(o.name));
        } catch { return false; }
    });
    console.log(`\nCapturing per-color images for ${withColors.length} products...`);
    if (withColors.length === 0) return;

    // Load catalog to establish session for all tabs
    const setupPage = await browser.newPage();
    await setupPage.goto(`${SITE}/store/catalog`, { waitUntil: 'networkidle', timeout: 60000 });
    await sleep(2000);
    await setupPage.close();

    const PARALLEL = 3;
    let done = 0;
    let captured = 0;

    for (let i = 0; i < withColors.length; i += PARALLEL) {
        const batch = withColors.slice(i, i + PARALLEL);
        const pages = await Promise.all(batch.map(() => browser.newPage()));

        const results = await Promise.all(batch.map(async (product, j) => {
            const colorMap = await captureColorImagesForProduct(pages[j], product.SKU);
            if (colorMap) {
                product.ColorImages = JSON.stringify(colorMap);
                return 1;
            }
            return 0;
        }));

        await Promise.all(pages.map(p => p.close()));
        captured += results.reduce((a, b) => a + b, 0);
        done += batch.length;
        if (done % 15 === 0 || done === withColors.length) {
            console.log(`  ${done}/${withColors.length} products checked, ${captured} with color images`);
        }
    }
    console.log(`  Color images captured: ${captured}`);
}

async function crawlCatalog() {
    console.log('Launching browser...');
    const browser = await chromium.launch({ headless: true });

    try {
        const page = await browser.newPage();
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
                Images: images.length > 1 ? JSON.stringify(images) : '',
                ColorImages: ''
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

        await page.close();

        // Phase 2: capture per-color images via DOM interaction
        await captureColorImages(products, browser);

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
    const withColorImages = products.filter(p => p.ColorImages);
    console.log(`  With price: ${withPrice.length}`);
    console.log(`  With options: ${withOptions.length}`);
    console.log(`  With images: ${withImages.length}`);
    console.log(`  With color images: ${withColorImages.length}`);
    console.log('\nSample products:');
    for (const p of products.slice(0, 3)) {
        console.log(`  ${p.Name} | $${p.Price} | ${p.Options ? 'Has options' : 'No options'} | ${p.ImageURL ? 'Has image' : 'No image'}`);
    }

    if (products.length === 0) {
        console.log('No products found. Check if the site structure has changed.');
        process.exit(1);
    }

    console.log('\nSyncing to Airtable...');
    const { byKey, allIds } = await getExistingProducts();
    console.log(`  Existing records: ${allIds.length}`);
    const matchedIds = await upsertProducts(products, byKey);

    // Clean up stale records (old crawler leftovers with wrong names/no SKU)
    console.log('\nCleaning up stale records...');
    await deleteStaleRecords(allIds, matchedIds);

    console.log('\nDone!');
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});

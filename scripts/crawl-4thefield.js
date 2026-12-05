/**
 * 4 The Field Pioneer Merchandise Crawler
 * Scrapes product catalog from 4thefield.pioneer.com
 * and pushes to Airtable "Merchandise" table.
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

    const batches = [];
    for (let i = 0; i < products.length; i += 10) {
        batches.push(products.slice(i, i + 10));
    }

    for (const batch of batches) {
        const toCreate = [];
        const toUpdate = [];

        for (const p of batch) {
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
                LastCrawled: new Date().toISOString().split('T')[0]
            };

            if (recordId) {
                toUpdate.push({ id: recordId, fields });
            } else {
                toCreate.push({ fields });
            }
        }

        if (toCreate.length > 0) {
            await airtableFetch('', {
                method: 'POST',
                body: JSON.stringify({ records: toCreate })
            });
            created += toCreate.length;
        }

        if (toUpdate.length > 0) {
            await airtableFetch('', {
                method: 'PATCH',
                body: JSON.stringify({ records: toUpdate })
            });
            updated += toUpdate.length;
        }

        if (batches.length > 1) await sleep(250);
    }

    console.log(`  Created: ${created}, Updated: ${updated}`);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function crawlCatalog() {
    console.log('Launching browser...');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const products = [];

    try {
        console.log('Loading catalog...');
        await page.goto(`${SITE}/store/catalog`, { waitUntil: 'networkidle', timeout: 30000 });
        await sleep(2000);

        // Get all category links from the sidebar
        const categoryLinks = await page.evaluate(() => {
            const links = [];
            const anchors = document.querySelectorAll('a[href*="/store/"]');
            for (const a of anchors) {
                const href = a.getAttribute('href');
                const text = a.textContent.trim();
                if (href && text && !href.includes('/cart') && !href.includes('/checkout') && !href.includes('/catalog')) {
                    links.push({ href, name: text });
                }
            }
            return links;
        });

        console.log(`Found ${categoryLinks.length} categories`);

        // Also scrape the main catalog page for featured products
        const mainProducts = await scrapeProductList(page);
        products.push(...mainProducts);

        // Visit each category
        for (const cat of categoryLinks) {
            console.log(`  Crawling category: ${cat.name}`);
            try {
                const url = cat.href.startsWith('http') ? cat.href : SITE + cat.href;
                await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
                await sleep(1500);

                const catProducts = await scrapeProductList(page, cat.name);
                for (const p of catProducts) {
                    if (!products.find(x => x.URL === p.URL || (x.SKU && x.SKU === p.SKU))) {
                        products.push(p);
                    }
                }
            } catch (err) {
                console.log(`    Error on ${cat.name}: ${err.message}`);
            }
        }

        // Visit each product detail page for full info
        console.log(`\nScraping ${products.length} product details...`);
        for (let i = 0; i < products.length; i++) {
            const p = products[i];
            if (!p.URL) continue;
            try {
                const url = p.URL.startsWith('http') ? p.URL : SITE + p.URL;
                await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 });
                await sleep(1000);

                const detail = await page.evaluate(() => {
                    const name = document.querySelector('h1, .product-title, .product-name, [class*="ProductName"], [class*="product-name"]');
                    const price = document.querySelector('.price, .product-price, [class*="price"], [class*="Price"]');
                    const sku = document.querySelector('[class*="sku"], [class*="SKU"], .product-code, [class*="item-number"]');
                    const desc = document.querySelector('.product-description, .description, [class*="description"], [class*="Description"]');
                    const img = document.querySelector('.product-image img, .product-gallery img, .main-image img, [class*="product"] img, img[class*="product"]');

                    let priceText = price ? price.textContent.trim() : '';
                    if (!priceText) {
                        const allText = document.body.innerText;
                        const priceMatch = allText.match(/\$[\d,]+\.?\d*/);
                        if (priceMatch) priceText = priceMatch[0];
                    }

                    // Fall back to page title for name
                    let nameText = name ? name.textContent.trim() : '';
                    if (!nameText || nameText === 'Product') {
                        nameText = document.title.replace(/\s*[-|].*$/, '').trim();
                    }

                    return {
                        name: nameText,
                        price: priceText,
                        sku: sku ? sku.textContent.trim().replace(/^(SKU|Item|#):?\s*/i, '') : '',
                        description: desc ? desc.textContent.trim().substring(0, 500) : '',
                        imageUrl: img ? img.src : ''
                    };
                });

                if (detail.name) p.Name = detail.name;
                if (detail.price) {
                    const m = detail.price.match(/[\d,]+\.?\d*/);
                    if (m) p.Price = parseFloat(m[0].replace(/,/g, ''));
                }
                if (detail.sku) p.SKU = detail.sku;
                if (detail.description) p.Description = detail.description;
                if (detail.imageUrl && !p.ImageURL) p.ImageURL = detail.imageUrl;

                if (i % 10 === 0 && i > 0) console.log(`  ${i}/${products.length} done`);
            } catch (err) {
                console.log(`    Detail error for ${p.Name || p.URL}: ${err.message}`);
            }
        }

    } finally {
        await browser.close();
    }

    return products;
}

async function scrapeProductList(page, category) {
    return page.evaluate((cat, siteUrl) => {
        const items = [];
        function absUrl(href) {
            if (!href) return '';
            if (href.startsWith('http')) return href;
            return siteUrl + (href.startsWith('/') ? '' : '/') + href;
        }

        // Try common product card selectors
        const cards = document.querySelectorAll(
            '.product-card, .product-item, .product, [class*="product-list"] > *, .grid-item, .item-cell, [class*="ProductCard"]'
        );

        for (const card of cards) {
            const link = card.querySelector('a[href]');
            const img = card.querySelector('img');
            const name = card.querySelector('h2, h3, h4, .product-name, .product-title, .name');
            const price = card.querySelector('.price, .product-price, [class*="price"]');

            if (!link && !img && !name) continue;

            let priceVal = '';
            if (price) {
                const m = price.textContent.match(/\$[\d,]+\.?\d*/);
                if (m) priceVal = m[0];
            }

            const nameText = name ? name.textContent.trim() : (img ? img.alt || '' : '');

            items.push({
                Name: nameText || 'Product',
                URL: link ? absUrl(link.getAttribute('href')) : '',
                ImageURL: img ? img.src : '',
                Price: priceVal ? parseFloat(priceVal.replace(/[$,]/g, '')) : null,
                Category: cat || 'Featured',
                SKU: '',
                Description: '',
                InStock: true
            });
        }

        // Fallback: find product links with images
        if (items.length === 0) {
            const links = document.querySelectorAll('a[href*="/product"], a[href*="/item"], a[href*="/store/"]');
            for (const link of links) {
                const img = link.querySelector('img');
                if (!img) continue;
                const href = link.getAttribute('href');
                if (href.includes('/cart') || href.includes('/checkout') || href.includes('/catalog')) continue;
                items.push({
                    Name: img.alt || link.textContent.trim() || 'Product',
                    URL: absUrl(href),
                    ImageURL: img.src || '',
                    Price: null,
                    Category: cat || 'Featured',
                    SKU: '',
                    Description: '',
                    InStock: true
                });
            }
        }

        return items;
    }, category, SITE);
}

async function main() {
    console.log('=== 4 The Field Crawler ===');
    console.log(`${new Date().toISOString()}\n`);

    const products = await crawlCatalog();
    console.log(`\nTotal products found: ${products.length}`);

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

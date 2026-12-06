/**
 * Tools of Marketing Pioneer Merchandise Crawler
 * Scrapes product catalog from toolsofmarketing-pioneer.com (login required)
 * and pushes to Airtable "Merchandise" table.
 *
 * Run via GitHub Actions or: node scripts/crawl-toolsofmarketing.js
 * Requires env vars: AIRTABLE_TOKEN, AIRTABLE_BASE, TOM_EMAIL, TOM_PASSWORD
 */

const { chromium } = require('playwright');

const AT_BASE = process.env.AIRTABLE_BASE || 'app1NuXlsl0KMFbxW';
const AT_TOKEN = process.env.AIRTABLE_TOKEN;
const AT_TABLE = 'Merchandise';
const AT_URL = `https://api.airtable.com/v0/${AT_BASE}/${encodeURIComponent(AT_TABLE)}`;
const SITE = 'https://www.toolsofmarketing-pioneer.com';
const SOURCE = 'Tools of Marketing';

const TOM_EMAIL = process.env.TOM_EMAIL;
const TOM_PASSWORD = process.env.TOM_PASSWORD;

if (!AT_TOKEN) { console.error('AIRTABLE_TOKEN required'); process.exit(1); }
if (!TOM_EMAIL || !TOM_PASSWORD) { console.error('TOM_EMAIL and TOM_PASSWORD required'); process.exit(1); }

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

    // Deduplicate products by key (SKU or Name) — keep last seen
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

    // Batch create in groups of 10
    for (let i = 0; i < toCreate.length; i += 10) {
        const batch = toCreate.slice(i, i + 10);
        await airtableFetch('', { method: 'POST', body: JSON.stringify({ records: batch }) });
        created += batch.length;
        if (i + 10 < toCreate.length) await sleep(250);
    }

    // Batch update in groups of 10 — deduplicate by record ID
    const seenIds = new Set();
    const dedupedUpdates = toUpdate.filter(r => {
        if (seenIds.has(r.id)) return false;
        seenIds.add(r.id);
        return true;
    });
    for (let i = 0; i < dedupedUpdates.length; i += 10) {
        const batch = dedupedUpdates.slice(i, i + 10);
        await airtableFetch('', { method: 'PATCH', body: JSON.stringify({ records: batch }) });
        updated += batch.length;
        if (i + 10 < dedupedUpdates.length) await sleep(250);
    }

    console.log(`  Created: ${created}, Updated: ${updated}`);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Categories will be discovered from page links after login

async function login(page) {
    console.log('Logging in...');
    await page.goto(SITE, { waitUntil: 'networkidle', timeout: 30000 });
    await sleep(3000);

    // Debug: log all input fields on the page
    const inputs = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('input')).map(i => ({
            type: i.type, name: i.name, id: i.id, placeholder: i.placeholder
        }));
    });
    console.log('  Found inputs:', JSON.stringify(inputs));

    // Try multiple selector strategies for the email/username field
    const emailSelectors = [
        'input[type="email"]',
        'input[name*="email" i]',
        'input[name*="user" i]',
        'input[name*="login" i]',
        'input[id*="email" i]',
        'input[id*="user" i]',
        'input[placeholder*="email" i]',
        'input[type="text"]'
    ];
    let emailField = null;
    for (const sel of emailSelectors) {
        const count = await page.locator(sel).count();
        if (count > 0) {
            emailField = sel;
            console.log(`  Email field: ${sel}`);
            break;
        }
    }
    if (!emailField) throw new Error('Could not find email/username field');

    const pwdSelectors = [
        'input[type="password"]',
        'input[name*="pass" i]',
        'input[id*="pass" i]'
    ];
    let pwdField = null;
    for (const sel of pwdSelectors) {
        const count = await page.locator(sel).count();
        if (count > 0) {
            pwdField = sel;
            console.log(`  Password field: ${sel}`);
            break;
        }
    }
    if (!pwdField) throw new Error('Could not find password field');

    await page.fill(emailField, TOM_EMAIL);
    await page.fill(pwdField, TOM_PASSWORD);

    // Click submit
    const submitSelectors = [
        'input[type="submit"]',
        'button[type="submit"]',
        'input[value*="Log" i]',
        'button:has-text("Log In")',
        'button:has-text("Sign In")',
        'input[value*="Sign" i]',
        'button:has-text("Submit")'
    ];
    for (const sel of submitSelectors) {
        const count = await page.locator(sel).count();
        if (count > 0) {
            console.log(`  Submit button: ${sel}`);
            await page.click(sel);
            break;
        }
    }

    await page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
    await sleep(3000);

    // Verify login succeeded
    const hasLogin = await page.locator('input[type="password"]').count();
    if (hasLogin > 0) {
        throw new Error('Login failed — still on login page');
    }
    console.log('  Logged in successfully');
}

async function crawlCatalog() {
    console.log('Launching browser...');
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const products = [];

    try {
        await login(page);

        // Discover category URLs from page links (pattern: /Group/Name-ID.htm)
        const categoryLinks = await page.evaluate((site) => {
            const links = [];
            const seen = new Set();
            const anchors = document.querySelectorAll('a[href*="/Group/"]');
            for (const a of anchors) {
                const href = a.getAttribute('href');
                const text = a.textContent.trim();
                if (!href || !text || seen.has(href)) continue;
                if (href.match(/\/Group\/.*\.htm/i)) {
                    seen.add(href);
                    let fullUrl = href.startsWith('http') ? href : site + href;
                    fullUrl = fullUrl.replace('://toolsofmarketing-pioneer.com', '://www.toolsofmarketing-pioneer.com');
                    links.push({ href: fullUrl, name: text });
                }
            }
            return links;
        }, SITE);

        console.log(`  Found ${categoryLinks.length} categories:`);
        for (const c of categoryLinks) {
            console.log(`    ${c.name} → ${c.href}`);
        }

        // Navigate to each category by URL (not clicking)
        for (const cat of categoryLinks) {
            console.log(`\n  Crawling: ${cat.name}`);
            try {
                await page.goto(cat.href, { waitUntil: 'networkidle', timeout: 30000 });
                await sleep(1000);

                // Handle pagination
                let pageNum = 1;
                let totalForCat = 0;
                while (true) {
                    const prevCount = totalForCat;
                    const pageProducts = await scrapeProductList(page, cat.name);
                    for (const p of pageProducts) {
                        if (!products.find(x => x.URL === p.URL || (x.SKU && x.SKU === p.SKU))) {
                            products.push(p);
                            totalForCat++;
                        }
                    }

                    // Stop if this page added nothing new
                    if (totalForCat === prevCount && pageNum > 1) break;

                    // Check for next page
                    const nextLink = page.locator('a:has-text("Next"), a:has-text(">>"), a[class*="next"], [class*="next-page"]').first();
                    if (await nextLink.count() > 0 && pageNum < 10) {
                        try {
                            await nextLink.click();
                            await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
                            await sleep(1000);
                            pageNum++;
                        } catch (e) {
                            break;
                        }
                    } else {
                        break;
                    }
                }

                console.log(`    Found ${totalForCat} products (${pageNum} pages)`);
            } catch (err) {
                console.log(`    Error: ${err.message}`);
            }
        }

        // Get product details
        console.log(`\nScraping ${products.length} product details...`);
        for (let i = 0; i < products.length; i++) {
            const p = products[i];
            if (!p.URL) continue;
            try {
                let url = p.URL.startsWith('http') ? p.URL : SITE + p.URL;
                url = url.replace('://toolsofmarketing-pioneer.com', '://www.toolsofmarketing-pioneer.com');
                await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => null);
                await page.waitForFunction(() => {
                    const h = document.querySelector('h1, h2, .product-name, [class*="ItemName"]');
                    return h && h.textContent.trim().length > 0;
                }, { timeout: 8000 }).catch(() => null);
                await sleep(1000);

                const detail = await page.evaluate(() => {
                    const name = document.querySelector('h1, h2, .product-name, .product-title, [class*="item-name"], [class*="ItemName"]');
                    const sku = document.querySelector('[class*="sku"], [class*="SKU"], .product-code, .item-number, [class*="ItemNumber"]');
                    const desc = document.querySelector('.product-description, .description, [class*="description"], [class*="Description"]');
                    const img = document.querySelector('.product-image img, .main-image img, .gallery img, [class*="item-image"] img, [class*="ItemImage"] img, img[class*="product"]');

                    // Find ALL prices on the page, pick the highest (the real product price, not shipping/add-on)
                    let priceText = '';
                    const allPriceEls = document.querySelectorAll('.price, .product-price, [class*="price"], [class*="Price"]');
                    let bestPrice = 0;
                    for (const el of allPriceEls) {
                        const m = el.textContent.match(/\$\s*([\d,]+\.?\d*)/);
                        if (m) {
                            const val = parseFloat(m[1].replace(/,/g, ''));
                            if (val > bestPrice) { bestPrice = val; priceText = '$' + m[1]; }
                        }
                    }
                    if (!priceText) {
                        // Scan full page for price patterns, pick highest
                        const allMatches = document.body.innerText.match(/\$\s*[\d,]+\.?\d*/g) || [];
                        for (const pm of allMatches) {
                            const val = parseFloat(pm.replace(/[$,\s]/g, ''));
                            if (val > bestPrice) { bestPrice = val; priceText = pm.trim(); }
                        }
                    }

                    let nameText = name ? name.textContent.trim() : '';
                    const genericNames = ['product', 'product detail', 'product details', 'product page', 'item', 'item detail', 'detail', 'tools of marketing', 'toolsofmarketing'];
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        nameText = document.title.replace(/\s*[-|].*$/, '').trim();
                    }
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        const ogTitle = document.querySelector('meta[property="og:title"]');
                        if (ogTitle) nameText = ogTitle.getAttribute('content') || '';
                    }
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        const crumbs = document.querySelectorAll('[class*="breadcrumb"] a, [class*="Breadcrumb"] a, .breadcrumbs a');
                        if (crumbs.length > 0) nameText = crumbs[crumbs.length - 1].textContent.trim();
                    }
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        const firstImg = document.querySelector('[class*="product"] img, [class*="item"] img, [class*="Item"] img');
                        if (firstImg && firstImg.alt) nameText = firstImg.alt.trim();
                    }
                    // If STILL generic after all fallbacks, return empty so catalog name is kept
                    if (genericNames.includes((nameText || '').toLowerCase())) {
                        nameText = '';
                    }

                    // Scrape product options
                    const options = [];
                    const skipNames = ['qty', 'quantity', 'amount'];

                    const selects = document.querySelectorAll('select');
                    for (const sel of selects) {
                        const labelEl = sel.closest('.form-group, .option-group, .product-option, [class*="option"], [class*="Option"]')?.querySelector('label, .label, legend, [class*="label"], [class*="Label"]');
                        let labelText = labelEl ? labelEl.textContent.trim() : '';
                        if (!labelText) {
                            const prev = sel.previousElementSibling;
                            if (prev && (prev.tagName === 'LABEL' || prev.tagName === 'SPAN' || prev.tagName === 'DIV')) {
                                labelText = prev.textContent.trim();
                            }
                        }
                        if (!labelText) labelText = sel.getAttribute('aria-label') || sel.name || sel.id || '';
                        labelText = labelText.replace(/\s*\*?\s*required\s*$/i, '').replace(/[:\s*]+$/, '').trim();
                        if (skipNames.some(s => labelText.toLowerCase().includes(s))) continue;
                        if (!labelText) continue;
                        const values = [];
                        for (const opt of sel.options) {
                            const val = opt.textContent.trim();
                            if (opt.value && opt.value !== '' && val && !opt.disabled && !val.toLowerCase().startsWith('select') && !val.toLowerCase().startsWith('choose')) {
                                values.push(val);
                            }
                        }
                        if (values.length > 0) {
                            options.push({ name: labelText, values });
                        }
                    }

                    const radioGroups = new Map();
                    const radios = document.querySelectorAll('input[type="radio"]');
                    for (const r of radios) {
                        const gName = r.name || r.id;
                        if (!gName || skipNames.some(s => gName.toLowerCase().includes(s))) continue;
                        if (!radioGroups.has(gName)) radioGroups.set(gName, { label: '', values: [] });
                        const group = radioGroups.get(gName);
                        const lbl = document.querySelector('label[for="' + r.id + '"]');
                        const val = lbl ? lbl.textContent.trim() : r.value;
                        if (val && !group.values.includes(val)) group.values.push(val);
                        if (!group.label) {
                            const container = r.closest('.form-group, .option-group, .product-option, fieldset, [class*="option"], [class*="Option"]');
                            const legend = container?.querySelector('legend, label:first-child, .label, [class*="label"], [class*="Label"]');
                            if (legend && legend !== lbl) group.label = legend.textContent.trim().replace(/[:\s*]+$/, '');
                        }
                    }
                    for (const [gName, group] of radioGroups) {
                        if (group.values.length > 0) {
                            options.push({ name: group.label || gName, values: group.values });
                        }
                    }

                    const swatchContainers = document.querySelectorAll('[class*="swatch"], [class*="color"], [class*="Color"]');
                    for (const container of swatchContainers) {
                        const swatches = container.querySelectorAll('button, a, [class*="swatch-item"], [class*="color-option"]');
                        if (swatches.length < 2) continue;
                        const values = [];
                        for (const sw of swatches) {
                            const val = sw.getAttribute('title') || sw.getAttribute('aria-label') || sw.getAttribute('data-color') || sw.textContent.trim();
                            if (val && !values.includes(val)) values.push(val);
                        }
                        if (values.length > 0 && !options.find(o => o.name.toLowerCase() === 'color')) {
                            options.push({ name: 'Color', values });
                        }
                    }

                    const allImages = [];
                    const imgEls = document.querySelectorAll(
                        '.product-image img, .product-gallery img, .gallery img, ' +
                        '[class*="product"] img, [class*="thumbnail"] img, [class*="carousel"] img, ' +
                        '[class*="ItemImage"] img, [class*="slider"] img, [class*="lightbox"] img, ' +
                        '[class*="zoom"] img, [class*="alternate"] img, [class*="variant"] img, ' +
                        'a[data-image] img, a[data-zoom] img, [data-src]'
                    );
                    const seenSrc = new Set();
                    for (const im of imgEls) {
                        const srcs = [
                            im.getAttribute('data-zoom-image'),
                            im.getAttribute('data-large'),
                            im.getAttribute('data-full'),
                            im.getAttribute('data-src'),
                            im.src
                        ].filter(Boolean);
                        for (const src of srcs) {
                            if (src && !seenSrc.has(src) && !src.includes('placeholder') && !src.includes('logo') && !src.includes('icon') && !src.includes('spinner')) {
                                seenSrc.add(src);
                                allImages.push(src);
                                break;
                            }
                        }
                    }
                    const imgLinks = document.querySelectorAll('a[href$=".jpg"], a[href$=".png"], a[href$=".webp"], a[href$=".jpeg"]');
                    for (const a of imgLinks) {
                        const href = a.getAttribute('href');
                        if (href && !seenSrc.has(href) && !href.includes('logo') && !href.includes('icon')) {
                            seenSrc.add(href);
                            allImages.push(href.startsWith('http') ? href : window.location.origin + href);
                        }
                    }

                    return {
                        name: nameText,
                        price: priceText,
                        sku: sku ? sku.textContent.trim().replace(/^(SKU|Item|#):?\s*/i, '') : '',
                        description: desc ? desc.textContent.trim().substring(0, 500) : '',
                        imageUrl: img ? img.src : '',
                        options: options,
                        images: allImages
                    };
                });

                if (detail.name) p.Name = detail.name;
                if (detail.price) {
                    const m = detail.price.match(/[\d,]+\.?\d*/);
                    if (m) p.Price = parseFloat(m[0].replace(/,/g, ''));
                }
                if (detail.sku) p.SKU = detail.sku;
                if (detail.description) p.Description = detail.description;

                // Collect all images — start with what the page shows
                const allImgs = detail.images && detail.images.length > 0 ? [...detail.images] : (detail.imageUrl ? [detail.imageUrl] : []);

                // Cycle through Color dropdown to capture per-color images
                const colorOpt = (detail.options || []).find(o => /color|colour/i.test(o.name));
                if (colorOpt && colorOpt.values.length > 1) {
                    const selects = await page.$$('select');
                    for (const selHandle of selects) {
                        const isColor = await selHandle.evaluate(sel => {
                            const container = sel.closest('div, fieldset, td, tr, .form-group');
                            if (!container) return false;
                            const lbl = container.querySelector('label, legend, span');
                            if (lbl && /color|colour/i.test(lbl.textContent)) return true;
                            return /color|colour/i.test(sel.name || '') || /color|colour/i.test(sel.id || '');
                        });
                        if (!isColor) continue;

                        for (const colorVal of colorOpt.values) {
                            try {
                                await selHandle.selectOption({ label: colorVal });
                                await sleep(800);
                                const newImg = await page.evaluate(() => {
                                    const img = document.querySelector('.product-image img, [class*="product"] img, [class*="Item"] img, [class*="item"] img');
                                    return img ? img.src : '';
                                });
                                if (newImg && !allImgs.includes(newImg) && !newImg.includes('logo') && !newImg.includes('icon') && !newImg.includes('badge')) {
                                    allImgs.push(newImg);
                                }
                            } catch (e) { /* color option failed */ }
                        }
                        break;
                    }
                }

                if (allImgs.length > 0) {
                    p.ImageURL = allImgs[0];
                    p.Images = JSON.stringify(allImgs);
                }
                if (detail.options && detail.options.length > 0) p.Options = JSON.stringify(detail.options);

                if (i % 10 === 0 && i > 0) console.log(`  ${i}/${products.length} done`);
            } catch (err) {
                console.log(`    Detail error: ${err.message}`);
            }
        }

    } finally {
        await browser.close();
    }

    return products;
}

async function scrapeProductList(page, category) {
    return page.evaluate(({ cat, siteUrl }) => {
        const items = [];
        const seen = new Set();
        function absUrl(href) {
            if (!href) return '';
            if (href.startsWith('http')) return href;
            return siteUrl + (href.startsWith('/') ? '' : '/') + href;
        }

        const cards = document.querySelectorAll(
            '.product, .product-card, .product-item, [class*="product-list"] > *, ' +
            '.grid-item, .item-cell, td[class*="product"], .category-product, ' +
            '[class*="Item"], [class*="item-row"], [class*="ItemRow"], ' +
            'table.items tr, .items-list > *, [class*="group-item"]'
        );

        for (const card of cards) {
            const link = card.querySelector('a[href]');
            const img = card.querySelector('img');
            const name = card.querySelector('h2, h3, h4, .product-name, .name, strong, [class*="ItemName"], [class*="item-name"]');
            const price = card.querySelector('.price, [class*="price"], [class*="Price"]');

            if (!link && !img && !name) continue;

            const href = link ? link.getAttribute('href') : '';
            if (href && seen.has(href)) continue;
            if (href) seen.add(href);

            let priceVal = '';
            if (price) {
                const m = price.textContent.match(/\$[\d,]+\.?\d*/);
                if (m) priceVal = m[0];
            }

            items.push({
                Name: name ? name.textContent.trim() : (img ? img.alt || '' : ''),
                URL: absUrl(href),
                ImageURL: img ? img.src : '',
                Price: priceVal ? parseFloat(priceVal.replace(/[$,]/g, '')) : null,
                Category: cat || '',
                SKU: '',
                Description: '',
                InStock: true
            });
        }

        // Fallback
        if (items.length === 0) {
            const navPages = ['about', 'contact', 'account', 'login', 'register', 'faq', 'help', 'privacy', 'terms', 'go-custom', 'gocustom', 'custom'];
            const links = document.querySelectorAll('a[href*="product"], a[href*="item"], a[href*="Item"], a[href*=".htm"]');
            for (const link of links) {
                const href = link.getAttribute('href');
                if (!href || seen.has(href)) continue;
                if (href.includes('/Group/') || href.includes('/cart') || href.includes('/checkout')) continue;
                const hrefLower = href.toLowerCase();
                if (navPages.some(n => hrefLower.includes(n))) continue;
                const img = link.querySelector('img');
                const text = link.textContent.trim();
                if (!img && !text) continue;
                seen.add(href);
                items.push({
                    Name: img ? (img.alt || text || '') : text,
                    URL: absUrl(href),
                    ImageURL: img ? img.src : '',
                    Price: null,
                    Category: cat || '',
                    SKU: '',
                    Description: '',
                    InStock: true
                });
            }
        }

        return items;
    }, { cat: category, siteUrl: SITE });
}

async function main() {
    console.log('=== Tools of Marketing Crawler ===');
    console.log(`${new Date().toISOString()}\n`);

    const products = await crawlCatalog();
    console.log(`\nTotal products found: ${products.length}`);

    if (products.length === 0) {
        console.log('No products found. Login may have failed or site structure changed.');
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

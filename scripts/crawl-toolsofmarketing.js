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
            const debug = i < 3;
            try {
                let url = p.URL.startsWith('http') ? p.URL : SITE + p.URL;
                url = url.replace('://toolsofmarketing-pioneer.com', '://www.toolsofmarketing-pioneer.com');
                if (debug) console.log(`\n  [DEBUG #${i}] Loading: ${url}`);
                await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch(e => {
                    if (debug) console.log(`  [DEBUG] goto error: ${e.message}`);
                });
                await page.waitForFunction(() => {
                    const h = document.querySelector('h1, h2, .product-name, [class*="ItemName"]');
                    return h && h.textContent.trim().length > 0;
                }, { timeout: 8000 }).catch(() => {
                    if (debug) console.log('  [DEBUG] heading wait timed out');
                });
                await sleep(1000);

                // Debug dump for first 3 products
                if (debug) {
                    const audit = await page.evaluate(() => {
                        const r = {};
                        r.title = document.title;
                        r.url = location.href;
                        r.headings = Array.from(document.querySelectorAll('h1,h2,h3,h4')).map(h => `<${h.tagName} class="${h.className}"> ${h.textContent.trim().substring(0,100)}`);
                        r.selects = Array.from(document.querySelectorAll('select')).map(s => ({
                            name: s.name, id: s.id,
                            siblings: s.parentElement ? Array.from(s.parentElement.children).map(c => `<${c.tagName}> ${c.textContent.trim().substring(0,40)}`).slice(0,5) : [],
                            options: Array.from(s.options).map(o => o.textContent.trim()).slice(0,15)
                        }));
                        r.imgs = Array.from(document.querySelectorAll('img')).filter(i => i.src && !i.src.includes('data:image/gif')).map(i => ({
                            src: i.src.substring(0,120), w: i.naturalWidth, cls: i.className
                        })).slice(0,10);
                        r.priceInText = (document.body.innerText.match(/\$\s*[\d,]+\.?\d*/g) || []).slice(0,10);
                        r.htmlSnippet = document.body.innerHTML.substring(0, 4000);
                        return r;
                    });
                    console.log(`  [DEBUG] Title: ${audit.title}`);
                    console.log(`  [DEBUG] Headings: ${JSON.stringify(audit.headings)}`);
                    console.log(`  [DEBUG] Selects: ${JSON.stringify(audit.selects)}`);
                    console.log(`  [DEBUG] Images: ${JSON.stringify(audit.imgs)}`);
                    console.log(`  [DEBUG] Prices in text: ${JSON.stringify(audit.priceInText)}`);
                    console.log(`  [DEBUG] HTML (4000): ${audit.htmlSnippet}`);
                }

                const detail = await page.evaluate(() => {
                    // ---- NAME ----
                    let nameText = '';
                    const nameSelectors = ['h1', 'h2', '.product-name', '.product-title', '[class*="ItemName"]', '[class*="item-name"]', '[class*="ProductName"]'];
                    for (const sel of nameSelectors) {
                        const el = document.querySelector(sel);
                        if (el && el.textContent.trim().length > 2) { nameText = el.textContent.trim(); break; }
                    }
                    const genericNames = ['product', 'product detail', 'product details', 'product page', 'item', 'item detail', 'detail', 'tools of marketing', 'toolsofmarketing', 'toolsofmarketing-pioneer.com'];
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        const ogTitle = document.querySelector('meta[property="og:title"]');
                        if (ogTitle) nameText = ogTitle.getAttribute('content') || '';
                    }
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        nameText = document.title.replace(/\s*[-|–—].*$/, '').trim();
                    }
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        const crumbs = document.querySelectorAll('[class*="breadcrumb"] a, [class*="Breadcrumb"] a');
                        if (crumbs.length > 0) nameText = crumbs[crumbs.length - 1].textContent.trim();
                    }
                    if (!nameText || genericNames.includes(nameText.toLowerCase())) {
                        const firstImg = document.querySelector('img[alt]');
                        if (firstImg && firstImg.alt && firstImg.alt.length > 3 && !genericNames.includes(firstImg.alt.toLowerCase())) nameText = firstImg.alt.trim();
                    }
                    if (genericNames.includes((nameText || '').toLowerCase())) nameText = '';

                    // ---- PRICE ----
                    let bestPrice = 0; let priceText = '';
                    const priceEls = document.querySelectorAll('.price, .product-price, [class*="price"], [class*="Price"]');
                    for (const el of priceEls) {
                        const m = el.textContent.match(/\$\s*([\d,]+\.?\d*)/);
                        if (m) { const v = parseFloat(m[1].replace(/,/g,'')); if (v > bestPrice && v < 50000) { bestPrice = v; priceText = '$'+m[1]; }}
                    }
                    if (!priceText) {
                        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                        let node;
                        while ((node = walker.nextNode())) {
                            const m = node.textContent.match(/\$\s*([\d,]+\.\d{2})/);
                            if (m) { const v = parseFloat(m[1].replace(/,/g,'')); if (v > bestPrice && v < 50000) { bestPrice = v; priceText = '$'+m[1]; }}
                        }
                    }
                    if (!priceText) {
                        const allMatches = document.body.innerText.match(/\$\s*[\d,]+\.\d{2}/g) || [];
                        for (const pm of allMatches) { const v = parseFloat(pm.replace(/[$,\s]/g,'')); if (v > bestPrice && v < 50000) { bestPrice = v; priceText = pm.trim(); }}
                    }

                    // ---- SKU ----
                    let skuText = '';
                    const skuEl = document.querySelector('[class*="sku"], [class*="SKU"], .product-code, [class*="ItemNumber"], [class*="item-number"]');
                    if (skuEl) skuText = skuEl.textContent.trim().replace(/^(SKU|Item|#):?\s*/i, '');

                    // ---- DESCRIPTION ----
                    const descEl = document.querySelector('.product-description, .description, [class*="description"], [class*="Description"]');
                    const description = descEl ? descEl.textContent.trim().substring(0, 500) : '';

                    // ---- OPTIONS ----
                    const options = [];
                    const skipNames = ['qty', 'quantity', 'amount', 'order quantity'];
                    const selects = document.querySelectorAll('select');
                    for (const sel of selects) {
                        let labelText = '';
                        if (sel.getAttribute('aria-label')) labelText = sel.getAttribute('aria-label');
                        if (!labelText && sel.id) { const lbl = document.querySelector('label[for="'+sel.id+'"]'); if (lbl) labelText = lbl.textContent.trim(); }
                        if (!labelText) {
                            let prev = sel.previousElementSibling;
                            while (prev && !labelText) { const t = prev.textContent.trim(); if (t.length > 0 && t.length < 50) { labelText = t; break; } prev = prev.previousElementSibling; }
                        }
                        if (!labelText && sel.parentElement) {
                            for (const child of sel.parentElement.children) { if (child === sel) break; const t = child.textContent.trim(); if (t && t.length < 50) { labelText = t; break; } }
                        }
                        if (!labelText) {
                            const container = sel.closest('div, fieldset, td, .form-group, [class*="option"]');
                            if (container) { const lbl = container.querySelector('label, legend'); if (lbl && !lbl.contains(sel)) labelText = lbl.textContent.trim(); }
                        }
                        if (!labelText) labelText = sel.name || sel.id || '';
                        labelText = labelText.replace(/\s*\*?\s*required\s*$/i, '').replace(/[:\s*]+$/, '').trim();
                        if (skipNames.some(s => labelText.toLowerCase().includes(s))) continue;
                        if (!labelText) continue;
                        const values = [];
                        for (const opt of sel.options) {
                            const val = opt.textContent.trim();
                            if (opt.value && opt.value !== '' && val && !opt.disabled && !val.toLowerCase().startsWith('select') && !val.toLowerCase().startsWith('choose') && !val.toLowerCase().startsWith('--') && val !== '-') values.push(val);
                        }
                        if (values.length > 0) options.push({ name: labelText, values });
                    }

                    const radioGroups = new Map();
                    const radios = document.querySelectorAll('input[type="radio"]');
                    for (const r of radios) {
                        const gName = r.name || r.id;
                        if (!gName || skipNames.some(s => gName.toLowerCase().includes(s))) continue;
                        if (!radioGroups.has(gName)) radioGroups.set(gName, { label: '', values: [] });
                        const group = radioGroups.get(gName);
                        const lbl = document.querySelector('label[for="'+r.id+'"]');
                        const val = lbl ? lbl.textContent.trim() : r.value;
                        if (val && !group.values.includes(val)) group.values.push(val);
                        if (!group.label) {
                            const container = r.closest('.form-group, .option-group, fieldset, [class*="option"]');
                            const legend = container?.querySelector('legend, label:first-child, .label');
                            if (legend && legend !== lbl) group.label = legend.textContent.trim().replace(/\s*\*?\s*required\s*$/i, '').replace(/[:\s*]+$/, '');
                        }
                    }
                    for (const [gName, group] of radioGroups) { if (group.values.length > 0) options.push({ name: group.label || gName, values: group.values }); }

                    const swatchContainers = document.querySelectorAll('[class*="swatch"], [class*="color"], [class*="Color"]');
                    for (const container of swatchContainers) {
                        const swatches = container.querySelectorAll('button, a, [class*="swatch-item"], [class*="color-option"]');
                        if (swatches.length < 2) continue;
                        const values = [];
                        for (const sw of swatches) { const val = sw.getAttribute('title') || sw.getAttribute('aria-label') || sw.getAttribute('data-color') || sw.textContent.trim(); if (val && !values.includes(val)) values.push(val); }
                        if (values.length > 0 && !options.find(o => o.name.toLowerCase() === 'color')) options.push({ name: 'Color', values });
                    }

                    // ---- IMAGES ----
                    const allImages = []; const seenSrc = new Set();
                    const imgEls = document.querySelectorAll('img');
                    for (const im of imgEls) {
                        const srcs = [im.getAttribute('data-zoom-image'), im.getAttribute('data-large'), im.getAttribute('data-full'), im.getAttribute('data-src'), im.src].filter(Boolean);
                        for (const src of srcs) {
                            if (src && !seenSrc.has(src) && !src.includes('placeholder') && !src.includes('logo') && !src.includes('icon') && !src.includes('spinner') && !src.includes('badge') && !src.includes('data:image/gif') && (im.naturalWidth > 50 || !im.complete)) {
                                seenSrc.add(src); allImages.push(src); break;
                            }
                        }
                    }
                    const imgLinks = document.querySelectorAll('a[href$=".jpg"], a[href$=".png"], a[href$=".webp"], a[href$=".jpeg"]');
                    for (const a of imgLinks) { const href = a.getAttribute('href'); if (href && !seenSrc.has(href) && !href.includes('logo') && !href.includes('icon')) { seenSrc.add(href); allImages.push(href.startsWith('http') ? href : window.location.origin + href); }}

                    const mainImg = document.querySelector('.product-image img, .main-image img, [class*="ItemImage"] img, [class*="product"] img, img');
                    const imageUrl = mainImg && mainImg.src && !mainImg.src.includes('data:image/gif') ? mainImg.src : (allImages[0] || '');

                    return { name: nameText, price: priceText, sku: skuText, description, imageUrl, options, images: allImages };
                });

                if (debug) {
                    console.log(`  [DEBUG] Extracted — name: "${detail.name}" | price: "${detail.price}" | sku: "${detail.sku}"`);
                    console.log(`  [DEBUG] Options: ${JSON.stringify(detail.options)}`);
                    console.log(`  [DEBUG] Images: ${detail.images.length} found`);
                }

                if (detail.name) p.Name = detail.name;
                if (detail.price) { const m = detail.price.match(/[\d,]+\.?\d*/); if (m) p.Price = parseFloat(m[0].replace(/,/g, '')); }
                if (detail.sku) p.SKU = detail.sku;
                if (detail.description) p.Description = detail.description;

                const allImgs = detail.images && detail.images.length > 0 ? [...detail.images] : (detail.imageUrl ? [detail.imageUrl] : []);

                // Cycle through Color dropdown for per-color images
                const colorOpt = (detail.options || []).find(o => /color|colour/i.test(o.name));
                if (colorOpt && colorOpt.values.length > 1) {
                    if (debug) console.log(`  [DEBUG] Cycling ${colorOpt.values.length} colors`);
                    const selects = await page.$$('select');
                    for (const selHandle of selects) {
                        const isColor = await selHandle.evaluate(sel => {
                            const container = sel.closest('div, fieldset, td, tr, form');
                            if (!container) return /color|colour/i.test(sel.name || '') || /color|colour/i.test(sel.id || '');
                            return /color|colour/i.test(container.textContent.substring(0, 200)) || /color|colour/i.test(sel.name || '') || /color|colour/i.test(sel.id || '');
                        });
                        if (!isColor) continue;
                        for (const colorVal of colorOpt.values) {
                            try {
                                await selHandle.selectOption({ label: colorVal });
                                await sleep(800);
                                const newImg = await page.evaluate(() => {
                                    const imgs = document.querySelectorAll('img');
                                    for (const img of imgs) { if (img.src && img.naturalWidth > 100 && !img.src.includes('logo') && !img.src.includes('icon') && !img.src.includes('badge') && !img.src.includes('data:image')) return img.src; }
                                    return '';
                                });
                                if (newImg && !allImgs.includes(newImg)) allImgs.push(newImg);
                            } catch (e) { if (debug) console.log(`  [DEBUG] Color "${colorVal}" failed: ${e.message}`); }
                        }
                        break;
                    }
                }

                if (allImgs.length > 0) { p.ImageURL = allImgs[0]; p.Images = JSON.stringify(allImgs); }
                if (detail.options && detail.options.length > 0) p.Options = JSON.stringify(detail.options);

                if (debug) console.log(`  [DEBUG] Final — Name: "${p.Name}" | Price: ${p.Price} | Options: ${p.Options ? 'YES' : 'NO'} | Images: ${allImgs.length}`);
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

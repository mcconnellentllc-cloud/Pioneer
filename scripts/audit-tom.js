/**
 * TOM Page Structure Audit
 * Logs in, visits catalog + one product detail page and dumps DOM structure.
 * Run via GitHub Actions with audit-tom option.
 */
const { chromium } = require('playwright');

const SITE = 'https://www.toolsofmarketing-pioneer.com';
const TOM_EMAIL = process.env.TOM_EMAIL;
const TOM_PASSWORD = process.env.TOM_PASSWORD;

if (!TOM_EMAIL || !TOM_PASSWORD) { console.error('TOM_EMAIL and TOM_PASSWORD required'); process.exit(1); }

async function main() {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    // ===== LOGIN =====
    console.log('=== LOGIN ===');
    await page.goto(SITE, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(3000);

    console.log('Login page URL:', page.url());
    console.log('Login page title:', await page.title());

    // Find form fields
    const inputs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('input')).map(i => ({
            type: i.type, name: i.name, id: i.id, placeholder: i.placeholder
        }))
    );
    console.log('Input fields:', JSON.stringify(inputs));

    // Login
    const emailSel = await page.$('input[type="email"]') ? 'input[type="email"]' :
                     await page.$('input[name*="email" i]') ? 'input[name*="email" i]' :
                     await page.$('input[type="text"]') ? 'input[type="text"]' : null;
    const pwdSel = 'input[type="password"]';

    if (emailSel) {
        await page.fill(emailSel, TOM_EMAIL);
        await page.fill(pwdSel, TOM_PASSWORD);
        const submit = await page.$('input[type="submit"]') || await page.$('button[type="submit"]');
        if (submit) await submit.click();
        await page.waitForNavigation({ waitUntil: 'networkidle', timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(3000);
    }

    const stillLogin = await page.$('input[type="password"]');
    console.log('Login result:', stillLogin ? 'FAILED — still on login page' : 'SUCCESS');
    console.log('Post-login URL:', page.url());

    // ===== DISCOVER CATEGORIES =====
    console.log('\n=== CATEGORIES ===');
    const categories = await page.evaluate(() =>
        Array.from(document.querySelectorAll('a[href*="/Group/"]')).map(a => ({
            href: a.getAttribute('href'),
            text: a.textContent.trim()
        }))
    );
    console.log('Category links:', JSON.stringify(categories, null, 2));

    // ===== FIRST CATEGORY PAGE =====
    if (categories.length > 0) {
        let catUrl = categories[0].href;
        if (!catUrl.startsWith('http')) catUrl = SITE + catUrl;
        catUrl = catUrl.replace('://toolsofmarketing-pioneer.com', '://www.toolsofmarketing-pioneer.com');

        console.log('\n=== CATEGORY PAGE:', categories[0].text, '===');
        console.log('URL:', catUrl);
        await page.goto(catUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(e => console.log('Error:', e.message));
        await page.waitForTimeout(2000);

        console.log('Final URL:', page.url());

        const catData = await page.evaluate(() => {
            const data = {};
            // Product-like selectors
            const selectors = [
                '.product', '.product-card', '.product-item', '[class*="product"]',
                '[class*="Product"]', '[class*="Item"]', '[class*="item"]',
                '[class*="group-item"]', '[class*="card"]', 'table tr',
                'td a[href*=".htm"]', 'a[href*="product"]', 'a[href*="Product"]',
                'a[href*="Item"]', 'a[href*=".htm"]'
            ];
            data.selectorCounts = {};
            for (const sel of selectors) {
                const c = document.querySelectorAll(sel).length;
                if (c > 0) data.selectorCounts[sel] = c;
            }

            // All links on page
            data.links = Array.from(document.querySelectorAll('a')).filter(a => {
                const h = (a.getAttribute('href') || '');
                return h.includes('.htm') && !h.includes('/Group/') && !h.includes('login') && !h.includes('account');
            }).slice(0, 10).map(a => ({
                href: a.getAttribute('href'),
                text: a.textContent.trim().substring(0, 80),
                hasImg: !!a.querySelector('img')
            }));

            data.htmlSnippet = document.body.innerHTML.substring(0, 5000);
            return data;
        });

        console.log('Selector counts:', JSON.stringify(catData.selectorCounts, null, 2));
        console.log('Product links:', JSON.stringify(catData.links, null, 2));
        console.log('\n--- CATEGORY HTML (first 5000) ---');
        console.log(catData.htmlSnippet);
        console.log('--- END ---');

        // ===== PRODUCT DETAIL PAGE =====
        let productUrl = null;
        if (catData.links.length > 0) {
            productUrl = catData.links[0].href;
        }
        if (productUrl) {
            if (!productUrl.startsWith('http')) productUrl = SITE + productUrl;
            productUrl = productUrl.replace('://toolsofmarketing-pioneer.com', '://www.toolsofmarketing-pioneer.com');

            console.log('\n=== PRODUCT DETAIL PAGE ===');
            console.log('URL:', productUrl);
            await page.goto(productUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(e => console.log('Error:', e.message));
            await page.waitForTimeout(3000);

            console.log('Final URL:', page.url());

            const detailData = await page.evaluate(() => {
                const data = {};
                data.pageTitle = document.title;

                data.headings = Array.from(document.querySelectorAll('h1, h2, h3, h4')).map(h => ({
                    tag: h.tagName, text: h.textContent.trim().substring(0, 150), classes: h.className
                }));

                const bodyText = document.body.innerText;
                data.priceMatches = (bodyText.match(/\$\s*[\d,]+\.?\d*/g) || []).slice(0, 10);

                data.selects = Array.from(document.querySelectorAll('select')).map(sel => {
                    const container = sel.closest('div, fieldset, td, form');
                    let labelText = '';
                    if (container) {
                        const lbl = container.querySelector('label, legend, span');
                        if (lbl && !lbl.querySelector('select')) labelText = lbl.textContent.trim();
                    }
                    let prev = sel.previousElementSibling;
                    return {
                        name: sel.name, id: sel.id, className: sel.className,
                        label: labelText,
                        prevSibling: prev ? prev.textContent.trim().substring(0, 50) : '',
                        options: Array.from(sel.options).map(o => ({ text: o.textContent.trim(), value: o.value })),
                        containerHTML: container ? container.outerHTML.substring(0, 600) : ''
                    };
                });

                data.images = Array.from(document.querySelectorAll('img')).filter(i =>
                    i.src && !i.src.includes('data:') && !i.src.includes('spinner')
                ).map(i => ({
                    src: i.src.substring(0, 200), alt: (i.alt || '').substring(0, 80),
                    w: i.naturalWidth, h: i.naturalHeight,
                    classes: i.className, parentClasses: (i.parentElement?.className || '').substring(0, 80)
                }));

                data.htmlSnippet = document.body.innerHTML.substring(0, 8000);
                return data;
            });

            console.log('Headings:', JSON.stringify(detailData.headings, null, 2));
            console.log('Price matches:', detailData.priceMatches);
            console.log('Selects:', JSON.stringify(detailData.selects, null, 2));
            console.log('Images:', JSON.stringify(detailData.images, null, 2));
            console.log('\n--- DETAIL HTML (first 8000) ---');
            console.log(detailData.htmlSnippet);
            console.log('--- END ---');
        }
    }

    await browser.close();
    console.log('\nAudit complete.');
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });

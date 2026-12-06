/**
 * 4TF Page Structure Audit
 * Visits catalog + one product detail page and dumps the actual DOM structure
 * so we can fix crawler selectors. Run via GitHub Actions.
 */
const { chromium } = require('playwright');

const SITE = 'https://4thefield.pioneer.com';

async function main() {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    // ===== CATALOG PAGE =====
    console.log('=== CATALOG PAGE ===');
    await page.goto(`${SITE}/store/catalog`, { waitUntil: 'networkidle', timeout: 60000 }).catch(e => console.log('Goto error:', e.message));
    await page.waitForTimeout(5000);

    console.log('Title:', await page.title());
    console.log('URL:', page.url());

    const catalogData = await page.evaluate(() => {
        const data = {};

        // All links containing /store/ or /product/
        data.productLinks = Array.from(document.querySelectorAll('a')).filter(a => {
            const h = a.getAttribute('href') || '';
            return h.includes('/store/') || h.includes('/product') || h.includes('FTF');
        }).slice(0, 10).map(a => ({
            href: a.getAttribute('href'),
            text: a.textContent.trim().substring(0, 80),
            hasImg: !!a.querySelector('img'),
            imgAlt: a.querySelector('img')?.alt?.substring(0, 50) || ''
        }));

        // All elements with product-related classes
        const productSelectors = [
            '.product-card', '.product-item', '.product', '.grid-item', '.item-cell',
            '[class*="product"]', '[class*="Product"]', '[class*="catalog"]', '[class*="Catalog"]',
            '[class*="item"]', '[class*="Item"]', '[class*="card"]', '[class*="Card"]',
            '[class*="grid"]', '[class*="Grid"]', '[class*="store"]', '[class*="Store"]'
        ];
        data.selectorCounts = {};
        for (const sel of productSelectors) {
            const count = document.querySelectorAll(sel).length;
            if (count > 0) data.selectorCounts[sel] = count;
        }

        // Body's direct children structure
        data.bodyChildren = Array.from(document.body.children).slice(0, 10).map(el => ({
            tag: el.tagName,
            id: el.id,
            classes: el.className.substring(0, 100),
            childCount: el.children.length
        }));

        // All images on page
        data.imageCount = document.querySelectorAll('img').length;
        data.firstImages = Array.from(document.querySelectorAll('img')).slice(0, 5).map(img => ({
            src: (img.src || '').substring(0, 150),
            alt: (img.alt || '').substring(0, 80),
            classes: img.className,
            parentTag: img.parentElement?.tagName,
            parentClasses: (img.parentElement?.className || '').substring(0, 80)
        }));

        // Dump first 5000 chars of inner HTML for manual inspection
        data.htmlSnippet = document.body.innerHTML.substring(0, 5000);

        return data;
    });

    console.log('\nProduct links found:', catalogData.productLinks.length);
    console.log(JSON.stringify(catalogData.productLinks, null, 2));
    console.log('\nSelector counts:', JSON.stringify(catalogData.selectorCounts, null, 2));
    console.log('\nBody children:', JSON.stringify(catalogData.bodyChildren, null, 2));
    console.log('\nImage count:', catalogData.imageCount);
    console.log('First images:', JSON.stringify(catalogData.firstImages, null, 2));
    console.log('\n--- HTML SNIPPET (first 5000 chars) ---');
    console.log(catalogData.htmlSnippet);
    console.log('--- END HTML SNIPPET ---');

    // ===== FIND A PRODUCT URL =====
    let productUrl = null;
    if (catalogData.productLinks.length > 0) {
        productUrl = catalogData.productLinks[0].href;
    }
    if (!productUrl) {
        // Try to find any link that looks like a product
        productUrl = await page.evaluate(() => {
            const a = document.querySelector('a[href*="FTF"], a[href*="/product/"], a[href*="/item/"]');
            return a ? a.getAttribute('href') : null;
        });
    }

    if (!productUrl) {
        console.log('\nNO PRODUCT URL FOUND — trying known product FTF500165');
        productUrl = '/store/product/FTF500165';
    }

    // ===== PRODUCT DETAIL PAGE =====
    const fullUrl = productUrl.startsWith('http') ? productUrl : SITE + productUrl;
    console.log('\n\n=== PRODUCT DETAIL PAGE ===');
    console.log('URL:', fullUrl);
    await page.goto(fullUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(e => console.log('Goto error:', e.message));

    // Wait for content
    await page.waitForFunction(() => {
        const h1 = document.querySelector('h1');
        return h1 && h1.textContent.trim().length > 0;
    }, { timeout: 10000 }).catch(() => console.log('h1 wait timed out'));
    await page.waitForTimeout(2000);

    const detailData = await page.evaluate(() => {
        const data = {};

        data.pageTitle = document.title;
        data.url = window.location.href;

        // All headings
        data.headings = Array.from(document.querySelectorAll('h1, h2, h3, h4')).map(h => ({
            tag: h.tagName,
            text: h.textContent.trim().substring(0, 150),
            classes: h.className,
            id: h.id
        }));

        // Price: check for $ anywhere in page text
        const bodyText = document.body.innerText;
        data.priceMatches = (bodyText.match(/\$\s*[\d,]+\.?\d*/g) || []).slice(0, 10);

        // Elements with price-related classes
        data.priceElements = Array.from(document.querySelectorAll('[class*="price"], [class*="Price"]')).map(el => ({
            tag: el.tagName,
            text: el.textContent.trim().substring(0, 100),
            classes: el.className,
            html: el.outerHTML.substring(0, 300)
        }));

        // SELECT dropdowns — full detail
        data.selects = Array.from(document.querySelectorAll('select')).map(sel => {
            // Walk up to find label
            let labelText = '';
            const container = sel.closest('div, fieldset, td, form');
            if (container) {
                const labels = container.querySelectorAll('label, legend, span, div');
                for (const lbl of labels) {
                    const t = lbl.textContent.trim();
                    if (t && t.length < 50 && lbl !== sel.parentElement && !lbl.querySelector('select')) {
                        labelText = t;
                        break;
                    }
                }
            }
            // Also check previous siblings
            let prev = sel.previousElementSibling;
            let prevLabel = '';
            if (prev) prevLabel = prev.textContent.trim().substring(0, 50);

            return {
                name: sel.name,
                id: sel.id,
                className: sel.className,
                labelFromContainer: labelText,
                prevSiblingText: prevLabel,
                ariaLabel: sel.getAttribute('aria-label'),
                optionCount: sel.options.length,
                options: Array.from(sel.options).map(o => ({
                    text: o.textContent.trim(),
                    value: o.value,
                    selected: o.selected
                })),
                containerHTML: container ? container.outerHTML.substring(0, 800) : 'NO CONTAINER'
            };
        });

        // INPUT fields (radio, checkbox)
        data.radioGroups = {};
        const radios = document.querySelectorAll('input[type="radio"]');
        for (const r of radios) {
            const name = r.name || 'unnamed';
            if (!data.radioGroups[name]) data.radioGroups[name] = [];
            const lbl = document.querySelector(`label[for="${r.id}"]`);
            data.radioGroups[name].push({
                value: r.value,
                label: lbl ? lbl.textContent.trim() : '',
                checked: r.checked
            });
        }

        // All images
        data.images = Array.from(document.querySelectorAll('img')).filter(img =>
            img.src && !img.src.includes('data:image/gif') && !img.src.includes('spinner')
        ).map(img => ({
            src: img.src.substring(0, 200),
            alt: (img.alt || '').substring(0, 80),
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            classes: img.className,
            parentClasses: (img.parentElement?.className || '').substring(0, 80)
        }));

        // SKU
        const skuEl = document.querySelector('[class*="sku"], [class*="SKU"], .product-code');
        data.sku = skuEl ? skuEl.textContent.trim() : 'NOT FOUND';
        const skuMatch = bodyText.match(/FTF\d+/);
        data.skuFromText = skuMatch ? skuMatch[0] : 'NOT FOUND';

        // Description
        const descEl = document.querySelector('[class*="description"], [class*="Description"]');
        data.description = descEl ? descEl.textContent.trim().substring(0, 300) : 'NOT FOUND';

        // Page HTML snippet for manual inspection
        data.htmlSnippet = document.body.innerHTML.substring(0, 8000);

        return data;
    });

    console.log('\nPage title:', detailData.pageTitle);
    console.log('Final URL:', detailData.url);
    console.log('\nHeadings:', JSON.stringify(detailData.headings, null, 2));
    console.log('\nPrice matches in text:', detailData.priceMatches);
    console.log('\nPrice elements:', JSON.stringify(detailData.priceElements, null, 2));
    console.log('\nSELECT dropdowns:', JSON.stringify(detailData.selects, null, 2));
    console.log('\nRadio groups:', JSON.stringify(detailData.radioGroups, null, 2));
    console.log('\nImages:', JSON.stringify(detailData.images, null, 2));
    console.log('\nSKU element:', detailData.sku);
    console.log('SKU from text:', detailData.skuFromText);
    console.log('Description:', detailData.description);
    console.log('\n--- DETAIL PAGE HTML (first 8000 chars) ---');
    console.log(detailData.htmlSnippet);
    console.log('--- END HTML ---');

    await browser.close();
    console.log('\nAudit complete.');
}

main().catch(err => {
    console.error('Fatal:', err);
    process.exit(1);
});

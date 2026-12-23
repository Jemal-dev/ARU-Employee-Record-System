'use strict';

const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const baseUrl = (process.env.RESPONSIVE_BASE_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
const screenshotDir = path.join(os.tmpdir(), 'aru-responsive-smoke');
const viewports = [
    { name: 'desktop', width: 1920, height: 1080 },
    { name: 'laptop', width: 1366, height: 768 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'mobile', width: 390, height: 844 }
];

async function inspectPage(page, route, name) {
    const response = await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (!response || !response.ok()) {
        throw new Error(`${route} returned HTTP ${response ? response.status() : 'no response'}`);
    }

    const result = [];
    for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.waitForTimeout(100);
        const measurement = await page.evaluate(() => ({
            title: document.title,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            documentWidth: document.documentElement.scrollWidth,
            bodyWidth: document.body.scrollWidth,
            horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth
        }));
        const screenshot = path.join(screenshotDir, `${name}-${viewport.name}.png`);
        await page.screenshot({ path: screenshot, fullPage: true });
        result.push({ page: route, size: viewport.name, ...measurement, screenshot });
    }
    return result;
}

async function main() {
    const fs = require('node:fs');
    fs.mkdirSync(screenshotDir, { recursive: true });

    const browser = await chromium.launch({
        headless: true,
        args: [
            '--disable-gpu',
            '--disable-gpu-compositing',
            '--disable-features=Vulkan,UseSkiaRenderer',
            '--use-gl=angle',
            '--use-angle=swiftshader'
        ]
    });

    try {
        const page = await browser.newPage({ viewport: viewports[0] });
        const results = [
            ...await inspectPage(page, '/', 'home'),
            ...await inspectPage(page, '/login.html', 'login')
        ];
        console.log(JSON.stringify({
            browser: await browser.version(),
            baseUrl,
            screenshotsDirectory: screenshotDir,
            results
        }, null, 2));
    } finally {
        await browser.close();
    }
}

main().catch(error => {
    console.error(`Responsive browser smoke test failed: ${error.message}`);
    process.exitCode = 1;
});

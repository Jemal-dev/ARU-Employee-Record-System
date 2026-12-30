'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const frontendRoot = path.join(root, 'frontend');
const publicRoot = path.join(root, 'public');
const builtCss = path.join(publicRoot, 'css', 'tailwind.css');
const staticDirectories = [
    ['assets', 'assets'],
    ['src/styles', 'css'],
    ['src/js', 'js']
];
const staticExtensions = new Set([
    '.css', '.js', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif',
    '.ico', '.woff', '.woff2', '.ttf', '.otf', '.eot'
]);
const expectedPagePaths = [
    'src/pages/administration/reports.html',
    'src/pages/administration/settings.html',
    'src/pages/administration/users.html',
    'src/pages/auth/forgot-password.html',
    'src/pages/auth/index.html',
    'src/pages/auth/login.html',
    'src/pages/auth/register.html',
    'src/pages/auth/reset-password.html',
    'src/pages/auth/verify-email.html',
    'src/pages/dashboard/dashboard.html',
    'src/pages/dashboard/staff-dashboard.html',
    'src/pages/departments/departments.html',
    'src/pages/employees/add-employee.html',
    'src/pages/employees/edit-employee.html',
    'src/pages/employees/employee-profile.html',
    'src/pages/employees/employees.html',
    'src/pages/hr/contact-hr.html',
    'src/pages/hr/hr-inbox.html',
    'src/pages/positions/positions.html',
    'src/pages/workforce/attendance.html',
    'src/pages/workforce/documents.html',
    'src/pages/workforce/leave.html',
    'src/pages/workforce/payroll.html'
];

function collectHtml(directory, files = []) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) collectHtml(file, files);
        else if (entry.isFile() && file.endsWith('.html')) files.push(file);
    }
    return files;
}

const pages = collectHtml(frontendRoot);
const normalizePagePath = filePath => filePath.split(path.sep).join('/');
const actualPagePaths = pages
    .map(filePath => normalizePagePath(path.relative(frontendRoot, filePath)))
    .sort();
const sortedExpectedPagePaths = [...expectedPagePaths].sort();
const actualPageSet = new Set(actualPagePaths);
const missingPagePaths = sortedExpectedPagePaths.filter(filePath => !actualPageSet.has(filePath));
const expectedPageSet = new Set(sortedExpectedPagePaths);
const unexpectedPagePaths = actualPagePaths.filter(filePath => !expectedPageSet.has(filePath));
if (missingPagePaths.length || unexpectedPagePaths.length) {
    const details = [];
    if (missingPagePaths.length) {
        details.push('Missing frontend pages:', ...missingPagePaths.map(filePath => `  - frontend/${filePath}`));
    }
    if (unexpectedPagePaths.length) {
        details.push('Unexpected frontend pages:', ...unexpectedPagePaths.map(filePath => `  - frontend/${filePath}`));
    }
    throw new Error(`Frontend page inventory mismatch.\n${details.join('\n')}`);
}

function collectFiles(directory, files = []) {
    if (!fs.existsSync(directory)) return files;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) collectFiles(file, files);
        else if (entry.isFile()) files.push(file);
    }
    return files;
}

for (const page of pages) {
    const html = fs.readFileSync(page, 'utf8');
    if (!html.includes('href="/css/tailwind.css"')) {
        throw new Error(`Local Tailwind CSS link is missing from ${path.relative(root, page)}.`);
    }
    if (!html.includes('href="/assets/css/csp-preparation.css"')) {
        throw new Error(`CSP-preparation stylesheet link is missing from ${path.relative(root, page)}.`);
    }
    if (/cdn\.tailwindcss\.com|tailwind\.config/.test(html)) {
        throw new Error(`Tailwind CDN runtime/config remains in ${path.relative(root, page)}.`);
    }
    if (/(?:^|\s)style\s*=/.test(html)) {
        throw new Error(`Inline style attribute remains in ${path.relative(root, page)}.`);
    }
}

const publishedHtml = collectFiles(publicRoot).filter(file => file.toLowerCase().endsWith('.html'));
if (publishedHtml.length) {
    throw new Error(`HTML must remain Express-served behind access checks; found ${publishedHtml.length} HTML file(s) in public/.`);
}

let copiedAssetCount = 0;
for (const [sourceDirectory, publishedDirectory] of staticDirectories) {
    const sourceRoot = path.join(frontendRoot, sourceDirectory);
    for (const sourceFile of collectFiles(sourceRoot)) {
        if (!staticExtensions.has(path.extname(sourceFile).toLowerCase())) continue;
        const relativePath = path.relative(sourceRoot, sourceFile);
        const publishedFile = path.join(publicRoot, publishedDirectory, relativePath);
        if (!fs.existsSync(publishedFile)) {
            throw new Error(`Static asset is missing from public/: ${path.relative(frontendRoot, sourceFile)}.`);
        }
        if (!fs.readFileSync(sourceFile).equals(fs.readFileSync(publishedFile))) {
            throw new Error(`Published static asset differs from frontend source: ${path.relative(frontendRoot, sourceFile)}.`);
        }
        copiedAssetCount += 1;
    }
}

const css = fs.readFileSync(builtCss, 'utf8');
function selector(candidate) {
    return `.${candidate.replace(/([^a-zA-Z0-9_-])/g, '\\$1')}`;
}

const designUtilities = [
    'font-sans', 'grid-cols-4', 'sm:grid-cols-4', 'lg:translate-x-0',
    'bg-[#162754]', 'bg-[#F2B040]', 'text-[#10275A]',
    // Classes selected from live status/palette data by application scripts.
    'bg-teal-600', 'bg-teal-50', 'text-teal-700',
    'bg-emerald-50', 'text-emerald-800', 'bg-rose-50', 'text-rose-700',
    'bg-amber-50', 'text-amber-800', 'bg-violet-50', 'text-violet-800'
];
for (const candidate of designUtilities) {
    if (!css.includes(selector(candidate))) {
        throw new Error(`Compiled CSS is missing required design utility: ${candidate}.`);
    }
}
if (!css.includes('[data-tailwind-font=inter] .font-sans')) {
    throw new Error('Page-specific Inter font configuration was not preserved.');
}

if (css.length < 30000) {
    throw new Error(`Compiled Tailwind CSS is unexpectedly small (${css.length} bytes).`);
}

console.log(`Verified compiled Tailwind CSS (${css.length} bytes), ${pages.length} pages, ${copiedAssetCount} copied assets, no public HTML, responsive/arbitrary utilities, and no HTML style attributes.`);

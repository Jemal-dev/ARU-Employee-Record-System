'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
// Vercel serves files in the project-root public/ directory as static assets.
// Keep HTML pages out of this directory; Express serves those through role checks.
const outputRoot = path.join(root, 'public');
const sourceDirectories = [
    ['frontend/assets', 'assets'],
    ['frontend/src/styles', 'css'],
    ['frontend/src/js', 'js']
];
const requiredImages = [
    'arsi-campus-background.jpg',
    'arsi-university-seal.png',
    'dashboard-garden-background.jpg'
];
const publicExtensions = new Set([
    '.css', '.js', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif',
    '.ico', '.woff', '.woff2', '.ttf', '.otf', '.eot'
]);

function copyPublicFiles(source, target) {
    if (!fs.existsSync(source)) return;
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        const sourcePath = path.join(source, entry.name);
        const targetPath = path.join(target, entry.name);
        if (entry.isDirectory()) {
            copyPublicFiles(sourcePath, targetPath);
        } else if (
            entry.isFile() &&
            publicExtensions.has(path.extname(entry.name).toLowerCase())
        ) {
            fs.copyFileSync(sourcePath, targetPath);
        }
    }
}

for (const [source, target] of sourceDirectories) {
    copyPublicFiles(path.join(root, source), path.join(outputRoot, target));
}

for (const image of requiredImages) {
    const imagePath = path.join(outputRoot, 'assets', 'images', image);
    if (!fs.existsSync(imagePath)) {
        throw new Error(`Required ARU deployment image was not copied: ${image}`);
    }
}

console.log(`Prepared Vercel static assets in ${path.relative(root, outputRoot)}.`);

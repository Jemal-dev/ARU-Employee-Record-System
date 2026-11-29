'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourceDirectories = [
    ['frontend/assets', 'public/assets'],
    ['frontend/css', 'public/css'],
    ['frontend/js', 'public/js']
];
const excludedAssets = new Set([
    'arsi-campus-background.jpg',
    'arsi-university-seal.png',
    'dashboard-garden-background.jpg'
]);
const publicExtensions = new Set([
    '.css', '.js', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.woff', '.woff2'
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
            publicExtensions.has(path.extname(entry.name).toLowerCase()) &&
            !excludedAssets.has(entry.name)
        ) {
            fs.copyFileSync(sourcePath, targetPath);
        }
    }
}

for (const [source, target] of sourceDirectories) {
    copyPublicFiles(path.join(root, source), path.join(root, target));
}

console.log('Prepared public CSS and JavaScript assets. Private HTML files are excluded.');

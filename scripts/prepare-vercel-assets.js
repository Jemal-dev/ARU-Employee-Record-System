'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const outputRoot = path.join(root, 'public');
const stateRoot = path.join(root, '.vercel-build');
const manifestPath = path.join(stateRoot, 'vercel-assets-manifest.json');
const manifestVersion = 1;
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
const managedOutputRoots = ['public/assets', 'public/css', 'public/js'];
const tailwindOutput = 'public/css/tailwind.css';
const referenceRoots = ['frontend', 'backend/src', 'scripts'];
const referenceExtensions = new Set(['.html', '.css', '.js', '.cjs']);

function displayPath(filePath) {
    return path.relative(root, filePath).split(path.sep).join('/');
}

function fail(message) {
    throw new Error(message);
}

function requireDirectory(directoryPath, label) {
    let stat;
    try {
        stat = fs.lstatSync(directoryPath);
    } catch (error) {
        if (error.code === 'ENOENT') fail(`Required ${label} directory is missing: ${displayPath(directoryPath)}.`);
        throw error;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
        fail(`Required ${label} path must be a real directory: ${displayPath(directoryPath)}.`);
    }
}

function sha256(contents) {
    return crypto.createHash('sha256').update(contents).digest('hex');
}

function collectSourceFiles() {
    const generated = new Map();
    const sourceRoots = new Map();

    for (const [sourceRelative, outputRelative] of sourceDirectories) {
        const sourceRoot = path.join(root, sourceRelative);
        requireDirectory(sourceRoot, 'asset source');
        sourceRoots.set(sourceRelative, sourceRoot);

        function visit(directoryPath) {
            for (const entry of fs.readdirSync(directoryPath, { withFileTypes: true })) {
                const sourcePath = path.join(directoryPath, entry.name);
                if (entry.isSymbolicLink()) {
                    fail(`Symbolic links are not supported in generated asset sources: ${displayPath(sourcePath)}.`);
                }
                if (entry.isDirectory()) {
                    visit(sourcePath);
                    continue;
                }
                if (!entry.isFile() || !publicExtensions.has(path.extname(entry.name).toLowerCase())) continue;

                const relativeSource = path.relative(sourceRoot, sourcePath).split(path.sep).join('/');
                const outputPath = `public/${outputRelative}/${relativeSource}`;
                if (outputPath === tailwindOutput) {
                    fail(`A frontend asset conflicts with the separately generated Tailwind output: ${outputPath}.`);
                }
                generated.set(outputPath, {
                    sourcePath,
                    contents: fs.readFileSync(sourcePath)
                });
            }
        }

        visit(sourceRoot);
    }

    for (const image of requiredImages) {
        const sourcePath = path.join(sourceRoots.get('frontend/assets'), 'images', image);
        let stat;
        try {
            stat = fs.lstatSync(sourcePath);
        } catch (error) {
            if (error.code === 'ENOENT') fail(`Required ARU source image is missing: ${displayPath(sourcePath)}.`);
            throw error;
        }
        if (!stat.isFile() || stat.isSymbolicLink()) {
            fail(`Required ARU source image must be a regular file: ${displayPath(sourcePath)}.`);
        }
        const outputPath = `public/assets/images/${image}`;
        if (!generated.has(outputPath)) {
            fail(`Required ARU source image is not a supported generated asset: ${displayPath(sourcePath)}.`);
        }
    }

    return generated;
}

function validateManifestPath(value) {
    if (typeof value !== 'string' || value.length === 0 || value.includes('\\') || value.includes('\0')) {
        fail(`Unsafe generated asset manifest path: ${JSON.stringify(value)}.`);
    }
    if (path.posix.isAbsolute(value) || path.win32.isAbsolute(value) || /^[A-Za-z]:/.test(value)) {
        fail(`Absolute generated asset manifest paths are not allowed: ${value}.`);
    }
    if (value.split('/').some(part => part === '' || part === '.' || part === '..')) {
        fail(`Non-canonical or traversing generated asset manifest path: ${value}.`);
    }
    if (path.posix.normalize(value) !== value) {
        fail(`Non-canonical generated asset manifest path: ${value}.`);
    }
    if (value === tailwindOutput) {
        fail(`The separately generated Tailwind CSS file cannot be owned by this manifest: ${value}.`);
    }
    if (!managedOutputRoots.some(prefix => value.startsWith(`${prefix}/`))) {
        fail(`Generated asset manifest path is outside managed output roots: ${value}.`);
    }
    if (!publicExtensions.has(path.posix.extname(value).toLowerCase())) {
        fail(`Generated asset manifest path has an unsupported extension: ${value}.`);
    }

    const absolutePath = path.resolve(root, ...value.split('/'));
    const relativePath = path.relative(root, absolutePath);
    if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
        fail(`Generated asset manifest path escapes the project root: ${value}.`);
    }
    return value;
}

function readManifest() {
    let stat;
    try {
        stat = fs.lstatSync(manifestPath);
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
        fail(`Generated asset manifest must be a regular file: ${displayPath(manifestPath)}.`);
    }

    let manifest;
    try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (error) {
        fail(`Could not read generated asset manifest ${displayPath(manifestPath)}: ${error.message}`);
    }
    if (!manifest || manifest.version !== manifestVersion || !Array.isArray(manifest.files)) {
        fail(`Generated asset manifest has an unsupported format: ${displayPath(manifestPath)}.`);
    }

    const files = new Map();
    for (const record of manifest.files) {
        if (!record || typeof record !== 'object') {
            fail(`Generated asset manifest contains an invalid file record: ${displayPath(manifestPath)}.`);
        }
        const filePath = validateManifestPath(record.path);
        if (typeof record.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.sha256)) {
            fail(`Generated asset manifest contains an invalid SHA-256 for ${filePath}.`);
        }
        if (files.has(filePath)) fail(`Generated asset manifest contains a duplicate path: ${filePath}.`);
        files.set(filePath, record.sha256);
    }
    return files;
}

function collectExistingManagedFiles() {
    const existing = new Map();
    if (fs.existsSync(outputRoot)) {
        const outputStat = fs.lstatSync(outputRoot);
        if (!outputStat.isDirectory() || outputStat.isSymbolicLink()) {
            fail(`Public output path must be a real directory: ${displayPath(outputRoot)}.`);
        }
    }

    for (const outputRelative of managedOutputRoots) {
        const directoryPath = path.join(root, outputRelative);
        if (!fs.existsSync(directoryPath)) continue;
        const directoryStat = fs.lstatSync(directoryPath);
        if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
            fail(`Managed public output path must be a real directory: ${outputRelative}.`);
        }

        function visit(currentDirectory) {
            for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
                const filePath = path.join(currentDirectory, entry.name);
                const relativePath = displayPath(filePath);
                if (entry.isSymbolicLink()) {
                    fail(`Symbolic links are not safe in generated output: ${relativePath}.`);
                }
                if (entry.isDirectory()) {
                    visit(filePath);
                } else if (entry.isFile() && relativePath !== tailwindOutput) {
                    existing.set(relativePath, {
                        filePath,
                        contents: fs.readFileSync(filePath),
                        sha256: sha256(fs.readFileSync(filePath))
                    });
                } else if (!entry.isFile()) {
                    fail(`Unsupported filesystem entry in managed output: ${relativePath}.`);
                }
            }
        }

        visit(directoryPath);
    }
    return existing;
}

function findReferences(filePath) {
    const relativePublicPath = filePath.slice('public/'.length);
    const candidates = new Set([
        `/${relativePublicPath}`,
        relativePublicPath,
        filePath
    ]);
    const references = [];

    for (const rootRelative of referenceRoots) {
        const directoryPath = path.join(root, rootRelative);
        if (!fs.existsSync(directoryPath)) continue;

        function visit(currentDirectory) {
            for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
                const currentPath = path.join(currentDirectory, entry.name);
                if (entry.isDirectory()) {
                    visit(currentPath);
                } else if (entry.isFile() && referenceExtensions.has(path.extname(entry.name).toLowerCase())) {
                    const contents = fs.readFileSync(currentPath, 'utf8');
                    if ([...candidates].some(candidate => contents.includes(candidate))) {
                        references.push(displayPath(currentPath));
                    }
                }
            }
        }
        visit(directoryPath);
    }

    const rootEntry = path.join(root, 'index.js');
    if (fs.existsSync(rootEntry) && [...candidates].some(candidate => fs.readFileSync(rootEntry, 'utf8').includes(candidate))) {
        references.push('index.js');
    }
    return [...new Set(references)].sort();
}

function ensureStateDirectory() {
    if (fs.existsSync(stateRoot)) {
        const stat = fs.lstatSync(stateRoot);
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
            fail(`Build state path must be a real directory: ${displayPath(stateRoot)}.`);
        }
    } else {
        fs.mkdirSync(stateRoot);
    }
}

function writeManifestAtomically(records) {
    const temporaryPath = path.join(stateRoot, `vercel-assets-manifest-${process.pid}-${crypto.randomUUID()}.tmp`);
    const contents = `${JSON.stringify({ version: manifestVersion, files: records }, null, 2)}\n`;
    try {
        fs.writeFileSync(temporaryPath, contents, { flag: 'wx' });
        fs.renameSync(temporaryPath, manifestPath);
    } finally {
        if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
}

function prepareAssets() {
    const generated = collectSourceFiles();
    const previousManifest = readManifest();
    const existing = collectExistingManagedFiles();
    const conflicts = [];
    const priorOwnership = new Map(previousManifest || []);

    if (!previousManifest) {
        for (const [filePath, output] of existing) {
            const source = generated.get(filePath);
            if (!source || !output.contents.equals(source.contents)) conflicts.push(filePath);
            else priorOwnership.set(filePath, output.sha256);
        }
        if (conflicts.length) {
            fail([
                `Cannot establish generated asset ownership without a manifest. Review these exact output paths:`,
                ...conflicts.sort().map(filePath => `  - ${filePath}`),
                `No public output was changed.`
            ].join('\n'));
        }
    } else {
        for (const [filePath, output] of existing) {
            const previousHash = priorOwnership.get(filePath);
            const source = generated.get(filePath);
            if (previousHash) {
                if (output.sha256 !== previousHash && (!source || !output.contents.equals(source.contents))) {
                    conflicts.push(`${filePath} (changed since it was recorded in the manifest)`);
                }
            } else if (source && output.contents.equals(source.contents)) {
                priorOwnership.set(filePath, output.sha256);
            } else {
                conflicts.push(`${filePath} (not recorded as generated and does not match a current source)`);
            }
        }
        if (conflicts.length) {
            fail([
                `Generated asset reconciliation stopped because output ownership is uncertain:`,
                ...conflicts.sort().map(filePath => `  - ${filePath}`),
                `No public output was changed.`
            ].join('\n'));
        }
    }

    const stalePaths = [...priorOwnership.keys()]
        .filter(filePath => !generated.has(filePath) && existing.has(filePath))
        .sort();
    const referencedStalePaths = [];
    for (const filePath of stalePaths) {
        const references = findReferences(filePath);
        if (references.length) referencedStalePaths.push({ filePath, references });
    }
    if (referencedStalePaths.length) {
        fail([
            `Generated assets still referenced by current source were not removed:`,
            ...referencedStalePaths.flatMap(({ filePath, references }) => [
                `  - ${filePath}`,
                ...references.map(reference => `    referenced by ${reference}`)
            ]),
            `No public output was changed.`
        ].join('\n'));
    }

    ensureStateDirectory();
    const stageRoot = fs.mkdtempSync(path.join(stateRoot, 'vercel-assets-stage-'));
    try {
        for (const [filePath, source] of generated) {
            const stagedPath = path.join(stageRoot, ...filePath.slice('public/'.length).split('/'));
            fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
            fs.writeFileSync(stagedPath, source.contents, { flag: 'wx' });
            if (!fs.readFileSync(stagedPath).equals(source.contents)) {
                fail(`Staged generated asset failed byte verification: ${filePath}.`);
            }
        }

        for (const [filePath, source] of generated) {
            const existingOutput = existing.get(filePath);
            if (existingOutput && existingOutput.contents.equals(source.contents)) continue;

            const destinationPath = path.join(root, ...filePath.split('/'));
            const stagedPath = path.join(stageRoot, ...filePath.slice('public/'.length).split('/'));
            fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
            fs.copyFileSync(stagedPath, destinationPath);
        }

        for (const filePath of stalePaths) {
            const output = existing.get(filePath);
            if (!output) continue;
            const currentStat = fs.lstatSync(output.filePath);
            if (!currentStat.isFile() || currentStat.isSymbolicLink() || sha256(fs.readFileSync(output.filePath)) !== priorOwnership.get(filePath)) {
                fail(`Previously generated output changed during reconciliation; refusing to delete: ${filePath}.`);
            }
            fs.unlinkSync(output.filePath);
        }

        const records = [...generated.entries()]
            .map(([filePath, source]) => ({ path: filePath, sha256: sha256(source.contents) }))
            .sort((left, right) => left.path.localeCompare(right.path));
        writeManifestAtomically(records);
    } finally {
        fs.rmSync(stageRoot, { recursive: true, force: true });
    }
}

prepareAssets();
console.log(`Prepared and reconciled Vercel static assets in ${path.relative(root, outputRoot)}.`);

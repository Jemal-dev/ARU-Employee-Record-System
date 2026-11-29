'use strict';

const MIB = 1024 * 1024;
const isVercel = Boolean(process.env.VERCEL);

module.exports = {
    maxDocumentBytes: (isVercel ? 3 : 5) * MIB,
    maxCombinedEmployeeFilesBytes: (isVercel ? 3 : 7) * MIB,
    maxRequestJsonBytes: (isVercel ? 4.2 : 10) * MIB
};

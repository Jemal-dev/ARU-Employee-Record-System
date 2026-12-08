'use strict';

/**
 * Scan every page and frontend script. Tailwind's extractor finds complete
 * class tokens inside the application's template strings as well as markup.
 */
module.exports = {
    content: ['./frontend/**/*.{html,js}'],
    safelist: [
        // Department badge/bar palettes selected by array index at runtime.
        'bg-[#162754]', 'text-white', 'bg-teal-600', 'bg-[#F2B040]',
        'text-[#16214A]', 'bg-[#E6A12B]',
        // Status and action classes selected from server data at runtime.
        'bg-teal-50', 'text-teal-700', 'bg-teal-700',
        'bg-emerald-50', 'text-emerald-700', 'text-emerald-800', 'bg-emerald-100',
        'bg-rose-50', 'text-rose-700', 'ring-rose-100',
        'bg-amber-50', 'text-amber-700', 'text-amber-800',
        'bg-slate-100', 'text-slate-600', 'bg-slate-200',
        'bg-violet-50', 'text-violet-800', 'bg-blue-50', 'text-blue-800'
    ]
};

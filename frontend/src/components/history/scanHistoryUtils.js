import { simplifyStatus } from '../../utils/textFormatters';
import { resolveCertifierLogoSrc } from '../../data/hcbDirectory';

export const isCertificateMode = (mode) => {
    return mode === 'cert' || mode === 'certificate';
};

export const getRawResult = (item) => {
    if (!item?.raw_result) return null;
    if (typeof item.raw_result === 'object') return item.raw_result;
    try {
        return JSON.parse(item.raw_result);
    } catch {
        return null;
    }
};

export const hasRecognizedLogo = (item) => {
    if (!item) return false;
    const raw = getRawResult(item);
    if (raw?.isInvalidLogo) return false;
    const logoStr = (item.detected_logo || '').trim().toLowerCase();
    if (
        logoStr.includes('unrecognized') ||
        logoStr.includes('counterfeit') ||
        logoStr.includes('invalid')
    ) {
        return false;
    }
    if (raw?.logoDetected) return true;
    if (!logoStr) return false;
    if (
        logoStr.includes('not detected') ||
        logoStr.includes('no logo') ||
        logoStr.includes('no halal logo') ||
        logoStr === 'none'
    ) {
        return false;
    }
    return true;
};

export const getConfidencePct = (confidence) => {
    const raw = Number(confidence || 0);
    const pct = raw > 1 ? raw : raw * 100;
    return Math.min(100, Math.max(0, pct));
};

export const formatDate = (dateStr) => {
    if (!dateStr) return 'No date';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return 'Invalid date';
        return d.toLocaleString('en-PH', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return dateStr;
    }
};

export const formatFullDate = (dateStr) => {
    if (!dateStr) return 'No date';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return 'Invalid date';
        return d.toLocaleString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return dateStr;
    }
};

export const getFlaggedItems = (item) => {
    if (!item) return [];
    const isNonHalalFlag = (f) => {
        const st = (f?.status || '').toLowerCase().trim();
        return !['halal', 'safe', 'compliant', 'verified', 'approved'].includes(st);
    };
    if (Array.isArray(item.scan_flagged_items) && item.scan_flagged_items.length > 0) {
        return item.scan_flagged_items.filter(isNonHalalFlag);
    }
    try {
        const raw = getRawResult(item);
        if (raw && Array.isArray(raw.flaggedIngredients)) {
            return raw.flaggedIngredients
                .filter(isNonHalalFlag)
                .map(f => ({
                    ingredient: f.ingredient || f.name || f.matched_text,
                    matched_text: f.matched_text || f.ingredient || f.name,
                    match_type: f.match_type || '',
                    status: f.status,
                    reason: f.reason,
                    additive_id: f.additive_id || f.code,
                }));
        }
    } catch {
        // Safe fallback
    }
    return [];
};

export const calculateScanStats = (scans) => {
    let halal = 0;
    let doubtful = 0;
    let prohibited = 0;
    let unverified = 0;

    scans.forEach(s => {
        const status = simplifyStatus(s.verdict).toLowerCase();
        if (status === 'halal' || status === 'valid' || status === 'green') {
            halal++;
        } else if (status === 'doubtful' || status === 'suspicious' || status === 'yellow') {
            doubtful++;
        } else if (status === 'prohibited' || status === 'haram' || status === 'expired' || status === 'invalid' || status === 'red') {
            prohibited++;
        } else if (status === 'unverified' || status === 'neutral') {
            unverified++;
        }
    });

    return {
        total: scans.length,
        halal,
        doubtful,
        prohibited,
        unverified,
    };
};

export const resolveReferenceLogoSrc = (logoBodyStr = '') =>
    resolveCertifierLogoSrc(logoBodyStr);

export const MODE_FILTERS = [
    { id: 'all', label: 'All Scans' },
    { id: 'label', label: 'Product Labels' },
    { id: 'certificate', label: 'Certificates' },
];

export const VERDICT_FILTERS = [
    { id: 'all', label: 'All Verdicts' },
    { id: 'halal', label: 'Clean / Valid' },
    { id: 'doubtful', label: 'Doubtful' },
    { id: 'unverified', label: 'Unverified' },
    { id: 'prohibited', label: 'Flagged / Expired' },
];

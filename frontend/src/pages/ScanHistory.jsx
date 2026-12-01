import { useEffect, useState, useCallback, useMemo } from 'react';
import { RefreshCw, AlertTriangle, Layers, Lock } from 'lucide-react';
import { API_BASE_URL, authFetch } from '../utils/api';
import { supabase } from '../lib/supabaseClient';
import { simplifyStatus } from '../utils/textFormatters';

import {
    calculateScanStats,
    isCertificateMode,
    getFlaggedItems,
} from '../components/history/scanHistoryUtils';
import ScanMetricsCards from '../components/history/ScanMetricsCards';
import ScanFilterBar from '../components/history/ScanFilterBar';
import ScanMobileCard from '../components/history/ScanMobileCard';
import ScanDesktopTable from '../components/history/ScanDesktopTable';
import ScanDetailModal from '../components/history/ScanDetailModal';
import Pagination from '../components/ui/Pagination';
import EmptyState from '../components/ui/EmptyState';

const SCAN_LIST_COLUMNS =
    'id, mode, verdict, confidence, image_name, detected_logo, extracted_text, created_at, user_id';
const SCAN_LIST_WITH_FLAGS =
    `${SCAN_LIST_COLUMNS}, scan_flagged_items(id, ingredient, matched_text, match_type, status, reason, additive_id)`;
const SCAN_CACHE_TTL_MS = 60 * 1000;
let scanHistoryCache = { key: null, data: null, fetchedAt: 0 };

export const ScanHistory = ({ userRole, onViewChange }) => {
    const [modeFilter, setModeFilter] = useState('all');
    const [verdictFilter, setVerdictFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [scanHistory, setScanHistory] = useState(() => scanHistoryCache.data || []);
    const [loading, setLoading] = useState(() => !scanHistoryCache.data);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [selectedScan, setSelectedScan] = useState(null);
    const [isGuest, setIsGuest] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(10);

    const isAdmin = userRole === 'admin';

    useEffect(() => {
        setCurrentPage(1);
    }, [modeFilter, verdictFilter, search]);

    const handleSelectScan = useCallback(async (item) => {
        setSelectedScan(item);
        if (!item?.id || item.raw_result) return;

        try {
            const { data, error: detailErr } = await supabase
                .from('scan_history')
                .select('raw_result')
                .eq('id', item.id)
                .maybeSingle();

            if (!detailErr && data?.raw_result !== undefined) {
                const enriched = { ...item, raw_result: data.raw_result };
                setSelectedScan((prev) => (prev?.id === item.id ? enriched : prev));
                setScanHistory((prev) =>
                    prev.map((row) => (row.id === item.id ? { ...row, raw_result: data.raw_result } : row))
                );
            }
        } catch (err) {
            console.warn('Lazy scan detail fetch warning:', err);
        }
    }, []);

    const fetchScanHistory = useCallback(async (showFullLoading = false, forceRefresh = false) => {
        try {
            setError('');

            const { data: { session } } = await supabase.auth.getSession();
            const currentUserId = session?.user?.id;

            // Non-authenticated guest users cannot view other people's cloud scans
            if (!isAdmin && !currentUserId) {
                setScanHistory([]);
                setIsGuest(true);
                setLoading(false);
                setRefreshing(false);
                return;
            }

            setIsGuest(false);
            const cacheKey = isAdmin ? 'admin' : currentUserId;
            const hasFreshCache =
                !forceRefresh &&
                scanHistoryCache.key === cacheKey &&
                Array.isArray(scanHistoryCache.data) &&
                Date.now() - scanHistoryCache.fetchedAt < SCAN_CACHE_TTL_MS;

            if (hasFreshCache) {
                setScanHistory(scanHistoryCache.data);
                setLoading(false);
                setRefreshing(false);
                return;
            }

            if (showFullLoading && scanHistoryCache.key !== cacheKey) {
                setLoading(true);
            } else {
                setRefreshing(true);
            }

            // 1. Lightweight Direct Supabase Query (excludes heavy raw_result / base64 images)
            try {
                const buildQuery = (columns) => {
                    let q = supabase
                        .from('scan_history')
                        .select(columns)
                        .order('created_at', { ascending: false })
                        .limit(100);
                    if (!isAdmin && currentUserId) {
                        q = q.eq('user_id', currentUserId);
                    }
                    return q;
                };

                let { data: sbData, error: sbErr } = await buildQuery(SCAN_LIST_WITH_FLAGS);

                // The joined table may be locked by database permissions. Retry without the join
                // so the history list still loads instead of failing completely.
                if (sbErr) {
                    console.warn('Scan history join failed, retrying without flagged items:', sbErr.message);
                    ({ data: sbData, error: sbErr } = await buildQuery(SCAN_LIST_COLUMNS));
                }

                if (!sbErr && sbData) {
                    scanHistoryCache = { key: cacheKey, data: sbData, fetchedAt: Date.now() };
                    setScanHistory(sbData);
                    return;
                }
            } catch (sbErr) {
                console.warn('Direct Supabase scan history failed, falling back to API:', sbErr);
            }

            // 2. Fallback to backend API
            const response = await authFetch(`${API_BASE_URL}/scan-history?t=${Date.now()}`, {
                cache: 'no-store',
                timeout: 2500,
            });

            if (!response.ok) {
                throw new Error('Failed to load scan history');
            }

            const json = await response.json();
            const rows = json.data || [];
            scanHistoryCache = { key: cacheKey, data: rows, fetchedAt: Date.now() };
            setScanHistory(rows);
        } catch (err) {
            console.error(err);
            setError('Could not load scan history. Please check if your database or backend is accessible.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [isAdmin]);

    useEffect(() => {
        fetchScanHistory(true, false);

        const handleVisibilityChange = () => {
            if (!document.hidden && Date.now() - scanHistoryCache.fetchedAt >= SCAN_CACHE_TTL_MS) {
                fetchScanHistory(false, false);
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [fetchScanHistory]);

    // High level metrics
    const stats = useMemo(() => calculateScanStats(scanHistory), [scanHistory]);

    // Filtering logic
    const filtered = useMemo(() => {
        return scanHistory.filter(item => {
            const modeMatch =
                modeFilter === 'all' ||
                item.mode === modeFilter ||
                (modeFilter === 'certificate' && isCertificateMode(item.mode));

            const simplifiedVerdict = simplifyStatus(item.verdict).toLowerCase();
            const verdictMatch =
                verdictFilter === 'all' ||
                (verdictFilter === 'halal' && (simplifiedVerdict === 'halal' || simplifiedVerdict === 'valid')) ||
                (verdictFilter === 'doubtful' && (simplifiedVerdict === 'doubtful' || simplifiedVerdict === 'suspicious')) ||
                (verdictFilter === 'unverified' && (simplifiedVerdict === 'unverified' || simplifiedVerdict === 'neutral')) ||
                (verdictFilter === 'prohibited' && (simplifiedVerdict === 'prohibited' || simplifiedVerdict === 'haram' || simplifiedVerdict === 'expired' || simplifiedVerdict === 'invalid'));

            const name = item.image_name || '';
            const text = item.extracted_text || '';
            const logo = item.detected_logo || '';
            const id = String(item.id || '');
            const flaggedTexts = getFlaggedItems(item).map(f => f.matched_text || '').join(' ');
            const searchValue = search.toLowerCase().trim();

            const searchMatch =
                !searchValue ||
                name.toLowerCase().includes(searchValue) ||
                text.toLowerCase().includes(searchValue) ||
                logo.toLowerCase().includes(searchValue) ||
                id.toLowerCase().includes(searchValue) ||
                flaggedTexts.toLowerCase().includes(searchValue);

            return modeMatch && verdictMatch && searchMatch;
        });
    }, [scanHistory, modeFilter, verdictFilter, search]);

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));
    const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
    const startIndex = (safeCurrentPage - 1) * itemsPerPage;
    const paginatedScans = filtered.slice(startIndex, startIndex + itemsPerPage);

    const handleClearFilters = () => {
        setSearch('');
        setModeFilter('all');
        setVerdictFilter('all');
    };

    return (
        <div className="p-3 sm:p-6 md:p-8 space-y-4 sm:space-y-6 flex-1 max-w-7xl mx-auto w-full">
            {/* Quick KPI Summary Strip */}
            {!isGuest && <ScanMetricsCards stats={stats} />}

            {isGuest && !loading ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center max-w-lg mx-auto space-y-4 shadow-sm my-6">
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                        <Lock size={22} />
                    </div>
                    <div>
                        <h3 className="text-base sm:text-lg font-bold text-slate-900">Personal Scan History</h3>
                        <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-sm mx-auto">
                            Sign in to automatically sync and access your verified product and ingredient scans across your devices.
                        </p>
                    </div>
                    <div className="flex items-center justify-center gap-3 pt-2">
                        <button
                            type="button"
                            onClick={() => onViewChange?.('login')}
                            className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm shadow-sm transition cursor-pointer active:scale-95"
                        >
                            Sign In / Register
                        </button>
                        <button
                            type="button"
                            onClick={() => onViewChange?.('scanner')}
                            className="px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold text-xs sm:text-sm transition cursor-pointer active:scale-95"
                        >
                            Start New Scan
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    {/* Filter and Search Bar Controls */}
                    <ScanFilterBar
                        modeFilter={modeFilter}
                        setModeFilter={setModeFilter}
                        verdictFilter={verdictFilter}
                        setVerdictFilter={setVerdictFilter}
                        search={search}
                        setSearch={setSearch}
                        refreshing={refreshing}
                        onRefresh={() => fetchScanHistory(false, true)}
                        isAdmin={isAdmin}
                    />

                    {loading && (
                        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-slate-500 space-y-3 shadow-xs">
                            <RefreshCw size={24} className="animate-spin text-emerald-600 mx-auto" />
                            <p className="text-xs sm:text-sm font-semibold text-slate-700">Loading your scan records...</p>
                        </div>
                    )}

                    {error && (
                        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs sm:text-sm font-semibold text-rose-700 flex items-center gap-2">
                            <AlertTriangle size={16} className="shrink-0 text-rose-600" />
                            <span>{error}</span>
                        </div>
                    )}

                    {/* Empty State */}
                    {!loading && filtered.length === 0 && (
                        <EmptyState
                            icon={Layers}
                            title="No scan records match your criteria"
                            description="Try clearing your filters or searching a different term to view previous scan reports."
                            resetText="Clear Filters"
                            onReset={handleClearFilters}
                            actionText={onViewChange ? 'Start New Scan' : undefined}
                            onAction={onViewChange ? () => onViewChange('scanner') : undefined}
                            className="bg-white shadow-xs"
                        />
                    )}

                    {/* Mobile & Tablet View: Modern Card Feed (Screens < 1280px) */}
                    {!loading && filtered.length > 0 && (
                        <div className="block xl:hidden space-y-3">
                            {paginatedScans.map((item) => (
                                <ScanMobileCard
                                    key={item.id}
                                    item={item}
                                    onClick={handleSelectScan}
                                />
                            ))}
                        </div>
                    )}

                    {/* Desktop View: High-Density Responsive Table (Screens >= 1280px) */}
                    {!loading && filtered.length > 0 && (
                        <ScanDesktopTable
                            items={paginatedScans}
                            onSelectItem={handleSelectScan}
                            onClearFilters={handleClearFilters}
                        />
                    )}

                    {/* Standardized Global Pagination */}
                    {!loading && filtered.length > 0 && (
                        <Pagination
                            currentPage={safeCurrentPage}
                            totalItems={totalItems}
                            itemsPerPage={itemsPerPage}
                            onPageChange={setCurrentPage}
                            onItemsPerPageChange={setItemsPerPage}
                            itemsPerPageOptions={[10, 25, 50]}
                            itemLabel="scans"
                            className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 shadow-sm"
                        />
                    )}
                </>
            )}

            {/* Scan Inspection & Audit Detail Modal */}
            <ScanDetailModal
                scan={selectedScan}
                onClose={() => setSelectedScan(null)}
            />
        </div>
    );
};

export default ScanHistory;

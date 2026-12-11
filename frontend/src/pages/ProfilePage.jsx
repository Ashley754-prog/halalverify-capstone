import { useEffect, useState } from 'react';
import {
    CheckCircle2,
    AlertCircle,
    Loader2,
    Building2,
    Package,
    Flag,
    Clock,
    XCircle,
    History,
    ArrowLeft,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { API_BASE_URL } from '../utils/api';
import EmptyState from '../components/ui/EmptyState';
import Pagination from '../components/ui/Pagination';
import TwoFactorSettingsCard from '../components/profile/TwoFactorSettingsCard';

const ProfilePage = ({ onViewChange, initialFilter = 'all' }) => {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [savedSuccess, setSavedSuccess] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');
    const [userId, setUserId] = useState(null);
    const [email, setEmail] = useState('');
    const [role, setRole] = useState('user');
    const [name, setName] = useState('');
    const [firstName, setFirstName] = useState('');
    const [middleInitial, setMiddleInitial] = useState('');
    const [lastName, setLastName] = useState('');
    const [contactNumber, setContactNumber] = useState('');
    const [gender, setGender] = useState('');
    const [birthdate, setBirthdate] = useState('');
    const [age, setAge] = useState('');

    const todayIso = (() => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    })();

    const computeAgeFromBirthdate = (dateStr) => {
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
        const [year, month, day] = dateStr.split('-').map(Number);
        const today = new Date();
        let years = today.getFullYear() - year;
        const monthDiff = today.getMonth() + 1 - month;
        if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
            years -= 1;
        }
        return years >= 0 && years <= 120 ? String(years) : '';
    };

    const formatMi = (raw) => {
        const letters = String(raw || '').replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 2);
        return letters ? `${letters}.` : '';
    };

    // User Contributions & Issue Reports Tracker
    const [submissionsLoading, setSubmissionsLoading] = useState(true);
    const [myEstablishments, setMyEstablishments] = useState([]);
    const [myProducts, setMyProducts] = useState([]);
    const [myReports, setMyReports] = useState([]);
    const normalizeFilter = (value) => {
        const map = {
            all: 'all',
            establishment: 'establishment',
            establishments: 'establishment',
            product: 'product',
            products: 'product',
            report: 'report',
            reports: 'report',
        };
        return map[String(value || '').toLowerCase()] || 'all';
    };

    const [activeFilter, setActiveFilter] = useState(() => normalizeFilter(initialFilter));

    useEffect(() => {
        setActiveFilter(normalizeFilter(initialFilter));
    }, [initialFilter]);
    const [subPage, setSubPage] = useState(1);
    const [subItemsPerPage, setSubItemsPerPage] = useState(6);

    useEffect(() => {
        setSubPage(1);
    }, [activeFilter]);

    useEffect(() => {
        let isMounted = true;

        const loadProfileAndActivity = async () => {
            const { data: { session }, error: userError } = await supabase.auth.getSession();
            const user = session?.user;

            if (userError || !user) {
                if (isMounted) {
                    setErrorMessage('Could not load your account session. Try signing in again.');
                    setLoading(false);
                    setSubmissionsLoading(false);
                }
                return;
            }

            const { data: profile, error: profileError } = await supabase
                .from('profiles')
                .select('full_name, first_name, middle_initial, last_name, contact_number, gender, birthdate, age, role, email')
                .eq('id', user.id)
                .maybeSingle();

            if (!isMounted) return;

            const meta = user.user_metadata || {};
            const resolvedFullName = profile?.full_name || meta.full_name || meta.name || '';
            const resolvedFirst = profile?.first_name || meta.first_name || '';
            const resolvedMi = profile?.middle_initial || meta.middle_initial || '';
            const resolvedLast = profile?.last_name || meta.last_name || '';
            const resolvedBirthdate = profile?.birthdate || meta.birthdate || '';
            const resolvedAge = resolvedBirthdate
                ? computeAgeFromBirthdate(resolvedBirthdate)
                : (profile?.age != null ? String(profile.age) : (meta.age != null ? String(meta.age) : ''));

            setUserId(user.id);
            setEmail(profile?.email || user.email || '');
            setRole(profile?.role || 'user');
            setName(resolvedFullName);
            setFirstName(resolvedFirst);
            setMiddleInitial(resolvedMi);
            setLastName(resolvedLast);
            setContactNumber(profile?.contact_number || meta.contact_number || '');
            setGender(profile?.gender || meta.gender || '');
            setBirthdate(resolvedBirthdate);
            setAge(resolvedAge);

            if (profileError) {
                console.warn('Profile load warning:', profileError.message);
            }

            setLoading(false);

            // Load user's submitted establishments, products, and issue reports
            try {
                let loadedFromApi = false;
                if (session?.access_token) {
                    try {
                        const res = await fetch(`${API_BASE_URL}/api/v1/my-submissions`, {
                            headers: { Authorization: `Bearer ${session.access_token}` },
                        });
                        if (res.ok) {
                            const payload = await res.json();
                            if (isMounted) {
                                setMyEstablishments(payload.establishments || []);
                                setMyProducts(payload.products || []);
                                setMyReports(payload.reports || []);
                            }
                            loadedFromApi = true;
                        }
                    } catch {
                        // Fall back to direct Supabase queries below
                    }
                }

                if (!loadedFromApi) {
                    const [estRes, prodRes, repRes] = await Promise.all([
                        supabase
                            .from('establishments')
                            .select('id, name, type, address, halal_status, admin_notes, created_at, verified_at')
                            .eq('submitted_by', user.id)
                            .order('created_at', { ascending: false }),
                        supabase
                            .from('products')
                            .select('id, name, brand, category, status, admin_notes, created_at, verified_at')
                            .eq('submitted_by', user.id)
                            .order('created_at', { ascending: false }),
                        supabase
                            .from('issue_reports')
                            .select('id, issue_type, subject_name, related_to, status, resolution_notes, created_at')
                            .eq('user_id', user.id)
                            .order('created_at', { ascending: false }),
                    ]);
                    if (isMounted) {
                        setMyEstablishments(estRes.data || []);
                        setMyProducts(prodRes.data || []);
                        setMyReports(repRes.data || []);
                    }
                }
            } catch (err) {
                console.warn('Failed to load user submissions:', err);
            } finally {
                if (isMounted) {
                    setSubmissionsLoading(false);
                }
            }
        };

        loadProfileAndActivity();

        return () => {
            isMounted = false;
        };
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!userId || saving) return;

        setSaving(true);
        setErrorMessage('');

        try {
            const cleanFirst = firstName.trim();
            const cleanMi = formatMi(middleInitial);
            const cleanLast = lastName.trim();
            const cleanContact = contactNumber.trim();
            const cleanGender = ['Male', 'Female', 'Prefer not to say'].includes(gender) ? gender : null;
            const cleanBirthdate = /^\d{4}-\d{2}-\d{2}$/.test(birthdate) ? birthdate : null;
            const computedAgeStr = cleanBirthdate ? computeAgeFromBirthdate(cleanBirthdate) : age;
            const cleanAge = computedAgeStr !== '' && Number.isInteger(Number(computedAgeStr)) && Number(computedAgeStr) >= 1 && Number(computedAgeStr) <= 120
                ? Number(computedAgeStr)
                : null;

            const assembledName = [cleanFirst, cleanMi, cleanLast].filter(Boolean).join(' ');
            const cleanName = assembledName || name.trim();
            setName(cleanName);
            setMiddleInitial(cleanMi);
            if (cleanAge !== null) setAge(String(cleanAge));

            // 1. Update Supabase Auth user metadata
            await supabase.auth.updateUser({
                data: {
                    name: cleanName,
                    full_name: cleanName,
                    first_name: cleanFirst || null,
                    middle_initial: cleanMi || null,
                    last_name: cleanLast || null,
                    contact_number: cleanContact || null,
                    gender: cleanGender,
                    birthdate: cleanBirthdate,
                    age: cleanAge,
                },
            }).catch(console.warn);

            // 2. Update only mutable personal info fields on the user's own profile
            const { error } = await supabase
                .from('profiles')
                .update({
                    full_name: cleanName,
                    first_name: cleanFirst || null,
                    middle_initial: cleanMi || null,
                    last_name: cleanLast || null,
                    contact_number: cleanContact || null,
                    gender: cleanGender,
                    birthdate: cleanBirthdate,
                    age: cleanAge,
                })
                .eq('id', userId);

            if (error) {
                setErrorMessage(`Save failed: ${error.message}`);
                return;
            }

            setSavedSuccess(true);
            setTimeout(() => setSavedSuccess(false), 3000);
        } catch (err) {
            setErrorMessage(`Save failed: ${err.message || 'Unknown error'}`);
        } finally {
            setSaving(false);
        }
    };

    const isAdmin = role === 'admin';

    // Combine and normalize items for the tracker list
    const combinedSubmissions = [
        ...myEstablishments.map((est) => {
            const rawStatus = (est.halal_status || '').toLowerCase();
            let badgeType = 'pending';
            let badgeLabel = 'Pending Review';
            if (['certified', 'verified', 'muslim_friendly', 'pork_free', 'vegetarian_vegan'].includes(rawStatus)) {
                badgeType = 'approved';
                badgeLabel = 'Verified & Live';
            } else if (rawStatus === 'for_renewal') {
                badgeType = 'pending';
                badgeLabel = 'For Renewal';
            } else if (rawStatus === 'expired') {
                badgeType = 'rejected';
                badgeLabel = 'Expired';
            } else if ([
                'rejected',
                'non_halal',
                'haram',
                'suspended',
                'flagged',
                'permanently_closed',
                'closed',
                'demolished',
                'relocated',
            ].includes(rawStatus)) {
                badgeType = 'rejected';
                badgeLabel = rawStatus === 'rejected' ? 'Declined' : 'Inactive';
            }
            return {
                uid: `est-${est.id}`,
                kind: 'establishment',
                kindLabel: 'Establishment',
                title: est.name || 'Unnamed Establishment',
                subtitle: `${est.type || 'Restaurant'} · ${est.address || 'Zamboanga City'}`,
                badgeType,
                badgeLabel,
                createdAt: est.created_at,
                note: est.admin_notes,
            };
        }),
        ...myProducts.map((prod) => {
            const rawStatus = (prod.status || '').toUpperCase();
            let badgeType = 'pending';
            let badgeLabel = 'Pending Review';
            if ([
                'VERIFIED',
                'CERTIFIED',
                'HALAL',
                'PORK-FREE DECLARED',
                'VEGETARIAN / VEGAN',
                'COMMUNITY_LISTED',
            ].includes(rawStatus)) {
                badgeType = 'approved';
                badgeLabel = 'Verified & Live';
            } else if (rawStatus === 'FOR RENEWAL') {
                badgeType = 'pending';
                badgeLabel = 'For Renewal';
            } else if (['EXPIRED', 'REJECTED', 'NON_HALAL', 'HARAM', 'SUSPENDED', 'FLAGGED'].includes(rawStatus)) {
                badgeType = 'rejected';
                badgeLabel = rawStatus === 'REJECTED' ? 'Declined' : rawStatus === 'EXPIRED' ? 'Expired' : 'Flagged';
            }
            return {
                uid: `prod-${prod.id}`,
                kind: 'product',
                kindLabel: 'Product',
                title: prod.name || 'Unnamed Product',
                subtitle: `${prod.brand ? `${prod.brand} · ` : ''}${prod.category || 'Food & Beverage'}`,
                badgeType,
                badgeLabel,
                createdAt: prod.created_at,
                note: prod.admin_notes,
            };
        }),
        ...myReports.map((rep) => {
            const rawStatus = (rep.status || 'pending').toLowerCase();
            const noteLower = (rep.resolution_notes || '').toLowerCase();
            let badgeType = 'pending';
            let badgeLabel = 'Under Review';
            if (
                rawStatus === 'rejected' ||
                rawStatus === 'dismissed' ||
                noteLower.startsWith('[dismissed]') ||
                noteLower.startsWith('dismissed:')
            ) {
                badgeType = 'rejected';
                badgeLabel = 'Dismissed';
            } else if (rawStatus === 'resolved' || rawStatus === 'approved' || rawStatus === 'closed') {
                badgeType = 'approved';
                badgeLabel = 'Resolved';
            }
            return {
                uid: `rep-${rep.id}`,
                kind: 'report',
                kindLabel: 'Issue Report',
                title: rep.subject_name || rep.related_to || 'Community Report',
                subtitle: rep.issue_type || 'Halal Compliance Concern',
                badgeType,
                badgeLabel,
                createdAt: rep.created_at,
                note: rep.resolution_notes,
            };
        }),
    ].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    const filteredSubmissions = combinedSubmissions.filter((item) => {
        if (activeFilter === 'all') return true;
        return item.kind === activeFilter;
    });

    const formatCleanNote = (note) => {
        if (!note) return '';
        // Strip internal pipe-separated AI/system audit tags so everyday users only see helpful remarks
        const rawParts = note
            .split('|')
            .map((s) => s.trim())
            .filter(
                (s) =>
                    s &&
                    !s.startsWith('[AI ') &&
                    !s.startsWith('[Variants:') &&
                    !s.startsWith('[Product Lines:') &&
                    !s.startsWith('Classification Tier:') &&
                    !s.startsWith('Ownership Declaration:') &&
                    !s.startsWith('Consumer Contribution:') &&
                    !s.startsWith('Brand Declaration:')
            );

        const friendlyParts = [];
        for (let seg of rawParts) {
            // Strip internal [Tier: ...] database markers (e.g., "[Tier: muslim_friendly]")
            seg = seg.replace(/\[Tier:\s*[^\]]+\]\s*/gi, '').trim();
            if (!seg) continue;

            if (/^(?:AI\s+(?:AUDITED|VERIFIED|TRIAGED|AUTO-APPROVED)|FATAL INVARIANT)/i.test(seg)) {
                if (/no blocking issues detected/i.test(seg)) {
                    friendlyParts.push('Passed initial check — waiting for admin approval.');
                } else if (/issues:\s*/i.test(seg)) {
                    const reasonText = seg.split(/issues:\s*/i)[1]?.replace(/\.$/, '').trim();
                    if (reasonText) {
                        friendlyParts.push(reasonText.replace(/;\s*/g, ' — '));
                    }
                }
                continue;
            }

            // Convert "Community Listed - Muslim-Friendly. Nice one" -> "Muslim-Friendly · Nice one"
            const tierMatch = seg.match(/^Community Listed\s*-\s*([^.]+)\.?\s*(.*)$/i);
            if (tierMatch) {
                const tierName = tierMatch[1].trim();
                const humanRemark = (tierMatch[2] || '').trim();
                if (humanRemark) {
                    friendlyParts.push(`${tierName} · Admin note: ${humanRemark}`);
                } else {
                    friendlyParts.push(`Listed under ${tierName} tier.`);
                }
                continue;
            }

            friendlyParts.push(seg.replace(/;\s*/g, ' — '));
        }

        return friendlyParts.slice(0, 2).join(' · ');
    };

    const avatarInitial = name?.trim()
        ? name.trim().charAt(0).toUpperCase()
        : (email?.trim() ? email.trim().charAt(0).toUpperCase() : 'U');

    return (
        <div className="p-4 sm:p-6 md:p-8 w-full max-w-5xl mx-auto space-y-5 sm:space-y-6">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="flex items-center gap-3">
                    <button
                        type="button"
                        onClick={() => onViewChange?.('back')}
                        className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition cursor-pointer"
                        title="Go back"
                        aria-label="Go back"
                    >
                        <ArrowLeft size={18} />
                    </button>
                    <div>
                        <h2 className="text-xl sm:text-2xl font-black text-slate-800 tracking-tight">
                            Profile &amp; Account
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                            Manage your account credentials, personal information, and track community contributions.
                        </p>
                    </div>
                </div>
            </div>

            {loading ? (
                <div className="flex items-center justify-center gap-2 bg-white rounded-2xl border border-slate-200 p-10 text-sm text-slate-500 shadow-sm">
                    <Loader2 size={18} className="animate-spin text-emerald-600" />
                    Loading your profile...
                </div>
            ) : !userId ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-4 shadow-sm">
                    <p className="text-sm font-semibold text-red-600">
                        {errorMessage || 'You must sign in to view and manage your account profile.'}
                    </p>
                    <button
                        type="button"
                        onClick={() => onViewChange?.('login')}
                        className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold transition cursor-pointer"
                    >
                        Sign In
                    </button>
                </div>
            ) : (
                <>
                    <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-6">
                        {/* Widescreen Layout Grid (Split on web view, stacked on mobile) */}
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">

                            {/* Left Column: Avatar & Account Info (1 col on web) */}
                            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm flex flex-col items-center justify-center text-center space-y-4">
                                <div className="h-24 w-24 sm:h-28 sm:w-28 rounded-full border-4 border-slate-100 bg-gradient-to-br from-emerald-500 to-teal-700 text-white font-bold text-3xl sm:text-4xl flex items-center justify-center shadow-md">
                                    <span>{avatarInitial}</span>
                                </div>

                                <div className="space-y-1">
                                    <h3 className="text-base sm:text-lg font-bold text-slate-800">{name || 'User Profile'}</h3>
                                    <p className="text-xs text-slate-500">{email}</p>
                                </div>

                                <div className={`w-full flex items-center justify-center text-xs font-semibold py-2 rounded-xl border ${isAdmin
                                    ? 'text-emerald-700 bg-emerald-50 border-emerald-100'
                                    : 'text-slate-600 bg-slate-50 border-slate-100'}`}>
                                    {isAdmin ? 'Administrator Account' : 'Standard Account'}
                                </div>
                            </div>

                            {/* Right Column: Personal Information Form (2 cols on web) */}
                            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-6">
                                <h3 className="text-sm sm:text-base font-bold text-slate-800 border-b border-slate-100 pb-3">
                                    Personal Information
                                </h3>

                                {errorMessage && (
                                    <div className="flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs sm:text-sm text-red-700">
                                        <AlertCircle size={16} className="mt-0.5 shrink-0" />
                                        {errorMessage}
                                    </div>
                                )}

                                <div className="grid grid-cols-12 gap-3.5 sm:gap-4">
                                    <div className="col-span-12 sm:col-span-5 space-y-1.5">
                                        <label htmlFor="profile-first-name" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            First Name
                                        </label>
                                        <input
                                            id="profile-first-name"
                                            type="text"
                                            autoComplete="given-name"
                                            value={firstName}
                                            onChange={(e) => setFirstName(e.target.value)}
                                            placeholder="e.g. Juan"
                                            maxLength={50}
                                            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 placeholder-slate-400 transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                        />
                                    </div>

                                    <div className="col-span-4 sm:col-span-2 space-y-1.5">
                                        <label htmlFor="profile-middle-initial" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            M.I.
                                        </label>
                                        <input
                                            id="profile-middle-initial"
                                            type="text"
                                            autoComplete="additional-name"
                                            value={middleInitial}
                                            onChange={(e) => setMiddleInitial(e.target.value.replace(/[^a-zA-Z.\s]/g, '').toUpperCase().slice(0, 3))}
                                            placeholder="D."
                                            maxLength={3}
                                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-center text-xs sm:text-sm uppercase text-slate-800 placeholder-slate-400 transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                        />
                                    </div>

                                    <div className="col-span-8 sm:col-span-5 space-y-1.5">
                                        <label htmlFor="profile-last-name" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            Last Name
                                        </label>
                                        <input
                                            id="profile-last-name"
                                            type="text"
                                            autoComplete="family-name"
                                            value={lastName}
                                            onChange={(e) => setLastName(e.target.value)}
                                            placeholder="e.g. Dela Cruz"
                                            maxLength={50}
                                            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 placeholder-slate-400 transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                        />
                                    </div>

                                    <div className="col-span-12 sm:col-span-6 space-y-1.5">
                                        <label htmlFor="profile-contact" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            Contact Number
                                        </label>
                                        <input
                                            id="profile-contact"
                                            type="tel"
                                            inputMode="tel"
                                            autoComplete="tel"
                                            value={contactNumber}
                                            onChange={(e) => setContactNumber(e.target.value)}
                                            placeholder="0917 123 4567"
                                            maxLength={20}
                                            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 placeholder-slate-400 transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                        />
                                    </div>

                                    <fieldset className="col-span-12 sm:col-span-6 space-y-1.5 border-0 p-0 m-0">
                                        <legend className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            Gender
                                        </legend>
                                        <div className="grid grid-cols-3 gap-2">
                                            {['Male', 'Female', 'Prefer not to say'].map((option) => {
                                                const isSelected = gender === option;
                                                return (
                                                    <label
                                                        key={option}
                                                        className={`flex min-h-[42px] items-center justify-center rounded-xl border px-2 text-center text-[11px] sm:text-xs font-semibold transition cursor-pointer select-none ${
                                                            isSelected
                                                                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500/20'
                                                                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                                                        }`}
                                                    >
                                                        <input
                                                            type="radio"
                                                            name="profile-gender"
                                                            value={option}
                                                            checked={isSelected}
                                                            onChange={(e) => setGender(e.target.value)}
                                                            className="sr-only"
                                                        />
                                                        <span className="leading-tight">{option}</span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </fieldset>

                                    <div className="col-span-8 sm:col-span-4 space-y-1.5">
                                        <label htmlFor="profile-birthdate" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            Birthdate
                                        </label>
                                        <input
                                            id="profile-birthdate"
                                            type="date"
                                            autoComplete="bday"
                                            min="1900-01-01"
                                            max={todayIso}
                                            value={birthdate}
                                            onChange={(e) => {
                                                const nextVal = e.target.value;
                                                setBirthdate(nextVal);
                                                setAge(computeAgeFromBirthdate(nextVal));
                                            }}
                                            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                        />
                                    </div>

                                    <div className="col-span-4 sm:col-span-2 space-y-1.5">
                                        <label htmlFor="profile-age" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            Age
                                        </label>
                                        <input
                                            id="profile-age"
                                            type="text"
                                            inputMode="numeric"
                                            readOnly
                                            value={age ? `${age} yrs` : ''}
                                            placeholder="—"
                                            title="Automatically calculated from birthdate"
                                            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-2.5 text-center text-xs sm:text-sm font-bold text-slate-700 cursor-default"
                                        />
                                    </div>

                                    <div className="col-span-12 sm:col-span-6 space-y-1.5">
                                        <label htmlFor="profile-email" className="block text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500">
                                            Email Address
                                        </label>
                                        <input
                                            id="profile-email"
                                            type="email"
                                            value={email}
                                            readOnly
                                            disabled
                                            title="Email address is managed by your sign-in account"
                                            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm text-slate-500 cursor-not-allowed"
                                        />
                                    </div>
                                </div>

                                <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div>
                                        <h4 className="text-xs sm:text-sm font-bold text-slate-800">Account Password</h4>
                                        <p className="text-[11px] sm:text-xs text-slate-500">Update your account password or set a new one</p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => onViewChange?.('reset-password', { isRecoveryFlow: false })}
                                        className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs sm:text-sm font-semibold text-slate-700 transition cursor-pointer active:scale-95"
                                    >
                                        Change Password
                                    </button>
                                </div>

                                {/* Compact Save Changes Row tucked cleanly inside Personal Information */}
                                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                                    <div className="min-h-[20px] flex items-center">
                                        {savedSuccess && (
                                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600">
                                                <CheckCircle2 size={15} />
                                                Profile Updated!
                                            </span>
                                        )}
                                        {errorMessage && !savedSuccess && (
                                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600">
                                                <AlertCircle size={15} />
                                                Not saved
                                            </span>
                                        )}
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={saving}
                                        className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold shadow-sm shadow-emerald-600/20 transition-all active:scale-[0.98] cursor-pointer ml-auto"
                                    >
                                        {saving && <Loader2 size={15} className="animate-spin" />}
                                        {saving ? 'Saving...' : 'Save Changes'}
                                    </button>
                                </div>
                            </div>

                        </div>
                    </form>

                    {/* Two-Factor Authentication Security Settings */}
                    <TwoFactorSettingsCard role={role} />

                    {/* My Contributions & Reports Tracker */}
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                            <div>
                                <h3 className="text-sm sm:text-base font-bold text-slate-800">
                                    My Contributions &amp; Issue Reports
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Track the verification status of establishments, products, and reports you submitted.
                                </p>
                            </div>

                            {/* Filter Pills */}
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {[
                                    { id: 'all', label: `All (${combinedSubmissions.length})` },
                                    { id: 'establishment', label: `Places (${myEstablishments.length})` },
                                    { id: 'product', label: `Products (${myProducts.length})` },
                                    { id: 'report', label: `Reports (${myReports.length})` },
                                ].map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setActiveFilter(tab.id)}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                                            activeFilter === tab.id
                                                ? 'bg-emerald-600 text-white shadow-xs'
                                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {submissionsLoading ? (
                            <div className="py-8 flex items-center justify-center gap-2 text-xs sm:text-sm text-slate-500">
                                <Loader2 size={16} className="animate-spin text-emerald-600" />
                                Loading your submission history...
                            </div>
                        ) : filteredSubmissions.length === 0 ? (
                            <EmptyState
                                icon={History}
                                title="No submissions found in this category yet"
                                description="When you contribute a Halal establishment, packaged product, or compliance report, its live review status will appear here."
                            />
                        ) : (
                            <div className="divide-y divide-slate-100">
                                {filteredSubmissions.slice((subPage - 1) * subItemsPerPage, subPage * subItemsPerPage).map((item) => {
                                    const IconComp =
                                        item.kind === 'establishment'
                                            ? Building2
                                            : item.kind === 'product'
                                            ? Package
                                            : Flag;

                                    const badgeStyles =
                                        item.badgeType === 'approved'
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                            : item.badgeType === 'rejected'
                                            ? 'bg-red-50 text-red-700 border-red-200'
                                            : 'bg-amber-50 text-amber-800 border-amber-200';

                                    const BadgeIcon =
                                        item.badgeType === 'approved'
                                            ? CheckCircle2
                                            : item.badgeType === 'rejected'
                                            ? XCircle
                                            : Clock;

                                    const cleanNote = formatCleanNote(item.note);

                                    return (
                                        <div
                                            key={item.uid}
                                            className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                        >
                                            <div className="flex items-start gap-3 min-w-0">
                                                <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                                                    <IconComp size={17} />
                                                </div>
                                                <div className="min-w-0 space-y-0.5">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="text-xs sm:text-sm font-bold text-slate-800 truncate">
                                                            {item.title}
                                                        </span>
                                                        <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                                                            {item.kindLabel}
                                                        </span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 truncate">{item.subtitle}</p>
                                                    {cleanNote && (
                                                        <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1 mt-1">
                                                            {cleanNote}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0 pl-12 sm:pl-0">
                                                <span
                                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${badgeStyles}`}
                                                >
                                                    <BadgeIcon size={13} />
                                                    {item.badgeLabel}
                                                </span>

                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {!submissionsLoading && filteredSubmissions.length > 0 && (
                            <Pagination
                                currentPage={subPage}
                                totalItems={filteredSubmissions.length}
                                itemsPerPage={subItemsPerPage}
                                onPageChange={setSubPage}
                                onItemsPerPageChange={setSubItemsPerPage}
                                itemsPerPageOptions={[6, 12, 24]}
                                itemLabel="contributions"
                            />
                        )}
                    </div>
                </>
            )}
        </div>
    );
};

export default ProfilePage;

import { supabase } from '../lib/supabaseClient';

const DEFAULT_PROD_API_URL = 'https://halalverify-backend.onrender.com';

function isTrustedCustomApiUrl(candidate) {
    if (!candidate || typeof candidate !== 'string') return false;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        const host = parsed.hostname.toLowerCase();
        const envUrl = import.meta.env.VITE_API_BASE_URL;
        const allowedHosts = new Set(['halalverify-backend.onrender.com']);
        if (envUrl) {
            try {
                allowedHosts.add(new URL(envUrl).hostname.toLowerCase());
            } catch {
                // ignore invalid build-time URL
            }
        }
        if (import.meta.env.DEV && (host === 'localhost' || host === '127.0.0.1')) {
            return true;
        }
        if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
            return true;
        }
        return parsed.protocol === 'https:' && allowedHosts.has(host);
    } catch {
        return false;
    }
}

// Cleanse any untrusted/legacy custom API pointers from browser localStorage
if (typeof window !== 'undefined') {
    try {
        const stored = localStorage.getItem('halalverify_api_url');
        if (stored && !isTrustedCustomApiUrl(stored)) {
            localStorage.removeItem('halalverify_api_url');
        }
    } catch (e) {
        void e;
    }
}

function resolveApiBaseUrl() {
    if (typeof window !== 'undefined') {
        const customUrl = localStorage.getItem('halalverify_api_url');
        if (isTrustedCustomApiUrl(customUrl)) {
            return customUrl.replace(/\/+$/, '');
        }

        // When running in local development, route to local FastAPI server
        if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
            return 'http://localhost:8000';
        }

        const envUrl = import.meta.env.VITE_API_BASE_URL;
        if (envUrl && envUrl.startsWith('http') && !envUrl.includes('trycloudflare.com') && !envUrl.includes('ngrok')) {
            return envUrl.replace(/\/+$/, '');
        }
    }

    // Default primary cloud backend (100% cloud execution, 0MB local dependency)
    return DEFAULT_PROD_API_URL;
}

export const API_BASE_URL = resolveApiBaseUrl();

/**
 * fetch wrapper that attaches the current Supabase session token.
 * Backend write endpoints reject requests without a valid bearer token.
 */
export async function authFetch(url, options = {}) {
    const { timeout = 60000, signal: userSignal, ...fetchOptions } = options;
    let session = null;
    try {
        const sessionPromise = supabase.auth.getSession();
        const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve({ data: {} }), 5000));
        const sessionRes = await Promise.race([sessionPromise, timeoutPromise]);
        session = sessionRes?.data?.session;
    } catch (e) {
        void e;
    }

    // Direct localStorage backup if getSession was slow or empty
    if (!session?.access_token && typeof window !== 'undefined') {
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
                    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
                    if (parsed?.access_token) {
                        session = parsed;
                        break;
                    }
                }
            }
        } catch (e) {
            void e;
        }
    }

    const headers = new Headers(fetchOptions.headers || {});

    // Ensure ngrok free interstitial page is bypassed for API calls
    headers.set('ngrok-skip-browser-warning', 'true');

    if (session?.access_token) {
        headers.set('Authorization', `Bearer ${session.access_token}`);
    }

    const executeFetch = async (targetUrl) => {
        if (timeout && !userSignal) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);
            try {
                const res = await fetch(targetUrl, { ...fetchOptions, headers, signal: controller.signal });
                clearTimeout(timeoutId);
                return res;
            } catch (err) {
                clearTimeout(timeoutId);
                throw err;
            }
        }
        return fetch(targetUrl, { ...fetchOptions, headers, signal: userSignal });
    };

    try {
        const primaryRes = await executeFetch(url);
        // If primary call to cloud Render backend returned gateway error (502/503/504) while on localhost, fallback to localhost:8000
        if (
            typeof window !== 'undefined' &&
            (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
            [502, 503, 504].includes(primaryRes.status) &&
            url.includes('halalverify-backend.onrender.com')
        ) {
            const localUrl = url.replace('https://halalverify-backend.onrender.com', 'http://localhost:8000');
            try {
                return await executeFetch(localUrl);
            } catch {
                return primaryRes;
            }
        }
        return primaryRes;
    } catch (netErr) {
        // If network error occurred (e.g. cloud offline/timeout) while developing locally, fallback to local backend
        if (
            typeof window !== 'undefined' &&
            (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
            url.includes('halalverify-backend.onrender.com')
        ) {
            const localUrl = url.replace('https://halalverify-backend.onrender.com', 'http://localhost:8000');
            return await executeFetch(localUrl);
        }
        throw netErr;
    }
}

const TRANSIENT_COLD_START_STATUSES = new Set([502, 503, 504, 520, 521, 522, 524]);

async function waitForBackendWakeup(baseUrl, maxWaitMs = 55000) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        const remaining = deadline - Date.now();
        const attemptTimeout = Math.min(12000, Math.max(2000, remaining));
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), attemptTimeout);
        try {
            const res = await fetch(`${baseUrl}/health`, {
                method: 'GET',
                headers: { 'ngrok-skip-browser-warning': 'true' },
                signal: controller.signal,
            });
            clearTimeout(timer);
            if (res.ok) return true;
        } catch {
            clearTimeout(timer);
        }
        const pauseMs = Math.min(3000, Math.max(0, deadline - Date.now()));
        if (pauseMs <= 0) break;
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    return false;
}

/**
 * HalalVerify backend analysis: FastAPI + RapidOCR + Supabase.
 * Automatically wakes up sleeping Render containers and retries once before failing.
 */
export async function analyzeImage(base64Image, mode, options = {}) {
    const { onStatusChange } = options;
    const primaryUrl = resolveApiBaseUrl();
    const cloudUrl = DEFAULT_PROD_API_URL;
    const endpointsToTry = [
        primaryUrl,
        primaryUrl !== cloudUrl ? cloudUrl : null
    ].filter(Boolean);

    let lastError = null;

    const sendScanRequest = (endpoint) =>
        authFetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'ngrok-skip-browser-warning': 'true',
            },
            body: JSON.stringify({ imageBase64: base64Image }),
            timeout: 75000,
        });

    for (const baseUrl of endpointsToTry) {
        const endpoint = mode === 'label'
            ? `${baseUrl}/analyze/label`
            : `${baseUrl}/analyze/certificate`;
        const isCloudHost = baseUrl.includes('onrender.com') || baseUrl === cloudUrl;
        const maxAttempts = isCloudHost ? 2 : 1;

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const response = await sendScanRequest(endpoint);

                if (response.ok) {
                    return await response.json();
                }

                const errorText = await response.text().catch(() => '');
                lastError = new Error(`Backend (${baseUrl}) returned ${response.status}: ${errorText}`);
                console.warn(`[HalalVerify API] HTTP ${response.status} from ${baseUrl} (attempt ${attempt}/${maxAttempts})`);

                const isTransient = TRANSIENT_COLD_START_STATUSES.has(response.status);
                if (isTransient && attempt < maxAttempts) {
                    onStatusChange?.('waking');
                    await waitForBackendWakeup(baseUrl);
                    continue;
                }
                break;
            } catch (err) {
                lastError = err;
                console.warn(`[HalalVerify API] Connection failure on ${baseUrl} (attempt ${attempt}/${maxAttempts}):`, err.message || err);

                const browserOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
                if (browserOnline && attempt < maxAttempts) {
                    onStatusChange?.('waking');
                    await waitForBackendWakeup(baseUrl);
                    continue;
                }
                break;
            }
        }
    }

    throw lastError || new Error('Backend server is unreachable on all configured endpoints.');
}

/**
 * Offline placeholder shown ONLY when the FastAPI server is unreachable.
 * Never use for production or evaluation.
 */
export function simulateFallback(mode) {
    if (mode === 'label') {
        return {
            isOfflineFallback: true,
            logoDetected: false,
            logoConfidence: 0,
            logoBody: 'Not checked (offline)',
            ingredientStatus: 'MISSING_OR_UNREADABLE',
            ingredientsFound: [],
            flaggedIngredients: [],
            verdict: 'Neutral',
            riskLevel: 'Unverified',
            analysisSummary:
                'The backend server is offline, so no OCR analysis was performed. This is placeholder data.',
            recommendations: [
                'Reconnect and scan again — this result is not a verification.',
            ],
            ocrText: '',
            pipelineStages: [
                { step: 1, name: "Image Acquisition & Preprocessing", module: "OpenCV / Volatile Memory", status: "Success", latencyMs: 25.4, details: "Frame captured and scaled in volatile memory." },
                { step: 2, name: "Halal Logo Localization", module: "Ultralytics YOLOv8-Nano (CNN)", status: "None", latencyMs: 45.1, details: "Offline fallback state: no server inference available." },
                { step: 3, name: "Ingredient Label Text Extraction", module: "RapidOCR (ONNX Runtime)", status: "Offline", latencyMs: 0, details: "Optical recognition offline." },
                { step: 4, name: "Chemical Additive Lexicon Screening", module: "Supabase PostgreSQL Lexicon", status: "Pending", latencyMs: 0, details: "135-additive database not queried." },
                { step: 5, name: "Decision-Tree Compliance Classification", module: "Hierarchical Rule Engine", status: "Neutral", latencyMs: 1.2, details: "Defaulted to Neutral (Unverified) due to offline state." }
            ],
            totalLatencyMs: 71.7,
        };
    }
    return {
        isOfflineFallback: true,
        certifyingBody: 'Not detected (offline)',
        establishmentName: 'Not detected',
        certificateNumber: 'Not detected',
        expirationDate: null,
        layoutConfidence: 0,
        structuralZones: [],
        status: 'Unverified',
        authenticationNote:
            'The backend server is offline, so no certificate analysis was performed. This is placeholder data.',
    };
}

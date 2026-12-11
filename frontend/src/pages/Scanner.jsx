import { useState, useRef, useEffect } from 'react';
import Toast from '../components/ui/Toast';
import { analyzeImage, simulateFallback, API_BASE_URL, authFetch } from '../utils/api';
import { validateUploadFile } from '../utils/security';
import { mergeLabelScans } from '../utils/scanFusion';
import { useCameraStream } from '../hooks/useCameraStream';
import CameraViewfinder from '../components/scanner/CameraViewfinder';
import LabelResultsSheet from '../components/scanner/LabelResultsSheet';
import CertResultsSheet from '../components/scanner/CertResultsSheet';

export const Scanner = ({ onViewChange }) => {
    // Mode state: 'label' (Logo & Ingredients) vs 'cert' (Certificate Analyzer)
    const [scannerMode, setScannerMode] = useState('label');
    const [selectedImage, setSelectedImage] = useState(null);
    const [isLoading, setIsLoading] = useState(false);
    const [loadingStage, setLoadingStage] = useState('scanning');
    const [, setErrorMsg] = useState(null);
    const [toast, setToast] = useState({ visible: false, message: '', type: 'info' });

    // Multi-Capture Packaging Fusion State
    const [fusionState, setFusionState] = useState(null);

    // Inspection Output
    const [scanResult, setScanResult] = useState(null);
    const [certResult, setCertResult] = useState(null);
    const [showResultsSheet, setShowResultsSheet] = useState(false);

    // Touch Swipe Gesture State
    const touchStartRef = useRef({ x: 0, y: 0, time: 0 });

    // Keyboard Escape to dismiss results on desktop
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape' && showResultsSheet) {
                setShowResultsSheet(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [showResultsSheet]);

    // Pre-warm cloud backend in background so it is active before capture
    useEffect(() => {
        fetch(`${API_BASE_URL}/health`).catch(() => {});
    }, []);

    // Custom Camera Stream Hook
    const {
        videoRef,
        canvasRef,
        isCapturing,
        isSnapping,
        actualFacing,
        isMirrored,
        zoom,
        zoomCapabilities,
        torchOn,
        torchSupported,
        focusRing,
        startCamera,
        stopCamera,
        toggleCamera,
        toggleTorch,
        applyZoom,
        handleTapToFocus,
        captureFrame,
        cameraError,
    } = useCameraStream(setToast);

    /**
     * Send captured payload to FastAPI AI backend
     */
    const triggerAIScan = async (base64Img) => {
        setIsLoading(true);
        setLoadingStage('scanning');
        setErrorMsg(null);
        try {
            const result = await analyzeImage(base64Img, scannerMode, {
                onStatusChange: (stage) => setLoadingStage(stage),
            });
            if (scannerMode === 'label') {
                if (fusionState?.active && fusionState.firstScan) {
                    const merged = mergeLabelScans(
                        fusionState.firstScan,
                        result,
                        fusionState.firstImage,
                        base64Img
                    );

                    const primaryScanId = fusionState.firstScan?.scan_id;
                    const secondaryScanId = result?.scan_id;
                    if (primaryScanId) {
                        merged.scan_id = primaryScanId;
                        const compactMerged = {
                            ...merged,
                            logoCropBase64: undefined,
                            images: undefined,
                            logoAuthenticity: merged.logoAuthenticity
                                ? { ...merged.logoAuthenticity, detectedCropBase64: undefined }
                                : undefined,
                        };
                        authFetch(`${API_BASE_URL}/api/v1/scan-history/fusion`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                primary_scan_id: primaryScanId,
                                secondary_scan_id: secondaryScanId,
                                merged_result: compactMerged,
                            }),
                        }).catch((err) => {
                            console.warn('Fusion consolidation background sync notice:', err);
                        });
                    }

                    setScanResult(merged);
                    setFusionState(null);
                    setToast({
                        visible: true,
                        message: 'Multi-angle packaging fusion complete!',
                        type: 'success'
                    });
                } else {
                    setScanResult(result);
                }
            } else {
                setCertResult(result);
            }
        } catch (err) {
            console.error('Backend scan failed:', err);
            setErrorMsg('Backend server unreachable. Please retry in a moment.');
            if (scannerMode === 'label' && fusionState?.active && fusionState.firstScan) {
                // Keep the previous valid scan intact instead of merging offline placeholder data
                setScanResult(fusionState.firstScan);
                setSelectedImage(fusionState.firstImage);
                setFusionState(null);
                setToast({
                    visible: true,
                    message: 'Cloud AI server was unreachable. Previous scan kept — tap to try adding the next part again.',
                    type: 'error',
                });
            } else {
                const result = simulateFallback(scannerMode);
                if (scannerMode === 'label') {
                    setScanResult(result);
                } else {
                    setCertResult(result);
                }
            }
        } finally {
            setLoadingStage('scanning');
            setIsLoading(false);
        }
    };

    /**
     * Trigger secondary scan for multi-angle / multi-part packaging fusion
     */
    const handleScanSecondary = (target) => {
        const currentCount = scanResult?.images?.length || 1;
        setFusionState({
            active: true,
            target,
            step: currentCount + 1,
            firstScan: scanResult,
            firstImage: selectedImage
        });
        setShowResultsSheet(false);
        startCamera(actualFacing);
        setToast({
            visible: true,
            message: target === 'continue-ingredients'
                ? `Part ${currentCount + 1}: Point camera at the continuing ingredients`
                : target === 'ingredients'
                ? 'Point camera at the ingredients panel'
                : 'Point camera at the Halal logo seal',
            type: 'info'
        });
    };

    /**
     * Cancel secondary scan and restore first result
     */
    const handleCancelFusion = () => {
        stopCamera();
        if (fusionState?.firstScan) {
            setScanResult(fusionState.firstScan);
            setSelectedImage(fusionState.firstImage);
            setShowResultsSheet(true);
        }
        setFusionState(null);
    };

    /**
     * Frame capture handler
     */
    const handleCapture = () => {
        captureFrame((dataUrl) => {
            setSelectedImage(dataUrl);
            setShowResultsSheet(true);
            triggerAIScan(dataUrl);
        });
    };

    /**
     * File upload handler for gallery and native phone camera
     */
    const handleFileUpload = (e) => {
        const file = e.target.files?.[0];
        if (file) {
            const validation = validateUploadFile(file, {
                maxSizeMB: 10,
                allowedTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
            });
            if (!validation.valid) {
                setToast({ visible: true, message: validation.error, type: 'error' });
                e.target.value = '';
                return;
            }

            const reader = new FileReader();
            reader.onerror = () => {
                setToast({ visible: true, message: 'Failed to read the selected image file.', type: 'error' });
            };
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => {
                    setToast({ visible: true, message: 'Selected file could not be decoded as an image.', type: 'error' });
                };
                img.onload = () => {
                    const maxDim = 1280;
                    let w = img.width;
                    let h = img.height;
                    if (Math.max(w, h) > maxDim) {
                        const ratio = maxDim / Math.max(w, h);
                        w = Math.round(w * ratio);
                        h = Math.round(h * ratio);
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        setToast({ visible: true, message: 'Unable to prepare image canvas for scanning.', type: 'error' });
                        return;
                    }
                    ctx.drawImage(img, 0, 0, w, h);
                    const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.85);

                    setSelectedImage(compressedDataUrl);
                    setShowResultsSheet(true);
                    stopCamera();
                    triggerAIScan(compressedDataUrl);
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        }
        e.target.value = '';
    };

    /**
     * Reset state and resume camera
     */
    const resetState = () => {
        setSelectedImage(null);
        setScanResult(null);
        setCertResult(null);
        setErrorMsg(null);
        setFusionState(null);
        setShowResultsSheet(false);
        startCamera(actualFacing);
    };

    /**
     * Touch swipe gesture listeners for horizontal mode switching
     */
    const handleTouchStart = (e) => {
        if (!e.touches || e.touches.length === 0) return;
        touchStartRef.current = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            time: Date.now()
        };
    };

    const handleTouchEnd = (e) => {
        if (!e.changedTouches || e.changedTouches.length === 0) return;
        const deltaX = e.changedTouches[0].clientX - touchStartRef.current.x;
        const deltaY = e.changedTouches[0].clientY - touchStartRef.current.y;
        const elapsed = Date.now() - touchStartRef.current.time;

        if (elapsed < 400 && Math.abs(deltaX) > 60 && Math.abs(deltaX) > Math.abs(deltaY) * 1.4) {
            if (deltaX < 0 && scannerMode === 'label') {
                setScannerMode('cert');
                if (window.navigator?.vibrate) window.navigator.vibrate(25);
                setToast({ visible: true, message: 'Switched to Halal Certificate Analyzer', type: 'info' });
            } else if (deltaX > 0 && scannerMode === 'cert') {
                setScannerMode('label');
                if (window.navigator?.vibrate) window.navigator.vibrate(25);
                setToast({ visible: true, message: 'Switched to Halal Logo & Label Scanner', type: 'info' });
            }
        }
    };

    return (
        <div
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="flex-1 flex flex-col h-full bg-slate-100 text-slate-950 p-2 sm:p-4 md:p-6 overflow-hidden relative"
        >
            {/* Page Header */}
            <div className="mb-2 shrink-0 rounded-xl sm:rounded-2xl bg-white border border-slate-200/90 p-2.5 sm:px-4 sm:py-3 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                        <div className="min-w-0 flex-1">
                            <h2 className="text-sm sm:text-lg font-bold text-black tracking-tight">
                                Optical AI Scanner
                            </h2>
                            <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 leading-snug">
                                Advisory seal detection &amp; additive screening &middot; Photos are sent to our backend and Google Gemini Vision OCR (with RapidOCR failover).
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Camera Viewfinder & Results Workspace */}
            <div className={`flex-1 min-h-0 w-full relative ${showResultsSheet ? 'lg:grid lg:grid-cols-12 lg:gap-5' : 'flex flex-col'}`}>
                {/* Left Column on Desktop / Full Viewport on Mobile */}
                <div className={`h-full min-h-0 flex flex-col ${showResultsSheet ? 'lg:col-span-5 xl:col-span-5' : 'w-full max-w-4xl mx-auto flex-1'}`}>
                    <CameraViewfinder
                        scannerMode={scannerMode}
                        setScannerMode={setScannerMode}
                        isCapturing={isCapturing}
                        isSnapping={isSnapping}
                        cameraError={cameraError}
                        videoRef={videoRef}
                        canvasRef={canvasRef}
                        selectedImage={selectedImage}
                        scanResult={scanResult}
                        certResult={certResult}
                        showResultsSheet={showResultsSheet}
                        onOpenResultsSheet={() => setShowResultsSheet(true)}
                        isMirrored={isMirrored}
                        zoom={zoom}
                        zoomCapabilities={zoomCapabilities}
                        applyZoom={applyZoom}
                        toggleCamera={toggleCamera}
                        torchOn={torchOn}
                        torchSupported={torchSupported}
                        toggleTorch={toggleTorch}
                        focusRing={focusRing}
                        handleTapToFocus={handleTapToFocus}
                        onCapture={handleCapture}
                        onFileUpload={handleFileUpload}
                        onReset={resetState}
                        fusionState={fusionState}
                        onCancelFusion={handleCancelFusion}
                    />
                </div>

                {/* Right Column on Desktop / Absolute Sheet on Mobile */}
                {showResultsSheet && (
                    <div className="contents lg:block lg:col-span-7 xl:col-span-7 lg:h-full lg:min-h-0">
                        {scannerMode === 'label' && (
                            <LabelResultsSheet
                                scanResult={scanResult}
                                selectedImage={selectedImage}
                                isLoading={isLoading}
                                loadingStage={loadingStage}
                                onReset={resetState}
                                onRetry={() => selectedImage && triggerAIScan(selectedImage)}
                                onClose={() => setShowResultsSheet(false)}
                                onViewChange={onViewChange}
                                onScanSecondary={handleScanSecondary}
                            />
                        )}

                        {scannerMode === 'cert' && (
                            <CertResultsSheet
                                certResult={certResult}
                                isLoading={isLoading}
                                loadingStage={loadingStage}
                                onReset={resetState}
                                onRetry={() => selectedImage && triggerAIScan(selectedImage)}
                                onClose={() => setShowResultsSheet(false)}
                                onViewChange={onViewChange}
                            />
                        )}
                    </div>
                )}
            </div>

            {/* Notification Toast */}
            <Toast
                visible={toast.visible}
                message={toast.message}
                type={toast.type}
                onClose={() => setToast({ visible: false, message: '', type: 'info' })}
            />
        </div>
    );
};

export default Scanner;

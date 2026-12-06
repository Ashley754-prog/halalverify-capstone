import { useRef, useState, useEffect } from 'react';
import {
    Camera,
    Image as ImageIcon,
    SwitchCamera,
    Crosshair,
    ShieldCheck,
    ShieldAlert,
    AlertTriangle,
    ChevronRight,
    ScanSearch,
    FileText,
    Layers,
    Zap,
    Info,
    XCircle
} from 'lucide-react';

export const CameraViewfinder = ({
    scannerMode,
    setScannerMode,
    isCapturing,
    isSnapping = false,
    cameraError = null,
    videoRef,
    canvasRef,
    selectedImage,
    scanResult,
    certResult = null,
    showResultsSheet = false,
    onOpenResultsSheet = null,
    isMirrored,
    zoom,
    zoomCapabilities,
    applyZoom,
    toggleCamera,
    torchOn = false,
    torchSupported = false,
    toggleTorch = null,
    focusRing,
    handleTapToFocus,
    onCapture,
    onFileUpload,
    onReset,
    fusionState = null,
    onCancelFusion = null,
}) => {
    const containerRef = useRef(null);
    const galleryInputRef = useRef(null);
    const flashTimerRef = useRef(null);
    const [isVideoPlaying, setIsVideoPlaying] = useState(false);
    const [cameraSlowStart, setCameraSlowStart] = useState(false);
    const [shutterFlash, setShutterFlash] = useState(false);

    useEffect(() => {
        return () => {
            if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
        };
    }, []);

    const triggerShutterClick = () => {
        if (isSnapping || (isCapturing && !isVideoPlaying)) return;
        if (isCapturing) {
            setShutterFlash(true);
            if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
            flashTimerRef.current = setTimeout(() => setShutterFlash(false), 140);
            onCapture();
        } else {
            onReset();
        }
    };

    useEffect(() => {
        if (!isCapturing) {
            setIsVideoPlaying(false);
        }
    }, [isCapturing]);

    useEffect(() => {
        if (!isCapturing || isVideoPlaying || cameraError || selectedImage) {
            setCameraSlowStart(false);
            return;
        }
        const timer = window.setTimeout(() => setCameraSlowStart(true), 3000);
        return () => window.clearTimeout(timer);
    }, [isCapturing, isVideoPlaying, cameraError, selectedImage]);

    const getResultBadgeData = () => {
        if (showResultsSheet || fusionState?.active) return null;

        if (scannerMode === 'cert' && certResult) {
            if (certResult.isOfflineFallback || certResult.authenticationNote?.toLowerCase().includes('offline')) {
                return {
                    statusLabel: 'Server Waking · Retry',
                    themeClasses: 'bg-amber-600/90 hover:bg-amber-600 text-white border-amber-400/50 shadow-amber-950/40',
                    icon: <AlertTriangle size={14} className="text-amber-200 shrink-0" />,
                };
            }
            const certStatus = String(certResult.status || '').trim().toLowerCase();
            if (certStatus === 'valid') {
                return {
                    statusLabel: 'Certificate Valid',
                    themeClasses: 'bg-emerald-600/90 hover:bg-emerald-600 text-white border-emerald-400/50 shadow-emerald-950/40',
                    icon: <ShieldCheck size={14} className="text-emerald-200 shrink-0" />,
                };
            }
            if (certStatus === 'expired') {
                return {
                    statusLabel: 'Certificate Expired',
                    themeClasses: 'bg-rose-600/90 hover:bg-rose-600 text-white border-rose-400/50 shadow-rose-950/40',
                    icon: <XCircle size={14} className="text-rose-200 shrink-0" />,
                };
            }
            if (certStatus === 'invalid' || certStatus === 'suspended') {
                return {
                    statusLabel: 'Certificate Invalid',
                    themeClasses: 'bg-rose-600/90 hover:bg-rose-600 text-white border-rose-400/50 shadow-rose-950/40',
                    icon: <ShieldAlert size={14} className="text-rose-200 shrink-0" />,
                };
            }
            return {
                statusLabel: 'Certificate Unverified',
                themeClasses: 'bg-slate-800/95 hover:bg-slate-750 text-slate-200 border-slate-600 shadow-slate-950/60',
                icon: <Info size={14} className="text-slate-300 shrink-0" />,
            };
        }

        if (scannerMode === 'label' && scanResult) {
            if (scanResult.isOfflineFallback || scanResult.analysisSummary?.toLowerCase().includes('offline')) {
                return {
                    statusLabel: 'Server Waking · Retry',
                    themeClasses: 'bg-amber-600/90 hover:bg-amber-600 text-white border-amber-400/50 shadow-amber-950/40',
                    icon: <AlertTriangle size={14} className="text-amber-200 shrink-0" />,
                };
            }
            const verdict = (scanResult.verdict || '').toLowerCase();
            const risk = (scanResult.riskLevel || '').toLowerCase();
            const isNoFoodLabel =
                risk.includes('no food label') ||
                risk.includes('no product');
            const isHalal = verdict === 'green' || risk.includes('no prohibited');
            const isHaram = !isHalal && (verdict === 'red' || risk.includes('not halal') || risk.includes('prohibit') || risk.includes('haram'));
            const isUnverified = !isHalal && !isHaram && (verdict === 'neutral' || risk.includes('unverified') || risk.includes('incomplete'));

            if (isNoFoodLabel) {
                return {
                    statusLabel: 'No Food Label',
                    themeClasses: 'bg-slate-800/95 hover:bg-slate-750 text-slate-200 border-slate-700 shadow-slate-950/60',
                    icon: <ScanSearch size={14} className="text-slate-400 shrink-0" />,
                };
            }

            if (isHaram) {
                return {
                    statusLabel: 'Haram',
                    themeClasses: 'bg-red-600/90 hover:bg-red-600 text-white border-red-400/50 shadow-red-950/40',
                    icon: <ShieldAlert size={14} className="text-red-200 shrink-0" />,
                };
            }
            if (isHalal) {
                return {
                    statusLabel: 'No Prohibited Additives',
                    themeClasses: 'bg-emerald-600/90 hover:bg-emerald-600 text-white border-emerald-400/50 shadow-emerald-950/40',
                    icon: <ShieldCheck size={14} className="text-emerald-200 shrink-0" />,
                };
            }
            if (isUnverified) {
                return {
                    statusLabel: 'Unverified',
                    themeClasses: 'bg-slate-700/95 hover:bg-slate-700 text-slate-100 border-slate-500/60 shadow-slate-950/50',
                    icon: <ScanSearch size={14} className="text-slate-300 shrink-0" />,
                };
            }
            return {
                statusLabel: 'Doubtful',
                themeClasses: 'bg-amber-600/90 hover:bg-amber-600 text-white border-amber-400/50 shadow-amber-950/40',
                icon: <AlertTriangle size={14} className="text-amber-200 shrink-0" />,
            };
        }

        return null;
    };

    const badgeData = getResultBadgeData();
    const showCameraFallback = !selectedImage && (Boolean(cameraError) || !isCapturing || cameraSlowStart);

    return (
        <div className="flex-1 flex flex-col min-h-0">
            {/* Simple & Clean Mode Switcher */}
            <div className="flex items-center justify-center mb-2 px-1 shrink-0">
                <div className="inline-flex p-1 bg-slate-900/95 border border-slate-800 rounded-xl shadow-inner">
                    <button
                        type="button"
                        onClick={() => {
                            setScannerMode('label');
                            if (selectedImage) onReset();
                        }}
                        className={`flex items-center gap-1.5 py-1.5 px-4 rounded-lg text-xs font-semibold transition-all ${
                            scannerMode === 'label'
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'text-slate-400 hover:text-white'
                        }`}
                    >
                        <ScanSearch size={14} />
                        <span>Product Label</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setScannerMode('cert');
                            if (selectedImage) onReset();
                        }}
                        className={`flex items-center gap-1.5 py-1.5 px-4 rounded-lg text-xs font-semibold transition-all ${
                            scannerMode === 'cert'
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'text-slate-400 hover:text-white'
                        }`}
                    >
                        <FileText size={14} />
                        <span>Certificate</span>
                    </button>
                </div>
            </div>

            {/* Immersive Viewfinder Container */}
            <div
                ref={containerRef}
                onClick={(e) => {
                    if (isCapturing && isVideoPlaying && !showCameraFallback) {
                        handleTapToFocus(e, containerRef);
                    }
                }}
                className="relative flex-1 w-full rounded-2xl bg-black border border-slate-800 overflow-hidden shadow-2xl flex flex-col justify-between select-none"
                style={{ touchAction: 'pan-y' }}
            >
                {/* 1. Live Camera Stream */}
                {isCapturing && (
                    <video
                        ref={videoRef}
                        playsInline
                        muted
                        autoPlay
                        onPlaying={() => {
                            setIsVideoPlaying(true);
                            setCameraSlowStart(false);
                        }}
                        onEmptied={() => setIsVideoPlaying(false)}
                        className={`absolute inset-0 w-full h-full object-cover transition-[opacity,transform] duration-200 will-change-transform ${
                            isVideoPlaying ? 'opacity-100' : 'opacity-0'
                        }`}
                        style={{
                            transform: `${isMirrored ? 'scaleX(-1)' : 'scaleX(1)'} ${
                                !zoomCapabilities && zoom > 1 ? `scale(${zoom})` : ''
                            }`.trim()
                        }}
                    />
                )}

                {/* Instant Shutter Flash Overlay */}
                {shutterFlash && (
                    <div className="pointer-events-none absolute inset-0 z-40 bg-white/75 transition-opacity duration-150" />
                )}

                {/* 2. Captured Photo Preview (Clean, no cluttered bounding boxes) */}
                {selectedImage && !isCapturing && (
                    <div className="absolute inset-0 w-full h-full bg-slate-950 flex items-center justify-center overflow-hidden">
                        <img
                            src={selectedImage}
                            alt="Captured Frame"
                            className="w-full h-full object-contain"
                        />
                    </div>
                )}

                {/* 3A. Calm Warmup State while WebRTC camera starts (first 3s) */}
                {!selectedImage && isCapturing && !cameraError && !isVideoPlaying && !cameraSlowStart && (
                    <div
                        className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-10 bg-slate-950"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="relative w-14 h-14 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center text-emerald-400 mb-3 shadow-lg">
                            <span className="absolute inset-0 rounded-full border-2 border-emerald-500/20 border-t-emerald-400 animate-spin" />
                            <Camera size={24} />
                        </div>
                        <p className="text-xs font-medium text-slate-400">Opening camera...</p>
                    </div>
                )}

                {/* 3B. Friendly Fallback View when Camera is Paused, Unavailable/Denied, or Timed Out (>3s) */}
                {showCameraFallback && (
                    <div
                        className="absolute inset-0 flex flex-col items-center justify-center pt-14 pb-5 px-4 sm:px-6 overflow-y-auto text-center z-10 bg-slate-950/90"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-emerald-400 mb-3 sm:mb-4 shadow-xl shrink-0">
                            <Camera className="w-6 h-6 sm:w-[30px] sm:h-[30px]" />
                        </div>
                        <h3 className="text-base font-bold text-white mb-1">
                            {cameraError
                                ? 'Camera Access Unavailable'
                                : cameraSlowStart
                                ? 'Still Waiting for Camera'
                                : 'Camera Paused'}
                        </h3>
                        <p className="text-xs text-slate-300 max-w-xs mb-4 sm:mb-5 leading-relaxed">
                            {cameraError
                                ? 'Allow camera permission in your browser settings, or upload a clear photo of the product label from your gallery.'
                                : cameraSlowStart
                                ? 'Waiting for camera permission or video feed. You can also upload a product photo directly from your gallery.'
                                : 'Tap below to resume the live camera or pick a product photo from your gallery.'}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2.5">
                            <button
                                type="button"
                                onClick={() => galleryInputRef.current?.click()}
                                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-5 py-2.5 rounded-xl shadow-lg flex items-center gap-2 active:scale-95 transition cursor-pointer"
                            >
                                <ImageIcon size={15} /> Upload from Gallery
                            </button>
                            <button
                                type="button"
                                onClick={() => onReset()}
                                className="bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-bold px-4 py-2.5 rounded-xl shadow-md flex items-center gap-2 active:scale-95 transition cursor-pointer"
                            >
                                <Camera size={15} /> {cameraError ? 'Retry Camera' : 'Resume Camera'}
                            </button>
                        </div>
                    </div>
                )}

                {/* 4. Tap-To-Focus Reticle */}
                {focusRing && (
                    <div
                        style={{
                            left: focusRing.x,
                            top: focusRing.y,
                            transform: 'translate(-50%, -50%)'
                        }}
                        className={`pointer-events-none absolute z-30 transition-all duration-300 ${
                            focusRing.active ? 'scale-100 opacity-100' : 'scale-125 opacity-0'
                        }`}
                    >
                        <div className="relative w-12 h-12 border-2 border-emerald-400 rounded-full flex items-center justify-center animate-pulse">
                            <Crosshair size={16} className="text-emerald-300" />
                        </div>
                    </div>
                )}

                {/* 5. Minimal Top HUD (Instruction, Flashlight & Camera Flip) */}
                <div
                    onClick={(e) => e.stopPropagation()}
                    className="relative z-20 p-3 bg-gradient-to-b from-slate-950/80 via-slate-950/30 to-transparent"
                >
                    {fusionState?.active ? (
                        /* Multi-Part / Continuing Capture Banner with Flash & Rotate Controls */
                        <div className="w-full p-2.5 rounded-xl bg-slate-900/95 border border-emerald-500/50 shadow-lg flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <div className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                                    <Layers size={15} className="animate-pulse" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-xs font-bold text-emerald-300 leading-tight truncate">
                                        {fusionState.target === 'continue-ingredients'
                                            ? `Part ${fusionState.step || 2}: Continuing Ingredients`
                                            : fusionState.target === 'ingredients'
                                            ? 'Part 2: Scan Ingredients List'
                                            : 'Part 2: Scan Halal Logo Seal'}
                                    </p>
                                    <p className="text-[10px] text-slate-400 truncate">
                                        Point camera at remaining text or seal
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                                {isCapturing && toggleTorch && torchSupported && (
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            toggleTorch();
                                        }}
                                        className={`p-1.5 rounded-lg border transition shadow-xs active:scale-95 cursor-pointer ${
                                            torchOn
                                                ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.5)]'
                                                : 'bg-slate-800/90 border-slate-700 text-slate-300 hover:text-white'
                                        }`}
                                        title={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                                        aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                                    >
                                        <Zap size={14} className={torchOn ? 'fill-slate-950' : ''} />
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggleCamera();
                                    }}
                                    className="p-1.5 rounded-lg bg-slate-800/95 border border-slate-700 text-slate-300 hover:text-white transition shadow-xs active:rotate-180 duration-300 cursor-pointer"
                                    title="Switch front/rear camera"
                                    aria-label="Switch front/rear camera"
                                >
                                    <SwitchCamera size={14} />
                                </button>
                                {onCancelFusion && (
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onCancelFusion();
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-200 text-[11px] font-semibold border border-slate-700 active:scale-95 transition cursor-pointer"
                                        title="Return to verification results"
                                    >
                                        Back
                                    </button>
                                )}
                            </div>
                        </div>
                    ) : (
                        /* Standard Guidance Pill, Flashlight & Camera Flip */
                        <div className="flex items-center justify-between gap-2">
                            <div className="px-3 py-1 rounded-full bg-slate-950/80 border border-slate-800 text-[11px] text-slate-300 font-medium flex items-center gap-1.5 shadow-sm min-w-0">
                                <span className={`w-2 h-2 rounded-full shrink-0 ${isCapturing ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                                <span className="truncate">
                                    {selectedImage && !isCapturing
                                        ? 'Captured Packaging Evidence'
                                        : (scannerMode === 'label'
                                            ? 'Point at ingredients or Halal logo'
                                            : 'Point at Halal Certificate')}
                                </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                                {isCapturing && toggleTorch && torchSupported && (
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            toggleTorch();
                                        }}
                                        className={`p-2 rounded-full border transition shadow-sm active:scale-95 ${
                                            torchOn
                                                ? 'bg-amber-500/90 border-amber-300 text-slate-950 shadow-[0_0_15px_rgba(245,158,11,0.5)]'
                                                : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white'
                                        }`}
                                        title={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                                        aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                                    >
                                        <Zap size={16} className={torchOn ? 'fill-slate-950' : ''} />
                                    </button>
                                )}

                                {!showCameraFallback && (
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            toggleCamera();
                                        }}
                                        className="p-2 rounded-full bg-slate-900/90 border border-slate-700 text-slate-300 hover:text-white transition shadow-sm active:rotate-180 duration-300"
                                        title="Switch front/rear camera"
                                        aria-label="Switch front/rear camera"
                                    >
                                        <SwitchCamera size={16} />
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* 6. Bottom Shutter & Controls */}
                {(!showCameraFallback || (badgeData && onOpenResultsSheet)) && (
                    <div
                        onClick={(e) => e.stopPropagation()}
                        className="relative z-20 flex flex-col items-center gap-2 p-4 pt-1 bg-gradient-to-t from-slate-950/95 via-slate-950/60 to-transparent"
                    >
                        {/* Result Quick-Access Pill */}
                        {badgeData && onOpenResultsSheet && (
                            <div className="w-full flex justify-center pb-1 animate-in fade-in slide-in-from-bottom-2 duration-200">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenResultsSheet();
                                    }}
                                    className={`px-4 py-2 rounded-full font-bold text-xs shadow-lg flex items-center gap-2 active:scale-95 transition-all border cursor-pointer ${badgeData.themeClasses}`}
                                >
                                    {badgeData.icon}
                                    <span>{badgeData.statusLabel} · View Details</span>
                                    <ChevronRight size={13} className="opacity-80" />
                                </button>
                            </div>
                        )}

                        {!showCameraFallback && (
                            <div className="w-full flex items-center justify-around max-w-xs">
                                {/* Gallery Upload Button */}
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        galleryInputRef.current?.click();
                                    }}
                                    className="flex flex-col items-center gap-1 text-slate-300 hover:text-white active:scale-95 transition"
                                    title="Upload from photo library"
                                >
                                    <div className="w-11 h-11 rounded-full bg-slate-900/90 border border-slate-700 flex items-center justify-center shadow-md hover:border-emerald-500">
                                        <ImageIcon size={19} className="text-slate-300" />
                                    </div>
                                    <span className="text-[10px] font-medium text-slate-400">Gallery</span>
                                </button>

                                {/* Primary Shutter Button */}
                                <button
                                    type="button"
                                    disabled={isSnapping || (isCapturing && !isVideoPlaying)}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        triggerShutterClick();
                                    }}
                                    className="relative p-1 rounded-full active:scale-95 transition focus:outline-none disabled:opacity-60 disabled:cursor-wait"
                                    title={isCapturing ? 'Capture photo' : 'Restart camera'}
                                >
                                    <div className="w-16 h-16 rounded-full border-4 border-emerald-500/70 flex items-center justify-center p-1 bg-emerald-500/10 shadow-[0_0_20px_rgba(16,185,129,0.3)]">
                                        <div className="w-13 h-13 rounded-full bg-white hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center transition shadow-inner">
                                            <div className="w-11 h-11 rounded-full border border-slate-200 flex items-center justify-center">
                                                <Camera size={19} className="text-slate-800" />
                                            </div>
                                        </div>
                                    </div>
                                </button>

                                {/* Zoom Pill Toggle */}
                                {isCapturing ? (
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            const maxToggleZoom = zoomCapabilities
                                                ? Math.min(2, Math.max(1, zoomCapabilities.max))
                                                : 2;
                                            applyZoom(zoom > 1.05 ? 1 : maxToggleZoom);
                                        }}
                                        className="flex flex-col items-center gap-1 text-slate-300 hover:text-white active:scale-95 transition"
                                        title="Toggle 1x or 2x zoom"
                                    >
                                        <div className="w-11 h-11 rounded-full bg-slate-900/90 border border-slate-700 flex items-center justify-center shadow-md font-bold text-xs text-emerald-400">
                                            {Number(zoom.toFixed(1))}x
                                        </div>
                                        <span className="text-[10px] font-medium text-slate-400">Zoom</span>
                                    </button>
                                ) : (
                                    <div className="w-11 h-11" />
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* Hidden File Picker */}
                <input
                    type="file"
                    accept="image/*"
                    ref={galleryInputRef}
                    onChange={onFileUpload}
                    className="hidden"
                />
                <canvas ref={canvasRef} className="hidden" />
            </div>
        </div>
    );
};

export default CameraViewfinder;

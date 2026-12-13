import { useState, useRef, useCallback, useEffect } from 'react';

/**
 * Custom hook to manage WebRTC camera streaming, hardware lens interrogation,
 * optical/software zoom, tap-to-focus constraints, and frame capture.
 */
export const useCameraStream = (onToast) => {
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const cameraStreamRef = useRef(null);
    const isStartingRef = useRef(false);
    const isSnappingRef = useRef(false);
    const cameraSessionRef = useRef(0);
    const configuredTrackIdRef = useRef(null);
    const postPlayTimerRef = useRef(null);
    const focusRingTimerRef = useRef(null);
    const refocusResetTimerRef = useRef(null);
    const targetFacingRef = useRef('environment');

    const [isCapturing, setIsCapturing] = useState(true);
    const [isSnapping, setIsSnapping] = useState(false);
    const [actualFacing, setActualFacing] = useState('environment');
    const [videoDevices, setVideoDevices] = useState([]);
    const [activeDeviceId, setActiveDeviceId] = useState(null);
    const [isMirrored, setIsMirrored] = useState(false);
    const [zoom, setZoom] = useState(1);
    const [zoomCapabilities, setZoomCapabilities] = useState(null);
    const [torchOn, setTorchOn] = useState(false);
    const [torchSupported, setTorchSupported] = useState(false);
    const [focusRing, setFocusRing] = useState(null);
    const [cameraError, setCameraError] = useState(null);

    /**
     * Enumerate available video input devices
     */
    const updateDeviceList = useCallback(async () => {
        try {
            if (!navigator.mediaDevices?.enumerateDevices) return;
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            setVideoDevices(videoInputs);
        } catch (err) {
            console.warn('Could not enumerate video devices:', err);
        }
    }, []);

    /**
     * Pick the primary rear lens on multi-camera Android phones (avoids blurry fixed-focus macro/ultra-wide lenses)
     */
    const pickPreferredRearDeviceId = async () => {
        try {
            if (!navigator.mediaDevices?.enumerateDevices) return null;
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            const backLenses = videoInputs.filter((d) => {
                const lbl = (d.label || '').toLowerCase();
                return lbl.includes('back') || lbl.includes('rear') || lbl.includes('environment');
            });
            if (backLenses.length <= 1) return null;

            // Prefer primary main sensor ("camera2 0", "back camera", not ultra-wide/wide/macro/tele/depth)
            const scored = backLenses.map((d, idx) => {
                const lbl = (d.label || '').toLowerCase();
                let score = 0;
                if (lbl.includes('camera2 0') || /\b0\b/.test(lbl)) score += 30;
                if (lbl.includes('main') || lbl.includes('primary')) score += 20;
                if (lbl.includes('ultra') || lbl.includes('macro') || lbl.includes('depth') || lbl.includes('tele')) score -= 40;
                if (lbl.includes('wide') && !lbl.includes('ultra')) score += 5;
                return { deviceId: d.deviceId, score, idx };
            });
            scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
            return scored[0]?.score > 0 ? scored[0].deviceId : null;
        } catch {
            return null;
        }
    };

    /**
     * Configure continuous autofocus, auto-exposure, zoom, and torch capability detection on an active track.
     * When `capabilitiesOnly` is true (post-play re-read), only updates newly exposed zoom/torch capabilities
     * and avoids re-applying focus constraints if already configured (prevents a 300ms refocus flicker).
     */
    const configureTrackHardware = useCallback((track, { capabilitiesOnly = false } = {}) => {
        if (!track || track.readyState !== 'live') return;
        const settings = track.getSettings ? track.getSettings() : {};
        const capabilities = track.getCapabilities ? track.getCapabilities() : {};

        if (capabilities.zoom) {
            setZoomCapabilities({
                min: capabilities.zoom.min || 1,
                max: capabilities.zoom.max || 5,
                step: capabilities.zoom.step || 0.1
            });
            setZoom((prev) => {
                const current = settings.zoom || prev || 1;
                return Math.max(capabilities.zoom.min || 1, Math.min(capabilities.zoom.max || 5, current));
            });
        } else if (!capabilitiesOnly) {
            setZoomCapabilities(null);
            setZoom(1);
        }

        const hasTorch = Boolean(capabilities.torch);
        setTorchSupported(hasTorch);
        if (!hasTorch) {
            setTorchOn(false);
        }

        // Enable continuous autofocus, auto-exposure, and auto white balance once per track
        const alreadyConfigured = configuredTrackIdRef.current === track.id;
        if (track.applyConstraints && (!capabilitiesOnly || !alreadyConfigured)) {
            const advanced = {};
            if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
                advanced.focusMode = 'continuous';
            }
            if (Array.isArray(capabilities.exposureMode) && capabilities.exposureMode.includes('continuous')) {
                advanced.exposureMode = 'continuous';
            }
            if (Array.isArray(capabilities.whiteBalanceMode) && capabilities.whiteBalanceMode.includes('continuous')) {
                advanced.whiteBalanceMode = 'continuous';
            }
            if (Object.keys(advanced).length > 0) {
                configuredTrackIdRef.current = track.id;
                track.applyConstraints({ advanced: [advanced] }).catch(() => {});
            }
        }
    }, []);

    /**
     * Start the camera stream with progressive hardware fallback
     */
    const startCamera = useCallback(async (desiredFacing, specificDeviceId) => {
        if (isStartingRef.current) return;
        isStartingRef.current = true;
        const sessionId = ++cameraSessionRef.current;
        configuredTrackIdRef.current = null;
        if (postPlayTimerRef.current) {
            clearTimeout(postPlayTimerRef.current);
            postPlayTimerRef.current = null;
        }
        setCameraError(null);
        setIsCapturing(true);
        const facingToUse = desiredFacing || targetFacingRef.current;

        if (cameraStreamRef.current) {
            cameraStreamRef.current.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
        }

        try {
            let stream = null;
            let resolvedDeviceId = specificDeviceId || null;
            if (!resolvedDeviceId && facingToUse === 'environment') {
                resolvedDeviceId = await pickPreferredRearDeviceId();
            }

            if (resolvedDeviceId) {
                try {
                    stream = await navigator.mediaDevices.getUserMedia({
                        video: {
                            deviceId: { exact: resolvedDeviceId },
                            width: { ideal: 1920 },
                            height: { ideal: 1080 },
                            frameRate: { ideal: 30 }
                        },
                        audio: false
                    });
                } catch {
                    stream = await navigator.mediaDevices.getUserMedia({
                        video: {
                            deviceId: { exact: resolvedDeviceId },
                            width: { ideal: 1280 },
                            height: { ideal: 720 }
                        },
                        audio: false
                    });
                }
            } else {
                try {
                    stream = await navigator.mediaDevices.getUserMedia({
                        video: {
                            facingMode: { exact: facingToUse },
                            width: { ideal: 1920 },
                            height: { ideal: 1080 },
                            frameRate: { ideal: 30 }
                        },
                        audio: false
                    });
                } catch {
                    try {
                        stream = await navigator.mediaDevices.getUserMedia({
                            video: {
                                facingMode: { ideal: facingToUse },
                                width: { ideal: 1920 },
                                height: { ideal: 1080 },
                                frameRate: { ideal: 30 }
                            },
                            audio: false
                        });
                    } catch {
                        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
                    }
                }
            }

            // If stopCamera or a newer startCamera ran while getUserMedia was pending, discard this stream cleanly
            if (sessionId !== cameraSessionRef.current) {
                stream.getTracks().forEach((t) => t.stop());
                return;
            }

            cameraStreamRef.current = stream;

            // Interrogate hardware sensor tracks
            const track = stream.getVideoTracks()[0];
            if (track) {
                const settings = track.getSettings ? track.getSettings() : {};
                const trackLabel = (track.label || '').toLowerCase();

                let detectedFacing = settings.facingMode;
                if (!detectedFacing) {
                    if (trackLabel.includes('back') || trackLabel.includes('rear') || trackLabel.includes('environment')) {
                        detectedFacing = 'environment';
                    } else if (trackLabel.includes('front') || trackLabel.includes('user') || trackLabel.includes('selfie')) {
                        detectedFacing = 'user';
                    } else {
                        detectedFacing = facingToUse;
                    }
                }

                setActualFacing(detectedFacing);
                targetFacingRef.current = detectedFacing;
                setActiveDeviceId(settings.deviceId || null);
                setIsMirrored(detectedFacing === 'user');
                setTorchOn(false);
                configureTrackHardware(track);
            }

            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                videoRef.current.onloadedmetadata = () => {
                    videoRef.current?.play().catch((playErr) => {
                        console.warn('Auto-play blocked or delayed:', playErr);
                    });
                    // Re-read capabilities after video starts (Android Chrome often exposes torch/zoom only after play)
                    const activeTrack = cameraStreamRef.current?.getVideoTracks?.()[0];
                    if (activeTrack) {
                        if (postPlayTimerRef.current) clearTimeout(postPlayTimerRef.current);
                        postPlayTimerRef.current = setTimeout(() => {
                            if (sessionId === cameraSessionRef.current) {
                                configureTrackHardware(activeTrack, { capabilitiesOnly: true });
                            }
                        }, 300);
                    }
                };
            }

            updateDeviceList();
        } catch (err) {
            if (sessionId !== cameraSessionRef.current) return;
            console.error('Camera initialization failed:', err);
            setCameraError('Unable to access camera sensor. Please grant camera permissions or use upload mode.');
            setIsCapturing(false);
            if (onToast) {
                onToast({
                    visible: true,
                    message: 'Camera unavailable. You can use Gallery upload.',
                    type: 'info'
                });
            }
        } finally {
            isStartingRef.current = false;
        }
    }, [updateDeviceList, configureTrackHardware, onToast]);

    /**
     * Stop the live camera stream cleanly
     */
    const stopCamera = useCallback(() => {
        cameraSessionRef.current += 1;
        configuredTrackIdRef.current = null;
        if (postPlayTimerRef.current) {
            clearTimeout(postPlayTimerRef.current);
            postPlayTimerRef.current = null;
        }
        if (focusRingTimerRef.current) {
            clearTimeout(focusRingTimerRef.current);
            focusRingTimerRef.current = null;
        }
        if (refocusResetTimerRef.current) {
            clearTimeout(refocusResetTimerRef.current);
            refocusResetTimerRef.current = null;
        }
        if (cameraStreamRef.current) {
            cameraStreamRef.current.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
        }
        setFocusRing(null);
        setTorchOn(false);
        setIsCapturing(false);
    }, []);

    /**
     * Toggle hardware camera flashlight / torch on supported mobile devices
     */
    const toggleTorch = async () => {
        const stream = cameraStreamRef.current;
        if (!stream) return;
        const track = stream.getVideoTracks()[0];
        if (!track || !track.applyConstraints) return;

        const nextTorch = !torchOn;
        try {
            try {
                await track.applyConstraints({
                    advanced: [{ torch: nextTorch }]
                });
            } catch {
                await track.applyConstraints({ torch: nextTorch });
            }
            setTorchOn(nextTorch);
            if (window.navigator?.vibrate) {
                window.navigator.vibrate(15);
            }
        } catch {
            setTorchSupported(false);
            setTorchOn(false);
            if (onToast) {
                onToast({
                    visible: true,
                    message: 'Flashlight is not supported by this browser or camera lens.',
                    type: 'info'
                });
            }
        }
    };

    /**
     * Switch between front and rear cameras
     */
    const toggleCamera = async () => {
        const nextFacing = actualFacing === 'environment' ? 'user' : 'environment';
        targetFacingRef.current = nextFacing;

        if (videoDevices.length > 1) {
            const otherDevices = videoDevices.filter((d) => d.deviceId !== activeDeviceId);
            const candidate = otherDevices.find((d) => {
                const lbl = (d.label || '').toLowerCase();
                if (nextFacing === 'environment') {
                    return lbl.includes('back') || lbl.includes('rear') || lbl.includes('environment') || lbl.includes('0');
                } else {
                    return lbl.includes('front') || lbl.includes('user') || lbl.includes('selfie') || lbl.includes('1');
                }
            }) || otherDevices[0];

            if (candidate && candidate.deviceId) {
                await startCamera(nextFacing, candidate.deviceId);
                return;
            }
        }

        await startCamera(nextFacing);
    };

    /**
     * Apply hardware or software zoom level (clamped to device capabilities)
     */
    const applyZoom = async (newZoom) => {
        let targetZoom = newZoom;
        if (zoomCapabilities) {
            targetZoom = Math.max(zoomCapabilities.min, Math.min(zoomCapabilities.max, newZoom));
            targetZoom = Math.round(targetZoom * 10) / 10;
        }
        setZoom(targetZoom);
        const stream = cameraStreamRef.current;
        if (stream) {
            const track = stream.getVideoTracks()[0];
            if (track && track.applyConstraints && zoomCapabilities) {
                try {
                    await track.applyConstraints({
                        advanced: [{ zoom: targetZoom }]
                    });
                } catch (err) {
                    console.warn('Hardware zoom application failed:', err);
                }
            }
        }
    };

    /**
     * Tap to focus with HUD reticle indicator & hardware constraint
     */
    const handleTapToFocus = (e, containerRef) => {
        if (!isCapturing || !containerRef.current || !cameraStreamRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;

        const x = clientX - rect.left;
        const y = clientY - rect.top;

        setFocusRing({ x, y, active: true });
        if (window.navigator?.vibrate) {
            window.navigator.vibrate(12);
        }

        if (focusRingTimerRef.current) clearTimeout(focusRingTimerRef.current);
        focusRingTimerRef.current = setTimeout(() => {
            setFocusRing((prev) => (prev ? { ...prev, active: false } : null));
        }, 1000);

        const stream = cameraStreamRef.current;
        if (stream) {
            const track = stream.getVideoTracks()[0];
            if (track && track.readyState === 'live' && track.applyConstraints) {
                const capabilities = track.getCapabilities ? track.getCapabilities() : {};
                const focusModes = Array.isArray(capabilities.focusMode) ? capabilities.focusMode : [];
                const normX = Math.max(0, Math.min(1, x / rect.width));
                const normY = Math.max(0, Math.min(1, y / rect.height));

                if (refocusResetTimerRef.current) {
                    clearTimeout(refocusResetTimerRef.current);
                    refocusResetTimerRef.current = null;
                }

                // Trigger a real refocus cycle without bundling unsupported pointsOfInterest (which makes Android Chrome reject the whole call)
                if (focusModes.includes('single-shot')) {
                    const step = { focusMode: 'single-shot' };
                    if (capabilities.pointsOfInterest) {
                        step.pointsOfInterest = [{ x: normX, y: normY }];
                    }
                    track.applyConstraints({ advanced: [step] })
                        .then(() => {
                            if (focusModes.includes('continuous')) {
                                refocusResetTimerRef.current = setTimeout(() => {
                                    if (track.readyState === 'live') {
                                        track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
                                    }
                                }, 700);
                            }
                        })
                        .catch(() => {});
                } else if (focusModes.includes('continuous')) {
                    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
                }
            }
        }
    };

    /**
     * Capture sharp still photo with near-zero shutter lag.
     * Captures directly from the live HD video stream (1080p/720p) to avoid Android Chrome's
     * 0.5–1.5s ImageCapture.takePhoto() pipeline freeze, and only falls back to takePhoto()
     * if the active video stream is low-resolution (< 960px).
     */
    const captureFrame = async (onCaptured) => {
        if (isSnappingRef.current || !videoRef.current || !canvasRef.current) return;
        const video = videoRef.current;
        if (video.readyState < 2) return;

        isSnappingRef.current = true;
        setIsSnapping(true);

        // Immediate crisp shutter haptic on tap (feels instantaneous instead of delayed)
        if (window.navigator?.vibrate) {
            window.navigator.vibrate(20);
        }

        const maxDim = 1200;
        const jpegQuality = 0.82;
        const stream = cameraStreamRef.current;
        const track = stream?.getVideoTracks?.()[0];
        const useSoftwareCrop = !zoomCapabilities && zoom > 1;
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        const viewW = video.clientWidth || 0;
        const viewH = video.clientHeight || 0;
        const isHighResStream = Math.max(vw, vh) >= 960;

        // Compute exact visible region shown inside the CSS `object-cover` viewfinder (+ software zoom)
        // so captured photos match what the user framed 1:1 (no hidden top/bottom overflow or zoom-out jump).
        const computeVisibleCrop = (srcW, srcH, swZoom) => {
            let sx = 0;
            let sy = 0;
            let sw = srcW;
            let sh = srcH;

            if (viewW > 0 && viewH > 0 && srcW > 0 && srcH > 0) {
                const srcAspect = srcW / srcH;
                const viewAspect = viewW / viewH;
                if (viewAspect > srcAspect) {
                    sh = srcW / viewAspect;
                    sy = (srcH - sh) / 2;
                } else if (viewAspect < srcAspect) {
                    sw = srcH * viewAspect;
                    sx = (srcW - sw) / 2;
                }
            }

            if (swZoom > 1) {
                const zw = sw / swZoom;
                const zh = sh / swZoom;
                sx += (sw - zw) / 2;
                sy += (sh - zh) / 2;
                sw = zw;
                sh = zh;
            }

            return { sx, sy, sw, sh };
        };

        const finishCapture = (dataUrl) => {
            stopCamera();
            isSnappingRef.current = false;
            setIsSnapping(false);
            if (onCaptured) onCaptured(dataUrl);
        };

        try {
            // 1. Low-res stream fallback ONLY: use hardware ImageCapture.takePhoto() with a 1.5s timeout guard
            if (!isHighResStream && !useSoftwareCrop && !isMirrored && track && typeof window !== 'undefined' && 'ImageCapture' in window) {
                try {
                    const imageCapture = new window.ImageCapture(track);
                    const photoBlob = await Promise.race([
                        imageCapture.takePhoto(),
                        new Promise((_, reject) => setTimeout(() => reject(new Error('takePhoto timeout')), 1500))
                    ]);
                    const bitmap = await createImageBitmap(photoBlob);
                    const canvas = canvasRef.current;
                    const { sx, sy, sw, sh } = computeVisibleCrop(bitmap.width, bitmap.height, 1);
                    let targetW = Math.round(sw);
                    let targetH = Math.round(sh);
                    if (Math.max(targetW, targetH) > maxDim) {
                        const ratio = maxDim / Math.max(targetW, targetH);
                        targetW = Math.round(targetW * ratio);
                        targetH = Math.round(targetH * ratio);
                    }
                    canvas.width = targetW;
                    canvas.height = targetH;
                    const ctx = canvas.getContext('2d');
                    if (ctx) {
                        ctx.imageSmoothingEnabled = true;
                        ctx.imageSmoothingQuality = 'high';
                        ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetW, targetH);
                        bitmap.close?.();
                        finishCapture(canvas.toDataURL('image/jpeg', jpegQuality));
                        return;
                    }
                    bitmap.close?.();
                } catch (photoErr) {
                    console.warn('ImageCapture.takePhoto fallback to video frame:', photoErr);
                }
            }

            // 2. Instant zero-lag HD frame capture cropped 1:1 to the visible viewfinder
            const canvas = canvasRef.current;
            const frameW = vw || 1280;
            const frameH = vh || 720;
            const { sx, sy, sw, sh } = computeVisibleCrop(frameW, frameH, useSoftwareCrop ? zoom : 1);
            let targetW = Math.round(sw);
            let targetH = Math.round(sh);
            if (Math.max(targetW, targetH) > maxDim) {
                const ratio = maxDim / Math.max(targetW, targetH);
                targetW = Math.round(targetW * ratio);
                targetH = Math.round(targetH * ratio);
            }
            canvas.width = targetW;
            canvas.height = targetH;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                isSnappingRef.current = false;
                setIsSnapping(false);
                return;
            }

            ctx.save();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (isMirrored) {
                ctx.translate(canvas.width, 0);
                ctx.scale(-1, 1);
            }

            ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
            ctx.restore();

            finishCapture(canvas.toDataURL('image/jpeg', jpegQuality));
        } catch (err) {
            console.error('Frame capture failed:', err);
            isSnappingRef.current = false;
            setIsSnapping(false);
        }
    };

    // Auto-start rear camera stream on mount
    useEffect(() => {
        startCamera('environment');
        return () => {
            stopCamera();
        };
    }, [startCamera, stopCamera]);

    return {
        videoRef,
        canvasRef,
        isCapturing,
        isSnapping,
        actualFacing,
        isMirrored,
        setIsMirrored,
        zoom,
        zoomCapabilities,
        torchOn,
        torchSupported,
        focusRing,
        cameraError,
        startCamera,
        stopCamera,
        toggleCamera,
        toggleTorch,
        applyZoom,
        handleTapToFocus,
        captureFrame,
    };
};

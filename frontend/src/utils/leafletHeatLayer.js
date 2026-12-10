import L from 'leaflet';

const DEFAULT_GRADIENT = {
    0.2: '#38bdf8',
    0.45: '#34d399',
    0.7: '#facc15',
    0.88: '#fb923c',
    1.0: '#ef4444',
};

function createBrush(radius, blur) {
    const r = radius + blur;
    const canvas = document.createElement('canvas');
    canvas.width = r * 2;
    canvas.height = r * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { canvas, r };

    const offset = r * 4;
    ctx.shadowOffsetX = offset;
    ctx.shadowOffsetY = offset;
    ctx.shadowBlur = blur;
    ctx.shadowColor = 'black';
    ctx.beginPath();
    ctx.arc(r - offset, r - offset, radius, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.fill();

    return { canvas, r };
}

function createGradientPalette(gradient) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return new Uint8ClampedArray(256 * 4);

    const linear = ctx.createLinearGradient(0, 0, 0, 256);
    Object.entries(gradient || DEFAULT_GRADIENT).forEach(([stop, color]) => {
        const numericStop = Number(stop);
        if (!Number.isNaN(numericStop)) {
            linear.addColorStop(Math.min(1, Math.max(0, numericStop)), color);
        }
    });

    ctx.fillStyle = linear;
    ctx.fillRect(0, 0, 1, 256);
    return ctx.getImageData(0, 0, 1, 256).data;
}

const HalalHeatLayer = L.Layer.extend({
    options: {
        radius: 28,
        blur: 22,
        maxZoom: 13,
        max: 2.2,
        minOpacity: 0.32,
        gradient: DEFAULT_GRADIENT,
    },

    initialize(latlngs = [], options = {}) {
        this._latlngs = Array.isArray(latlngs) ? latlngs : [];
        L.setOptions(this, options);
    },

    setLatLngs(latlngs) {
        this._latlngs = Array.isArray(latlngs) ? latlngs : [];
        return this.redraw();
    },

    redraw() {
        if (this._map && !this._frame && !this._map._animating) {
            this._frame = L.Util.requestAnimFrame(this._redraw, this);
        }
        return this;
    },

    onAdd(map) {
        this._map = map;
        if (!this._canvas) {
            this._initCanvas();
        }
        const pane = map.getPane('overlayPane');
        if (pane) {
            pane.appendChild(this._canvas);
        }

        map.on('moveend', this._reset, this);
        map.on('resize', this._reset, this);
        if (map.options.zoomAnimation && L.Browser.any3d) {
            map.on('zoomanim', this._animateZoom, this);
        }

        this._reset();
    },

    onRemove(map) {
        if (this._frame) {
            L.Util.cancelAnimFrame(this._frame);
            this._frame = null;
        }
        if (this._canvas && this._canvas.parentNode) {
            this._canvas.parentNode.removeChild(this._canvas);
        }
        map.off('moveend', this._reset, this);
        map.off('resize', this._reset, this);
        if (map.options.zoomAnimation) {
            map.off('zoomanim', this._animateZoom, this);
        }
        this._map = null;
    },

    _initCanvas() {
        const canvas = L.DomUtil.create('canvas', 'leaflet-heatmap-layer leaflet-layer');
        const originProp = L.DomUtil.testProp(['transformOrigin', 'WebkitTransformOrigin', 'msTransformOrigin']);
        if (originProp) {
            canvas.style[originProp] = '50% 50%';
        }
        canvas.style.pointerEvents = 'none';

        const size = this._map.getSize();
        canvas.width = Math.max(0, size.x);
        canvas.height = Math.max(0, size.y);

        const animated = this._map.options.zoomAnimation && L.Browser.any3d;
        L.DomUtil.addClass(canvas, `leaflet-zoom-${animated ? 'animated' : 'hide'}`);

        this._canvas = canvas;
        this._ctx = canvas.getContext('2d', { willReadFrequently: true });
        this._brush = createBrush(this.options.radius, this.options.blur);
        this._palette = createGradientPalette(this.options.gradient);
    },

    _reset() {
        if (!this._map || !this._canvas) return;
        const topLeft = this._map.containerPointToLayerPoint([0, 0]);
        L.DomUtil.setPosition(this._canvas, topLeft);

        const size = this._map.getSize();
        if (this._canvas.width !== size.x) {
            this._canvas.width = Math.max(0, size.x);
        }
        if (this._canvas.height !== size.y) {
            this._canvas.height = Math.max(0, size.y);
        }

        this._redraw();
    },

    _redraw() {
        this._frame = null;
        if (!this._map || !this._canvas || !this._ctx) return;

        const width = this._canvas.width;
        const height = this._canvas.height;
        if (width <= 0 || height <= 0) return;

        const ctx = this._ctx;
        ctx.clearRect(0, 0, width, height);

        if (!this._latlngs.length) return;

        const { canvas: brushCanvas, r } = this._brush;
        const size = this._map.getSize();
        const bounds = new L.Bounds(L.point([-r, -r]), size.add([r, r]));
        const maxVal = this.options.max ?? 2.2;
        const maxZoom = this.options.maxZoom ?? this._map.getMaxZoom();
        const minOpacity = this.options.minOpacity ?? 0.32;
        const zoomScale = 1 / Math.pow(2, Math.max(0, Math.min(maxZoom - this._map.getZoom(), 12)));
        const cellSize = Math.max(1, r / 2);
        const panePos = this._map._getMapPanePos();
        const offsetX = panePos.x % cellSize;
        const offsetY = panePos.y % cellSize;

        const grid = [];
        for (let i = 0; i < this._latlngs.length; i += 1) {
            const entry = this._latlngs[i];
            const lat = Array.isArray(entry) ? entry[0] : entry.lat;
            const lng = Array.isArray(entry) ? entry[1] : entry.lng;
            const weight = Array.isArray(entry) && entry[2] !== undefined ? Number(entry[2]) : 1;

            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

            const p = this._map.latLngToContainerPoint([lat, lng]);
            if (!bounds.contains(p)) continue;

            const x = Math.floor((p.x - offsetX) / cellSize) + 2;
            const y = Math.floor((p.y - offsetY) / cellSize) + 2;
            const k = weight * zoomScale;

            grid[y] = grid[y] || [];
            const cell = grid[y][x];
            if (!cell) {
                grid[y][x] = [p.x, p.y, k];
            } else {
                cell[0] = (cell[0] * cell[2] + p.x * k) / (cell[2] + k);
                cell[1] = (cell[1] * cell[2] + p.y * k) / (cell[2] + k);
                cell[2] += k;
            }
        }

        for (let y = 0; y < grid.length; y += 1) {
            const row = grid[y];
            if (!row) continue;
            for (let x = 0; x < row.length; x += 1) {
                const cell = row[x];
                if (!cell) continue;
                const intensity = Math.min(cell[2], maxVal);
                ctx.globalAlpha = Math.min(Math.max(intensity / maxVal, minOpacity), 1);
                ctx.drawImage(brushCanvas, Math.round(cell[0]) - r, Math.round(cell[1]) - r);
            }
        }

        const imageData = ctx.getImageData(0, 0, width, height);
        const pixels = imageData.data;
        const palette = this._palette;

        for (let i = 3; i < pixels.length; i += 4) {
            const alpha = pixels[i];
            if (alpha > 0) {
                const paletteIndex = alpha * 4;
                pixels[i - 3] = palette[paletteIndex];
                pixels[i - 2] = palette[paletteIndex + 1];
                pixels[i - 1] = palette[paletteIndex + 2];
                pixels[i] = Math.min(220, Math.round(alpha * 0.88));
            }
        }

        ctx.putImageData(imageData, 0, 0);
    },

    _animateZoom(event) {
        if (!this._map || !this._canvas) return;
        const scale = this._map.getZoomScale(event.zoom);
        const offset = this._map
            ._getCenterOffset(event.center)
            ._multiplyBy(-scale)
            .subtract(this._map._getMapPanePos());

        if (L.DomUtil.setTransform) {
            L.DomUtil.setTransform(this._canvas, offset, scale);
        } else {
            this._canvas.style[L.DomUtil.TRANSFORM] = `${L.DomUtil.getTranslateString(offset)} scale(${scale})`;
        }
    },
});

export function createHeatLayer(latlngs = [], options = {}) {
    return new HalalHeatLayer(latlngs, options);
}

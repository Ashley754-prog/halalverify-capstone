import logging
import os

# Limit thread allocations and glibc arenas to prevent OOM in 512MB cloud environments
os.environ.setdefault("MALLOC_ARENA_MAX", "2")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("ONNXRUNTIME_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")

import time
from collections import defaultdict
from contextlib import asynccontextmanager
from threading import Lock

from app.routes import admin, analyze, health, issue_reports, notifications, products, registry, scan_history, summaries
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        from app.logo_service import get_yolo_model
        get_yolo_model()
    except Exception as exc:
        logger.warning("Startup ML model preload skipped: %s", exc)

    # Pre-warm Supabase additives and catalog caches in background so first scan has zero DB wait
    def _warm_scan_caches():
        try:
            from app.scan_service import get_all_additives, find_catalog_product_match
            get_all_additives()
            find_catalog_product_match("WARMUP_CACHE")
        except Exception as cache_exc:
            logger.debug("Background scan cache prewarm skipped: %s", cache_exc)

    try:
        import threading
        threading.Thread(target=_warm_scan_caches, daemon=True).start()
    except Exception:
        pass
    yield


enable_docs = os.getenv("ENABLE_DOCS", "false").lower() in ("true", "1", "yes")

app = FastAPI(
    title="HalalVerify API",
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/docs" if enable_docs else None,
    redoc_url="/redoc" if enable_docs else None,
    openapi_url="/openapi.json" if enable_docs else None,
)


# ---------------------------------------------------------------------------
# In-Memory Thread-Safe Sliding-Window Rate Limiter
# ---------------------------------------------------------------------------
class RateLimiterMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, general_rpm: int = 60, heavy_rpm: int = 15):
        super().__init__(app)
        self.general_rpm = general_rpm
        self.heavy_rpm = heavy_rpm
        self.lock = Lock()
        self.general_history = defaultdict(list)
        self.heavy_history = defaultdict(list)

    async def dispatch(self, request: Request, call_next):
        # Exempt health check and CORS preflight
        if request.method in ["OPTIONS", "HEAD"] or request.url.path in ["/health", "/"]:
            return await call_next(request)

        # Extract client IP from trusted reverse-proxy hops (rightmost non-spoofable entries)
        forwarded = request.headers.get("x-forwarded-for")
        try:
            proxy_hops = max(0, int(os.getenv("TRUSTED_PROXY_HOPS", "1")))
        except ValueError:
            proxy_hops = 1
        if forwarded and proxy_hops > 0:
            xff_parts = [part.strip() for part in forwarded.split(",") if part.strip()]
            client_ip = xff_parts[-min(proxy_hops, len(xff_parts))] if xff_parts else (request.client.host if request.client else "unknown")
        else:
            client_ip = request.client.host if request.client else "unknown"
        now = time.time()
        is_heavy = request.url.path.startswith("/analyze/")

        with self.lock:
            history = self.heavy_history if is_heavy else self.general_history
            limit = self.heavy_rpm if is_heavy else self.general_rpm

            window = [t for t in history[client_ip] if now - t < 60]
            if len(window) >= limit:
                retry_after = int(60 - (now - window[0])) + 1
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many requests. Please wait a moment before retrying."},
                    headers={"Retry-After": str(max(1, retry_after))},
                )
            window.append(now)
            history[client_ip] = window

            # Clean up inactive IP history if tracked cache grows large
            if len(history) > 1000:
                for ip in list(history.keys()):
                    history[ip] = [t for t in history[ip] if now - t < 60]
                    if not history[ip]:
                        del history[ip]

        return await call_next(request)


# ---------------------------------------------------------------------------
# Security Headers Middleware
# ---------------------------------------------------------------------------
class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains; preload"
        response.headers["Content-Security-Policy"] = "default-src 'self'; frame-ancestors 'none';"
        return response


# Apply defensive security middleware (outermost runs first)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RateLimiterMiddleware)

DEFAULT_ORIGINS = (
    "http://localhost:5173,"
    "http://127.0.0.1:5173,"
    "https://halalverify.vercel.app,"
    "https://halalverifyapp.vercel.app,"
    "https://halalverify-ph.vercel.app,"
    "https://halalverify-capstone.vercel.app"
)
allowed_origins = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", DEFAULT_ORIGINS).split(",")
    if origin.strip() and origin.strip() not in ("*", "https://*", "http://*")
]

# Restrict default regex to local development and official HalalVerify Vercel deployments
CORS_ORIGIN_REGEX = os.getenv(
    "ALLOWED_ORIGIN_REGEX",
    r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$|^https://(halalverify|halalverifyapp|halalverify-ph|halalverify-capstone)(?:-[a-z0-9-]+)?\.vercel\.app$",
).strip() or None

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(analyze.router)
app.include_router(products.router)
app.include_router(registry.router)
app.include_router(summaries.router)
app.include_router(issue_reports.router)
app.include_router(scan_history.router)
app.include_router(admin.router)
app.include_router(notifications.router)

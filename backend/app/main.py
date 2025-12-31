"""Stinger Web - Face Recognition Web Application."""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .api.people import router as people_router
from .api.recognize import router as recognize_router
from .core.config import settings
from .core.face import engine
from .core.models import HealthResponse
from .websocket.handler import websocket_recognize

# Configure logging
logging.basicConfig(
    level=logging.INFO if not settings.debug else logging.DEBUG,
    format="%(levelname)s: %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler."""
    # Startup
    logger.info("Starting Stinger Web...")
    logger.info("Initializing face recognition engine...")
    engine.initialize()
    logger.info("Loading people gallery...")
    engine.load_gallery()
    logger.info("Startup complete. %d people loaded.", len(engine.people))
    
    yield
    
    # Shutdown
    logger.info("Shutting down Stinger Web...")


app = FastAPI(
    title="Stinger Web API",
    description="Face recognition web application with theme song playback",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS middleware - allow all origins for development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API routes
app.include_router(people_router, prefix="/api")
app.include_router(recognize_router, prefix="/api")


# WebSocket endpoint
@app.websocket("/ws/recognize")
async def ws_recognize(websocket: WebSocket):
    """WebSocket endpoint for real-time face recognition."""
    await websocket_recognize(websocket)


# Health check
@app.get("/api/health", response_model=HealthResponse, tags=["health"])
async def health_check():
    """Health check endpoint."""
    return HealthResponse(
        status="ok",
        model_loaded=engine.is_initialized,
        people_count=len(engine.people),
    )


# Serve static files for frontend (in production)
# This will be configured to serve the built frontend
try:
    app.mount("/", StaticFiles(directory="static", html=True), name="static")
except Exception:
    # Static directory may not exist yet
    pass


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        reload=settings.debug,
    )


"""WebSocket handler for real-time face recognition."""
import base64
import json
import logging
import time
from typing import Optional

import cv2
import numpy as np
from fastapi import WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from ..core.face import engine

logger = logging.getLogger(__name__)


class RecognitionWebSocket:
    """Handles WebSocket connections for real-time face recognition."""

    def __init__(self, websocket: WebSocket):
        self.websocket = websocket
        self.frame_count = 0
        self.last_frame_time = 0.0
        self._disconnected = False

    async def handle(self) -> None:
        """Main handler for the WebSocket connection."""
        await self.websocket.accept()
        logger.info("WebSocket connection accepted")

        try:
            while not self._disconnected:
                # Receive frame data
                data = await self.websocket.receive()
                
                # Check for disconnect message
                if data.get("type") == "websocket.disconnect":
                    logger.info("WebSocket client disconnected")
                    break
                
                if "text" in data:
                    # JSON message with base64 image
                    await self._handle_json_message(data["text"])
                elif "bytes" in data:
                    # Raw JPEG bytes
                    await self._handle_binary_frame(data["bytes"])
                    
        except WebSocketDisconnect:
            logger.info("WebSocket disconnected")
        except RuntimeError as exc:
            # Handle "Cannot call receive once a disconnect message has been received"
            if "disconnect" in str(exc).lower():
                logger.info("WebSocket connection closed by client")
            else:
                logger.exception("WebSocket runtime error: %s", exc)
        except Exception as exc:
            # Don't log connection closed errors as exceptions
            exc_str = str(exc).lower()
            if "disconnect" in exc_str or "closed" in exc_str:
                logger.info("WebSocket connection closed")
            else:
                logger.exception("WebSocket error: %s", exc)
        finally:
            self._disconnected = True
            await self._safe_close()

    async def _safe_close(self) -> None:
        """Safely close the WebSocket connection."""
        try:
            if self.websocket.client_state == WebSocketState.CONNECTED:
                await self.websocket.close()
        except Exception:
            pass  # Connection already closed

    async def _safe_send_json(self, data: dict) -> bool:
        """Safely send JSON, returning False if connection is closed."""
        if self._disconnected:
            return False
        try:
            if self.websocket.client_state == WebSocketState.CONNECTED:
                await self.websocket.send_json(data)
                return True
        except (WebSocketDisconnect, RuntimeError):
            self._disconnected = True
        except Exception as exc:
            exc_str = str(exc).lower()
            if "disconnect" in exc_str or "closed" in exc_str:
                self._disconnected = True
            else:
                logger.warning("Error sending WebSocket message: %s", exc)
        return False

    async def _handle_json_message(self, text: str) -> None:
        """Handle a JSON message containing a base64 image."""
        try:
            message = json.loads(text)
            
            if message.get("type") == "frame":
                image_b64 = message.get("image", "")
                frame_id = message.get("frame_id")
                
                # Decode base64
                if "," in image_b64:
                    # Handle data URL format
                    image_b64 = image_b64.split(",", 1)[1]
                
                image_data = base64.b64decode(image_b64)
                await self._process_frame(image_data, frame_id)
                
            elif message.get("type") == "ping":
                await self._safe_send_json({"type": "pong"})
                
        except json.JSONDecodeError:
            logger.warning("Invalid JSON received")
        except Exception as exc:
            if not self._disconnected:
                logger.exception("Error handling JSON message: %s", exc)

    async def _handle_binary_frame(self, data: bytes) -> None:
        """Handle a raw binary JPEG frame."""
        await self._process_frame(data, None)

    async def _process_frame(self, image_data: bytes, frame_id: Optional[int]) -> None:
        """Process a frame and send recognition results."""
        if self._disconnected:
            return
            
        if not engine.is_initialized:
            await self._safe_send_json({
                "type": "error",
                "message": "Engine not initialized",
            })
            return

        try:
            # Decode JPEG
            nparr = np.frombuffer(image_data, np.uint8)
            image_bgr = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
            
            if image_bgr is None:
                return

            # Run recognition
            start_time = time.time()
            faces_data, themes_data = engine.recognize_frame(image_bgr)
            process_time = (time.time() - start_time) * 1000  # ms

            self.frame_count += 1

            # Send results
            response = {
                "type": "recognition",
                "faces": faces_data,
                "play_themes": themes_data,
                "frame_id": frame_id,
                "process_time_ms": round(process_time, 1),
            }
            
            await self._safe_send_json(response)

        except Exception as exc:
            if not self._disconnected:
                logger.warning("Frame processing error: %s", exc)


async def websocket_recognize(websocket: WebSocket) -> None:
    """WebSocket endpoint handler."""
    handler = RecognitionWebSocket(websocket)
    await handler.handle()


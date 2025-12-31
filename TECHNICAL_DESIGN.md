# Stinger Web - Technical Design

## Overview

Stinger Web is a face recognition web application that plays personalized theme songs when known individuals are detected. It consists of two main interfaces:

- **Kiosk View**: Runs on a Raspberry Pi with webcam and speakers for live face recognition
- **Management View**: Accessible from any browser for managing people, photos, and themes

## System Architecture

```mermaid
flowchart TB
    subgraph RaspberryPi [Raspberry Pi Kiosk]
        Browser[Chromium Browser]
        Webcam[USB Webcam]
        Speakers[Speakers]
    end

    subgraph DesktopPC [Management Computer]
        MgmtBrowser[Any Browser]
    end

    subgraph GoogleCloud [Google Cloud Platform]
        subgraph GCE [Compute Engine VM]
            Caddy[Caddy Proxy]
            FastAPI[FastAPI Server]
            InsightFace[InsightFace ML]
        end
        CloudStorage[(Cloud Storage)]
    end

    Webcam --> Browser
    Browser <-->|WebSocket| FastAPI
    Browser --> Speakers
    MgmtBrowser <-->|REST API| FastAPI
    FastAPI <--> CloudStorage
    FastAPI --> InsightFace
```

## Data Models

### Person

```python
@dataclass
class Person:
    name: str                          # Unique identifier
    embeddings: List[np.ndarray]       # Face embeddings (512-dim vectors)
    theme_path: Optional[Path]         # Path to theme audio file
    theme_url: Optional[str]           # Cloud Storage URL
    photo_paths: List[Path]            # Paths to face photos
    preview_photo_id: Optional[str]    # Filename of gallery preview photo
    last_seen: float                   # Unix timestamp
    last_played: float                 # Unix timestamp of last theme play
```

Preview photo selection is persisted in `data/people/{name}/.preview`.

### Recognition Result

```python
@dataclass
class RecognitionResult:
    faces: List[FaceMatch]             # Detected faces with matches
    play_themes: List[ThemeToPlay]     # Themes that should play

@dataclass
class FaceMatch:
    box: FaceBox                       # Bounding box (x, y, w, h)
    name: str                          # Matched person name or "unknown"
    distance: float                    # Cosine distance (0-2)
    is_match: bool                     # True if distance < threshold
```

## Recognition Pipeline

```mermaid
sequenceDiagram
    participant Pi as Raspberry Pi
    participant WS as WebSocket
    participant API as FastAPI
    participant IF as InsightFace
    participant Gallery as Person Gallery

    Pi->>WS: Send JPEG frame
    WS->>API: Decode image
    API->>IF: Detect faces
    IF-->>API: Face locations + embeddings
    loop For each face
        API->>Gallery: Compare embedding
        Gallery-->>API: Best match + distance
        API->>API: Check match threshold
        API->>API: Check audio cooldown
    end
    API-->>WS: Recognition result
    WS-->>Pi: JSON response
    Pi->>Pi: Draw face boxes
    Pi->>Pi: Play themes (if any)
```

## Audio Cooldown Logic

To prevent theme songs from playing continuously when a person remains in frame:

1. Track `last_seen` and `last_played` timestamps per person
2. When a face is matched:
   - If `last_played == 0` (never played) → play theme
   - If `time_since_last_seen >= 30 seconds` → play theme
   - Otherwise → don't play (person was continuously present)
3. Update `last_seen` on every frame where person is detected
4. Update `last_played` when theme actually plays

## API Specification

### REST Endpoints

| Method | Path | Description | Request | Response |
|--------|------|-------------|---------|----------|
| GET | `/api/people` | List people | - | `{people: Person[], total: int}` |
| POST | `/api/people` | Create person | `{name: str}` | `Person` |
| GET | `/api/people/{name}` | Get person | - | `Person` |
| DELETE | `/api/people/{name}` | Delete person | - | 204 |
| GET | `/api/people/{name}/photos` | List photos | - | `{photos: Photo[], total: int}` |
| POST | `/api/people/{name}/photos` | Upload photo | `multipart/form-data` | `Photo` |
| DELETE | `/api/people/{name}/photos/{id}` | Delete photo | - | 204 |
| PUT | `/api/people/{name}/preview` | Set preview | `?photo_id={id}` | `Person` |
| GET | `/api/people/{name}/theme` | Get theme | - | `{filename, url}` |
| PUT | `/api/people/{name}/theme` | Upload theme | `multipart/form-data` | `{filename, url}` |
| DELETE | `/api/people/{name}/theme` | Delete theme | - | 204 |
| POST | `/api/recognize` | Recognize image | `{image_base64: str}` | `RecognitionResult` |

### WebSocket Protocol

**Endpoint**: `/ws/recognize`

**Client → Server (Frame)**:
```json
{
  "type": "frame",
  "image": "data:image/jpeg;base64,...",
  "frame_id": 123
}
```

**Server → Client (Recognition)**:
```json
{
  "type": "recognition",
  "faces": [
    {
      "box": {"x": 100, "y": 50, "width": 200, "height": 200},
      "name": "Alex",
      "distance": 0.42,
      "is_match": true
    }
  ],
  "play_themes": [
    {"name": "Alex", "url": "/api/people/Alex/theme/file"}
  ],
  "frame_id": 123,
  "process_time_ms": 85.2
}
```

## Frontend Architecture

### Kiosk View

Lightweight vanilla TypeScript implementation optimized for Raspberry Pi:

- **Layout**: Split view with webcam feed (left) and visitor history panel (right)
- **Video Capture**: getUserMedia API at 720p, mirrored for natural interaction
- **Frame Streaming**: Request-response pattern (~5 FPS max, 200ms minimum interval)
- **Rendering**: Canvas overlay for face bounding boxes with mirrored coordinates
- **History Panel**: Shows last 5 recognized visitors with "visible since" timestamps
- **Audio**: Web Audio API with preloading/caching

The kiosk uses a request-response pattern to prevent frame queue buildup - a new frame is only sent after receiving the previous response.

### Management View

React + TypeScript SPA with:

- **People Gallery**: Grid view with photo previews
- **Person Detail**: Photo management, theme upload
- **Test Recognition**: Upload image for one-shot testing

## Styling

Both interfaces use a cyberpunk-inspired dark theme:

- **Primary Background**: `#0a0a0f` (near-black)
- **Surface**: `#12121a` (dark gray)
- **Accent**: `#00ff88` (neon green)
- **Warning**: `#ff4444` (red)
- **Fonts**: Orbitron (display), JetBrains Mono (body)

## Infrastructure

### Compute Engine VM

| Spec | Value |
|------|-------|
| Machine Type | e2-standard-2 (2 vCPU, 8GB RAM) |
| OS | Ubuntu 22.04 LTS |
| Disk | 20GB SSD |
| Region | us-central1 |

### Services Stack

```
┌────────────────────────────────────────┐
│              Caddy (443/80)            │  ← HTTPS termination
├────────────────────────────────────────┤
│           FastAPI (localhost:8000)     │  ← API + WebSocket
├────────────────────────────────────────┤
│  InsightFace │ OpenCV │ NumPy          │  ← ML inference
└────────────────────────────────────────┘
```

### Raspberry Pi

| Component | Spec |
|-----------|------|
| Hardware | Raspberry Pi 4 (4GB+) |
| OS | Raspberry Pi OS (Bookworm) |
| Browser | Chromium in kiosk mode |
| Audio | USB speakers or 3.5mm jack |

## Performance Considerations

### Frame Rate

- Target: ~5 FPS for recognition (request-response pattern)
- JPEG quality: 60%
- Minimum frame interval: 200ms
- Expected latency: 100-300ms round-trip

### Memory Usage

- InsightFace buffalo_l: ~500MB
- Embeddings: ~2KB per person per photo
- Typical gallery (100 people, 5 photos each): ~1MB embeddings

### GPU Acceleration

Optional: Use NVIDIA T4 GPU for faster inference
- CPU inference: ~100ms per frame
- GPU inference: ~20ms per frame

## Security Notes

- No authentication by default (designed for home use)
- HTTPS recommended for public deployment
- Webcam access requires HTTPS in production
- Consider VPN or private network for Pi ↔ Server communication

## Future Improvements

1. **Multi-face audio queue**: Handle overlapping recognitions
2. **Embedding persistence**: Cache to disk for faster startup
3. **Face tracking**: Maintain identity across frames
4. **Mobile app**: Native iOS/Android kiosk app
5. **Offline mode**: Local recognition when server unavailable


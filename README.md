# Stinger Web

A web-based face recognition system with theme song playback. Designed for a Raspberry Pi kiosk with webcam and speakers, with a separate management interface for administering the people gallery.

## Features

- **Live Face Recognition**: Real-time face detection and matching via webcam
- **Theme Song Playback**: Plays a unique theme song when a person is recognized (with 30-second cooldown)
- **Kiosk Mode**: Full-screen display optimized for Raspberry Pi
- **Management Interface**: Web UI for managing people, photos, and theme songs
- **Cloud-Ready**: Designed to run on Google Cloud Platform

## Architecture

```
┌─────────────────────┐     ┌─────────────────────┐
│   Raspberry Pi      │     │  Desktop Browser    │
│   (Kiosk View)      │     │  (Management)       │
│   - Webcam          │     │  - Add people       │
│   - Speakers        │     │  - Upload photos    │
│   - Recognition     │     │  - Set themes       │
└─────────┬───────────┘     └──────────┬──────────┘
          │                            │
          │  WebSocket / REST API      │
          └──────────┬─────────────────┘
                     │
          ┌──────────▼──────────┐
          │   Google Cloud VM   │
          │   - FastAPI Server  │
          │   - InsightFace ML  │
          │   - Cloud Storage   │
          └─────────────────────┘
```

## Project Structure

```
stinger-web/
├── backend/                 # Python FastAPI backend
│   ├── app/
│   │   ├── api/            # REST API routes
│   │   ├── core/           # Face recognition, config, models
│   │   └── websocket/      # WebSocket handler
│   ├── requirements.txt
│   └── Dockerfile
├── frontend/               # React + TypeScript frontend
│   ├── src/
│   │   ├── kiosk/         # Kiosk view (lightweight)
│   │   ├── pages/         # Management pages
│   │   └── App.tsx        # Main app
│   ├── package.json
│   └── vite.config.ts
├── deploy/                 # Deployment configuration
│   ├── caddy/             # Caddy reverse proxy config
│   ├── systemd/           # Systemd service files
│   └── scripts/           # Setup scripts
└── README.md
```

## Quick Start (Local Development)

### Prerequisites

- Python 3.10+
- Node.js 20+
- Webcam (for testing kiosk)

### Backend Setup

```bash
cd backend

# Create virtual environment
python3 -m venv venv
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Create data directory
mkdir -p data/people

# Run the server
uvicorn app.main:app --reload --port 8000
```

### Frontend Setup

```bash
cd frontend

# Install dependencies
npm install

# Run development server (proxies API to backend)
npm run dev
```

### Access the App

- **Management UI**: http://localhost:5173
- **Kiosk View**: http://localhost:5173/kiosk.html
- **API Docs**: http://localhost:8000/docs

## Adding People

1. Open the management interface
2. Click "Add Person" and enter a name
3. Upload face photos (at least one clear frontal photo)
4. Optionally set a preview photo for the gallery (hover over photo → "Preview")
5. Optionally upload a theme song (MP3, WAV, or M4A)

## Deployment to Google Cloud

### 1. Create a GCE VM

```bash
gcloud compute instances create stinger-web \
    --machine-type=e2-standard-2 \
    --image-family=ubuntu-2204-lts \
    --image-project=ubuntu-os-cloud \
    --boot-disk-size=20GB \
    --zone=us-central1-a
```

### 2. Set Up the VM

```bash
# SSH into the VM
gcloud compute ssh stinger-web

# Clone/upload the project
# Then run the setup script:
chmod +x deploy/scripts/setup-vm.sh
./deploy/scripts/setup-vm.sh
```

### 3. Configure Domain (Optional)

Edit `/etc/caddy/Caddyfile` and set your domain:

```
your-domain.com {
    # ... rest of config
}
```

### 4. Set Up Raspberry Pi

```bash
# On the Raspberry Pi:
curl -O https://your-server/deploy/scripts/setup-pi.sh
chmod +x setup-pi.sh
./setup-pi.sh https://your-server-domain
sudo reboot
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/people` | List all people |
| POST | `/api/people` | Create a person |
| GET | `/api/people/{name}` | Get person details |
| DELETE | `/api/people/{name}` | Delete a person |
| POST | `/api/people/{name}/photos` | Upload a photo |
| DELETE | `/api/people/{name}/photos/{id}` | Delete a photo |
| PUT | `/api/people/{name}/preview` | Set preview photo |
| PUT | `/api/people/{name}/theme` | Upload/replace theme |
| DELETE | `/api/people/{name}/theme` | Delete theme |
| POST | `/api/recognize` | One-shot recognition |
| WS | `/ws/recognize` | Real-time recognition |

## Configuration

Environment variables (set in `.env` or system environment):

| Variable | Default | Description |
|----------|---------|-------------|
| `HOST` | `0.0.0.0` | Server bind address |
| `PORT` | `8000` | Server port |
| `DEBUG` | `false` | Debug mode |
| `DATA_DIR` | `data` | Data directory |
| `EMBEDDING_DISTANCE_THRESHOLD` | `0.6` | Match threshold (lower = stricter) |
| `AUDIO_COOLDOWN_SECONDS` | `30.0` | Theme replay cooldown |
| `GCS_BUCKET` | (none) | Optional GCS bucket for storage |

## Recognition Tuning

- **Distance Threshold**: Lower values (e.g., 0.5) are stricter, higher values (e.g., 0.7) are more lenient
- **More Photos = Better**: Add 3-5 photos per person for best results
- **Photo Quality**: Use well-lit, frontal face photos

## Troubleshooting

### Webcam not working
- Check browser permissions for camera access
- On Pi, ensure webcam is connected and recognized (`lsusb`)

### Recognition too slow
- Increase `MIN_FRAME_INTERVAL` in kiosk.ts (default 200ms)
- Use a more powerful VM (or add GPU)

### Audio not playing
- Check browser autoplay policies
- Ensure theme files are valid audio formats
- On Pi, check audio output configuration

## License

MIT License


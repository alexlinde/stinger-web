/**
 * Stinger Kiosk - Real-time face recognition display
 * Designed for Raspberry Pi with webcam and speakers
 */

interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface FaceMatch {
  box: FaceBox;
  name: string;
  distance: number;
  is_match: boolean;
}

interface ThemeToPlay {
  name: string;
  url: string;
}

interface RecognitionMessage {
  type: 'recognition';
  faces: FaceMatch[];
  play_themes: ThemeToPlay[];
  frame_id: number | null;
  process_time_ms: number;
}

interface FaceHistoryEntry {
  name: string;
  visibleSince: number;  // Unix timestamp
  lastSeen: number;      // Unix timestamp
  confidence: number;    // Best confidence seen
}

class StingerKiosk {
  private video: HTMLVideoElement;
  private overlay: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  
  // UI Elements
  private connectionIndicator: HTMLElement;
  private connectionText: HTMLElement;
  private fpsCounter: HTMLElement;
  private faceHistory: HTMLElement;
  private recognitionFlash: HTMLElement;
  
  // State
  private isConnected = false;
  private frameId = 0;
  private frameCount = 0;
  private fps = 0;
  private sendInterval: number | null = null;
  private reconnectTimeout: number | null = null;
  private reconnectDelay = 1000;
  private pendingFrameId: number | null = null;
  private lastSendTime = 0;
  
  // Face history tracking
  private faceHistoryMap: Map<string, FaceHistoryEntry> = new Map();
  private readonly MAX_HISTORY_ENTRIES = 5;
  private readonly FACE_TIMEOUT_MS = 5000;  // Remove from history after 5s not seen
  private historyUpdateInterval: number | null = null;
  
  // Audio
  private audioCache: Map<string, HTMLAudioElement> = new Map();
  private currentlyPlaying: Set<string> = new Set();
  
  // Settings
  private readonly MIN_FRAME_INTERVAL = 200;
  private readonly JPEG_QUALITY = 0.6;
  private readonly MAX_RECONNECT_DELAY = 30000;

  constructor() {
    this.video = document.getElementById('webcam') as HTMLVideoElement;
    this.overlay = document.getElementById('overlay') as HTMLCanvasElement;
    this.ctx = this.overlay.getContext('2d')!;
    
    this.connectionIndicator = document.getElementById('connection-indicator')!;
    this.connectionText = document.getElementById('connection-text')!;
    this.fpsCounter = document.getElementById('fps-counter')!;
    this.faceHistory = document.getElementById('face-history')!;
    this.recognitionFlash = document.getElementById('recognition-flash')!;
    
    this.init();
  }

  private async init(): Promise<void> {
    await this.startCamera();
    this.connectWebSocket();
    this.startFPSCounter();
    this.startHistoryUpdater();
    this.resizeOverlay();
    
    window.addEventListener('resize', () => this.resizeOverlay());
    
    // Enable fullscreen on double-click
    document.addEventListener('dblclick', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen();
      } else {
        document.exitFullscreen();
      }
    });
  }

  private async startCamera(): Promise<void> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: false,
      });
      
      this.video.srcObject = this.stream;
      await this.video.play();
      
      this.updateStatus('Camera ready', false);
    } catch (error) {
      console.error('Failed to start camera:', error);
      this.updateStatus('Camera error', false);
    }
  }

  private connectWebSocket(): void {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/recognize`;
    
    this.updateStatus('Connecting...', false);
    
    try {
      this.ws = new WebSocket(wsUrl);
      
      this.ws.onopen = () => {
        console.log('WebSocket connected');
        this.isConnected = true;
        this.reconnectDelay = 1000;
        this.updateStatus('Connected', true);
        this.startSendingFrames();
      };
      
      this.ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          this.handleMessage(message);
        } catch (error) {
          console.error('Failed to parse message:', error);
        }
      };
      
      this.ws.onclose = () => {
        console.log('WebSocket disconnected');
        this.isConnected = false;
        this.updateStatus('Disconnected', false);
        this.stopSendingFrames();
        this.scheduleReconnect();
      };
      
      this.ws.onerror = (error) => {
        console.error('WebSocket error:', error);
      };
    } catch (error) {
      console.error('Failed to create WebSocket:', error);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    
    this.reconnectTimeout = window.setTimeout(() => {
      this.connectWebSocket();
    }, this.reconnectDelay);
    
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.MAX_RECONNECT_DELAY);
  }

  private startSendingFrames(): void {
    if (this.sendInterval) {
      clearInterval(this.sendInterval);
    }
    
    this.sendInterval = window.setInterval(() => {
      this.trySendFrame();
    }, 50);
    
    this.trySendFrame();
  }

  private stopSendingFrames(): void {
    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }
    this.pendingFrameId = null;
  }

  private trySendFrame(): void {
    if (this.pendingFrameId !== null) {
      return;
    }
    
    const now = Date.now();
    if (now - this.lastSendTime < this.MIN_FRAME_INTERVAL) {
      return;
    }
    
    this.sendFrame();
  }

  private sendFrame(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    
    if (this.video.readyState < this.video.HAVE_CURRENT_DATA) {
      return;
    }
    
    const canvas = document.createElement('canvas');
    canvas.width = this.video.videoWidth;
    canvas.height = this.video.videoHeight;
    
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(this.video, 0, 0);
    
    const dataUrl = canvas.toDataURL('image/jpeg', this.JPEG_QUALITY);
    
    const currentFrameId = this.frameId++;
    this.pendingFrameId = currentFrameId;
    this.lastSendTime = Date.now();
    
    const message = {
      type: 'frame',
      image: dataUrl,
      frame_id: currentFrameId,
    };
    
    this.ws.send(JSON.stringify(message));
  }

  private handleMessage(message: RecognitionMessage): void {
    if (message.type !== 'recognition') {
      return;
    }
    
    if (message.frame_id === this.pendingFrameId || this.pendingFrameId !== null) {
      this.pendingFrameId = null;
    }
    
    this.frameCount++;
    
    // Draw face boxes on overlay
    this.drawFaceBoxes(message.faces);
    
    // Update face history (only matched faces)
    this.updateFaceHistory(message.faces);
    
    // Play themes
    this.playThemes(message.play_themes);
  }

  private drawFaceBoxes(faces: FaceMatch[]): void {
    const { width, height } = this.overlay;
    this.ctx.clearRect(0, 0, width, height);
    
    const scaleX = width / this.video.videoWidth;
    const scaleY = height / this.video.videoHeight;
    
    for (const face of faces) {
      const x = width - (face.box.x * scaleX) - (face.box.width * scaleX);
      const y = face.box.y * scaleY;
      const w = face.box.width * scaleX;
      const h = face.box.height * scaleY;
      
      const color = face.is_match ? '#00ff88' : '#ff4444';
      
      // Draw box
      this.ctx.strokeStyle = color;
      this.ctx.lineWidth = 3;
      this.ctx.strokeRect(x, y, w, h);
      
      // Draw corner brackets
      const bracketSize = Math.min(w, h) * 0.15;
      this.ctx.lineWidth = 4;
      
      // Top-left
      this.ctx.beginPath();
      this.ctx.moveTo(x, y + bracketSize);
      this.ctx.lineTo(x, y);
      this.ctx.lineTo(x + bracketSize, y);
      this.ctx.stroke();
      
      // Top-right
      this.ctx.beginPath();
      this.ctx.moveTo(x + w - bracketSize, y);
      this.ctx.lineTo(x + w, y);
      this.ctx.lineTo(x + w, y + bracketSize);
      this.ctx.stroke();
      
      // Bottom-left
      this.ctx.beginPath();
      this.ctx.moveTo(x, y + h - bracketSize);
      this.ctx.lineTo(x, y + h);
      this.ctx.lineTo(x + bracketSize, y + h);
      this.ctx.stroke();
      
      // Bottom-right
      this.ctx.beginPath();
      this.ctx.moveTo(x + w - bracketSize, y + h);
      this.ctx.lineTo(x + w, y + h);
      this.ctx.lineTo(x + w, y + h - bracketSize);
      this.ctx.stroke();
      
      // Draw name label
      const label = face.is_match ? face.name : 'Unknown';
      
      this.ctx.font = 'bold 16px "Orbitron", sans-serif';
      const textWidth = this.ctx.measureText(label).width;
      
      this.ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
      this.ctx.fillRect(x, y + h + 4, textWidth + 16, 28);
      
      this.ctx.fillStyle = color;
      this.ctx.fillText(label, x + 8, y + h + 24);
    }
  }

  private updateFaceHistory(faces: FaceMatch[]): void {
    const now = Date.now();
    
    // Only process matched faces
    const matchedFaces = faces.filter(f => f.is_match);
    
    for (const face of matchedFaces) {
      const confidence = 1 - face.distance;
      
      const existing = this.faceHistoryMap.get(face.name);
      if (existing) {
        // Update existing entry
        existing.lastSeen = now;
        existing.confidence = Math.max(existing.confidence, confidence);
      } else {
        // Add new entry
        this.faceHistoryMap.set(face.name, {
          name: face.name,
          visibleSince: now,
          lastSeen: now,
          confidence: confidence,
        });
      }
    }
    
    // Render the history panel
    this.renderFaceHistory();
  }

  private startHistoryUpdater(): void {
    // Update history display every second to refresh "visible since" times
    this.historyUpdateInterval = window.setInterval(() => {
      this.cleanupOldEntries();
      this.renderFaceHistory();
    }, 1000);
  }

  private cleanupOldEntries(): void {
    const now = Date.now();
    
    for (const [name, entry] of this.faceHistoryMap) {
      if (now - entry.lastSeen > this.FACE_TIMEOUT_MS) {
        this.faceHistoryMap.delete(name);
      }
    }
  }

  private renderFaceHistory(): void {
    // Get entries sorted by visibleSince (most recent first)
    const entries = Array.from(this.faceHistoryMap.values())
      .sort((a, b) => b.visibleSince - a.visibleSince)
      .slice(0, this.MAX_HISTORY_ENTRIES);
    
    // Track which cards already exist to avoid re-creating them
    const existingCards = new Map<string, HTMLElement>();
    this.faceHistory.querySelectorAll('.face-card').forEach(card => {
      const name = card.getAttribute('data-name');
      if (name) existingCards.set(name, card as HTMLElement);
    });
    
    // Build new content
    const fragment = document.createDocumentFragment();
    const usedNames = new Set<string>();
    
    for (const entry of entries) {
      usedNames.add(entry.name);
      
      let card = existingCards.get(entry.name);
      const isNew = !card;
      
      if (!card) {
        card = this.createFaceCard(entry);
      } else {
        // Update existing card content
        this.updateFaceCard(card, entry);
      }
      
      if (isNew) {
        card.classList.add('new-entry');
        // Remove animation class after animation completes
        setTimeout(() => card?.classList.remove('new-entry'), 400);
      }
      
      fragment.appendChild(card);
    }
    
    // Clear and repopulate
    this.faceHistory.innerHTML = '';
    this.faceHistory.appendChild(fragment);
  }

  private createFaceCard(entry: FaceHistoryEntry): HTMLElement {
    const card = document.createElement('div');
    card.className = 'face-card';
    card.setAttribute('data-name', entry.name);
    
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = entry.name;
    card.appendChild(name);
    
    const meta = document.createElement('div');
    meta.className = 'meta';
    
    const visibleSince = document.createElement('div');
    visibleSince.className = 'visible-since';
    visibleSince.textContent = this.formatVisibleSince(entry.visibleSince);
    meta.appendChild(visibleSince);
    
    const confidence = document.createElement('div');
    confidence.className = 'confidence';
    confidence.textContent = `${(entry.confidence * 100).toFixed(0)}% confidence`;
    meta.appendChild(confidence);
    
    card.appendChild(meta);
    
    // Show if theme is playing
    if (this.currentlyPlaying.has(entry.name)) {
      const playing = document.createElement('div');
      playing.className = 'playing';
      playing.textContent = 'Playing theme...';
      card.appendChild(playing);
    }
    
    return card;
  }

  private updateFaceCard(card: HTMLElement, entry: FaceHistoryEntry): void {
    const visibleSince = card.querySelector('.visible-since');
    if (visibleSince) {
      visibleSince.textContent = this.formatVisibleSince(entry.visibleSince);
    }
    
    const confidence = card.querySelector('.confidence');
    if (confidence) {
      confidence.textContent = `${(entry.confidence * 100).toFixed(0)}% confidence`;
    }
    
    // Update playing status
    const existingPlaying = card.querySelector('.playing');
    const isPlaying = this.currentlyPlaying.has(entry.name);
    
    if (isPlaying && !existingPlaying) {
      const playing = document.createElement('div');
      playing.className = 'playing';
      playing.textContent = 'Playing theme...';
      card.appendChild(playing);
    } else if (!isPlaying && existingPlaying) {
      existingPlaying.remove();
    }
  }

  private formatVisibleSince(timestamp: number): string {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    
    if (seconds < 5) {
      return 'Just arrived';
    } else if (seconds < 60) {
      return `Visible for ${seconds}s`;
    } else {
      const minutes = Math.floor(seconds / 60);
      const remainingSeconds = seconds % 60;
      return `Visible for ${minutes}m ${remainingSeconds}s`;
    }
  }

  private playThemes(themes: ThemeToPlay[]): void {
    for (const theme of themes) {
      this.playTheme(theme.name, theme.url);
    }
  }

  private async playTheme(name: string, url: string): Promise<void> {
    if (this.currentlyPlaying.has(name)) {
      return;
    }
    
    try {
      let audio = this.audioCache.get(url);
      if (!audio) {
        audio = new Audio(url);
        audio.preload = 'auto';
        this.audioCache.set(url, audio);
      }
      
      this.currentlyPlaying.add(name);
      
      // Update UI to show playing status
      this.renderFaceHistory();
      
      this.recognitionFlash.classList.add('active');
      setTimeout(() => {
        this.recognitionFlash.classList.remove('active');
      }, 500);
      
      audio.currentTime = 0;
      await audio.play();
      
      console.log(`Playing theme for ${name}`);
      
      audio.onended = () => {
        this.currentlyPlaying.delete(name);
        this.renderFaceHistory();
      };
      
    } catch (error) {
      console.error(`Failed to play theme for ${name}:`, error);
      this.currentlyPlaying.delete(name);
    }
  }

  private updateStatus(text: string, connected: boolean): void {
    this.connectionText.textContent = text;
    this.connectionIndicator.classList.toggle('connected', connected);
  }

  private resizeOverlay(): void {
    this.overlay.width = this.video.offsetWidth;
    this.overlay.height = this.video.offsetHeight;
  }

  private startFPSCounter(): void {
    setInterval(() => {
      this.fps = this.frameCount;
      this.frameCount = 0;
      this.fpsCounter.textContent = `${this.fps} FPS`;
    }, 1000);
  }
}

// Initialize on load
document.addEventListener('DOMContentLoaded', () => {
  new StingerKiosk();
});

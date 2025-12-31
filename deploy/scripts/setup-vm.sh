#!/bin/bash
# Stinger Web - VM Setup Script
# Run this on a fresh Ubuntu 22.04 GCE VM

set -e

echo "=== Stinger Web VM Setup ==="

# Update system
echo "Updating system..."
sudo apt-get update
sudo apt-get upgrade -y

# Install dependencies
echo "Installing dependencies..."
sudo apt-get install -y \
    python3.11 \
    python3.11-venv \
    python3.11-dev \
    python3-pip \
    libgl1-mesa-glx \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender-dev \
    curl \
    git

# Install Caddy
echo "Installing Caddy..."
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy

# Install Node.js (for frontend build)
echo "Installing Node.js..."
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Create stinger user
echo "Creating stinger user..."
sudo useradd -r -m -s /bin/bash stinger || true

# Create application directory
echo "Creating application directory..."
sudo mkdir -p /opt/stinger-web
sudo chown stinger:stinger /opt/stinger-web

# Clone/copy application (adjust this for your setup)
echo "Setting up application..."
# If using git:
# sudo -u stinger git clone https://github.com/your-repo/stinger-web.git /opt/stinger-web

# Create Python virtual environment
echo "Creating Python virtual environment..."
sudo -u stinger python3.11 -m venv /opt/stinger-web/venv

# Install Python dependencies
echo "Installing Python dependencies..."
sudo -u stinger /opt/stinger-web/venv/bin/pip install --upgrade pip
sudo -u stinger /opt/stinger-web/venv/bin/pip install -r /opt/stinger-web/backend/requirements.txt

# Build frontend
echo "Building frontend..."
cd /opt/stinger-web/frontend
sudo -u stinger npm install
sudo -u stinger npm run build

# Create data directory
echo "Creating data directory..."
sudo -u stinger mkdir -p /opt/stinger-web/backend/data/people

# Install systemd service
echo "Installing systemd service..."
sudo cp /opt/stinger-web/deploy/systemd/stinger-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable stinger-api

# Configure Caddy
echo "Configuring Caddy..."
sudo mkdir -p /var/log/caddy
sudo cp /opt/stinger-web/deploy/caddy/Caddyfile /etc/caddy/Caddyfile

# Set environment variables (edit as needed)
echo "Setting up environment..."
cat << 'EOF' | sudo tee /opt/stinger-web/backend/.env
HOST=127.0.0.1
PORT=8000
DEBUG=false
DATA_DIR=data
PEOPLE_DIR=data/people
EOF
sudo chown stinger:stinger /opt/stinger-web/backend/.env

# Start services
echo "Starting services..."
sudo systemctl start stinger-api
sudo systemctl restart caddy

echo ""
echo "=== Setup Complete ==="
echo ""
echo "Services status:"
sudo systemctl status stinger-api --no-pager
sudo systemctl status caddy --no-pager
echo ""
echo "Stinger Web should now be accessible at http://$(curl -s ifconfig.me)"
echo ""
echo "Next steps:"
echo "1. Configure your domain in /etc/caddy/Caddyfile"
echo "2. Set DOMAIN environment variable and restart Caddy"
echo "3. Add people to the gallery through the web interface"


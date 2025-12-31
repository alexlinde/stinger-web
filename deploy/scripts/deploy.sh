#!/bin/bash
# Stinger Web - Deployment Script
# Run this locally to deploy updates to the VM

set -e

# Configuration
VM_USER="${VM_USER:-stinger}"
VM_HOST="${VM_HOST:-your-vm-ip}"
VM_PATH="/opt/stinger-web"

if [ "$VM_HOST" == "your-vm-ip" ]; then
    echo "Usage: VM_HOST=<ip> VM_USER=<user> $0"
    echo "Example: VM_HOST=34.123.45.67 VM_USER=stinger ./deploy.sh"
    exit 1
fi

echo "=== Deploying Stinger Web ==="
echo "Target: ${VM_USER}@${VM_HOST}:${VM_PATH}"

# Build frontend locally
echo "Building frontend..."
cd frontend
npm install
npm run build
cd ..

# Create deployment archive
echo "Creating archive..."
tar -czf /tmp/stinger-deploy.tar.gz \
    --exclude='.git' \
    --exclude='node_modules' \
    --exclude='__pycache__' \
    --exclude='.venv' \
    --exclude='*.pyc' \
    --exclude='data' \
    backend frontend/dist deploy

# Upload to VM
echo "Uploading to VM..."
scp /tmp/stinger-deploy.tar.gz ${VM_USER}@${VM_HOST}:/tmp/

# Deploy on VM
echo "Deploying on VM..."
ssh ${VM_USER}@${VM_HOST} << 'REMOTE_SCRIPT'
set -e

# Backup current version
if [ -d /opt/stinger-web/backend ]; then
    sudo cp -r /opt/stinger-web/backend /opt/stinger-web/backend.bak
fi

# Extract new version
cd /opt/stinger-web
sudo tar -xzf /tmp/stinger-deploy.tar.gz --strip-components=0

# Update permissions
sudo chown -R stinger:stinger /opt/stinger-web

# Install/update Python dependencies
/opt/stinger-web/venv/bin/pip install -r /opt/stinger-web/backend/requirements.txt

# Restart API service
sudo systemctl restart stinger-api

# Reload Caddy
sudo systemctl reload caddy

# Cleanup
rm /tmp/stinger-deploy.tar.gz
rm -rf /opt/stinger-web/backend.bak

echo "Deployment complete!"
REMOTE_SCRIPT

# Cleanup local archive
rm /tmp/stinger-deploy.tar.gz

echo ""
echo "=== Deployment Complete ==="
echo "Check the service: ssh ${VM_USER}@${VM_HOST} 'sudo systemctl status stinger-api'"


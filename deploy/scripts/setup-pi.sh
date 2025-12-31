#!/bin/bash
# Stinger Web - Raspberry Pi Kiosk Setup Script
# Run this on Raspberry Pi OS (Bookworm or later)

set -e

echo "=== Stinger Web Pi Kiosk Setup ==="

# Configuration
STINGER_URL="${1:-http://your-server-ip}"
KIOSK_URL="${STINGER_URL}/kiosk.html"

if [ "$STINGER_URL" == "http://your-server-ip" ]; then
    echo "Usage: $0 <stinger-server-url>"
    echo "Example: $0 https://stinger.example.com"
    exit 1
fi

echo "Server URL: $STINGER_URL"
echo "Kiosk URL: $KIOSK_URL"

# Update system
echo "Updating system..."
sudo apt-get update
sudo apt-get upgrade -y

# Install dependencies
echo "Installing dependencies..."
sudo apt-get install -y \
    chromium-browser \
    pulseaudio \
    unclutter \
    xdotool

# Configure audio
echo "Configuring audio..."
# Ensure PulseAudio starts on boot
systemctl --user enable pulseaudio

# Create kiosk startup script
echo "Creating kiosk startup script..."
mkdir -p ~/.config/autostart

cat << EOF > ~/.local/bin/stinger-kiosk.sh
#!/bin/bash

# Wait for desktop to be ready
sleep 5

# Disable screen saver and power management
xset s off
xset s noblank
xset -dpms

# Hide mouse cursor after 3 seconds of inactivity
unclutter -idle 3 &

# Start Chromium in kiosk mode
chromium-browser \\
    --kiosk \\
    --noerrdialogs \\
    --disable-infobars \\
    --disable-session-crashed-bubble \\
    --disable-restore-session-state \\
    --autoplay-policy=no-user-gesture-required \\
    --check-for-update-interval=31536000 \\
    --disable-component-update \\
    --disable-features=TranslateUI \\
    --start-fullscreen \\
    --incognito \\
    "${KIOSK_URL}"
EOF

chmod +x ~/.local/bin/stinger-kiosk.sh

# Create autostart entry
cat << EOF > ~/.config/autostart/stinger-kiosk.desktop
[Desktop Entry]
Type=Application
Name=Stinger Kiosk
Exec=/home/$USER/.local/bin/stinger-kiosk.sh
Hidden=false
NoDisplay=false
X-GNOME-Autostart-enabled=true
EOF

# Configure boot to auto-login to desktop
echo "Configuring auto-login..."
sudo raspi-config nonint do_boot_behaviour B4

# Disable screen blanking in config.txt
echo "Disabling screen blanking..."
if ! grep -q "consoleblank=0" /boot/firmware/cmdline.txt 2>/dev/null; then
    sudo sed -i 's/$/ consoleblank=0/' /boot/firmware/cmdline.txt
fi

# Set audio output (0=auto, 1=headphones, 2=HDMI)
echo "Configuring audio output..."
# For 3.5mm jack:
# amixer cset numid=3 1
# For HDMI:
# amixer cset numid=3 2

# Create restart script
cat << EOF > ~/restart-kiosk.sh
#!/bin/bash
pkill -f chromium
sleep 2
~/.local/bin/stinger-kiosk.sh &
EOF
chmod +x ~/restart-kiosk.sh

echo ""
echo "=== Setup Complete ==="
echo ""
echo "The Raspberry Pi is now configured as a Stinger kiosk."
echo ""
echo "Configuration:"
echo "  Kiosk URL: $KIOSK_URL"
echo "  Startup script: ~/.local/bin/stinger-kiosk.sh"
echo "  Autostart: ~/.config/autostart/stinger-kiosk.desktop"
echo ""
echo "Commands:"
echo "  Restart kiosk: ~/restart-kiosk.sh"
echo "  Exit kiosk: Press Alt+F4"
echo ""
echo "Please reboot to start the kiosk:"
echo "  sudo reboot"


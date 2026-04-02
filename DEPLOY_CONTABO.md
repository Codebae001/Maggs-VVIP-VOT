# Contabo VPS Deployment Guide

## 1) Base server setup (Ubuntu)

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx ufw curl git
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm i -g pm2
```

## 2) Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80
sudo ufw allow 443
sudo ufw --force enable
```

## 3) Clone and install app

```bash
cd /opt
sudo git clone <YOUR_REPO_URL> PREMIUMVVIP
sudo chown -R $USER:$USER /opt/PREMIUMVVIP
cd /opt/PREMIUMVVIP
npm install --omit=dev
```

## 4) Configure environment

```bash
cp .env.example .env
```

Edit `.env`:

- `NODE_ENV=production`
- `BOT_TOKEN=...`
- `MEGAPAY_API_KEY=...`
- `MEGAPAY_EMAIL=...`
- `WEBHOOK_PUBLIC_URL=https://api.yourdomain.com`
- `EMBEDDED_MONGO=` (leave empty in production)
- `MONGODB_URI=mongodb://127.0.0.1:27017/premiumvvip` (or Atlas URI)
- `CHANNEL_ID=-100...` (numeric channel ID)
- `SUPPORT_USERNAME=PREMIUMVVIPADMIN`
- `PORT=3000`
- `MEGAPAY_WEBHOOK_PATH=/webhook/megapay`

## 5) MongoDB

Use either:
- Local MongoDB service, or
- MongoDB Atlas connection string in `MONGODB_URI`.

## 6) Nginx reverse proxy

Create `/etc/nginx/sites-available/premium-vvip`:

```nginx
server {
    listen 80;
    server_name api.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable and reload:

```bash
sudo ln -s /etc/nginx/sites-available/premium-vvip /etc/nginx/sites-enabled/premium-vvip
sudo nginx -t
sudo systemctl reload nginx
```

## 7) SSL (required for MegaPay callback)

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d api.yourdomain.com
```

## 8) Start with PM2

```bash
cd /opt/PREMIUMVVIP
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

## 9) MegaPay callback URL

Set this exact callback in MegaPay dashboard:

`https://api.yourdomain.com/webhook/megapay`

## 10) Final verification

```bash
curl -s https://api.yourdomain.com/health
```

Expect:

`{"ok":true}`

Then run a real STK test from the bot and confirm:
- success message is sent,
- one-time link is delivered,
- `/lastpayment` shows paid.

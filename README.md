# Vega Hello World (`com.erwiensamantha.vegahelloworld`)

A standalone React Native for Vega (RN 0.83) Hello World application targeting **Amazon Fire TV Vega OS 2.0**, set up for **Cloud ↔ GitHub ↔ Local Fire TV** sync and deployment.

## Architecture: Cloud ↔ GitHub ↔ Local Fire TV

```text
[Cloud Workspace / Antigravity]
        │  npm run cloud:publish (builds dist/vegahelloworld_armv7.vpkg)
        ▼
[GitHub: erwiensamantha/esy (main)]
        │  npm run tv:watch  (auto-pulls every 10s on your local Wi-Fi)
        ▼
[Local Mac / Ubuntu] ──(VDA over Wi-Fi)──▶ [Fire TV: 192.168.1.63]
```

## 1A. Local Computer Setup on Windows (PowerShell)

Amazon's full Vega SDK does not run natively on Windows, **but you don't need it on Windows** — this cloud workspace builds `dist/vegahelloworld_armv7.vpkg` and pushes it to GitHub, and Windows deploys directly to your Fire TV over Wi-Fi using lightweight Android Platform-Tools (`adb.exe`, which speaks the same protocol as `vda`) + on-device `vpm install` / `vlcm launch-app`.

Run this in **PowerShell** on a Windows PC on the **same Wi-Fi** as your Fire TV:

```powershell
git clone https://github.com/erwiensamantha/esy.git
cd esy
powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1 192.168.1.63
powershell -ExecutionPolicy Bypass -File .\scripts\deploy-tv.ps1
```

To keep Windows auto-deploying every new cloud/GitHub build automatically:
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\watch-and-deploy.ps1
```

## 1B. Local Computer Setup on macOS or Ubuntu

> **OS Note:** Amazon's full Vega SDK supports **macOS** (Apple Silicon recommended) and **native Ubuntu** (20.04/22.04/24.04).

Run this in your **local Terminal** on a computer connected to the **same Wi-Fi** as your Fire TV:

```bash
git clone https://github.com/erwiensamantha/esy.git
cd esy
chmod +x scripts/*.sh
./scripts/setup-local.sh 192.168.1.63
```

What `setup-local.sh` does:
- Installs macOS/Ubuntu prerequisites (`jq`, `lz4`, build tools, etc.)
- Installs **Amazon Vega CLI & SDK 2.0** (if missing)
- Runs `npm install`
- Creates a local `.env.local` (gitignored) pre-configured with `FIRE_TV_IP=192.168.1.63`

## 2. Deploy Directly to Your Fire TV

Make sure **TCP/IP (Network) Debugging** is enabled on your Fire TV (*Settings → My Fire TV → Developer Options*).

| Goal | Command (run on your local computer) |
| :--- | :--- |
| **Deploy latest cloud/GitHub build once** | `npm run tv:deploy` |
| **Auto-sync mode (Cloud → GitHub → TV)** | `npm run tv:watch` |
| **Build locally and deploy to TV** | `npm run tv:build-deploy` |
| **Deploy to a different Fire TV IP** | `./scripts/deploy-tv.sh --ip 192.168.1.XX` |

With `npm run tv:watch` running locally, any time we edit code and run `npm run cloud:publish` in the cloud workspace, GitHub gets the updated `.vpkg` and your local computer automatically pushes and launches it on your Fire TV within ~10 seconds.

## 3. Alternative: Cloud-Only Deploy (Amazon Live App Testing)

If you don't have a macOS/Ubuntu computer locally, download [`dist/vegahelloworld_armv7.vpkg`](https://github.com/erwiensamantha/esy/raw/main/dist/vegahelloworld_armv7.vpkg) and upload it under **Live App Testing** in the [Amazon Developer Console](https://developer.amazon.com/apps-and-games/console/apps/list.html).

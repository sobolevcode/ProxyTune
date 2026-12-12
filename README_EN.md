[🇷🇺 Русский](README.md) | [🇬🇧 English](README_EN.md)

---

# ProxyTune for LG webOS

A multi-protocol system-level VPN client for LG webOS TVs (4.0–26) with smartphone control. Runs directly at the TV OS level without intermediate wrappers like `tun2socks`.

<p align="center">
  <img src="https://raw.githubusercontent.com/sobolevcode/sobolevcode.github.io/refs/heads/main/image/252.png" alt="ProxyTune Preview" width="600">
</p>

> [!WARNING]
> **Update rule:** since ProxyTune operates at a deep system level, updates must be performed as a **clean install only**:
> 1. Open your current version of ProxyTune and **stop the VPN**.
> 2. **Uninstall** the old version from your TV (via Homebrew Channel).
> 3. Install the new version.
>
> *Installing over an existing version may cause network freezes and permission issues.*

---

## Key Features

* **Two cores in one client:** supports **Xray-core** (VLESS, Reality, VMess, Trojan, Shadowsocks, SOCKS5 — including LAN connections via `socks5://ip:port`, as well as `.json` configs) and **AmneziaWG (AWG 3.1)**, including pasting raw config text (`[Interface]` / `[Peer]`) and importing files (`.conf`, `.json`, `.txt`).
* **Subscription Manager (up to 6 slots):** subscriptions are stored directly on the TV (`subscriptions.json`), stay synced across all devices on your local network, and persist after clearing browser cache. Includes tabs, renaming, refreshing with per-subscription server isolation via `subId`, URL copying, deletion, and private HWID subscriptions.
* **Split Tunneling (RU services & custom domains):** an "RU Services" toggle on the TV and mobile UI to route Russian services directly outside the VPN (supported for Xray protocols). Includes a built-in database of 48 domains (Kinopoisk, Okko, Wink, START, PREMIER, plus `.ru`, `.su`, `.рф` zones) with per-rule toggling, custom domains (stored on the TV in `split_config.json`), and direct domain import from **ProxyTune Domain Sniffer**.
* **Mobile Web UI & 16 server slots:** manage servers, subscriptions, ping checks, and a 16-slot history with Favorites (2×8 grid on TV with remote navigation). Features dark and light themes, plus a 3-step onboarding guide on first launch.
* **webOS 26 support (latest firmware):** tested on firmware versions `43.21.59`, `43.21.77`, and `43.21.96`.
* **System autostart & clean shutdown:** automatic startup via `/var/lib/webosbrew/init.d/99-proxytune`, reliable termination of background processes, `iptables` rule cleanup, and IPv6 restoration upon stopping.
* **Built-in diagnostics:** view startup logs, Xray/AWG logs, and run connection tests directly from the TV and smartphone interface.

---

## Under the Hood & Why Built-in Binaries Are Included

The app bundles standalone static 32-bit ARM binaries built for the LG webOS environment — each solving a specific limitation of the closed TV OS:

* **Xray-core (native TUN):** brings up the `tun0` network interface directly without relying on the legacy `tun2socks` layer. As a result, the entire VPN tunnel uses only **~15 MB of RAM** and keeps CPU load minimal.
* **AmneziaWG (`amneziawg-go` + `awg`):** stock LG TV Linux kernels do not include WireGuard or AmneziaWG kernel modules. The `awg0` tunnel therefore runs in userspace via `amneziawg-go`, while the `awg` utility applies configuration and obfuscation parameters (AWG 3.1).
* **Static `curl` (`curl-modern`):** older webOS versions (4.x–5.x) ship with outdated Node.js and OpenSSL builds, causing standard requests to fail during TLS handshakes when fetching subscriptions from modern servers (TLS 1.3, modern ciphers, Cloudflare, etc.). Bundling `curl-modern` alongside a fallback Node fetcher resolves this across firmware versions.
* **Hybrid launch mechanism (`uid=0` / `luna-send-pub`):** on earlier webOS releases the service runs directly as `root`, whereas newer webOS 26 firmware launches it with restricted privileges. When `uid=0` is unavailable, ProxyTune automatically forwards privileged network commands through the Homebrew Channel bus (`luna-send-pub` to `org.webosbrew.hbchannel.service/exec`).


---

## System Requirements & Recommendations

* LG Smart TV running **webOS 4.0+** (including **webOS 26**).
* **Root access** and **Homebrew Channel** installed.

> [!TIP]
> In your LG TV network settings, it is recommended to **disable IPv6** and manually set your DNS server to `1.1.1.1`.

---

## Installation

### Method 1 (Recommended) — via Homebrew Channel

1. Open **Homebrew Channel** on your TV.
2. Go to `Settings` → `Repositories` → `Add Repository`.
3. Add the official repository: `https://sobolevcode.github.io/repo.json`
   *Mirror (if the primary domain is unavailable):* `https://sobolevcode.vercel.app/repo.json`
4. Install **ProxyTune** from the app list.

### Method 2 — Manual Installation (`.ipk`)

Download the latest `.ipk` package from [Releases](https://github.com/sobolevcode/ProxyTune/releases/latest) and install it via **webOS Dev Manager** (PC) or **Device Manager** (smartphone).

---

## Community & Support

* **Official Website:** [sobolevcode.github.io](https://sobolevcode.github.io)
* **Telegram Channel:** [@sobolevcode](https://t.me/sobolevcode)
* **Support Chat:** [@sobolevcodechat](https://t.me/sobolevcodechat)

---

## License & Trademark Notice

The source code of **ProxyTune** is licensed under the [GNU General Public License v3.0 (GPL-3.0)](LICENSE).

### Trademark & Forking Policy

While the GPL-3.0 license grants you the right to use, modify, and distribute the source code (provided that any derivative work is also released under GPL-3.0), **this license does not grant rights to the "ProxyTune" name, logo, or branding assets**:

1. If you create a fork or distribute a modified version of this software, you **must change the application name** and remove or replace the original ProxyTune logo and icons so that users do not confuse your version with the official release.
2. You must clearly state that your project is an unofficial fork/modification and retain the original copyright notices in the source code.

### Third-Party Components

Third-party binaries bundled with ProxyTune are governed by their respective licenses. See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for details.

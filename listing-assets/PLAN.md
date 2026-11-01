# LAK logo/info display plan (checked 2026-11-01)
Checksum: 0x53f6d1fa3Cc384B150037eC8D3c3576f6B780Fb6

| Platform | Current status | Cost | User must do | I can do |
|---|---|---|---|---|
| DexScreener | Pairs listed (V2 WBNB, V3 USDT), **no info/logo** | $299 Enhanced Token Info (only route) | Pay (card/crypto) | Fill form with header/icon/desc in browser up to checkout |
| GeckoTerminal | Rate-limited check; no CoinGecko listing → likely no verified logo | $199 Fast Pass (free route discontinued) | Email OTP + pay crypto | Fill form; CoinGecko eval comes free with it |
| BscScan | Contract verified (open source); no token logo/info | Free | Log in to BscScan, sign ownership message with **deployer wallet** in OKX; provide @lakbtc.com email | Prepare/fill form, then user signs |
| Trust Wallet assets | **Not in repo** (404) | 500 TWT or 2.5 BNB per PR, non-refundable, no guarantee; low-holder (51) tokens often rejected | Pay fee from a wallet | Open PR from a GitHub account (info.json + logo.png ready) |
| PancakeSwap | Not on default/extended lists; shows "unknown token" warning | Free list = not open (needs CoinGecko/CMC listing to be picked up) | – | – (follows CoinGecko) |
| OKX Wallet / OKX DEX | Auto-indexes; logo pulled from CoinGecko/CMC/Trust/own form | Free (OKX Web3 token info feedback form) | Submit via OKX Wallet → token page → "Feedback/Update info" (may need deployer signature) | Draft text |
| GoPlus | Indexed: open source, 0 tax, 51 holders; no logo field | Free | – | – |
| Ave.ai / DEXTools | Auto-listed; logo via paid update (DEXTools ~$$ "Token Info Update" / Ave free form uncertain) | DEXTools paid; Ave free claim w/ signature | Signature / pay | Fill forms |
| CoinGecko / CMC | Not listed | Free application (CMC fast-track paid) | Requests from official @lakbtc.com email; needs more liquidity/volume (now ~$73 liq) | Draft application |
| MetaMask / TokenPocket | MetaMask uses token lists (CoinGecko); TP has free GitHub token submission (tokenpocket/tokenpocket.github.io? verify) | Free | – | Prepare PR |

## Recommended order
1. BscScan (free, deployer signature) 2. CoinGecko + CMC free apply (after liquidity ↑) 3. DexScreener $299 (biggest visible effect) 4. GeckoTerminal $199 optional 5. Trust Wallet only after CoinGecko listing.
## Blockers
- No official socials (X/Telegram) found on site — most forms want ≥1. - Need an @lakbtc.com mailbox. - Liquidity ~$73 is far below CoinGecko/CMC thresholds.

## Logo update (2026-11-01 04:25)
- Replaced with the official logo the user sent (geometric diamond mark with chevrons). `logo.svg` = mark extracted from the user's coin SVG (transparent, viewBox 512); `logo-dark.svg` = mark at 86% on #0a0a12.
- PNGs: logo-{512,256,200,128,32}.png (dark bg, square, circle-safe margin) + *-transparent.png; trustwallet-logo.png 256 (9KB); favicon.ico (16/32/48), favicon-32.png, apple-touch-icon.png 180; dexscreener-header-1500x500.png rebuilt. Previous logos moved to old/.
- Copied to /workspace/lakbtc-v2/assets/brand/.
- ⚠ Risk: the mark closely resembles the Ethereum (ETH) logo. Trust Wallet / CoinGecko / CMC reviewers may reject it as "impersonating"; DexScreener/GeckoTerminal are usually fine. Consider differentiating (e.g. adding an "L" or a distinct color) before paid Trust Wallet submission.

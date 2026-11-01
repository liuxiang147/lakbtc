# LAKBTC.com v2 — 变更说明 (2026-11-01)

## 页面 (deploy set)
index, en/index, pool, en/pool, buy, whitepaper, whitepaper-en, contract-review, industry-index, industry-data, onchain-activity, consulting + robots.txt, sitemap.xml, _headers, assets/, data/
排除: deploy.html, _icon_preview.html, distribute.html, lock.html

## 主要改动
- 以用户本地新版 index 为基础统一高级深色设计 (site.css)，所有页面统一页头/页脚/移动端菜单、中英切换。
- 合并 lakbtc-fixes 全部修正 (见 lakbtc-fixes/CHANGES.md)：SEO/OG/canonical/hreflang、合约地址、权限已放弃、0 税等事实一致。
- 官方 LAK 图标替换为 logo/favicon/apple-touch-icon/OG 图；移除 icons8 等外部图标 CDN。
- pool.html：OKX 风格 K 线 (自托管 TradingView Lightweight Charts, Apache-2.0)：1m/5m/15m/1H/4H/1D、悬停 OHLC+涨跌幅、成交量副图、MA5/10/30、十字光标、右侧价格轴、价格/市值切换；红涨绿跌统一应用于蜡烛、成交量、涨跌幅、成交列表(买=红 卖=绿)。
- 数据：GeckoTerminal OHLCV/trades + DexScreener 统计；本地缓存+退避；限流时回退 data/snapshot/ 快照并标注；60 秒自动刷新、页面切回即刷新；加载/空/错误状态。
- 成交列表先显示快照再替换为实时数据（不再长时间“加载中”）。
- contract-review / onchain-activity 加注“Sepolia 测试网”说明；consulting 重排版。
- EN 页面无中文残留（仅语言切换按钮“中文”），JS 提示使用 wallet.en.js / token.en.js。

## QA (本地 http://localhost:8765, Playwright)
- 12 个页面 × 1440 桌面 / 390 手机 截图：/workspace/lakbtc-v2-shots/
- 无 404 资源、无横向溢出、无 JS 异常；钱包按钮无钱包时给出提示且不报错。
- K 线加载真实数据（GeckoTerminal）。

## 遗留问题 (如实)
- GeckoTerminal 免费 API 约 30 次/分钟；被限流时浏览器控制台会出现 CORS/ERR_FAILED 报错（429 响应不带 CORS 头，无法从前端消除），页面自动回退缓存/快照，用户可见无影响。
- 流动性仅约 $70，K 线稀疏、价格波动剧烈，属于真实数据。
- en/pool.html 没有内置兑换面板（跳转 PancakeSwap）；中文 pool 有。
- distribute.html（批量转账）/ lock.html（部署锁仓合约）是项目方管理工具，不建议公开，v2 未包含；线上仍存在，上线时建议删除或加访问限制。
- whitepaper 内 BTC/OKX 对比表内容未改；contract-review 审查对象为测试网合约。
- 图标与 ETH 标志相似，提交 CoinGecko/CMC/Trust Wallet 可能被质疑。

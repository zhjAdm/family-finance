# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

家庭财务管理系统 — a personal finance tracking app deployed on a home NAS. The core concept is **asset snapshots**: periodically record each account's balance at a point in time, then derive net worth, annual savings goal progress, asset trends, and per-person distributions from those snapshots. It does NOT track individual transactions.

## Development Commands

```bash
# Backend (family-finance-server/)
cd family-finance-server
npm run dev              # Start with nodemon (port 3000)
npm start                # Production start
npm run prisma:generate  # Regenerate Prisma client after schema changes
npm run prisma:migrate   # Apply migrations to DB
npm run prisma:seed      # Seed initial data (owners, asset types, accounts)

# Frontend (family-finance-web/)
cd family-finance-web
npm run dev              # Vite dev server (port 5173, proxies /api → localhost:3000)
npm run build            # Production build to dist/
npm run preview          # Preview production build

# Docker
docker compose up -d --build          # Dev/staging (docker-compose.yml)
docker compose -f docker-compose.prod.yml up -d  # Production with pre-built ACR images
docker compose ps                     # Service status
docker compose logs -f backend        # Tail backend logs
```

## Architecture

```
family-finance/
├── family-finance-server/   # Express + Prisma backend
│   ├── src/
│   │   ├── app.js           # Express app setup, route mounting
│   │   ├── server.js        # Entry point, BigInt JSON patch, cron for gold price
│   │   ├── prisma.js        # Singleton PrismaClient instance
│   │   ├── routes/          # One file per resource (RESTful)
│   │   ├── services/        # gold-price.service.js — external API + SystemConfig cache
│   │   ├── middleware/      # errorHandler.js — Prisma error codes → HTTP
│   │   └── utils/           # response.js — { code: 0, message, data } helpers
│   └── prisma/
│       ├── schema.prisma    # 6 models: Owner, AssetType, Account, Snapshot, YearGoal, Gold, SystemConfig
│       └── seed.js          # Initial config data
├── family-finance-web/      # Vue 3 + Element Plus + ECharts SPA
│   ├── src/
│   │   ├── main.js          # App bootstrap — ElementPlus, Pinia, Router, all icons registered globally
│   │   ├── App.vue          # Global CSS (Element Plus overrides, glassmorphism, responsive)
│   │   ├── api/index.js     # Axios instance with response interceptor, all API functions
│   │   ├── router/index.js  # All routes under MainLayout, lazy-loaded views
│   │   ├── layout/MainLayout.vue  # Bottom tab bar (看板/记录/攒金/目标/配置)
│   │   └── views/           # Dashboard, Snapshots, YearGoals, GoldRecords, ConfigHome, Data, settings/*
│   ├── nginx.conf           # Reverse proxy: /api → backend:3000, everything else → static files
│   └── vite.config.js       # Dev proxy /api → localhost:3000
├── docker-compose.yml       # Dev: 3 services (postgres + backend + frontend), all built locally
└── docker-compose.prod.yml  # Prod: pulls pre-built images from ACR, includes Watchtower for auto-update
```

## Backend Patterns

- **Route structure**: Each route file creates an `express.Router()`, attaches handlers with `router.get/post/put/delete('/path', async (req, res, next) => { try {...} catch(err) { next(err) } })`, and exports the router. All routes are mounted in `app.js` under `/api`.
- **Response format**: Always use `success(data, message)` and `error(message, code)` from `utils/response.js`. Returns `{ code: 0, message, data }` on success, `{ code: N, message, data: null }` on error.
- **Error handling**: Throw to `next(err)` — the `errorHandler` middleware maps Prisma error codes (`P2025` → 404, `P2002` → 400) and returns formatted JSON.
- **IDs are BigInt**: Prisma models use `BigInt` autoincrement IDs. `server.js` patches `BigInt.prototype.toJSON` to serialize as strings. When constructing queries, wrap numeric params in `BigInt()`.
- **calculatedAmount**: The `calculatedAmount` field on snapshots is derived: absolute value of the input amount, negated if the asset type's `direction` is `DEBT`. This handles the "enter debts as positive, store as negative" convention.
- **Gold price**: Fetched from an external API via `services/gold-price.service.js`, cached in `SystemConfig` table. A cron job in `server.js` runs daily at 10:00 Asia/Shanghai.
- **Dashboard**: Heavy aggregation endpoint in `dashboard.routes.js` — computes current total (per-account latest snapshot), year-over-year increase, completion rate, asset type/account/owner/risk distributions, monthly trends, and gold summary. Supports `ownerId` filter.

## Frontend Patterns

- **API layer**: `api/index.js` creates a single Axios instance with base `/api`, 15s timeout, and a response interceptor that unwraps the `data` envelope and shows `ElMessage.error` on failures. All API functions are named exports.
- **Routing**: Single `MainLayout` with a fixed bottom tab bar. All views are lazy-loaded. The router uses HTML5 history mode (no hash).
- **Styling**: Glassmorphism design — transparent/semi-transparent backgrounds with backdrop blur. `App.vue` contains extensive Element Plus overrides for this look. Responsive at 768px breakpoint.
- **No Pinia stores**: Despite Pinia being installed, the app currently uses local component state and direct API calls — there are no centralized stores.

## Database Models (Prisma)

| Model | Table | Purpose |
|-------|-------|---------|
| `FinanceOwner` | `finance_owner` | Family members (name, enabled, sort) |
| `FinanceAssetType` | `finance_asset_type` | Configurable asset categories with direction (ASSET/DEBT), risk level |
| `FinanceAccount` | `finance_account` | Bank/investment accounts, each belongs to an owner and has a default asset type |
| `FinanceAssetSnapshot` | `finance_asset_snapshot` | The core record — date + owner + account + asset type + amount. `calculatedAmount` is derived |
| `FinanceYearGoal` | `finance_year_goal` | Annual savings target per owner per year. Unique on (year, ownerId) |
| `FinanceGold` | `finance_gold` | Physical gold purchase records (weight, price, channel) |
| `SystemConfig` | `system_config` | Key-value config store (gold API token, cached gold price) |

## CI/CD

GitHub Actions (`.github/workflows/ci.yml`) builds and pushes Docker images to Alibaba Cloud Container Registry (ACR) on push to master/main. It reads versions from each `package.json`, checks if the version tag already exists in ACR, and only builds/pushes if it doesn't. Production uses Watchtower to auto-pull updated `:latest` images.

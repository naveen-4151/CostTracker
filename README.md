# DailyCost — Personal Money Management

Track income, expenses, and available balance with a full transaction history,
search/filter, reports, custom categories, and JWT-based user accounts.

- **Backend:** FastAPI + SQLAlchemy + SQLite (JWT auth)
- **Frontend:** React (Vite) + React Router + Recharts

## Running the app

You need two terminals — one for the API, one for the UI.

### 1. Backend (http://localhost:8000)

```bash
cd backend
uv venv
uv pip install -e .
uv run uvicorn app.main:app --reload
```

The SQLite database (`dailycost.db`) is created automatically on first run.
API docs are available at http://localhost:8000/docs.

### 2. Frontend (http://localhost:5173)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173, register an account, and start adding transactions.
Vite proxies all `/api` calls to the backend on port 8000.

## Features

| Feature | Notes |
|---|---|
| Dashboard | Available balance, total income, total expenses, today's date, recent activity |
| Add money | Amount, income source, optional description |
| Record expense | Amount, category, optional notes |
| Transaction history | Type, amount, category, description, date, time, running balance |
| Search & filter | Free-text search + filter by type, category, and month |
| Reports | Totals, monthly income/expense summary, category-wise breakdowns |
| Edit & delete | Balances recalculate automatically after any change |
| Categories | Built-in defaults + user-created custom income/expense categories |
| Authentication | Register, log in, JWT-protected API; each user sees only their own data |

### Notes on behaviour

- **Running balance** is computed chronologically across all of a user's
  transactions, so editing or deleting an entry automatically re-derives every
  balance — no stored value can drift out of sync.
- **Negative balances are allowed** (expenses are never blocked). Enforcing a
  non-negative balance would be a small change in `routers/transactions.py`.
- Amounts are stored in rupees as floating point and rounded to 2 decimals.

## Configuration

The backend reads these environment variables (all optional):

| Variable | Default | Purpose |
|---|---|---|
| `DAILYCOST_SECRET_KEY` | `dev-secret-change-me-in-production` | JWT signing key — **set this in production** |
| `DAILYCOST_TOKEN_TTL_MIN` | `10080` (7 days) | Access-token lifetime in minutes |
| `DAILYCOST_DATABASE_URL` | `sqlite:///./dailycost.db` | SQLAlchemy database URL |

## Project layout

```
backend/
  pyproject.toml
  app/
    main.py          # app + CORS + router wiring
    config.py        # settings & default categories
    database.py      # engine / session
    models.py        # User, Category, Transaction
    schemas.py       # Pydantic request/response models
    auth.py          # password hashing + JWT
    routers/         # auth, transactions, categories, reports
frontend/
  src/
    api.js           # fetch wrapper (attaches JWT)
    auth.jsx         # auth context / session restore
    format.js        # currency & date helpers
    App.jsx          # routing
    components/      # Layout, TransactionModal
    pages/           # Login, Dashboard, History, Reports, Categories
```

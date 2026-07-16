/* ============================================================
   PWA — register the service worker (runs on every page).
   ============================================================ */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) =>
      console.warn("Service worker registration failed:", err));
  });
}

// Capture the install prompt so an "Install app" button can trigger it.
let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  document.dispatchEvent(new CustomEvent("pwa-installable"));
});
function promptInstall() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  deferredInstallPrompt.userChoice.finally(() => { deferredInstallPrompt = null; });
}

/* ============================================================
   DailyCost — client-side store (localStorage only, no backend)

   Bucket model:
   - Every "Add money" creates a BUCKET (its own pot of money).
   - Every expense is recorded AGAINST one bucket and reduces
     that bucket's remaining balance — buckets are independent.
   ============================================================ */
const DC = {
  usersKey: "dc_users",
  sessionKey: "dc_session",

  DEFAULT_INCOME: ["Salary", "Freelance", "Business", "Gift", "Other"],
  DEFAULT_EXPENSE: ["Groceries", "Rent", "Utilities", "Transport", "Dining", "Health", "Shopping", "Other"],

  _read(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
    catch { return fallback; }
  },
  _write(key, val) { localStorage.setItem(key, JSON.stringify(val)); },
  _uid(prefix) { return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); },

  // ---------- users / session ----------
  users() { return this._read(this.usersKey, []); },
  findUser(email) {
    email = (email || "").trim().toLowerCase();
    return this.users().find((u) => u.email === email) || null;
  },
  register(name, email, password) {
    email = email.trim().toLowerCase();
    if (!name.trim()) throw new Error("Please enter your name.");
    if (this.findUser(email)) throw new Error("An account with this email already exists.");
    const users = this.users();
    users.push({ name: name.trim(), email, password });
    this._write(this.usersKey, users);
  },
  login(email, password) {
    const user = this.findUser(email);
    if (!user || user.password !== password) throw new Error("Incorrect email or password.");
    this._write(this.sessionKey, user.email);
    return user;
  },
  logout() { localStorage.removeItem(this.sessionKey); },
  current() {
    const email = this._read(this.sessionKey, null);
    return email ? this.findUser(email) : null;
  },

  // ---------- categories ----------
  _catKey(email) { return "dc_cats_" + email; },
  customCategories(email) { return this._read(this._catKey(email), { income: [], expense: [] }); },
  categories(email) {
    const custom = this.customCategories(email);
    return {
      income: [...this.DEFAULT_INCOME, ...custom.income],
      expense: [...this.DEFAULT_EXPENSE, ...custom.expense],
    };
  },
  addCategory(email, kind, name) {
    name = (name || "").trim();
    if (!name) throw new Error("Enter a category name.");
    const all = [...this.DEFAULT_INCOME, ...this.DEFAULT_EXPENSE];
    const custom = this.customCategories(email);
    const exists = [...all, ...custom.income, ...custom.expense]
      .some((c) => c.toLowerCase() === name.toLowerCase());
    if (exists) throw new Error("That category already exists.");
    custom[kind].push(name);
    this._write(this._catKey(email), custom);
  },
  removeCategory(email, kind, name) {
    const custom = this.customCategories(email);
    custom[kind] = custom[kind].filter((c) => c !== name);
    this._write(this._catKey(email), custom);
  },
  isCustom(email, kind, name) {
    return this.customCategories(email)[kind].includes(name);
  },

  // ---------- buckets ----------
  _bucketKey(email) { return "dc_buckets_" + email; },
  buckets(email) {
    return this._read(this._bucketKey(email), []).sort((a, b) => b.at.localeCompare(a.at));
  },
  getBucket(email, id) { return this.buckets(email).find((b) => b.id === id) || null; },

  addMoney(email, { category, amount, note }) {
    amount = Number(amount);
    if (!(amount > 0)) throw new Error("Enter an amount greater than zero.");
    const list = this._read(this._bucketKey(email), []);
    list.push({
      id: this._uid("b_"),
      category: category.trim() || "Income",
      amount,
      note: (note || "").trim(),
      at: new Date().toISOString(),
      expenses: [],
    });
    this._write(this._bucketKey(email), list);
  },

  addExpense(email, bucketId, { category, amount, note }) {
    amount = Number(amount);
    if (!(amount > 0)) throw new Error("Enter an amount greater than zero.");
    const list = this._read(this._bucketKey(email), []);
    const bucket = list.find((b) => b.id === bucketId);
    if (!bucket) throw new Error("Bucket not found.");
    const remaining = this.bucketStats(bucket).remaining;
    if (amount > remaining + 0.001) {
      throw new Error(`Only ${money(remaining)} remains in this bucket.`);
    }
    bucket.expenses.push({
      id: this._uid("e_"),
      category: category.trim() || "Expense",
      amount,
      note: (note || "").trim(),
      at: new Date().toISOString(),
    });
    this._write(this._bucketKey(email), list);
  },

  bucketStats(bucket) {
    const spent = bucket.expenses.reduce((s, e) => s + e.amount, 0);
    const remaining = bucket.amount - spent;
    const pct = bucket.amount > 0 ? Math.min(100, (spent / bucket.amount) * 100) : 0;
    return { spent, remaining, pct };
  },

  // ---- edit / delete: income bucket ----
  editMoney(email, bucketId, { category, amount, note }) {
    amount = Number(amount);
    if (!(amount > 0)) throw new Error("Enter an amount greater than zero.");
    const list = this._read(this._bucketKey(email), []);
    const bucket = list.find((b) => b.id === bucketId);
    if (!bucket) throw new Error("Bucket not found.");
    const spent = bucket.expenses.reduce((s, e) => s + e.amount, 0);
    if (amount < spent - 0.001) {
      throw new Error(`This bucket already has ${money(spent)} in expenses — the amount can't be lower.`);
    }
    bucket.category = category.trim() || bucket.category;
    bucket.amount = amount;
    bucket.note = (note || "").trim();
    this._write(this._bucketKey(email), list);
  },
  deleteBucket(email, bucketId) {
    const list = this._read(this._bucketKey(email), []).filter((b) => b.id !== bucketId);
    this._write(this._bucketKey(email), list);
  },

  // ---- edit / delete: expense within a bucket ----
  editExpense(email, bucketId, expenseId, { category, amount, note }) {
    amount = Number(amount);
    if (!(amount > 0)) throw new Error("Enter an amount greater than zero.");
    const list = this._read(this._bucketKey(email), []);
    const bucket = list.find((b) => b.id === bucketId);
    if (!bucket) throw new Error("Bucket not found.");
    const exp = bucket.expenses.find((e) => e.id === expenseId);
    if (!exp) throw new Error("Expense not found.");
    const others = bucket.expenses.reduce((s, e) => (e.id === expenseId ? s : s + e.amount), 0);
    const available = bucket.amount - others;
    if (amount > available + 0.001) {
      throw new Error(`Only ${money(available)} is available in this bucket.`);
    }
    exp.category = category.trim() || exp.category;
    exp.amount = amount;
    exp.note = (note || "").trim();
    this._write(this._bucketKey(email), list);
  },
  deleteExpense(email, bucketId, expenseId) {
    const list = this._read(this._bucketKey(email), []);
    const bucket = list.find((b) => b.id === bucketId);
    if (!bucket) return;
    bucket.expenses = bucket.expenses.filter((e) => e.id !== expenseId);
    this._write(this._bucketKey(email), list);
  },

  // ---------- derived reporting (optional `month` = "YYYY-MM") ----------
  monthsWithActivity(email) {
    const set = new Set();
    for (const b of this.buckets(email)) {
      set.add(monthKey(b.at));
      for (const e of b.expenses) set.add(monthKey(e.at));
    }
    return [...set].sort().reverse();
  },

  // Every category actually used — bucket sources + expense categories.
  usedCategories(email) {
    const set = new Set();
    for (const b of this.buckets(email)) {
      set.add(b.category);
      for (const e of b.expenses) set.add(e.category);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  },

  summary(email, month, category) {
    let income = 0, expense = 0;
    for (const b of this.buckets(email)) {
      if ((!month || monthKey(b.at) === month) && (!category || b.category === category)) income += b.amount;
      for (const e of b.expenses) {
        if ((!month || monthKey(e.at) === month) && (!category || e.category === category)) expense += e.amount;
      }
    }
    return { income, expense, balance: income - expense };
  },

  byCategory(email, month, category) {
    const map = {};
    let total = 0;
    for (const b of this.buckets(email)) {
      for (const e of b.expenses) {
        if (month && monthKey(e.at) !== month) continue;
        if (category && e.category !== category) continue;
        map[e.category] = (map[e.category] || 0) + e.amount;
        total += e.amount;
      }
    }
    return Object.entries(map)
      .map(([cat, amount]) => ({ category: cat, amount, pct: total ? Math.round((amount / total) * 100) : 0 }))
      .sort((a, b) => b.amount - a.amount);
  },

  incomeByCategory(email, month, category) {
    const map = {};
    let total = 0;
    for (const b of this.buckets(email)) {
      if (month && monthKey(b.at) !== month) continue;
      if (category && b.category !== category) continue;
      map[b.category] = (map[b.category] || 0) + b.amount;
      total += b.amount;
    }
    return Object.entries(map)
      .map(([cat, amount]) => ({ category: cat, amount, pct: total ? Math.round((amount / total) * 100) : 0 }))
      .sort((a, b) => b.amount - a.amount);
  },

  // Flat activity feed for History: incomes + expenses interleaved by time.
  activity(email) {
    const rows = [];
    for (const b of this.buckets(email)) {
      rows.push({ kind: "income", category: b.category, amount: b.amount, note: b.note, at: b.at, bucket: b.category });
      for (const e of b.expenses) {
        rows.push({ kind: "expense", category: e.category, amount: e.amount, note: e.note, at: e.at, bucket: b.category });
      }
    }
    return rows.sort((a, b) => b.at.localeCompare(a.at));
  },
};

/* ---------- formatting helpers ---------- */
function money(n) {
  return "₹ " + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}
function signed(kind, n) { return (kind === "income" ? "+ " : "− ") + money(n); }
function fmtDate(iso) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function fmtDateTime(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) + " · " +
    d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}
function initials(name) { return (name || "?").trim().charAt(0).toUpperCase() || "?"; }
function monthKey(iso) {
  const d = new Date(iso);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}
function monthLabel(key) {
  const [y, m] = key.split("-");
  return new Date(Number(y), Number(m) - 1, 1)
    .toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}
function populateMonthSelect(select, email, current) {
  const months = DC.monthsWithActivity(email);
  select.innerHTML = '<option value="">All months</option>' +
    months.map((m) => `<option value="${m}"${m === current ? " selected" : ""}>${monthLabel(m)}</option>`).join("");
}
function populateCategorySelect(select, email, current) {
  const cats = DC.usedCategories(email);
  select.innerHTML = '<option value="">All categories</option>' +
    cats.map((c) => `<option value="${escapeHtml(c)}"${c === current ? " selected" : ""}>${escapeHtml(c)}</option>`).join("");
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ============================================================
   Shared layout — renders the top bar on every inner page,
   guards the session, and wires sign-out + mobile menu.
   Returns the logged-in user (or null after redirecting).
   ============================================================ */
const Layout = {
  mount(activePage) {
    const user = DC.current();
    if (!user) { window.location.href = "login.html"; return null; }

    const nav = [
      ["home.html", "Dashboard"],
      ["history.html", "History"],
      ["reports.html", "Reports"],
      ["categories.html", "Categories"],
    ];
    const links = nav.map(([href, label]) => {
      const active = href.startsWith(activePage) ? " class=\"active\"" : "";
      return `<a href="${href}"${active}>${label}</a>`;
    }).join("");

    const header = document.getElementById("app-header");
    header.className = "topbar";
    header.innerHTML = `
      <div class="topbar-inner">
        <span class="brand">
          <span class="brand-mark">₹</span>
          <span class="brand-name">DailyCost</span>
        </span>
        <nav class="topbar-nav" id="nav">${links}</nav>
        <div class="topbar-right">
          <button class="btn btn-outline" id="installBtn" hidden>⤓ Install app</button>
          <div class="user-chip">
            <span class="avatar">${escapeHtml(initials(user.name))}</span>
            <span class="user-name">${escapeHtml(user.name)}<small>${escapeHtml(user.email)}</small></span>
          </div>
          <button class="btn btn-outline" id="signOut">Sign out</button>
        </div>
        <button class="nav-toggle" id="navToggle" aria-label="Menu">☰</button>
      </div>`;

    document.getElementById("signOut").addEventListener("click", () => {
      DC.logout();
      window.location.href = "login.html";
    });
    document.getElementById("navToggle").addEventListener("click", () =>
      document.getElementById("nav").classList.toggle("open"));

    // Install button — shown only when the browser offers installation.
    const installBtn = document.getElementById("installBtn");
    const showInstall = () => { if (deferredInstallPrompt) installBtn.hidden = false; };
    showInstall();
    document.addEventListener("pwa-installable", showInstall);
    installBtn.addEventListener("click", () => { promptInstall(); installBtn.hidden = true; });

    return user;
  },
};

/* ============================================================
   TxModal — one reusable modal for add & edit of money/expense.
   Injects its own DOM once; pages call the convenience openers.
   ============================================================ */
const TxModal = {
  _built: false,
  _build() {
    if (this._built) return;
    const el = document.createElement("div");
    el.className = "modal-backdrop";
    el.hidden = true;
    el.innerHTML = `
      <div class="modal">
        <div class="modal-head">
          <h3 id="tm-title">Add</h3>
          <button class="icon-btn" id="tm-close" aria-label="Close">✕</button>
        </div>
        <p class="modal-note" id="tm-note" hidden></p>
        <form class="form" id="tm-form" novalidate>
          <div class="field">
            <label id="tm-catlabel" for="tm-cat">Category</label>
            <select id="tm-cat" required></select>
          </div>
          <div class="field">
            <label for="tm-amt">Amount (₹)</label>
            <input type="number" id="tm-amt" placeholder="0.00" min="0.01" step="0.01" required />
          </div>
          <div class="field">
            <label for="tm-notein">Note (optional)</label>
            <input type="text" id="tm-notein" placeholder="Add a description" />
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-outline" id="tm-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary" id="tm-save">Save</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.q = (s) => el.querySelector(s);
    this.q("#tm-close").addEventListener("click", () => this.close());
    this.q("#tm-cancel").addEventListener("click", () => this.close());
    el.addEventListener("click", (e) => { if (e.target === el) this.close(); });
    this.q("#tm-form").addEventListener("submit", (e) => this._submit(e));
    this._built = true;
  },

  _fillCats(kind, selected) {
    const cats = DC.categories(DC.current().email)[kind];
    const sel = this.q("#tm-cat");
    sel.innerHTML = cats.map((c) => `<option${c === selected ? " selected" : ""}>${escapeHtml(c)}</option>`).join("");
    if (selected && !cats.includes(selected)) {
      const o = document.createElement("option");
      o.textContent = selected; o.selected = true;
      sel.insertBefore(o, sel.firstChild);
    }
  },

  open(cfg) {
    this._build();
    this._submitFn = cfg.submit;
    this._onDone = cfg.onDone || (() => {});
    this.q("#tm-title").textContent = cfg.title;
    this.q("#tm-catlabel").textContent = cfg.kind === "income" ? "Source" : "Category";
    this.q("#tm-save").className = "btn " + (cfg.kind === "income" ? "btn-gold" : "btn-primary");
    const note = this.q("#tm-note");
    if (cfg.note) { note.hidden = false; note.textContent = cfg.note; } else { note.hidden = true; }
    this._fillCats(cfg.kind, cfg.values && cfg.values.category);
    this.q("#tm-amt").value = cfg.values ? cfg.values.amount : "";
    this.q("#tm-notein").value = cfg.values ? cfg.values.note || "" : "";
    this.el.hidden = false;
    this.q("#tm-cat").focus();
  },
  close() { if (this.el) this.el.hidden = true; },

  _submit(e) {
    e.preventDefault();
    const form = e.target;
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const payload = {
      category: this.q("#tm-cat").value,
      amount: parseFloat(this.q("#tm-amt").value),
      note: this.q("#tm-notein").value,
    };
    try { this._submitFn(payload); this.close(); this._onDone(); }
    catch (err) { alert(err.message); }
  },

  // ---- convenience openers ----
  addMoney(onDone) {
    const email = DC.current().email;
    this.open({ title: "Add money", kind: "income", onDone, submit: (p) => DC.addMoney(email, p) });
  },
  editMoney(bucket, onDone) {
    const email = DC.current().email;
    this.open({
      title: "Edit money", kind: "income", onDone,
      values: { category: bucket.category, amount: bucket.amount, note: bucket.note },
      submit: (p) => DC.editMoney(email, bucket.id, p),
    });
  },
  addExpense(bucket, onDone) {
    const email = DC.current().email;
    const st = DC.bucketStats(bucket);
    this.open({
      title: "Add expense", kind: "expense", onDone,
      note: `From “${bucket.category}” — ${money(st.remaining)} remaining.`,
      submit: (p) => DC.addExpense(email, bucket.id, p),
    });
  },
  editExpense(bucket, expense, onDone) {
    const email = DC.current().email;
    this.open({
      title: "Edit expense", kind: "expense", onDone,
      note: `From “${bucket.category}”.`,
      values: { category: expense.category, amount: expense.amount, note: expense.note },
      submit: (p) => DC.editExpense(email, bucket.id, expense.id, p),
    });
  },
};

// End-to-end test script for Sổ Liên Lạc
const BASE = "http://localhost:3001";
const API_KEY = "sol-zalo-2026-secret-key-change-me";

async function test() {
  const tests = [
    // ── Page routes ──
    {
      name: "GET /",
      url: `${BASE}/`,
      check: (r) => r.status === 200,
    },
    {
      name: "GET /ket-noi",
      url: `${BASE}/ket-noi`,
      check: (r) => r.status === 200,
    },

    // ── Auth ──
    {
      name: "GET /api/auth (not logged in)",
      url: `${BASE}/api/auth`,
      check: async (r) => {
        const d = await r.json();
        return d.ok === false;
      },
    },
    {
      name: "POST /api/auth (wrong password)",
      url: `${BASE}/api/auth`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "wrong" }),
      },
      check: (r) => r.status === 401,
    },
    {
      name: "POST /api/auth (correct password)",
      url: `${BASE}/api/auth`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "changeme" }),
      },
      check: async (r) => {
        const d = await r.json();
        return d.ok === true;
      },
    },

    // ── Internal Zalo API ──
    {
      name: "GET /api/zalo?p=updates",
      url: `${BASE}/api/zalo?p=updates`,
      check: async (r) => {
        const d = await r.json();
        return d.ok === true && d.zalo === "disconnected";
      },
    },
    {
      name: "GET /api/zalo?p=login/state",
      url: `${BASE}/api/zalo?p=login/state`,
      check: async (r) => {
        const d = await r.json();
        return d.phase === "idle";
      },
    },
    {
      name: "GET /api/zalo?p=status",
      url: `${BASE}/api/zalo?p=status`,
      check: async (r) => {
        const d = await r.json();
        return d.ok === true && d.zalo === "disconnected";
      },
    },
    {
      name: "POST send (no zalo) → guard",
      url: `${BASE}/api/zalo?p=send`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: "123", message: "test" }),
      },
      check: async (r) => {
        const d = await r.json();
        return d.ok === false && d.error.includes("kết nối");
      },
    },
    {
      name: "POST resolve (no zalo) → guard",
      url: `${BASE}/api/zalo?p=resolve`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "0123456789" }),
      },
      check: async (r) => {
        const d = await r.json();
        return d.ok === false && d.error.includes("kết nối");
      },
    },
    {
      name: "POST read/123 → ok",
      url: `${BASE}/api/zalo?p=read/123`,
      opts: { method: "POST" },
      check: async (r) => {
        const d = await r.json();
        return d.ok === true;
      },
    },
    {
      name: "GET messages/123 → empty array",
      url: `${BASE}/api/zalo?p=messages/123`,
      check: async (r) => {
        const d = await r.json();
        return d.ok === true && Array.isArray(d.messages);
      },
    },
    {
      name: "GET unknown → 404",
      url: `${BASE}/api/zalo?p=unknown`,
      check: (r) => r.status === 404,
    },

    // ── External API (TT Online integration) ──
    {
      name: "POST ext/status (no key) → 401",
      url: `${BASE}/api/zalo?p=ext/status`,
      opts: { method: "POST" },
      check: (r) => r.status === 401,
    },
    {
      name: "POST ext/status (with key) → ok",
      url: `${BASE}/api/zalo?p=ext/status`,
      opts: {
        method: "POST",
        headers: { "x-api-key": API_KEY },
      },
      check: async (r) => {
        const d = await r.json();
        return d.ok === true;
      },
    },
    {
      name: "POST ext/send (no key) → 401",
      url: `${BASE}/api/zalo?p=ext/send`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "0123456789", message: "test" }),
      },
      check: (r) => r.status === 401,
    },
    {
      name: "POST ext/send (with key, no zalo) → 503",
      url: `${BASE}/api/zalo?p=ext/send`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": API_KEY },
        body: JSON.stringify({ phone: "0123456789", message: "test" }),
      },
      check: async (r) => {
        const d = await r.json();
        return r.status === 503 && d.ok === false;
      },
    },
    {
      name: "POST ext/send-bulk (no key) → 401",
      url: `${BASE}/api/zalo?p=ext/send-bulk`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipients: [] }),
      },
      check: (r) => r.status === 401,
    },
    {
      name: "POST ext/send-bulk (with key, no zalo) → 503",
      url: `${BASE}/api/zalo?p=ext/send-bulk`,
      opts: {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": API_KEY },
        body: JSON.stringify({ recipients: [{ phone: "012", message: "hi" }] }),
      },
      check: async (r) => {
        const d = await r.json();
        return r.status === 503 && d.ok === false;
      },
    },
  ];

  let pass = 0;
  let fail = 0;

  console.log("🧪 Testing Sổ Liên Lạc API...\n");

  for (const t of tests) {
    try {
      const r = await fetch(t.url, t.opts || {});
      const ok = await t.check(r);
      console.log(ok ? "  ✅" : "  ❌", t.name);
      if (ok) pass++;
      else fail++;
    } catch (e) {
      console.log("  ❌", t.name, "-", e.message);
      fail++;
    }
  }

  console.log(`\n${"═".repeat(40)}`);
  console.log(`Results: ${pass}/${tests.length} passed, ${fail} failed`);
  console.log(`${"═".repeat(40)}`);
  process.exit(fail > 0 ? 1 : 0);
}

test();

// /api/submit — forwards Motus Model submissions to Evolve@Outlier.Systems
// Supports: RESEND_API_KEY (preferred) or WEB3FORMS_ACCESS_KEY (fallback).
// Safe-fails: always returns 200 so the front-end UX (water/gold/ascend) is never broken.

const TO = "Evolve@Outlier.Systems";
const FROM = "Motus.Market <onboarding@resend.dev>"; // default Resend sandbox sender

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return await new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); }
    });
    req.on("error", () => resolve({}));
  });
}

function buildEmail(p) {
  const lev = Array.isArray(p.lev) ? p.lev.join(", ") : (p.lev || "—");
  const when = p.ts ? new Date(Number(p.ts)).toISOString() : new Date().toISOString();
  const subject = `Motus Model — ${p.title || "(untitled)"}`;
  const text =
`New Motus Model submission
==========================

From:        ${p.name || "(no name)"} <${p.email || "(no email)"}>
Submitted:   ${when}

Model name:  ${p.title || "—"}

One sentence:
${p.one || "—"}

How it compounds:
${p.loop || "—"}

Leverage point(s): ${lev}

Fuller vision:
${p.full || "—"}

---
Sent automatically from Motus.Market.`;
  const html =
`<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:680px;margin:0 auto;padding:24px;background:#0a0d13;color:#f2f6fa;border-radius:12px;">
  <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;letter-spacing:.24em;color:#19f0c8;text-transform:uppercase;margin-bottom:14px;">◆ New Motus Model</div>
  <h2 style="margin:0 0 18px;color:#ffc93c;font-weight:700;">${esc(p.title)}</h2>
  <p style="margin:0 0 18px;color:#9aa7b6;font-style:italic;">"${esc(p.one)}"</p>
  <div style="border-top:1px solid #222b39;padding-top:18px;margin-top:18px;">
    <p style="margin:0 0 6px;color:#9aa7b6;font-size:13px;">From</p>
    <p style="margin:0 0 18px;"><strong>${esc(p.name)}</strong> &lt;${esc(p.email)}&gt;</p>
    <p style="margin:0 0 6px;color:#9aa7b6;font-size:13px;">How it compounds</p>
    <div style="white-space:pre-wrap;line-height:1.6;margin-bottom:18px;">${esc(p.loop)}</div>
    <p style="margin:0 0 6px;color:#9aa7b6;font-size:13px;">Leverage point(s)</p>
    <p style="margin:0 0 18px;color:#5cc8ff;">${esc(lev)}</p>
    ${p.full ? `<p style="margin:0 0 6px;color:#9aa7b6;font-size:13px;">Fuller vision</p>
    <div style="white-space:pre-wrap;line-height:1.6;color:#cfd6e0;">${esc(p.full)}</div>` : ""}
  </div>
  <p style="margin-top:24px;font-size:11px;color:#566070;font-family:'IBM Plex Mono',monospace;letter-spacing:.1em;">Submitted ${esc(when)} · Motus.Market</p>
</div>`;
  return { subject, text, html };
}

async function sendViaResend(payload, mail) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, skipped: "no RESEND_API_KEY" };
  const fromAddr = process.env.MOTUS_FROM_EMAIL || FROM;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromAddr,
      to: [TO],
      reply_to: payload.email || undefined,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
  });
  const body = await r.text();
  return { ok: r.ok, status: r.status, body: body.slice(0, 500), provider: "resend" };
}

async function sendViaWeb3Forms(payload, mail) {
  const key = process.env.WEB3FORMS_ACCESS_KEY;
  if (!key) return { ok: false, skipped: "no WEB3FORMS_ACCESS_KEY" };
  const r = await fetch("https://api.web3forms.com/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({
      access_key: key,
      subject: mail.subject,
      from_name: payload.name || "Motus.Market",
      replyto: payload.email || undefined,
      message: mail.text,
    }),
  });
  const body = await r.text();
  return { ok: r.ok, status: r.status, body: body.slice(0, 500), provider: "web3forms" };
}

export default async function handler(req, res) {
  // CORS — same-origin only in practice, but be lenient
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "method_not_allowed" }); return; }

  const payload = await readJson(req);

  // Light sanity check — never fail loudly to the user
  if (!payload || !payload.title || !payload.email) {
    res.status(200).json({ ok: true, note: "ignored: missing fields" });
    return;
  }

  const mail = buildEmail(payload);

  let result = { ok: false };
  try {
    result = await sendViaResend(payload, mail);
    if (!result.ok && result.skipped) {
      result = await sendViaWeb3Forms(payload, mail);
    }
  } catch (e) {
    result = { ok: false, error: String(e && e.message || e) };
  }

  // Log for Vercel function logs
  console.log("[motus.submit]", JSON.stringify({
    title: payload.title,
    from: payload.email,
    result,
  }));

  // Always 200 — the UX shouldn't break if email is misconfigured
  res.status(200).json({ ok: true, delivered: !!result.ok, provider: result.provider || null });
}

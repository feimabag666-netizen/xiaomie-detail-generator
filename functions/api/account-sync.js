// Cloudflare Pages Function: /api/account-sync
// 跨设备云端账号与权益同步（支持 trial / pack100 / lifetime / free_vip 终身免费白名单）

function isAllowedOrigin(origin) {
  if (!origin) return false;
  return /^https:\/\/([a-z0-9-]+\.)?xiaomie\.tools$/i.test(origin)
    || /^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(origin)
    || /^chrome-extension:\/\/[a-p]{32}$/i.test(origin)
    || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function buildCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = isAllowedOrigin(origin);
  const headers = {
    "Access-Control-Allow-Origin": allowed ? origin : "https://generator.xiaomie.tools",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
  if (allowed) headers["Access-Control-Allow-Credentials"] = "true";
  return headers;
}

function jsonResp(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...buildCorsHeaders(request),
    },
  });
}

function getKv(env) {
  return env.ACCOUNTS_KV || env.TRIAL_QUOTA_KV || env.QUOTA_KV || null;
}

const PLAN_RANK = { trial: 1, pack100: 2, lifetime: 3, free_vip: 4 };
const DEFAULT_OWNER_FREE_EMAILS = new Set(["feimabag666@gmail.com"]);

export async function onRequestOptions(context) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(context.request) });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResp(request, { ok: false, error: "Invalid JSON" }, 400);
  }

  const email = String(body.email || "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return jsonResp(request, { ok: false, error: "Invalid email" }, 400);
  }

  const provider = String(body.provider || "email").slice(0, 20);
  const localPlan = ["trial", "pack100", "lifetime", "free_vip"].includes(body.plan) ? body.plan : "trial";
  const localUsed = Math.max(0, parseInt(body.usedCount, 10) || 0);
  const localLimit = Math.max(20, parseInt(body.quotaLimit, 10) || (localPlan === "pack100" ? 100 : 20));
  const deviceFp = String(body.deviceFp || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);

  const kv = getKv(env);
  const key = `acct:${email}`;
  let existing = null;

  if (kv && typeof kv.get === "function") {
    try {
      const raw = await kv.get(key);
      if (raw) existing = JSON.parse(raw);
    } catch {}
  }

  const now = Date.now();
  const isOwnerFree = DEFAULT_OWNER_FREE_EMAILS.has(email);
  const base = existing || {
    email,
    provider,
    plan: isOwnerFree ? "free_vip" : "trial",
    usedCount: 0,
    quotaLimit: isOwnerFree ? 999999 : 20,
    paidAmount: "",
    note: isOwnerFree ? "创始人/管理员默认终身免费" : "",
    deviceFp,
    createdAt: now,
    updatedAt: now,
  };
  if (isOwnerFree && !base.adminLocked) {
    base.plan = "free_vip";
    base.quotaLimit = 999999;
  }

  // 权益等级与额度严格以服务端 KV 账本为准，严禁未鉴权客户端通过 POST 自行提权或恶意刷爆他人额度
  const mergedPlan = base.plan;
  const mergedLimit = base.quotaLimit || (mergedPlan === "pack100" ? 100 : mergedPlan === "free_vip" || mergedPlan === "lifetime" ? 999999 : 20);

  // 防未鉴权配额 DoS：仅允许同设备指纹（或新设备首次绑定）单次最多递增 +1，严禁外部一次性写入 9999 锁死他人账号
  const prevUsed = Math.max(0, Number(base.usedCount || 0));
  const fpMatches = !base.deviceFp || (deviceFp && base.deviceFp === deviceFp);
  const cappedLocalUsed = fpMatches ? Math.min(localUsed, prevUsed + 1) : prevUsed;
  const mergedUsed = Math.max(prevUsed, cappedLocalUsed);

  const nextRec = {
    ...base,
    email,
    provider: provider || base.provider || "email",
    plan: mergedPlan,
    usedCount: mergedUsed,
    quotaLimit: mergedPlan === "lifetime" || mergedPlan === "free_vip" ? 999999 : mergedLimit,
    deviceFp: base.deviceFp || deviceFp || "",
    updatedAt: now,
  };

  if (kv && typeof kv.put === "function" && (existing || deviceFp)) {
    try {
      await kv.put(key, JSON.stringify(nextRec));
      if (deviceFp) {
        const idxRaw = await kv.get("acct_index");
        const idxArr = idxRaw ? JSON.parse(idxRaw) : [];
        if (Array.isArray(idxArr) && !idxArr.includes(email)) {
          idxArr.push(email);
          await kv.put("acct_index", JSON.stringify(idxArr.slice(-5000)));
        }
      }
    } catch {}
  }

  return jsonResp(request, {
    ok: true,
    kvBound: Boolean(kv),
    account: {
      email: nextRec.email,
      plan: nextRec.plan,
      usedCount: nextRec.usedCount,
      quotaLimit: nextRec.quotaLimit,
    },
  });
}

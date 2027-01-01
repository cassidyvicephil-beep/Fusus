/* =====================================================================
   FUSUS — proxy de conversation IA (fonction serverless Vercel)
   ---------------------------------------------------------------------
   LA CLÉ RESTE ICI, SUR LE SERVEUR. Aucun utilisateur ne colle de clé,
   sur aucun appareil : Phoenix répond pour tout le monde, pour toujours.

   Installation (une seule fois, 2 minutes) :
     1. Ce fichier doit être à  /api/chat.js  du dépôt.
     2. Vercel → projet → Settings → Environment Variables → ajouter
        GEMINI_API_KEY = ta clé Google Gemini
        (ou GROQ_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY / MISTRAL_API_KEY)
     3. Redéployer. FUSUS détecte le serveur tout seul au démarrage.

   Contrat :
     GET  /api/chat   → { ok, provider, model }   (test de disponibilité)
     POST /api/chat   → { choices:[{message:{content}}], provider, model }
   ===================================================================== */

const TIMEOUT_MS = 25000;
const MAX_TOKENS = 400;

/* --- fournisseurs : le premier dont la clé existe gagne --- */
function providers() {
  const list = [];
  if (envVar("GEMINI_API_KEY") || envVar("GOOGLE_API_KEY")) {
    list.push({
      id: "gemini",
      url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      key: envVar("GEMINI_API_KEY") || envVar("GOOGLE_API_KEY"),
      models: [
        envVar("GEMINI_MODEL") || "gemini-3.8-flash",
        "gemini-flash-latest",
        "gemini-3.6-flash",
        "gemini-3.5-flash-lite"
      ]
    });
  }
  if (envVar("GROQ_API_KEY")) {
    list.push({
      id: "groq",
      url: envVar("GROQ_BASE_URL") || "https://api.groq.com/openai/v1/chat/completions",
      key: envVar("GROQ_API_KEY"),
      models: [envVar("GROQ_MODEL") || "llama-3.1-8b-instant"]
    });
  }
  if (envVar("OPENAI_API_KEY")) {
    list.push({
      id: "openai",
      url: envVar("OPENAI_BASE_URL") || "https://api.openai.com/v1/chat/completions",
      key: envVar("OPENAI_API_KEY"),
      models: [envVar("OPENAI_MODEL") || "gpt-4o-mini"]
    });
  }
  if (envVar("OPENROUTER_API_KEY")) {
    list.push({
      id: "openrouter",
      url: "https://openrouter.ai/api/v1/chat/completions",
      key: envVar("OPENROUTER_API_KEY"),
      models: [envVar("OPENROUTER_MODEL") || "google/gemini-flash-1.5"]
    });
  }
  if (envVar("MISTRAL_API_KEY")) {
    list.push({
      id: "mistral",
      url: "https://api.mistral.ai/v1/chat/completions",
      key: envVar("MISTRAL_API_KEY"),
      models: [envVar("MISTRAL_MODEL") || "ministral-8b-latest"]
    });
  }
  return list;
}

/* « gemini-3.8-fast » → « gemini-3.8-flash », « models/x » → « x » */
function normalizeModel(m) {
  let s = String(m || "").trim().toLowerCase().replace(/\s+/g, "-").replace(/^models\//, "");
  s = s.replace(/-fast$/, "-flash").replace(/-fast-/, "-flash-");
  if (/^gemini-[0-9.]+$/.test(s)) s += "-flash";
  return s;
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
}

/* --- diagnostic : quelles variables le serveur voit-il ? (aucune valeur) --- */
function diag() {
  return {
    env: {
      GEMINI_API_KEY: !!envVar("GEMINI_API_KEY"),
      GOOGLE_API_KEY: !!envVar("GOOGLE_API_KEY"),
      GROQ_API_KEY: !!envVar("GROQ_API_KEY"),
      OPENAI_API_KEY: !!envVar("OPENAI_API_KEY"),
      OPENROUTER_API_KEY: !!envVar("OPENROUTER_API_KEY"),
      MISTRAL_API_KEY: !!envVar("MISTRAL_API_KEY")
    },
    /* noms des variables liées à l'IA (jamais les valeurs) : repère les fautes de frappe */
    nomsIA: Object.keys(process.env).filter(function (k) {
      return /GEMINI|GOOGLE|GROQ|OPENAI|OPENROUTER|MISTRAL|API|KEY|TOKEN/i.test(k);
    }).slice(0, 40),
    nbVariables: Object.keys(process.env).length,
    deploy: {
      environment: envVar("VERCEL_ENV") || null,
      commit: (envVar("VERCEL_GIT_COMMIT_SHA") || "").slice(0, 7) || null,
      region: envVar("VERCEL_REGION") || null
    }
  };
}

/* Lit une variable d'environnement sans tenir compte de la casse :
   « Gemini_API_Key » (Vercel) ou « GEMINI_API_KEY » donnent le même résultat. */
function envVar(nom) {
  if (process.env[nom]) return process.env[nom];
  const cible = nom.toLowerCase().replace(/_/g, "");
  const cles = Object.keys(process.env);
  for (let i = 0; i < cles.length; i++) {
    if (cles[i].toLowerCase().replace(/_/g, "") === cible) return process.env[cles[i]];
  }
  return undefined;
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();

  const dispo = providers();
  const first = dispo[0];

  /* ---- santé : le client sait en une requête si Phoenix est servi ---- */
  if (req.method === "GET") {
    if (!first) {
      return res.status(200).json({
        ok: false,
        error: "Aucune clé côté serveur",
        hint: "Ajoute GEMINI_API_KEY dans Vercel (Settings → Environment Variables), puis redéploie.",
        ...diag()
      });
    }
    return res.status(200).json({
      ok: true,
      provider: first.id,
      model: normalizeModel(first.models[0]),
      providers: dispo.map((p) => p.id),
      ...diag()
    });
  }

  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Méthode non autorisée" });
  if (!first) {
    return res.status(503).json({
      ok: false,
      error: "Aucune clé côté serveur",
      hint: "Ajoute GEMINI_API_KEY dans Vercel, puis redéploie.",
      ...diag()
    });
  }

  /* ---- corps de requête (Vercel peut le donner en objet ou en texte) ---- */
  let body = {};
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  } catch (e) {
    return res.status(400).json({ ok: false, error: "JSON invalide" });
  }

  const messages = Array.isArray(body.messages) ? body.messages.slice(-14) : [];
  if (!messages.length) return res.status(400).json({ ok: false, error: "messages manquants" });

  /* nettoyage : rôles valides, contenu texte, taille bornée */
  const clean = [];
  for (const m of messages) {
    const role = m && m.role === "assistant" ? "assistant" : m && m.role === "system" ? "system" : "user";
    const content = String((m && m.content) || "").slice(0, 4000);
    if (content) clean.push({ role, content });
  }
  if (!clean.length) return res.status(400).json({ ok: false, error: "messages vides" });

  const demandé = normalizeModel(body.model || "");

  /* on essaie le fournisseur, puis ses modèles de repli */
  let lastError = "";
  for (const p of dispo) {
    const models = [];
    if (demandé && !/^gpt-|^llama/.test(demandé)) models.push(demandé);
    for (const m of p.models) if (models.indexOf(m) < 0) models.push(m);

    for (const model of models) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        const r = await fetch(p.url, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
          body: JSON.stringify({
            model,
            messages: clean,
            max_tokens: Math.min(Number(body.max_tokens) || MAX_TOKENS, 1200),
            temperature: typeof body.temperature === "number" ? body.temperature : 0.85
          })
        });
        clearTimeout(timer);
        const data = await r.json().catch(() => null);

        if (r.ok && data) {
          const txt =
            (data.choices &&
              data.choices[0] &&
              data.choices[0].message &&
              data.choices[0].message.content) ||
            (data.candidates &&
              data.candidates[0] &&
              data.candidates[0].content &&
              data.candidates[0].content.parts &&
              data.candidates[0].content.parts.map((x) => x.text || "").join("")) ||
            "";
          if (String(txt).trim()) {
            return res.status(200).json({
              ok: true,
              provider: p.id,
              model,
              choices: [{ message: { role: "assistant", content: String(txt).trim() } }]
            });
          }
          lastError = "réponse vide";
        } else {
          /* Gemini renvoie parfois un tableau : [{"error":{...}}] */
          const errObj = Array.isArray(data)
            ? (data[0] && data[0].error) || data[0]
            : (data && data.error) || data;
          const msg =
            (errObj && (errObj.message || errObj.status)) ||
            (data && data.message) ||
            `HTTP ${r.status}`;
          lastError = String(msg).slice(0, 300);
          /* clé refusée ou requête invalide : inutile d'essayer les autres modèles */
          if (r.status === 401 || r.status === 403) break;
          if (r.status === 400 && /key|clé|api|permission|quota/i.test(lastError)) break;
        }
      } catch (e) {
        lastError = e && e.name === "AbortError" ? "délai dépassé" : String((e && e.message) || e);
      }
    }
  }

  return res.status(502).json({
    ok: false,
    error: lastError || "échec du fournisseur",
    hint: "Vérifie la clé et le nom du modèle dans Vercel."
  });
}

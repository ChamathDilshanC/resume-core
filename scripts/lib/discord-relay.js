// Encrypted hand-off between resume-admin (the Discord interactions endpoint)
// and the public generate-discord-resume workflow.
//
// resume-core is a public repository: workflow_dispatch inputs and step
// environments can be read by anyone. The Discord request (interaction
// token, role, company, job description) therefore travels as one sealed
// value: AES-256-GCM with a key derived from DISCORD_RELAY_KEY, a secret held
// only by resume-admin (Vercel) and this repository's Actions secrets.
//
// Format: "v1." + base64url(iv[12] || ciphertext || tag[16]).
// Keep in sync with resume-admin/lib/discord/relay.ts.

const crypto = require("node:crypto");

const VERSION = "v1";
const AAD = Buffer.from("devresume-discord-cv-v1", "utf8");
const IV_BYTES = 12;
const TAG_BYTES = 16;

const TEMPLATES = ["apex-ats", "clarity-ats", "default", "iconic", "signal-ats", "ultra"];
const LIMITS = { role: 120, company: 160, jobDescription: 12_000 };
const DECLARATION_CHOICES = ["", "show", "hide"];

function relayKey(secret) {
  const value = String(secret || "");
  if (value.length < 32) throw new Error("DISCORD_RELAY_KEY must be at least 32 characters.");
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function sealRelayPayload(payload, secret, { iv = crypto.randomBytes(IV_BYTES) } = {}) {
  const cipher = crypto.createCipheriv("aes-256-gcm", relayKey(secret), iv);
  cipher.setAAD(AAD);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

function openRelayPayload(sealed, secret) {
  const [version, encoded, extra] = String(sealed || "").trim().split(".");
  if (version !== VERSION || !encoded || extra !== undefined) throw new Error("Unsupported relay payload.");
  const raw = Buffer.from(encoded, "base64url");
  if (raw.length <= IV_BYTES + TAG_BYTES) throw new Error("Relay payload is truncated.");
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(raw.length - TAG_BYTES);
  const body = raw.subarray(IV_BYTES, raw.length - TAG_BYTES);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", relayKey(secret), iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8"));
  } catch {
    throw new Error("Relay payload could not be decrypted.");
  }
}

function cleanText(value, max, { multiline = false } = {}) {
  if (typeof value !== "string") return "";
  const text = multiline ? value.replace(/\r\n?/g, "\n").trim() : value.replace(/\s+/g, " ").trim();
  return text.slice(0, max);
}

// Validates a decrypted payload and returns only the fields the worker uses.
function validateRelayRequest(payload, { requestId, now = Date.now() } = {}) {
  if (!payload || typeof payload !== "object") throw new Error("Relay payload is empty.");
  if (requestId !== undefined && payload.requestId !== requestId) {
    throw new Error("Relay payload does not belong to this run.");
  }
  if (!/^\d{5,25}$/.test(String(payload.applicationId || ""))) throw new Error("Relay payload has no valid application id.");
  if (!/^[A-Za-z0-9._-]{20,1000}$/.test(String(payload.interactionToken || ""))) {
    throw new Error("Relay payload has no valid interaction token.");
  }
  if (!Number.isFinite(payload.expiresAt) || payload.expiresAt <= now) {
    throw new Error("The Discord request expired before generation started.");
  }
  const template = payload.template ? String(payload.template) : "";
  if (template && !TEMPLATES.includes(template)) throw new Error("Unknown template requested.");
  const declaration = payload.declaration ? String(payload.declaration) : "";
  if (!DECLARATION_CHOICES.includes(declaration)) throw new Error("Unknown declaration choice.");
  return {
    requestId: String(payload.requestId || ""),
    applicationId: String(payload.applicationId),
    interactionToken: String(payload.interactionToken),
    role: cleanText(payload.role, LIMITS.role),
    company: cleanText(payload.company, LIMITS.company),
    jobDescription: cleanText(payload.jobDescription, LIMITS.jobDescription, { multiline: true }),
    template,
    declaration,
    // false: blanks mean "none" (a general-purpose CV); true: blanks fall back
    // to the role and company saved in resume-admin.
    useSaved: payload.useSaved === true,
    expiresAt: payload.expiresAt,
  };
}

module.exports = { sealRelayPayload, openRelayPayload, validateRelayRequest, TEMPLATES, LIMITS, DECLARATION_CHOICES };

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const IMAGE_EXTENSIONS = /\.(?:png|jpe?g|webp|gif)$/i;
const SAFE_IMAGE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp|gif)$/i;
const SAFE_UPLOAD_PATH = /^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|jpe?g|webp|gif)$/i;

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024;
export const IMAGE_UPLOAD_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

const IMAGE_MIME_EXTENSIONS: Record<string, string[]> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
};

export class AdminAuthError extends Error {
  status: number;

  constructor(status: number) {
    super("Admin session is no longer authorized");
    this.name = "AdminAuthError";
    this.status = status;
  }
}

function currentHostname(): string {
  return typeof window !== "undefined" ? window.location.hostname : "localhost";
}

export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTNAMES.has(hostname.trim().toLowerCase());
}

function hasUnsafeUrlCharacters(value: string): boolean {
  return /[\u0000-\u0020\u007f\\]/.test(value);
}

function validateAbsoluteHttpUrl(
  value: string,
  options: { allowPathOnly?: boolean } = {}
): URL | null {
  const trimmed = value.trim();
  if (!trimmed || hasUnsafeUrlCharacters(trimmed)) return null;

  try {
    const url = new URL(trimmed);
    if (url.username || url.password) return null;
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && isLocalHostname(url.hostname)) return url;
    return null;
  } catch {
    return options.allowPathOnly ? null : null;
  }
}

export interface ResolvedApiBase {
  base: string;
  error: string;
}

export function resolveApiBase(configuredValue: string | undefined): ResolvedApiBase {
  const configured = configuredValue?.trim();

  if (!configured) {
    if (import.meta.env.DEV) {
      const hostname = isLocalHostname(currentHostname())
        ? currentHostname().replace(/^\[|\]$/g, "")
        : "localhost";
      const host = hostname === "::1" ? "[::1]" : hostname;
      return { base: `http://${host}:4000/api`, error: "" };
    }
    return { base: "/api", error: "" };
  }

  if (configured.startsWith("/")) {
    if (
      configured.startsWith("//") ||
      hasUnsafeUrlCharacters(configured) ||
      configured.includes("?") ||
      configured.includes("#")
    ) {
      return { base: "", error: "إعداد VITE_API_BASE غير آمن." };
    }
    return { base: configured.replace(/\/+$/, "") || "/api", error: "" };
  }

  const url = validateAbsoluteHttpUrl(configured);
  if (!url || url.search || url.hash) {
    return {
      base: "",
      error:
        "إعداد VITE_API_BASE غير آمن: استخدم /api أو HTTPS، ولا يُسمح بـHTTP إلا على localhost.",
    };
  }

  return { base: url.toString().replace(/\/+$/, ""), error: "" };
}

export function resolveStorefrontUrl(configuredValue: string | undefined): string {
  const configured = configuredValue?.trim();
  if (configured) {
    const url = validateAbsoluteHttpUrl(configured);
    if (url && !url.search && !url.hash) {
      return `${url.toString().replace(/\/+$/, "")}/`;
    }
    return "https://gadhoneycom.tech/";
  }

  if (import.meta.env.DEV) {
    const hostname = isLocalHostname(currentHostname())
      ? currentHostname().replace(/^\[|\]$/g, "")
      : "localhost";
    const host = hostname === "::1" ? "[::1]" : hostname;
    return `http://${host}:5173/`;
  }

  return "https://gadhoneycom.tech/";
}

export function isAllowedFacebookUrl(value: string): boolean {
  const url = validateAbsoluteHttpUrl(value);
  if (!url || url.protocol !== "https:") return false;
  const hostname = url.hostname.toLowerCase();
  return (
    hostname === "facebook.com" ||
    hostname.endsWith(".facebook.com") ||
    hostname === "m.me"
  );
}

function apiOrigin(apiBase: string): string {
  try {
    return new URL(apiBase, window.location.origin).origin;
  } catch {
    return window.location.origin;
  }
}

/**
 * Product/profile images are deliberately restricted to uploaded files,
 * same-origin assets, or the configured API origin. Arbitrary external,
 * data:, blob:, javascript:, and HTTP URLs are rejected.
 */
export function normalizeAllowedImageReference(
  value: string,
  apiBase: string
): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500 || hasUnsafeUrlCharacters(trimmed)) {
    return null;
  }

  if (SAFE_UPLOAD_PATH.test(trimmed) || SAFE_IMAGE_FILENAME.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.includes("?") || trimmed.includes("#")) {
      return null;
    }
    const pathname = trimmed.split(/[?#]/, 1)[0];
    return IMAGE_EXTENSIONS.test(pathname) ? trimmed : null;
  }

  const url = validateAbsoluteHttpUrl(trimmed);
  if (!url || url.search || url.hash || !IMAGE_EXTENSIONS.test(url.pathname)) {
    return null;
  }

  const allowedOrigins = new Set([window.location.origin, apiOrigin(apiBase)]);
  return allowedOrigins.has(url.origin) ? url.toString() : null;
}

export function isAllowedImageReference(value: string, apiBase: string): boolean {
  return normalizeAllowedImageReference(value, apiBase) !== null;
}

export function resolveAdminImageUrl(image: string, apiBase: string): string {
  const normalized = normalizeAllowedImageReference(image || "", apiBase);
  if (!normalized) return "/gad-honey-logo.png";

  if (SAFE_UPLOAD_PATH.test(normalized)) {
    return `${apiOrigin(apiBase)}${normalized}`;
  }
  if (SAFE_IMAGE_FILENAME.test(normalized)) {
    return `/${normalized}`;
  }
  return normalized;
}

export function validateImageUploadFile(file: File): string {
  if (!file || file.size <= 0) return "ملف الصورة فارغ.";
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return "حجم الصورة أكبر من 5 ميجابايت.";
  }

  const allowedExtensions = IMAGE_MIME_EXTENSIONS[file.type.toLowerCase()];
  if (!allowedExtensions) {
    return "نوع الصورة غير مسموح. استخدم PNG أو JPG أو WEBP أو GIF.";
  }

  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  if (!allowedExtensions.includes(extension)) {
    return "امتداد ملف الصورة لا يطابق نوعه.";
  }

  return "";
}

export async function readValidatedImageAsDataUrl(file: File): Promise<string> {
  const validationError = validateImageUploadFile(file);
  if (validationError) throw new Error(validationError);

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("تعذر قراءة ملف الصورة."));
    reader.onerror = () => reject(new Error("تعذر قراءة ملف الصورة."));
    reader.readAsDataURL(file);
  });
}

export async function adminFetch(
  url: string,
  token: string,
  init: RequestInit = {},
  onUnauthorized?: () => void
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });

  if (response.status === 401 || response.status === 403) {
    onUnauthorized?.();
    throw new AdminAuthError(response.status);
  }

  return response;
}

export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);

  // Neutralize spreadsheet formulas even when preceded by whitespace/control
  // characters that some spreadsheet applications trim before evaluation.
  if (/^[\s\u0000-\u001f\u007f]*[=+\-@|%]/.test(text)) {
    text = `'${text}`;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}

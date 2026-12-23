import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cwd } from "node:process";
import { describe, expect, it } from "vitest";

interface VercelHeaderEntry {
  readonly key: string;
  readonly value: string;
}

interface VercelHeaderRule {
  readonly source: string;
  readonly headers: readonly VercelHeaderEntry[];
}

interface VercelRewriteRule {
  readonly source: string;
  readonly destination: string;
}

interface VercelConfig {
  readonly headers?: readonly VercelHeaderRule[];
  readonly rewrites?: readonly VercelRewriteRule[];
  readonly routes?: readonly unknown[];
}

interface PackageJsonShape {
  readonly scripts?: Record<string, string>;
}

const REPO_ROOT = resolve(cwd());

function readVercelConfig(): VercelConfig {
  const raw = readFileSync(resolve(REPO_ROOT, "vercel.json"), "utf8");
  return JSON.parse(raw) as VercelConfig;
}

function getHeaderMap(
  rule: VercelHeaderRule | undefined,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  if (!rule) {
    return map;
  }
  for (const h of rule.headers) {
    map.set(h.key.toLowerCase(), h.value);
  }
  return map;
}

describe("Deployment config & production build artifact verification (P6.2)", () => {
  it("T-1: vercel.json defines exact .wasm MIME + immutable cache and /assets/(.*) immutable cache headers", () => {
    const config = readVercelConfig();
    const headerRules = config.headers ?? [];

    const wasmRule = headerRules.find(
      (r) => r.source === "/assets/(.*)\\.wasm",
    );
    expect(wasmRule, "Expected header rule for /assets/(.*)\\.wasm").toBeDefined();

    const wasmHeaders = getHeaderMap(wasmRule);
    expect(wasmHeaders.get("content-type")).toBe("application/wasm");
    expect(wasmHeaders.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );

    const assetsRule = headerRules.find((r) => r.source === "/assets/(.*)");
    expect(
      assetsRule,
      "Expected immutable cache header rule for hashed /assets/(.*) bundles",
    ).toBeDefined();
    expect(getHeaderMap(assetsRule).get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  it("T-2: vercel.json rewrites SPA deep routes via /((?!assets/).*) -> /index.html without swallowing missing /assets/*", () => {
    const config = readVercelConfig();
    const rewrites = config.rewrites ?? [];

    expect(config.routes).toBeUndefined();
    expect(rewrites).toContainEqual({
      source: "/((?!assets/).*)",
      destination: "/index.html",
    });
    expect(
      rewrites.some((r) => r.source === "/(.*)"),
      "Unguarded /(.*) rewrite must be replaced by /((?!assets/).*)",
    ).toBe(false);

    const spaPattern = new RegExp(`^${rewrites[0]!.source}$`);
    const deepRoutes = [
      "/",
      "/login",
      "/exams",
      "/exams/new",
      "/exams/11111111-1111-4111-8111-111111111111",
      "/exams/11111111-1111-4111-8111-111111111111/keys",
      "/students",
      "/review",
      "/settings",
    ];
    for (const route of deepRoutes) {
      expect(
        spaPattern.test(route),
        `Expected SPA rewrite to match deep route ${route}`,
      ).toBe(true);
    }

    const missingAssets = [
      "/assets/missing-chunk.js",
      "/assets/zxing_reader-stale.wasm",
      "/assets/opencv-stale.js",
    ];
    for (const assetPath of missingAssets) {
      expect(
        spaPattern.test(assetPath),
        `Expected SPA rewrite NOT to swallow missing static asset ${assetPath}`,
      ).toBe(false);
    }
  });

  it("T-3: vercel.json sets safe baseline security headers, omits COOP/COEP and restrictive CSP, has no CF Pages files, and package.json defines preview script", () => {
    const config = readVercelConfig();
    const headerRules = config.headers ?? [];

    const globalRule = headerRules.find((r) => r.source === "/(.*)");
    expect(
      globalRule,
      "Expected baseline security header rule on /(.*)",
    ).toBeDefined();

    const globalHeaders = getHeaderMap(globalRule);
    expect(globalHeaders.get("x-content-type-options")).toBe("nosniff");
    expect(globalHeaders.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(globalHeaders.get("x-frame-options")).toBe("DENY");
    expect(globalHeaders.get("permissions-policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );

    const allHeaderKeys = headerRules.flatMap((rule) =>
      rule.headers.map((h) => h.key.toLowerCase()),
    );
    expect(allHeaderKeys).not.toContain("cross-origin-opener-policy");
    expect(allHeaderKeys).not.toContain("cross-origin-embedder-policy");
    expect(allHeaderKeys).not.toContain("content-security-policy");

    const forbiddenCfFiles = [
      "_headers",
      "_redirects",
      "public/_headers",
      "public/_redirects",
    ];
    for (const relPath of forbiddenCfFiles) {
      expect(
        existsSync(resolve(REPO_ROOT, relPath)),
        `Speculative Cloudflare Pages file ${relPath} must not exist`,
      ).toBe(false);
    }

    const pkg = JSON.parse(
      readFileSync(resolve(REPO_ROOT, "package.json"), "utf8"),
    ) as PackageJsonShape;
    expect(pkg.scripts?.preview).toBe("vite preview");
    expect(pkg.scripts?.dev).toBe("vite");
  });

  it("T-4: production dist/ emits lazy worker/OpenCV/.wasm chunks and dist/index.html has zero eager WASM/worker/OpenCV tags", () => {
    const distDir = resolve(REPO_ROOT, "dist");
    const distIndexPath = resolve(distDir, "index.html");
    const distAssetsDir = resolve(distDir, "assets");

    expect(
      existsSync(distIndexPath),
      "dist/index.html is missing — run `npm run build` before running deployConfig artifact checks.",
    ).toBe(true);
    expect(
      existsSync(distAssetsDir),
      "dist/assets/ is missing — run `npm run build` before running deployConfig artifact checks.",
    ).toBe(true);

    const html = readFileSync(distIndexPath, "utf8");
    const eagerTagMatches =
      html.match(/<(?:script|link)\b[^>]*>/gi) ?? [];
    for (const tag of eagerTagMatches) {
      expect(tag.toLowerCase()).not.toMatch(
        /(?:omr\.worker|pdf\.worker|opencv|\.wasm)/i,
      );
    }
    expect(html).toContain('rel="icon" href="data:,"');

    const assetFiles = readdirSync(distAssetsDir);
    const wasmFiles = assetFiles.filter((f) => /^zxing_reader-.*\.wasm$/.test(f));
    expect(wasmFiles.length).toBeGreaterThanOrEqual(1);
    expect(assetFiles.some((f) => /^opencv-.*\.js$/.test(f))).toBe(true);
    expect(assetFiles.some((f) => /^omr\.worker-.*\.js$/.test(f))).toBe(true);
    expect(assetFiles.some((f) => /^pdf\.worker-.*\.js$/.test(f))).toBe(true);

    const config = readVercelConfig();
    const wasmRule = (config.headers ?? []).find(
      (r) => r.source === "/assets/(.*)\\.wasm",
    );
    expect(wasmRule).toBeDefined();
    const wasmSourceRegex = new RegExp(`^${wasmRule!.source}$`);
    for (const wasmFile of wasmFiles) {
      expect(wasmSourceRegex.test(`/assets/${wasmFile}`)).toBe(true);
    }
  });
});

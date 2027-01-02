import type { NextConfig } from "next";
import { securityHeaderRules } from "./lib/security/securityHeaders";
import { computeEdielBuildIdentity } from "./lib/ediel/capabilityBuildIdentity";
import edielRuleTracedRoutes from "./scripts/ediel-rule-traced-routes.json";

// Förmågefingeravtrycket (Ediel-rättningsplanen steg 4): byggets migreringshuvud
// och Ediel-bundlens hash bäddas in, så att grindbeviset binds till förmågan och
// inte till release-SHA. Värdena är hashar, inga hemligheter.
const edielBuildIdentity = computeEdielBuildIdentity(process.cwd());

// Genererade Ediel-regler läses lat från filsystemet (lib/ediel/rules/generatedFs.ts) och
// importeras aldrig. Regelkatalogen i admin får alla filer. Routes som når regelregistrets
// fältkrav (lib/ediel/rulebook/faltkrav.ts) enligt importgrafen får bara det fältkraven läser:
// falt.*.json och index.json. Listan skrivs och kontrolleras av scripts/ediel-rule-route-tracing.cjs.
// Utan filerna kastar registret ediel_rule_generated_unavailable (fail closed).
// Ingen route-glob för alla routes.
const EDIEL_RULE_FILES = "./lib/ediel/rules/generated/*.json";
const EDIEL_FALT_FILES = ["./lib/ediel/rules/generated/falt.*.json", "./lib/ediel/rules/generated/index.json"];
const routeGlob = (route: string) => route.replace(/[[\]().*?+!{}]/g, (tecken) => `\\${tecken}`);
const edielRuleTracing: Record<string, string[]> = {
  // Regelkatalogen i admin läser registret direkt.
  "/admin/ediel/**": [EDIEL_RULE_FILES],
  ...Object.fromEntries(edielRuleTracedRoutes.routes.filter((route) => !route.startsWith("/admin/ediel/") && route !== "/admin/ediel")
    .map((route) => [routeGlob(route), EDIEL_FALT_FILES])),
};
const manualMailWorkerFiles = [
  "./lib/inbound-mail/manualMailDocumentParserWorker.cjs",
  "./node_modules/pdf-lib/**/*", "./node_modules/@pdf-lib/**/*",
  "./node_modules/pako/**/*", "./node_modules/tslib/**/*", "./node_modules/xlsx/**/*",
];
const withRuleFiles = (route: string, files: string[]) => [...files, ...(edielRuleTracing[route] ?? [])];

const nextConfig: NextConfig = {
  ...(process.env.GRIDEX_RUNTIME_PACKAGE === "1" ? { output: "standalone" as const } : {}),
  reactCompiler: true,
  // Do not advertise the framework in an X-Powered-By response header.
  poweredByHeader: false,
  env: {
    EDIEL_CAPABILITY_MIGRATION_HEAD: edielBuildIdentity.migrationHead,
    EDIEL_CAPABILITY_BUNDLE_HASH: edielBuildIdentity.bundleHash,
  },
  serverExternalPackages: ['pdf-lib', 'xlsx'],
  // The resource-bounded document worker is loaded by its filesystem path.
  // Include its runtime dependencies in mail ingestion and both metering reply paths.
  outputFileTracingIncludes: {
    ...edielRuleTracing,
    '/api/internal/customer-operations/cron': withRuleFiles('/api/internal/customer-operations/cron', manualMailWorkerFiles),
    [routeGlob('/admin/customers/[id]')]: withRuleFiles(routeGlob('/admin/customers/[id]'), manualMailWorkerFiles),
    '/api/internal/manual-inbound/cron': withRuleFiles('/api/internal/manual-inbound/cron', manualMailWorkerFiles),
    '/api/webhooks/manual-inbound': withRuleFiles('/api/webhooks/manual-inbound', manualMailWorkerFiles),
  },
  // Keep the established Turbopack development server explicit when the
  // production-only webpack chunk hook below is present (Next 16).
  turbopack: {},
  webpack(config, { isServer, dev }) {
    // A cold production build otherwise retains modules for Webpack's disk
    // cache until it serializes the whole server compilation at shutdown.
    // The Next worker count does not bound concurrent modules in each worker.
    if (!dev) {
      config.cache = false
      config.parallelism = Math.min(config.parallelism ?? 4, 4)
    }
    // Next16.3's measured client navigation-cache modules otherwise share one
    // oversized router chunk. Cache that cohesive module group separately;
    // retain all upstream framework groups and never alter server/dev builds.
    if (!isServer && !dev && config.optimization?.splitChunks) {
      const splitChunks = config.optimization.splitChunks
      config.optimization.splitChunks = {
        ...splitChunks,
        cacheGroups: {
          ...splitChunks.cacheGroups,
          gridexNavigationCache: {
            test: /[\\/]next[\\/]dist[\\/]client[\\/]components[\\/]segment-cache[\\/]/,
            name: 'gridex-navigation-cache',
            chunks: 'all',
            priority: 50,
            enforce: true,
            reuseExistingChunk: true,
          },
        },
      }
    }
    return config
  },
  experimental: {
    serverActions: {
      // Independent source/custody copies can each be 10 MiB, plus multipart
      // framing. Each protected intake retains its own per-file bound.
      bodySizeLimit: '25mb',
    },
    cpus: 1,
    memoryBasedWorkersCount: false,
    parallelServerCompiles: false,
    parallelServerBuildTraces: false,
    webpackBuildWorker: true,
    webpackMemoryOptimizations: true,
  },
  // CSP, clickjacking, MIME-sniffing, referrer, permissions and cross-origin
  // isolation headers for every page response, and an API-shaped set for /api
  // (including /api 404s); see lib/security/securityHeaders.ts.
  async headers() {
    return securityHeaderRules({ development: process.env.NODE_ENV === 'development' })
  },
  async redirects() {
    return [
      {
        source: '/admin/admin/:path*',
        destination: '/admin/:path*',
        permanent: false,
      },
      {
        source: '/admin/control-tower',
        destination: '/admin/controltower',
        permanent: false,
      },
      {
        source: '/admin/ediel/controltower',
        destination: '/admin/ediel/control-tower',
        permanent: false,
      },
    ]
  },
};

export default nextConfig;

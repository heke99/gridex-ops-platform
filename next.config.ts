import type { NextConfig } from "next";
import { securityHeaderRules } from "./lib/security/securityHeaders";
import { computeEdielBuildIdentity } from "./lib/ediel/capabilityBuildIdentity";

// Förmågefingeravtrycket (Ediel-rättningsplanen steg 4): byggets migreringshuvud
// och Ediel-bundlens hash bäddas in, så att grindbeviset binds till förmågan och
// inte till release-SHA. Värdena är hashar, inga hemligheter.
const edielBuildIdentity = computeEdielBuildIdentity(process.cwd());

const nextConfig: NextConfig = {
  reactCompiler: true,
  // Do not advertise the framework in an X-Powered-By response header.
  poweredByHeader: false,
  env: {
    EDIEL_CAPABILITY_MIGRATION_HEAD: edielBuildIdentity.migrationHead,
    EDIEL_CAPABILITY_BUNDLE_HASH: edielBuildIdentity.bundleHash,
  },
  serverExternalPackages: ['pdf-lib', 'xlsx'],
  // The resource-bounded document worker is loaded by its filesystem path.
  // Include its runtime dependencies in the two mail-ingestion functions.
  outputFileTracingIncludes: {
    '/api/internal/manual-inbound/cron': [
      './lib/inbound-mail/manualMailDocumentParserWorker.cjs',
      './node_modules/pdf-lib/**/*', './node_modules/@pdf-lib/**/*',
      './node_modules/pako/**/*', './node_modules/tslib/**/*', './node_modules/xlsx/**/*',
    ],
    '/api/webhooks/manual-inbound': [
      './lib/inbound-mail/manualMailDocumentParserWorker.cjs',
      './node_modules/pdf-lib/**/*', './node_modules/@pdf-lib/**/*',
      './node_modules/pako/**/*', './node_modules/tslib/**/*', './node_modules/xlsx/**/*',
    ],
    // Genererade Ediel-regler läses lat från filsystemet (lib/ediel/rules/generatedFs.ts)
    // och importeras aldrig. Bara routes som läser genererade regler (regelkatalogen i
    // admin) får filerna; en ny sådan route läggs till här. Utan filerna kastar registret
    // ediel_rule_generated_unavailable (fail closed).
    // Steg 6: fältkraven för PRODAT och UTILTS läses ur registret (lib/ediel/rulebook/faltkrav.ts)
    // av validering och byggare som körs i alla Ediel-vägar, så alla routes får filerna.
    '/**': ['./lib/ediel/rules/generated/*.json'],
  },
  // Keep the established Turbopack development server explicit when the
  // production-only webpack chunk hook below is present (Next 16).
  turbopack: {},
  webpack(config, { isServer, dev }) {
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

import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Marketing version and build number.
 *
 * CI computes both from the commit count (see deploy.yml's "Compute Dynamic
 * Version" step) and passes them in as env vars, so a build is traceable to a
 * commit and every upload gets a build number App Store Connect / Play has
 * not seen before. Locally they are absent and the defaults apply, which
 * keeps `expo start` and `expo export` working with no environment set up.
 *
 * `||`, deliberately, not `??` — see mobile_expo_apps/klondo/app.config.ts
 * for why: a GitHub/Forgejo Actions expression for a missing var renders as
 * the empty STRING, which `??` would pass straight through.
 */
const VERSION_FALLBACK = "1.0.0";
const BUILD = process.env.APP_BUILD || "1";

/**
 * Altix ErrorTrack (Sentry-compatible). The DSN is public by design (it only allows sending
 * events); without it the app reports nothing. The URL / org / project are only read by the
 * native build steps that upload source maps — the token for that comes from SENTRY_AUTH_TOKEN
 * in the build environment, never from this file.
 */
const ERRORTRACK_DSN = process.env.EXPO_PUBLIC_ERRORTRACK_DSN || "";
const sentryPlugin: [string, Record<string, string>] = [
  "@sentry/react-native/expo",
  {
    url: process.env.SENTRY_URL || "https://errortrack.altixcode.com/",
    organization: process.env.SENTRY_ORG || "",
    project: process.env.SENTRY_PROJECT || "",
  },
];

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name ?? "OmniMail",
  slug: config.slug ?? "omnimail",
  plugins: [...(config.plugins ?? []), sentryPlugin],
  version: process.env.APP_VERSION || config.version || VERSION_FALLBACK,
  ios: {
    ...config.ios,
    buildNumber: BUILD,
  },
  android: {
    ...config.android,
    versionCode: Number.parseInt(BUILD, 10),
  },
  runtimeVersion: { policy: "appVersion" },
  owner: process.env.EXPO_OWNER || "altixcodes-team",
  extra: {
    ...config.extra,
    errortrackDsn: ERRORTRACK_DSN,
    eas: {
      projectId: process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId,
    },
  },
});

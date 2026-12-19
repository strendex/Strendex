// Who may see the Blueprint design preview (app/blueprint-preview). Pure.
//
// Only a Vercel preview deployment or a local `next dev`. A production
// deployment (VERCEL_ENV "production") and a local `next start` (NODE_ENV
// "production", no VERCEL_ENV) both answer 404.

export function previewAllowed(env: { VERCEL_ENV?: string; NODE_ENV?: string }): boolean {
  return env.VERCEL_ENV === "preview" || env.NODE_ENV === "development";
}

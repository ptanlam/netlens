/** Secrets: set with `cf workers secrets update` (or in `.dev.vars` locally), so they aren't in
 *  wrangler.jsonc and `pnpm cf-typegen` can't be relied on to generate them. */
interface CloudflareEnv {
  /** Writes the dashboard's market summary. Unset = the feature is off. */
  ANTHROPIC_API_KEY?: string;
}

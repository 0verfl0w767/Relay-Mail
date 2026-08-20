import "server-only";

import { z } from "zod";

const brandingSchema = z.object({
  WEBMAIL_NAME: z.string().trim().min(1).max(60).default("Relay Mail"),
  WEBMAIL_TAGLINE: z.string().trim().min(1).max(120).default("A better way to email"),
});

export type Branding = { name: string; tagline: string };

export function getBranding(): Branding {
  const branding = brandingSchema.parse(process.env);
  return { name: branding.WEBMAIL_NAME, tagline: branding.WEBMAIL_TAGLINE };
}

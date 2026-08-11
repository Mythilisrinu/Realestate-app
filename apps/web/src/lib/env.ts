function requiredEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing required web environment variable: ${name}`);
  }

  return value;
}

export const publicApiUrl = requiredEnv('NEXT_PUBLIC_API_URL', process.env.NEXT_PUBLIC_API_URL);
export const apiInternalUrl = process.env.API_INTERNAL_URL ?? publicApiUrl;
export const siteUrl = requiredEnv('NEXT_PUBLIC_SITE_URL', process.env.NEXT_PUBLIC_SITE_URL);

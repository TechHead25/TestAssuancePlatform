import { z } from 'zod';

// Hostname regex allowing standard domain names, subdomains, wildcards (*.example.com), localhost, or IP addresses, optionally with port
const HOSTNAME_OR_IP_REGEX = /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:\*\.)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,})(?::\d{1,5})?$/;

export const targetWhitelistEntrySchema = z
  .string()
  .trim()
  .min(1, 'Target whitelist entry cannot be empty')
  .max(253, 'Target entry cannot exceed 253 characters')
  .refine(
    (val) => {
      // Strip protocol if user included http:// or https://
      const stripped = val.replace(/^https?:\/\//i, '').split('/')[0] || '';
      return HOSTNAME_OR_IP_REGEX.test(stripped);
    },
    {
      message: 'Target entry must be a valid hostname or IP (e.g. localhost, example.com, api.staging.io:8080). Protocol prefix http(s):// will be normalized.',
    }
  )
  .transform((val) => {
    // Normalize by stripping protocol and any trailing path
    const normalized = val.replace(/^https?:\/\//i, '').split('/')[0] || '';
    return normalized.toLowerCase();
  });

export const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters')
    .max(100, 'Project name cannot exceed 100 characters'),
  description: z
    .string()
    .trim()
    .max(500, 'Description cannot exceed 500 characters')
    .optional(),
  repositoryUrl: z
    .string()
    .trim()
    .url('Repository URL must be a valid URL')
    .max(500, 'Repository URL cannot exceed 500 characters'),
  defaultBranch: z
    .string()
    .trim()
    .min(1, 'Default branch must not be empty')
    .max(100, 'Branch name too long')
    .default('main'),
  targetWhitelist: z
    .array(targetWhitelistEntrySchema)
    .min(1, 'At least one authorized target whitelist entry is required')
    .max(50, 'Cannot specify more than 50 whitelist entries'),
});

export const updateProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters')
    .max(100, 'Project name cannot exceed 100 characters')
    .optional(),
  description: z
    .string()
    .trim()
    .max(500, 'Description cannot exceed 500 characters')
    .optional(),
  repositoryUrl: z
    .string()
    .trim()
    .url('Repository URL must be a valid URL')
    .max(500, 'Repository URL cannot exceed 500 characters')
    .optional(),
  defaultBranch: z
    .string()
    .trim()
    .min(1, 'Default branch must not be empty')
    .max(100, 'Branch name too long')
    .optional(),
  targetWhitelist: z
    .array(targetWhitelistEntrySchema)
    .min(1, 'At least one authorized target whitelist entry is required')
    .max(50, 'Cannot specify more than 50 whitelist entries')
    .optional(),
  isArchived: z.boolean().optional(),
});

export type CreateProjectSchema = z.infer<typeof createProjectSchema>;
export type UpdateProjectSchema = z.infer<typeof updateProjectSchema>;

/**
 * Validates whether a given targetUrl conforms strictly to one of the authorized whitelist entries.
 * Prevents SSRF, port confusion, and unauthorized target scanning.
 */
export function isTargetWhitelisted(targetUrl: string, whitelist: string[]): boolean {
  try {
    const parsed = new URL(targetUrl);
    // Protocol must strictly be http or https
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    // Embedded credentials/userinfo are strictly prohibited
    if (parsed.username || parsed.password) {
      return false;
    }

    const targetHostname = parsed.hostname.toLowerCase();
    const isHttps = parsed.protocol === 'https:';
    const targetPort = parsed.port || (isHttps ? '443' : '80');
    const isStandardPort = (isHttps && targetPort === '443') || (!isHttps && targetPort === '80');

    return whitelist.some((entry) => {
      const normalizedEntry = entry.toLowerCase().trim();
      const [entryHost, entryPort] = normalizedEntry.split(':');

      if (!entryHost) return false;

      // Host matching: supports exact match or wildcard prefix (*.example.com)
      let hostMatches = false;
      if (entryHost.startsWith('*.')) {
        const baseDomain = entryHost.substring(2);
        hostMatches =
          targetHostname === baseDomain || targetHostname.endsWith('.' + baseDomain);
      } else {
        hostMatches = entryHost === targetHostname;
      }

      if (!hostMatches) {
        return false;
      }

      // If whitelist specifies a port, target port must match exactly
      if (entryPort) {
        return entryPort === targetPort;
      }

      // Whitelist did not specify a port: allow standard protocol port only (80 for http, 443 for https)
      // Non-standard ports (e.g. port 22, 8080) must be explicitly whitelisted
      return isStandardPort;
    });
  } catch {
    return false;
  }
}

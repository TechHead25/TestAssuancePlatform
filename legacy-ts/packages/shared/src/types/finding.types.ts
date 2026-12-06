export type FindingSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
export type FindingCategory = 'SAST' | 'DAST' | 'SCA' | 'FUNCTIONAL' | 'PERFORMANCE' | 'FUZZ';
export type FindingConfidence = 'CONFIRMED' | 'HIGH' | 'MEDIUM' | 'LOW';
export type FindingStatus = 'ACTIVE' | 'SUPPRESSED' | 'FALSE_POSITIVE' | 'RESOLVED';

export interface FindingLocation {
  file?: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  snippet?: string;
  url?: string;
  endpoint?: string;
  method?: string;
}

export interface FindingEvidence {
  sourceCodeContext?: string | null;
  httpRequest?: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: string;
  } | null;
  httpResponse?: {
    statusCode: number;
    headers?: Record<string, string>;
    bodySnippet?: string;
  } | null;
  stackTrace?: string | null;
  screenshotPath?: string | null;
}

export interface NormalizedFinding {
  schemaVersion: '1.0.0';
  findingId: string;
  runId: string;
  jobId: string;
  projectId: string;
  tool: {
    name: string;
    version?: string;
    ruleId: string;
  };
  category: FindingCategory;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  fingerprint: string;
  title: string;
  description: string;
  location: FindingLocation;
  evidence: FindingEvidence;
  remediation?: {
    summary: string;
    documentationUrl?: string;
  };
  taxonomies?: {
    cwe?: string[];
    cve?: string[];
    owaspTop10?: string[];
  };
  status: FindingStatus;
  createdAt: string;
}

// SPDX-License-Identifier: MIT OR Apache-2.0

export type DocSlug =
  | 'quickstart'
  | 'what-zekko-is'
  | 'if-zekko-disappears'
  | 'architecture'
  | 'sdk-reference'
  | 'testnet-rpc'
  | 'cbom-scanner'
  | 'benchmarks-and-kat'
  | 'tokenomics'
  | 'security-and-audit';

export type DocCategory =
  | 'Getting Started'
  | 'Core Protocol & APIs'
  | 'Tooling & Security';

export type CodeLanguage =
  | 'bash'
  | 'rust'
  | 'typescript'
  | 'json'
  | 'yaml'
  | 'toml'
  | 'text';

export type CalloutTone = 'info' | 'warning' | 'ok';

export type DocBlock =
  | {
      type: 'paragraph';
      text: string;
    }
  | {
      type: 'code';
      language: CodeLanguage;
      filename?: string;
      code: string;
    }
  | {
      type: 'list';
      ordered?: boolean;
      items: readonly string[];
    }
  | {
      type: 'callout';
      tone: CalloutTone;
      title: string;
      text: string;
    }
  | {
      type: 'table';
      caption?: string;
      headers: readonly string[];
      rows: readonly (readonly string[])[];
    }
  | {
      type: 'add-testnet-card';
    };

export interface DocSection {
  id: string;
  heading: string;
  blocks: readonly DocBlock[];
}

export interface DocGuide {
  slug: DocSlug;
  title: string;
  shortTitle: string;
  category: DocCategory;
  summary: string;
  readingTime: string;
  sourcePath: string;
  keywords: readonly string[];
  sections: readonly DocSection[];
}

export interface DocSearchHit {
  slug: DocSlug;
  guideTitle: string;
  category: DocCategory;
  sectionId?: string;
  sectionHeading?: string;
  snippet: string;
}

export type MatrixGroup = 'rust' | 'package' | 'app' | 'infra';

export interface WorkspaceEntry {
  name: string;
  path: string;
  group: MatrixGroup;
  groupLabel: string;
  status: string;
  summary: string;
  keyDetail: string;
  githubUrl: string;
}

export interface ContributionTrack {
  id: string;
  number: string;
  title: string;
  difficulty: string;
  crates: readonly string[];
  summary: string;
  deliverables: readonly string[];
  issueSearchUrl: string;
}

export interface GrantProgram {
  name: string;
  focus: string;
  targetAsk: string;
  scope: string;
}

export interface RepoLinkItem {
  label: string;
  description: string;
  href: string;
  pathLabel: string;
}

export interface VerificationCommandGroup {
  id: string;
  title: string;
  description: string;
  language: CodeLanguage;
  filename: string;
  code: string;
}

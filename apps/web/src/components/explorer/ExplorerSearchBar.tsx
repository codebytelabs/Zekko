// SPDX-License-Identifier: MIT OR Apache-2.0
'use client';

import React, { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Search } from 'lucide-react';
import { detectSearchTarget } from './format';

export function ExplorerSearchBar({
 initialQuery = '',
}: {
 initialQuery?: string;
}): React.ReactElement {
 const router = useRouter();
 const [query, setQuery] = useState<string>(initialQuery);
 const [errorMessage, setErrorMessage] = useState<string | null>(null);

 const detection = useMemo(() => detectSearchTarget(query), [query]);

 const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
 event.preventDefault();
 const target = detectSearchTarget(query);
 if (target.kind === 'empty') {
 setErrorMessage(
 'Enter a numeric block height, 64-character hex txid, or zk1... address.'
      );
 return;
    }
 if (target.kind === 'invalid') {
 setErrorMessage(target.message);
 return;
    }
 setErrorMessage(null);
 router.push(target.href);
  };

 return (
    <form onSubmit={handleSubmit} className="w-full" noValidate>
      <label htmlFor="explorer-search-input" className="sr-only">
 Search by block height, transaction hash, or zk1 address
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-secondary"
 aria-hidden="true"
          />
          <input
            id="explorer-search-input"
            data-testid="explorer-search-input"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (errorMessage) setErrorMessage(null);
            }}
            placeholder="Block height (42), 64-hex txid, or zk1... address"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={errorMessage !== null}
            aria-describedby={errorMessage ? 'explorer-search-error' : 'explorer-search-hint'}
            className="w-full rounded-sm border border-hairline bg-surface py-2.5 pl-10 pr-4 font-mono text-sm text-ink-primary placeholder:text-ink-secondary/70 transition-colors focus:border-brand-primary"
          />
        </div>
        <button
 type="submit"
 className="inline-flex shrink-0 items-center justify-center gap-2 rounded-sm bg-brand-primary px-5 py-2.5 font-mono text-sm font-semibold text-ink-on-brand transition-colors hover:bg-brand-primary-strong"
        >
          <span>Search</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-2 min-h-[20px]">
        {errorMessage ? (
          <p
 id="explorer-search-error"
 role="alert"
 className="flex items-start gap-1.5 text-xs text-semantic-danger"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </p>
        ) : detection.kind === 'block' ||
 detection.kind === 'tx' ||
 detection.kind === 'address' ? (
          <p
 id="explorer-search-hint"
 className="font-mono text-xs text-brand-primary"
          >
 Detected route: {detection.label}
          </p>
        ) : (
          <p id="explorer-search-hint" className="text-xs text-ink-secondary">
 Auto-detects numeric block height, 64-hex transaction ID, or Bech32m zk1... address.
          </p>
        )}
      </div>
    </form>
  );
}

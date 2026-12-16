// SPDX-License-Identifier: MIT OR Apache-2.0
import React from 'react';
import { createRoot } from 'react-dom/client';
import { WalletView } from './components/WalletView';

const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <WalletView />
    </React.StrictMode>
  );
}

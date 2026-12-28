// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * MetaMask Snap JSX confirmation dialogs for `zekko_addNetwork` and `zekko_signEnvelope`.
 * Uses `@metamask/snaps-sdk/jsx` components for clear human-readable transaction review.
 */

import { Box, Copyable, Divider, Heading, Row, Text } from '@metamask/snaps-sdk/jsx';
import {
  SCHEME_DISPLAY_LABELS,
  type ParsedPayloadSummary,
  type TestnetHybridScheme,
  type ZekkoNetworkConfig,
} from './types';

/** Render a confirmation dialog for `zekko_addNetwork`. */
export function buildAddNetworkDialog(origin: string, network: ZekkoNetworkConfig) {
  return (
    <Box>
      <Heading>Add Zekko Network</Heading>
      <Text>Review the network configuration requested by this site before saving.</Text>
      <Divider />
      <Row label="Origin">
        <Text>{origin}</Text>
      </Row>
      <Row label="Network Name">
        <Text>{network.chainName}</Text>
      </Row>
      <Row label="Chain ID">
        <Text>{network.chainId}</Text>
      </Row>
      <Row label="RPC URL">
        <Text>{network.rpcUrl}</Text>
      </Row>
      {network.explorerUrl ? (
        <Row label="Explorer URL">
          <Text>{network.explorerUrl}</Text>
        </Row>
      ) : null}
      <Divider />
      <Text size="sm" color="muted">
        The Zekko Snap stays air-gapped and never sends network requests itself.
      </Text>
    </Box>
  );
}

/** Render a confirmation dialog for `zekko_signEnvelope`. */
export function buildSignEnvelopeDialog(
  origin: string,
  domain: string,
  scheme: TestnetHybridScheme,
  address: string,
  summary: ParsedPayloadSummary,
) {
  const schemeLabel = SCHEME_DISPLAY_LABELS[scheme];

  return (
    <Box>
      <Heading>Sign Zekko {summary.action}</Heading>
      <Text>Approve to sign this intent with your post-quantum hybrid key.</Text>
      <Divider />
      <Row label="Origin">
        <Text>{origin}</Text>
      </Row>
      <Row label="Action">
        <Text>{summary.action}</Text>
      </Row>
      <Row label="Chain / Domain">
        <Text>{summary.chainId ? `${summary.chainId} (${domain})` : domain}</Text>
      </Row>
      <Row label="PQ Scheme">
        <Text>{schemeLabel}</Text>
      </Row>
      {summary.targetLabel && summary.targetValue ? (
        <Row label={summary.targetLabel}>
          <Text>{summary.targetValue}</Text>
        </Row>
      ) : null}
      {summary.amountLabel && summary.amountValue ? (
        <Row label={summary.amountLabel}>
          <Text>{summary.amountValue}</Text>
        </Row>
      ) : null}
      {summary.feeValue ? (
        <Row label="Fee">
          <Text>{summary.feeValue}</Text>
        </Row>
      ) : null}
      {summary.nonceValue ? (
        <Row label="Nonce">
          <Text>{summary.nonceValue}</Text>
        </Row>
      ) : null}
      <Divider />
      <Text size="sm" color="muted">
        Signer Address
      </Text>
      <Copyable value={address} />
      <Text size="sm" color="muted">
        Payload Preview
      </Text>
      <Text size="sm">{summary.rawPreview}</Text>
    </Box>
  );
}

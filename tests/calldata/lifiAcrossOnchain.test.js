import { describe, expect, test } from '@jest/globals';
import {
  decodeBridgeCalldata,
  validateBridgeCalldata,
  validateBridgeTx,
} from '../../dist/index.js';
import { expectCalldataError } from '../helpers/assert-validation-error.js';
import { readFixture } from '../helpers/fixtures.js';

describe('[LiFi] real on-chain AcrossV4 fixtures', () => {
  const fixtures = readFixture('regressions/lifi-across-onchain.json');
  const other = '0x2222222222222222222222222222222222222222';
  const zero = '0x0000000000000000000000000000000000000000';

  const expectationFor = (item, overrides = {}) => ({
    userAddress: item.user,
    fromTokenId: item.fromTokenId,
    fromTokenRawAmount: item.fromAmount,
    toChainId: item.toChain,
    toTokenId: item.toTokenId,
    toTokenRawAmount: item.toAmount,
    slippage: 0.05,
    ...overrides,
  });

  describe('real on-chain AcrossFacetV4 txs', () => {
    const positives = fixtures.acrossV4.filter((item) => !item.expectReject);
    const destCallCase = fixtures.acrossV4.find((item) => item.expectReject);

    test.each(positives)('$name ($txHash) decodes and passes validateBridgeTx', (item) => {
      const parsed = decodeBridgeCalldata('lifi', item.tx);
      expect(parsed.destinationChainId).toBe(BigInt(item.toChainId));
      expect(parsed.receiver).toBe(item.user);
      expect(parsed.refundRecipients).toEqual([item.user]);
      expect(parsed.minOutputAmount).toBeGreaterThan(0n);
      if (item.toTokenId === zero) {
        expect(parsed.outputToken).toBeUndefined();
        expect(parsed.outputTokenReference?.protocol).toBe('across-native');
      } else {
        expect(parsed.outputToken).toBe(item.toTokenId);
      }

      const result = validateBridgeTx('lifi', item.fromChain, item.bridgeId, item.tx, expectationFor(item));
      expect(result).toMatchObject({
        pass: true,
        routerPass: true,
        fromPass: true,
        toPass: item.toTokenId !== zero,
        receiverPass: true,
        errors: [],
      });
    });

    test('tampering receiver, toToken, or minReceive on real AcrossFacetV4 txs fails validation', () => {
      const erc20Start = positives.find((item) => item.name === 'erc20Start');
      const crossDecSwap = positives.find((item) => item.name === 'crossDecSwap');

      const badReceiver = expectCalldataError(() =>
        validateBridgeTx('lifi', erc20Start.fromChain, erc20Start.bridgeId, erc20Start.tx, expectationFor(erc20Start, {
          receiverAddress: other,
        }))
      );
      expect(badReceiver.errors.map((e) => e.error_code)).toContain('BRIDGE_RECEIVER_MISMATCH');

      const badToToken = expectCalldataError(() =>
        validateBridgeTx('lifi', erc20Start.fromChain, erc20Start.bridgeId, erc20Start.tx, expectationFor(erc20Start, {
          toTokenId: other,
        }))
      );
      expect(badToToken.errors.map((e) => e.error_code)).toContain('BRIDGE_TO_TOKEN_MISMATCH');

      const badMinReceive = expectCalldataError(() =>
        validateBridgeTx('lifi', crossDecSwap.fromChain, crossDecSwap.bridgeId, crossDecSwap.tx, expectationFor(crossDecSwap, {
          toTokenRawAmount: (BigInt(crossDecSwap.toAmount) * 2n).toString(),
          slippage: 0,
        }))
      );
      expect(badMinReceive.errors.map((e) => e.error_code)).toContain('BRIDGE_MIN_RECEIVE_MISMATCH');
    });

    test('real destCallSwap tx rejects unreviewed destination call', () => {
      const parsed = decodeBridgeCalldata('lifi', destCallCase.tx);
      expect(parsed.hasDestinationCall).toBe(true);
      expect(parsed.receiver).toBeUndefined();

      const err = expectCalldataError(() =>
        validateBridgeTx('lifi', destCallCase.fromChain, destCallCase.bridgeId, destCallCase.tx, expectationFor(destCallCase))
      );
      expect(err.errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');
    });

    test('rejects unreviewed AcrossV4Swap selectors (0x6a90d66e, 0x9b054bc4) as unsupported methods', () => {
      for (const selector of ['0x6a90d66e', '0x9b054bc4']) {
        const res = validateBridgeCalldata('lifi', 'eth', { data: `${selector}${'00'.repeat(64)}` });
        expect(res.ok).toBe(false);
        expect(res.errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_METHOD');
      }
    });
  });
});

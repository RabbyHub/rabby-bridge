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
    const positives = fixtures.acrossV4.filter((item) => item.name !== 'destCallSwap');
    const destCallCase = fixtures.acrossV4.find((item) => item.name === 'destCallSwap');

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

    test('real destCallSwap tx resolves ReceiverAcrossV4 TokenWrapper receiver without claiming guaranteed native payout', () => {
      const parsed = decodeBridgeCalldata('lifi', destCallCase.tx);
      expect(parsed.hasDestinationCall).toBe(true);
      expect(parsed.receiver).toBe(destCallCase.user);
      expect(parsed.outputToken).toBeUndefined();
      expect(parsed.minOutputAmount).toBeUndefined();
      expect(parsed.unresolvedFields).toEqual(['outputToken', 'minOutputAmount']);
      expect(parsed.bridgeOutputToken).toBe('0x4200000000000000000000000000000000000006');
      expect(parsed.bridgeOutputAmount).toBeGreaterThan(0n);
      expect(parsed.diagnostics).toMatchObject({
        hasDestinationCall: true,
        destinationCallCount: 1,
        destinationSelectors: ['0x3ccfd60b'],
      });

      const ok = validateBridgeTx('lifi', destCallCase.fromChain, destCallCase.bridgeId, destCallCase.tx, expectationFor(destCallCase));
      expect(ok).toMatchObject({
        pass: true,
        routerPass: true,
        fromPass: true,
        toPass: false,
        receiverPass: true,
        errors: [],
      });
      expect(ok.unverifiedFields).toEqual(expect.arrayContaining(['outputToken', 'minOutputAmount']));

      const wrongReceiver = expectCalldataError(() =>
        validateBridgeTx('lifi', destCallCase.fromChain, destCallCase.bridgeId, destCallCase.tx, expectationFor(destCallCase, {
          receiverAddress: other,
        }))
      );
      expect(wrongReceiver.errors.map((e) => e.error_code)).toContain('BRIDGE_RECEIVER_MISMATCH');

      const wrongWrapper = {
        ...destCallCase.tx,
        data: destCallCase.tx.data.replaceAll('5215e9fd223bc909083fbdb2860213873046e45d', other.slice(2)),
      };
      expect(decodeBridgeCalldata('lifi', wrongWrapper).receiver).toBeUndefined();
      expect(expectCalldataError(() =>
        validateBridgeTx('lifi', destCallCase.fromChain, destCallCase.bridgeId, wrongWrapper, expectationFor(destCallCase))
      ).errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');

      const wrongInnerCall = {
        ...destCallCase.tx,
        data: destCallCase.tx.data.replace('3ccfd60b', 'deadbeef'),
      };
      const badCallParsed = decodeBridgeCalldata('lifi', wrongInnerCall);
      expect(badCallParsed.receiver).toBeUndefined();
      expect(badCallParsed.diagnostics?.destinationSelectors).toEqual(['0xdeadbeef']);
      expect(expectCalldataError(() =>
        validateBridgeTx('lifi', destCallCase.fromChain, destCallCase.bridgeId, wrongInnerCall, expectationFor(destCallCase))
      ).errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');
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

import { describe, expect, test } from '@jest/globals';
import {
  decodeBridgeCalldata,
  getBridgeRouter,
  validateBridgeCalldata,
  validateBridgeTx,
} from '../../dist/index.js';
import { expectCalldataError } from '../helpers/assert-validation-error.js';
import { word } from '../helpers/calldata.js';
import { readFixture } from '../helpers/fixtures.js';

const CHAIN_ID_TO_KEY = {
  1: 'eth',
  10: 'op',
  56: 'bsc',
  100: 'xdai',
  137: 'matic',
  252: 'frax',
  8453: 'base',
  42161: 'arb',
  43114: 'avax',
  59144: 'linea',
  130: 'uni',
  146: 'sonic',
  999: 'hyper',
  57073: 'ink',
  534352: 'scrl',
  324: 'era',
  5000: 'mnt',
  480: 'world',
  1868: 'soneium',
  9745: 'plasma',
  143: 'monad',
  4326: 'megaeth',
};

const words = (items) => items.map(word).join('');

const encodeDynamicBytes = (hexBody) => {
  const clean = hexBody.startsWith('0x') ? hexBody.slice(2) : hexBody;
  const byteLen = clean.length / 2;
  const padded = clean ? clean.padEnd(Math.ceil(clean.length / 64) * 64, '0') : '';
  return word(byteLen) + padded;
};

const encodeTuple = (headSlots, tailChunks) => {
  const headBytes = headSlots.length * 32;
  let offset = headBytes;
  const head = [];
  const tails = [];
  let tailIdx = 0;
  for (const slot of headSlots) {
    if (slot === 'DYNAMIC') {
      head.push(word(offset));
      const chunk = tailChunks[tailIdx++];
      tails.push(chunk);
      offset += chunk.length / 2;
    } else {
      head.push(word(slot));
    }
  }
  return head.join('') + tails.join('');
};

const other = '0x2222222222222222222222222222222222222222';
const zero = '0x0000000000000000000000000000000000000000';

// Explicit independent receiver addresses for real on-chain samples where the user sent to another wallet.
const KNOWN_THIRD_PARTY_RECEIVERS = {
  '0xa141f313eaa71dc4b1913e69fa9f519bc7a62df532f9ffb90760a9d414dd3b73': '0x18ce8f0760c1f09e58e8cbd4ae098f89bfffb628',
  '0xc958915533a92b314653b7d3901463b3aa9028733b61154eadfdf399c40fa77f': '0xe545207bf5da27061429d5a66c62da1d979a6d5f',
  '0x9ca7e9fa9f4375d74699ec94f2d46f95fff624d5250e651c2bd88e494dd2e68b': '0x17481a051d484870c2e7b2b347c9140f492859a2',
  '0x6acd891101dfd4c2246db14da48ca01384056126b84aa37ec5c0581e911c4e88': '0xff1e9e2c96a4cb1a6f4683222ec48891a5764e01',
};

describe('on-chain backfill real mainnet fixtures (99 txs across 23 paths)', () => {
  describe('Across depositV3Now', () => {
    const across = readFixture('regressions/onchain-backfill/across.json');

    test.each(across.depositV3Now)('decodes and validates $txHash on $fromChain against userAddress', (item) => {
      const parsed = decodeBridgeCalldata('across', item.tx);
      expect(parsed.method).toBe('depositV3Now');
      expect(parsed.receiver).toBe(item.tx.from);
      expect(parsed.depositor).toBe(item.tx.from);
      expect(parsed.sourceToken).toMatch(/^0x[0-9a-f]{40}$/);
      expect(parsed.sourceAmount).toBeGreaterThan(0n);
      expect(parsed.destinationChainId).toBeGreaterThan(0n);
      expect(parsed.minOutputAmount).toBeGreaterThan(0n);

      const toChain = CHAIN_ID_TO_KEY[Number(parsed.destinationChainId)];
      expect(toChain).toBeDefined();

      const res = validateBridgeTx('across', item.fromChain, 'across', item.tx, {
        userAddress: item.tx.from,
        fromTokenId: parsed.sourceToken,
        fromTokenRawAmount: parsed.sourceAmount.toString(),
        toChainId: toChain,
        toTokenId: parsed.outputToken || toChain,
        toTokenRawAmount: parsed.minOutputAmount.toString(),
        slippage: 0,
      });
      expect(res).toMatchObject({ pass: true, receiverPass: true, errors: [] });
    });

    test('tampering receiver or depositor on depositV3Now fails validation', () => {
      const item = across.depositV3Now[0];
      const parsed = decodeBridgeCalldata('across', item.tx);
      const toChain = CHAIN_ID_TO_KEY[Number(parsed.destinationChainId)];

      const badReceiver = expectCalldataError(() =>
        validateBridgeTx('across', item.fromChain, 'across', item.tx, {
          userAddress: item.tx.from,
          receiverAddress: other,
          fromTokenId: parsed.sourceToken,
          fromTokenRawAmount: parsed.sourceAmount.toString(),
          toChainId: toChain,
          toTokenId: parsed.outputToken || toChain,
          toTokenRawAmount: parsed.minOutputAmount.toString(),
          slippage: 0,
        })
      );
      expect(badReceiver.errors.map((e) => e.error_code)).toContain('BRIDGE_RECEIVER_MISMATCH');

      const badDepositor = expectCalldataError(() =>
        validateBridgeTx('across', item.fromChain, 'across', { ...item.tx, from: other }, {
          userAddress: other,
          receiverAddress: item.tx.from,
          fromTokenId: parsed.sourceToken,
          fromTokenRawAmount: parsed.sourceAmount.toString(),
          toChainId: toChain,
          toTokenId: parsed.outputToken || toChain,
          toTokenRawAmount: parsed.minOutputAmount.toString(),
          slippage: 0,
        })
      );
      expect(badDepositor.errors.map((e) => e.error_code)).toContain('BRIDGE_DEPOSITOR_MISMATCH');
    });
  });

  describe('LI.FI bridge paths', () => {
    const lifiBridges = readFixture('regressions/onchain-backfill/lifi-bridges.json');
    const standardMethods = [
      'startBridgeTokensViaGasZip',
      'swapAndStartBridgeTokensViaGasZip',
      'startBridgeTokensViaRelayDepository',
      'swapAndStartBridgeTokensViaRelayDepository',
      'swapAndStartBridgeTokensViaMegaETHBridge',
      'startBridgeTokensViaStargate',
      'startBridgeTokensViaPolygonBridge',
    ];

    for (const methodName of standardMethods) {
      const items = lifiBridges[methodName];
      test.each(items)(`${methodName} ($txHash) decodes and validates against independent metadata`, (item) => {
        const parsed = decodeBridgeCalldata('lifi', item.tx);
        const expectedReceiver = KNOWN_THIRD_PARTY_RECEIVERS[item.txHash] ?? item.tx.from;
        expect(parsed.method).toBe(methodName);
        expect(parsed.sourceToken).toMatch(/^0x[0-9a-f]{40}$/);
        expect(parsed.sourceAmount).toBeGreaterThan(0n);
        expect(parsed.receiver).toBe(expectedReceiver);
        if (methodName.endsWith('ViaGasZip')) {
          expect(parsed.receiver).toBe(parsed.bridgeReceiver);
        }
        expect(Boolean(parsed.destinationChainId || parsed.destinationChainRef)).toBe(true);

        const toChain = item.toChain || CHAIN_ID_TO_KEY[Number(parsed.destinationChainId)];
        const fromTokenId = item.fromTokenId ?? zero;
        const fromAmount = item.fromAmount ?? BigInt(item.tx.value).toString();
        const res = validateBridgeTx('lifi', item.fromChain, item.bridgeId || 'lifi', item.tx, {
          userAddress: item.tx.from,
          ...(KNOWN_THIRD_PARTY_RECEIVERS[item.txHash] ? { receiverAddress: expectedReceiver } : {}),
          fromTokenId,
          fromTokenRawAmount: fromAmount,
          toChainId: toChain,
          toTokenId: item.toTokenId || toChain,
          toTokenRawAmount: item.toAmount,
          slippage: 0.05,
        });
        expect(res).toMatchObject({ pass: true, receiverPass: true, errors: [] });
      });
    }

    test('tampering receiver on GasZip & Stargate fails BRIDGE_RECEIVER_MISMATCH', () => {
      for (const methodName of ['startBridgeTokensViaGasZip', 'startBridgeTokensViaStargate']) {
        const item = lifiBridges[methodName][0];
        const parsed = decodeBridgeCalldata('lifi', item.tx);
        const toChain = item.toChain || CHAIN_ID_TO_KEY[Number(parsed.destinationChainId)];
        const err = expectCalldataError(() =>
          validateBridgeTx('lifi', item.fromChain, item.bridgeId || 'lifi', item.tx, {
            userAddress: item.tx.from,
            receiverAddress: other,
            fromTokenId: item.fromTokenId ?? zero,
            fromTokenRawAmount: item.fromAmount ?? BigInt(item.tx.value).toString(),
            toChainId: toChain,
            toTokenId: item.toTokenId || toChain,
            toTokenRawAmount: item.toAmount,
            slippage: 0.05,
          })
        );
        expect(err.errors.map((e) => e.error_code)).toContain('BRIDGE_RECEIVER_MISMATCH');
      }
    });

    test.each(lifiBridges.swapAndStartBridgeTokensViaStargate)(
      'swapAndStartBridgeTokensViaStargate ($txHash) rejects unreviewed composeMsg destination calls',
      (item) => {
        const parsed = decodeBridgeCalldata('lifi', item.tx);
        expect(parsed.method).toBe('swapAndStartBridgeTokensViaStargate');
        expect(parsed.hasDestinationCall).toBe(true);
        expect(parsed.destinationCallData).toBeTruthy();
        expect(parsed.receiver).toBeUndefined();
        expect(parsed.minOutputAmount).toBeUndefined();
        expect(parsed.bridgeReceiver).toMatch(/^0x[0-9a-f]{40}$/);

        const toChain = item.toChain || CHAIN_ID_TO_KEY[Number(parsed.destinationChainId)];
        const err = expectCalldataError(() =>
          validateBridgeTx('lifi', item.fromChain, item.bridgeId || 'stargate', item.tx, {
            userAddress: item.tx.from,
            fromTokenId: item.fromTokenId,
            fromTokenRawAmount: item.fromAmount,
            toChainId: toChain,
            toTokenId: item.toTokenId || toChain,
            toTokenRawAmount: item.toAmount,
            slippage: 0.05,
          })
        );
        expect(err.errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');
      }
    );

    test.each(lifiBridges.swapAndStartBridgeTokensViaSquid)(
      'swapAndStartBridgeTokensViaSquid ($txHash) preserves sourceToken & rejects unreviewed Squid payload',
      (item) => {
        const parsed = decodeBridgeCalldata('lifi', item.tx);
        expect(parsed.method).toBe('swapAndStartBridgeTokensViaSquid');
        expect(parsed.destinationChainRef).toBeTruthy();
        expect(parsed.sourceToken).toBe(item.fromTokenId);
        expect(parsed.bridgeToken).toMatch(/^0x[0-9a-f]{40}$/);
        expect(parsed.sourceAmount).toBeGreaterThan(0n);
        expect(parsed.hasDestinationCall).toBe(true);
        expect(parsed.destinationCallData).toBeTruthy();
        expect(parsed.receiver).toBeUndefined();
        expect(parsed.bridgeReceiver).toBe('0xce16F69375520ab01377ce7B88f5BA8C48F8D666');

        const err = expectCalldataError(() =>
          validateBridgeTx('lifi', item.fromChain, item.bridgeId || 'squid', item.tx, {
            userAddress: item.tx.from,
            fromTokenId: item.fromTokenId,
            fromTokenRawAmount: item.fromAmount,
            toChainId: item.toChain,
            toTokenId: item.toTokenId || item.toChain,
            toTokenRawAmount: item.toAmount,
            slippage: 0.05,
          })
        );
        expect(err.errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');
      }
    );
  });

  describe('LI.FI same-chain swaps', () => {
    const lifiSwaps = readFixture('regressions/onchain-backfill/lifi-swaps.json');

    for (const [methodName, items] of Object.entries(lifiSwaps)) {
      test.each(items)(`${methodName} ($txHash) decodes and passes validateBridgeCalldata`, (item) => {
        const parsed = decodeBridgeCalldata('lifi', item.tx);
        expect(parsed.kind).toBe('swap');
        expect(parsed.method).toBe(methodName);
        expect(parsed.sourceToken).toMatch(/^0x[0-9a-f]{40}$/);
        expect(parsed.sourceAmount).toBeGreaterThan(0n);
        expect(parsed.outputToken).toMatch(/^0x[0-9a-f]{40}$/);
        expect(parsed.minOutputAmount).toBeGreaterThan(0n);
        expect(parsed.receiver).toMatch(/^0x[0-9a-f]{40}$/);

        const res = validateBridgeCalldata('lifi', item.fromChain, item.tx, {
          userAddress: item.tx.from,
          receiverAddress: parsed.receiver,
          fromTokenId: parsed.sourceToken,
          fromTokenRawAmount: parsed.sourceAmount.toString(),
          toTokenId: parsed.outputToken,
          toTokenRawAmount: parsed.minOutputAmount.toString(),
          slippage: 0,
        });
        expect(res).toMatchObject({ ok: true, errors: [] });
      });
    }

    test('tampering minOutputAmount on LI.FI swap fails BRIDGE_MIN_RECEIVE_MISMATCH', () => {
      const item = lifiSwaps.swapTokensSingleV3ERC20ToERC20[0];
      const parsed = decodeBridgeCalldata('lifi', item.tx);
      const res = validateBridgeCalldata('lifi', item.fromChain, item.tx, {
        userAddress: item.tx.from,
        receiverAddress: parsed.receiver,
        fromTokenId: parsed.sourceToken,
        fromTokenRawAmount: parsed.sourceAmount.toString(),
        toTokenId: parsed.outputToken,
        toTokenRawAmount: (parsed.minOutputAmount * 2n).toString(),
        slippage: 0,
      });
      expect(res.ok).toBe(false);
      expect(res.errors.map((e) => e.error_code)).toContain('BRIDGE_MIN_RECEIVE_MISMATCH');
    });
  });

  describe('Relay depository & router paths', () => {
    const relay = readFixture('regressions/onchain-backfill/relay.json');
    const directMethods = ['depositErc20', 'depositNative', 'multicall', 'transferAndMulticall'];

    for (const methodName of directMethods) {
      test.each(relay[methodName])(`${methodName} ($txHash) decodes and passes validateBridgeCalldata`, (item) => {
        const parsed = decodeBridgeCalldata('relay', item.tx);
        expect(parsed.method).toBe(methodName);
        if (parsed.sourceToken) {
          expect(parsed.sourceAmount).toBeGreaterThan(0n);
        }
        const res = validateBridgeCalldata('relay', item.fromChain, item.tx, {
          userAddress: item.tx.from,
          fromTokenId: parsed.sourceToken || item.fromChain,
          fromTokenRawAmount: (parsed.sourceAmount ?? 0n).toString(),
          toTokenId: item.fromChain,
        });
        expect(res).toMatchObject({ ok: true, errors: [] });
      });
    }

    test.each(relay.permit2TransferAndMulticall)(
      'permit2TransferAndMulticall ($txHash) decodes depositor & validates against signer',
      (item) => {
        const parsed = decodeBridgeCalldata('relay', item.tx);
        expect(parsed.method).toBe('permit2TransferAndMulticall');
        expect(parsed.depositor).toMatch(/^0x[0-9a-f]{40}$/);
        expect(parsed.sourceToken).toMatch(/^0x[0-9a-f]{40}$/);
        expect(parsed.sourceAmount).toBeGreaterThan(0n);

        expect(validateBridgeCalldata('relay', item.fromChain, item.tx)).toMatchObject({
          ok: true,
          errors: [],
        });

        const signerRes = validateBridgeCalldata('relay', item.fromChain, { ...item.tx, from: undefined }, {
          userAddress: parsed.depositor,
          fromTokenId: parsed.sourceToken,
          fromTokenRawAmount: parsed.sourceAmount.toString(),
          toTokenId: item.fromChain,
        });
        expect(signerRes).toMatchObject({ ok: true, errors: [] });

        const mismatchRes = validateBridgeCalldata('relay', item.fromChain, { ...item.tx, from: undefined }, {
          userAddress: other,
          fromTokenId: parsed.sourceToken,
          fromTokenRawAmount: parsed.sourceAmount.toString(),
          toTokenId: item.fromChain,
        });
        expect(mismatchRes.ok).toBe(false);
        expect(mismatchRes.errors.map((e) => e.error_code)).toContain('BRIDGE_DEPOSITOR_MISMATCH');
      }
    );
  });

  describe('Mayan MCTP & forwardEth', () => {
    const mayan = readFixture('regressions/onchain-backfill/mayan.json');
    const mayanReceivers = {
      '0x9573c4244b4ba8d13047e2e221f1e90f7d33b56f3e9d27f3e42e95ef4bbe3742': '0xfabe622ef8ca332f75a6d55409d4328303ef8c03',
    };

    test.each(mayan.mctpCreateOrder)('MCTP createOrder 0x1c59b7fc ($txHash) validates against independent metadata', (item) => {
      const parsed = decodeBridgeCalldata('lifi', item.tx);
      const expectedReceiver = mayanReceivers[item.txHash] ?? item.tx.from;
      expect(parsed.diagnostics?.protocolSelector).toBe('0x1c59b7fc');
      expect(parsed.protocolMethod).toBe('createOrder');
      expect(parsed.receiver).toBe(expectedReceiver);
      expect(parsed.destinationChainId).toBeGreaterThan(0n);

      const toChain = item.toChain || CHAIN_ID_TO_KEY[Number(parsed.destinationChainId)];
      const res = validateBridgeTx('lifi', item.fromChain, item.bridgeId || 'mayanMCTP', item.tx, {
        userAddress: item.tx.from,
        ...(mayanReceivers[item.txHash] ? { receiverAddress: expectedReceiver } : {}),
        fromTokenId: item.fromTokenId,
        fromTokenRawAmount: item.fromAmount,
        toChainId: toChain,
        toTokenId: item.toTokenId || toChain,
        toTokenRawAmount: item.toAmount,
        slippage: 0.05,
      });
      expect(res).toMatchObject({ pass: true, receiverPass: true, errors: [] });
    });

    test.each(mayan.forwardEth)('forwardEth ($txHash) decodes outer method and rejects unrecognized inner protocol', (item) => {
      const parsed = decodeBridgeCalldata('mayan', item.tx);
      expect(parsed.method).toBe('forwardEth');
      expect(parsed.sourceAmount).toBeGreaterThan(0n);
      expect(parsed.diagnostics?.protocolSelector).toBe('0x1eb1cff0');

      const res = validateBridgeCalldata('mayan', item.fromChain, item.tx);
      expect(res.ok).toBe(false);
      expect(res.errors.map((e) => e.error_code)).toContain('BRIDGE_UNRECOGNIZED_MAYAN_PROTOCOL_CALLDATA');
    });
  });

  describe('GasZip, Squid, and Stargate contract edge cases', () => {
    const router = getBridgeRouter('lifi', 'eth');
    const user = '0x1111111111111111111111111111111111111111';
    const usdcEth = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    const daiEth = '0x6b175474e89094c44da98b954eedeac495271d0f';

    const buildBridgeData = ({ sendingAssetId, receiver, minAmount, destinationChainId = 8453n, hasDestinationCall = false }) =>
      encodeTuple(
        ['0x' + '11'.repeat(32), 'DYNAMIC', 'DYNAMIC', 0, sendingAssetId, receiver, minAmount, destinationChainId, 0, hasDestinationCall ? 1 : 0],
        [encodeDynamicBytes(''), encodeDynamicBytes('')]
      );

    test('GasZip decodes right-padded bytes32 for EVM addresses with 12 leading zero bytes and rejects left-padded bytes32', () => {
      const leadingZeroAddr = '0x0000000000000000000000001234567890abcdef';
      const rightPadded = '0x0000000000000000000000001234567890abcdef000000000000000000000000';
      const bridgeData = buildBridgeData({ sendingAssetId: zero, receiver: leadingZeroAddr, minAmount: 1000000n });
      const gasZipData = words([rightPadded, 54]);
      const validTx = {
        from: leadingZeroAddr,
        to: router,
        value: '0xf4240',
        chainId: 1,
        data: '0xfc5f1003' + word(96) + gasZipData + bridgeData,
      };
      expect(decodeBridgeCalldata('lifi', validTx).receiver).toBe(leadingZeroAddr);
      expect(validateBridgeTx('lifi', 'eth', 'gaszip', validTx, {
        userAddress: leadingZeroAddr,
        fromTokenId: 'eth',
        fromTokenRawAmount: '1000000',
        toChainId: 'base',
        toTokenId: 'base',
        slippage: 0,
      })).toMatchObject({ pass: true, receiverPass: true, errors: [] });

      // Left-padded bytes32 is invalid in GasZipFacet and must NOT match a 20-byte EVM user address.
      const leftPadded = '0x' + '00'.repeat(12) + user.slice(2);
      const badGasZipData = words([leftPadded, 54]);
      const badBridge = buildBridgeData({ sendingAssetId: zero, receiver: user, minAmount: 1000000n });
      const leftPaddedTx = {
        from: user,
        to: router,
        value: '0xf4240',
        chainId: 1,
        data: '0xfc5f1003' + word(96) + badGasZipData + badBridge,
      };
      expect(decodeBridgeCalldata('lifi', leftPaddedTx).receiver).toBe(leftPadded);
      const err = expectCalldataError(() => validateBridgeTx('lifi', 'eth', 'gaszip', leftPaddedTx, {
        userAddress: user,
        fromTokenId: 'eth',
        fromTokenRawAmount: '1000000',
        toChainId: 'base',
        toTokenId: 'base',
        slippage: 0,
      }));
      expect(err.errors.map((e) => e.error_code)).toContain('BRIDGE_RECEIVER_MISMATCH');
    });

    test('Squid startBridgeTokensViaSquid validates depositAssetId as sourceToken and handles CallBridge/invalid routeType', () => {
      const buildSquidTx = ({ sendingAssetId, depositAssetId, routeType, destinationAddress, payload = '' }) => {
        const bridgeData = buildBridgeData({ sendingAssetId, receiver: user, minAmount: 1000000n });
        const squidData = encodeTuple(
          [routeType, 'DYNAMIC', 'DYNAMIC', 'DYNAMIC', depositAssetId, 'DYNAMIC', 'DYNAMIC', 0n, 0n],
          [
            encodeDynamicBytes(Buffer.from('Base').toString('hex')),
            encodeDynamicBytes(Buffer.from(destinationAddress).toString('hex')),
            encodeDynamicBytes(Buffer.from('USDC').toString('hex')),
            word(0),
            encodeDynamicBytes(payload),
          ]
        );
        return {
          from: user,
          to: router,
          value: '0x0',
          chainId: 1,
          data: '0x3f313808' + words([64, 64 + bridgeData.length / 2]) + bridgeData + squidData,
        };
      };

      // Mismatch between bridgeData.sendingAssetId and squidData.depositAssetId must catch actual pulled token.
      const mismatchedAssetTx = buildSquidTx({
        sendingAssetId: usdcEth,
        depositAssetId: daiEth,
        routeType: 0n,
        destinationAddress: user,
      });
      expect(decodeBridgeCalldata('lifi', mismatchedAssetTx).sourceToken).toBe(daiEth);
      const tokenErr = expectCalldataError(() => validateBridgeTx('lifi', 'eth', 'squid', mismatchedAssetTx, {
        userAddress: user,
        fromTokenId: usdcEth,
        fromTokenRawAmount: '1000000',
        toChainId: 'base',
        toTokenId: 'base',
        slippage: 0,
      }));
      expect(tokenErr.errors.map((e) => e.error_code)).toContain('BRIDGE_FROM_TOKEN_MISMATCH');

      // routeType=1 (CallBridge) has no reviewed mainnet usage here and still enforces destinationAddress & empty payload.
      const callBridgeMismatchTx = buildSquidTx({
        sendingAssetId: usdcEth,
        depositAssetId: usdcEth,
        routeType: 1n,
        destinationAddress: other,
      });
      const receiverErr = expectCalldataError(() => validateBridgeTx('lifi', 'eth', 'squid', callBridgeMismatchTx, {
        userAddress: user,
        fromTokenId: usdcEth,
        fromTokenRawAmount: '1000000',
        toChainId: 'base',
        toTokenId: 'base',
        slippage: 0,
      }));
      expect(receiverErr.errors.map((e) => e.error_code)).toContain('BRIDGE_RECEIVER_MISMATCH');

      const callBridgePayloadTx = buildSquidTx({
        sendingAssetId: usdcEth,
        depositAssetId: usdcEth,
        routeType: 1n,
        destinationAddress: user,
        payload: 'deadbeef',
      });
      const payloadErr = expectCalldataError(() => validateBridgeTx('lifi', 'eth', 'squid', callBridgePayloadTx));
      expect(payloadErr.errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');

      // routeType=3 is invalid in SquidFacet and fails decode.
      const invalidRouteTx = buildSquidTx({
        sendingAssetId: usdcEth,
        depositAssetId: usdcEth,
        routeType: 3n,
        destinationAddress: user,
      });
      const routeErr = expectCalldataError(() => validateBridgeTx('lifi', 'eth', 'squid', invalidRouteTx));
      expect(routeErr.errors.map((e) => e.error_code)).toContain('BRIDGE_CALLDATA_DECODE_FAILED');
    });

    test('Stargate rejects hasDestinationCall=true even when composeMsg is empty', () => {
      const bridgeData = buildBridgeData({ sendingAssetId: usdcEth, receiver: user, minAmount: 1000000n, hasDestinationCall: true });
      const sendParams = encodeTuple(
        [30184n, user, 1000000n, 990000n, 'DYNAMIC', 'DYNAMIC', 'DYNAMIC'],
        [encodeDynamicBytes(''), encodeDynamicBytes(''), encodeDynamicBytes('')]
      );
      const stargateData = encodeTuple([2n, 'DYNAMIC', 0n, 0n, user], [sendParams]);
      const tx = {
        from: user,
        to: router,
        value: '0x0',
        chainId: 1,
        data: '0x14d53077' + words([64, 64 + bridgeData.length / 2]) + bridgeData + stargateData,
      };
      const parsed = decodeBridgeCalldata('lifi', tx);
      expect(parsed.hasDestinationCall).toBe(true);
      expect(parsed.receiver).toBeUndefined();
      const err = expectCalldataError(() => validateBridgeTx('lifi', 'eth', 'stargate', tx));
      expect(err.errors.map((e) => e.error_code)).toContain('BRIDGE_UNSUPPORTED_DESTINATION_CALL');
    });
  });
});

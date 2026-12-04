// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// TEST-ONLY stand-in for the Hedera Token Service system contract at 0x167. The hardhat test copies this contract's
// runtime bytecode to that address. Storage slot 0 (`code`) selects the response; 0 means SUCCESS (22).
// 22 SUCCESS, 194 TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT, anything else is treated as a failure by PipeEscrow.
contract MockHts {
    int64 public code;

    fallback(bytes calldata) external returns (bytes memory) {
        return abi.encode(code == 0 ? int64(22) : code);
    }
}

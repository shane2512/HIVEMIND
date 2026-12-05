// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IMockPipeToken {
    function htsMove(address from, address to, uint256 amount) external;
}

// TEST-ONLY stand-in for the Hedera Token Service system contract at 0x167. The hardhat test copies this contract's
// runtime bytecode to that address. Storage slot 0 (`code`) selects the response code; 0 means SUCCESS (22).
//   associateToken(...)  -> returns code (any unknown selector is answered by the fallback)
//   transferToken(token, from, to, amount) -> moves MockPipeToken balances and returns 22, or returns `code` when it is non-zero and not 22
// 22 SUCCESS, 194 TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT, anything else is treated as a failure by PipeEscrow.
contract MockHts {
    int64 public code;

    function transferToken(address token, address from, address to, int64 amount) external returns (int64) {
        if (code != 0 && code != 22) return code;
        IMockPipeToken(token).htsMove(from, to, uint256(uint64(amount)));
        return 22;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        return abi.encode(code == 0 ? int64(22) : code);
    }
}

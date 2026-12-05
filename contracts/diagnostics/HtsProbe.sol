// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// DIAGNOSTIC ONLY. Deployed on Hedera testnet by contracts/scripts/diagnose-hts-payout.js to learn which address forms the
// HTS system contract (0x167) accepts when a contract pays out an HTS token it holds. It never reverts on an HTS failure:
// every attempt emits its response code so all variants can be compared in one run.
contract HtsProbe {
    address private constant HTS = address(0x167);

    event Result(string label, int64 code);

    function self() external view returns (address) {
        return address(this);
    }

    function associate(address token) external returns (int64 code) {
        (bool ok, bytes memory r) = HTS.call(abi.encodeWithSignature("associateToken(address,address)", address(this), token));
        code = ok && r.length >= 32 ? abi.decode(r, (int64)) : int64(-1);
        emit Result("associate", code);
    }

    function tryTransferToken(string calldata label, address token, address from, address to, int64 amount) external {
        (bool ok, bytes memory r) = HTS.call(abi.encodeWithSignature("transferToken(address,address,address,int64)", token, from, to, amount));
        emit Result(label, ok && r.length >= 32 ? abi.decode(r, (int64)) : int64(-1));
    }

    // cryptoTransfer with the single-token-transfer struct layout is not used here; the ERC20 facade is the other common path.
    function tryErc20Transfer(string calldata label, address token, address to, uint256 amount) external {
        (bool ok, bytes memory r) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        int64 code = -2; // call reverted
        if (ok) code = (r.length >= 32 && abi.decode(r, (bool))) ? int64(1) : int64(0);
        emit Result(label, code);
    }
}

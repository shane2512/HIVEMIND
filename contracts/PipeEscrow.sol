// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// @title PipeEscrow v2 (ETHGlobal continuity)
/// @notice Locks PIPE for a pipeline and releases each agent's fee only when the settlement verifier
///         presents the hash of the HCS attestation (or evidence bundle) that justifies the payment.
///
/// Changes from v1 (see docs/AUDIT_NOTE.md, finding 4):
///  - releasePayment is restricted to `verifier`. v1 had no caller restriction and no attestation reference.
///  - every release records a non-zero attestation hash on-chain and in the PaymentReleased event.
///  - payees are keyed by agentId, not wallet, so several agents may share one wallet (the built-in agents do),
///    and a payment is always tied to a role in the blueprint.
///  - the plumber is a normal payee (agentId "plumber-01").
///
/// Limits: the contract cannot read HCS. It trusts `verifier` to have checked the attestation off-chain
/// (agents/shared/core/settlement.mjs). A compromised verifier key can release pipelines early, never to a
/// wallet that was not fixed at fund() time, and never after the timeout.
contract PipeEscrow {
    enum PipelineStatus {
        UNFUNDED,
        FUNDED,
        IN_PROGRESS,
        SETTLED,
        PARTIAL_TIMEOUT
    }

    struct Pipeline {
        PipelineStatus status;
        address payer;
        uint256 totalLocked;
        uint256 totalReleased;
        uint256 timeoutAt;
        uint256 pendingPayments;
    }

    struct Payee {
        address wallet;
        uint256 amount;
        bool paid;
        bytes32 attestationHash;
    }

    IERC20 public immutable pipeToken;
    uint256 public immutable timeoutSeconds;
    address public immutable verifier;

    mapping(string => Pipeline) private pipelines;
    mapping(string => mapping(string => Payee)) private payees;

    event PipelineFunded(string pipelineId, uint256 totalAmount, uint256 timeoutAt);
    event PaymentReleased(string pipelineId, string agentId, address wallet, uint256 amount, bytes32 attestationHash);
    event PipelineSettled(string pipelineId, uint256 timestamp);
    event TimeoutClaimed(string pipelineId, address payer, uint256 refundAmount);

    address private constant HTS = address(0x167);
    /// @dev HTS response code 22 = SUCCESS.
    int64 private constant HTS_SUCCESS = 22;

    /// @notice The Hedera Token Service refused a payout; `responseCode` is the HTS response code (see Hedera ResponseCodeEnum).
    error HtsTransferFailed(int64 responseCode);

    /// @dev Pays PIPE out of this contract's balance through the HTS system contract. On a live Hedera network the ERC20
    ///      `transfer` facade reverted with empty data for contract-held balances (observed on testnet, 2026-12-04); the system
    ///      contract call returns a response code instead, so failures are diagnosable.
    function _payOut(address to, uint256 amount) private {
        require(amount <= uint256(uint64(type(int64).max)), "Amount too large");
        (bool ok, bytes memory result) = HTS.call(
            abi.encodeWithSignature(
                "transferToken(address,address,address,int64)",
                address(pipeToken),
                address(this),
                to,
                int64(uint64(amount))
            )
        );
        require(ok, "HTS call failed");
        int64 responseCode = abi.decode(result, (int64));
        if (responseCode != HTS_SUCCESS) revert HtsTransferFailed(responseCode);
    }

    modifier onlyVerifier() {
        require(msg.sender == verifier, "Only verifier");
        _;
    }

    constructor(address pipeTokenAddress, uint256 defaultTimeoutSeconds, address verifierAddress) {
        require(pipeTokenAddress != address(0), "Invalid token");
        require(defaultTimeoutSeconds > 0, "Invalid timeout");
        require(verifierAddress != address(0), "Invalid verifier");
        pipeToken = IERC20(pipeTokenAddress);
        timeoutSeconds = defaultTimeoutSeconds;
        verifier = verifierAddress;
    }

    /// @notice Associates this contract with the PIPE token through the Hedera Token Service system contract (0x167).
    ///         On Hedera a contract cannot hold an HTS token until it is associated. Anyone may call this; it is idempotent.
    function associateWithToken() external returns (int64 responseCode) {
        (bool ok, bytes memory result) = address(0x167).call(
            abi.encodeWithSignature("associateToken(address,address)", address(this), address(pipeToken))
        );
        require(ok, "HTS call failed");
        responseCode = abi.decode(result, (int64));
        // 22 = SUCCESS, 194 = TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT
        require(responseCode == 22 || responseCode == 194, "Association failed");
    }

    /// @notice Locks the total of all fees. agentIds, wallets and fees are parallel arrays; agentIds must be unique.
    function fund(
        string calldata pipelineId,
        string[] calldata agentIds,
        address[] calldata wallets,
        uint256[] calldata fees
    ) external {
        require(bytes(pipelineId).length > 0, "Missing pipelineId");
        require(agentIds.length > 0, "No agents");
        require(agentIds.length == wallets.length && agentIds.length == fees.length, "Length mismatch");

        Pipeline storage p = pipelines[pipelineId];
        require(p.status == PipelineStatus.UNFUNDED, "Already funded");

        uint256 total;
        for (uint256 i = 0; i < agentIds.length; i++) {
            require(bytes(agentIds[i]).length > 0, "Missing agentId");
            require(wallets[i] != address(0), "Invalid wallet");
            require(fees[i] > 0, "Invalid fee");
            Payee storage payee = payees[pipelineId][agentIds[i]];
            require(payee.wallet == address(0), "Duplicate agent");

            payee.wallet = wallets[i];
            payee.amount = fees[i];
            total += fees[i];
        }

        p.status = PipelineStatus.FUNDED;
        p.payer = msg.sender;
        p.totalLocked = total;
        p.timeoutAt = block.timestamp + timeoutSeconds;
        p.pendingPayments = agentIds.length;

        bool ok = pipeToken.transferFrom(msg.sender, address(this), total);
        require(ok, "Token transferFrom failed");

        emit PipelineFunded(pipelineId, total, p.timeoutAt);
    }

    /// @notice Pays one agent. Only the verifier may call. attestationHash is the sha256 of the attestation
    ///         (or evidence bundle) that was verified off-chain; it must be non-zero and is stored for audit.
    function releasePayment(string calldata pipelineId, string calldata agentId, bytes32 attestationHash) external onlyVerifier {
        Pipeline storage p = pipelines[pipelineId];
        require(
            p.status == PipelineStatus.FUNDED || p.status == PipelineStatus.IN_PROGRESS,
            "Not releasable"
        );
        require(block.timestamp < p.timeoutAt, "Pipeline timed out");
        require(attestationHash != bytes32(0), "Missing attestation hash");

        Payee storage payee = payees[pipelineId][agentId];
        require(payee.wallet != address(0), "Unknown agent");
        require(!payee.paid, "Already paid");

        payee.paid = true;
        payee.attestationHash = attestationHash;
        p.totalReleased += payee.amount;
        p.pendingPayments -= 1;
        p.status = PipelineStatus.IN_PROGRESS;

        _payOut(payee.wallet, payee.amount);
        emit PaymentReleased(pipelineId, agentId, payee.wallet, payee.amount, attestationHash);

        if (p.pendingPayments == 0) {
            p.status = PipelineStatus.SETTLED;
            emit PipelineSettled(pipelineId, block.timestamp);
        }
    }

    /// @notice After the timeout anyone may return the unreleased remainder to the payer.
    ///         Agents already paid keep their payment (PARTIAL_TIMEOUT).
    function claimTimeout(string calldata pipelineId) external {
        Pipeline storage p = pipelines[pipelineId];
        require(
            p.status == PipelineStatus.FUNDED || p.status == PipelineStatus.IN_PROGRESS,
            "Not timeout state"
        );
        require(block.timestamp >= p.timeoutAt, "Timeout not reached");

        uint256 refund = p.totalLocked - p.totalReleased;
        p.status = PipelineStatus.PARTIAL_TIMEOUT;
        p.pendingPayments = 0;

        if (refund > 0) {
            _payOut(p.payer, refund);
        }

        emit TimeoutClaimed(pipelineId, p.payer, refund);
    }

    function getPipelineStatus(string calldata pipelineId) external view returns (PipelineStatus) {
        return pipelines[pipelineId].status;
    }

    function getPipelineSummary(
        string calldata pipelineId
    )
        external
        view
        returns (
            PipelineStatus status,
            address payer,
            uint256 totalLocked,
            uint256 totalReleased,
            uint256 timeoutAt,
            uint256 pendingPayments
        )
    {
        Pipeline storage p = pipelines[pipelineId];
        return (p.status, p.payer, p.totalLocked, p.totalReleased, p.timeoutAt, p.pendingPayments);
    }

    function getPayee(
        string calldata pipelineId,
        string calldata agentId
    ) external view returns (address wallet, uint256 amount, bool paid, bytes32 attestationHash) {
        Payee storage payee = payees[pipelineId][agentId];
        return (payee.wallet, payee.amount, payee.paid, payee.attestationHash);
    }
}

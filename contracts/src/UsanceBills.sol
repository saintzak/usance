// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {IFiatTokenV2_2} from "./interfaces/IFiatTokenV2_2.sol";
import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";

/// @title UsanceBills
/// @notice Post-dated EIP-3009 bills of exchange, transferable ERC-721 receivables,
///         permit-bounded AI factoring credit lines, and provable on-chain protest/dishonor records.
/// @dev Compiled for Shanghai EVM (no Cancun opcodes, storage-based ReentrancyGuard).
///      Contract balance always satisfies usd.balanceOf(this) >= totalCredits.
contract UsanceBills is ERC721, ReentrancyGuard {
    bytes32 public constant RECEIVE_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    bytes32 public constant BILL_NONCE_TAG = keccak256("USANCE_BILL_V1");
    bytes32 public constant BUY_NONCE_TAG = keccak256("USANCE_BUY_V1");

    uint16 public constant MAX_BPS = 10_000;
    uint40 public constant MIN_GRACE_WINDOW = 300;
    uint40 public constant MAX_GRACE_WINDOW = 30 days;
    uint40 public constant MAX_TERM = 365 days;
    uint256 private constant MIN_IDENTITY_GAS = 100_000;
    uint256 private constant MIN_PROTEST_GAS = 200_000;

    enum BillStatus {
        None,
        Active,
        Settled,
        Dishonored,
        Lapsed
    }

    enum DishonorReason {
        None,
        VoidedByDebtor,
        ExpiredUnpaid
    }

    struct Terms {
        address debtor;
        address supplier;
        uint128 face;
        uint40 dueAt;
        uint40 payBy;
        bytes32 invoiceHash;
        uint256 debtorAgentId;
        bool useAgentId;
    }

    struct Bill {
        address debtor;
        address supplier;
        uint128 face;
        uint40 dueAt;
        uint40 payBy;
        uint40 drawnAt;
        uint40 protestedAt;
        uint40 resolvedAt;
        BillStatus status;
        bytes32 invoiceHash;
        bytes32 creditKey;
        uint256 debtorAgentId;
        bool agentVerified;
        bytes debtorSig;
    }

    struct Listing {
        uint128 price;
        uint40 expiry;
        uint64 version;
        bool active;
    }

    struct CreditRecord {
        uint32 activeCount;
        uint32 settledCount;
        uint32 dishonoredCount;
        uint32 lapsedCount;
        uint32 uniqueSuppliersSettled;
        uint128 activeFace;
        uint128 totalSettledFace;
        uint128 totalDishonoredFace;
    }

    struct LineParams {
        address agent;
        uint128 totalCap;
        uint128 maxBillFace;
        uint128 maxDebtorExposure;
        uint40 maxTerm;
        uint40 expiry;
        uint16 minDiscountBps;
        uint16 minDistinctSuppliers;
        bool requireZeroDishonor;
        bool requireVerifiedAgent;
        bool requireDebtorAllowlist;
    }

    struct CreditLine {
        address treasury;
        address agent;
        uint128 totalCap;
        uint128 spent;
        uint128 maxBillFace;
        uint128 maxDebtorExposure;
        uint40 maxTerm;
        uint40 expiry;
        uint16 minDiscountBps;
        uint16 minDistinctSuppliers;
        bool requireZeroDishonor;
        bool requireVerifiedAgent;
        bool requireDebtorAllowlist;
        bool revoked;
    }

    IFiatTokenV2_2 public immutable usd;
    address public immutable identityRegistry;

    uint256 public totalCredits;
    uint256 public nextLineId = 1;

    uint256[] private _allBillIds;
    mapping(uint256 billId => Bill) private _bills;
    mapping(uint256 billId => Listing) public listings;
    mapping(address debtor => uint256[]) private _debtorBillIds;
    mapping(address debtor => CreditRecord) public addressRecords;
    mapping(bytes32 creditKey => CreditRecord) public agentRecords;
    mapping(address debtor => mapping(address supplier => bool)) public debtorSettledSupplier;
    mapping(bytes32 creditKey => mapping(address supplier => bool)) public agentSettledSupplier;

    mapping(uint256 lineId => CreditLine) public creditLines;
    mapping(uint256 lineId => mapping(address debtor => bool)) public lineDebtorAllowed;
    mapping(uint256 lineId => mapping(address debtor => uint128)) public lineDebtorExposure;
    mapping(uint256 billId => uint256 lineId) public billActiveLine;
    mapping(address account => uint256) public credits;

    event BillDrawn(
        uint256 indexed billId,
        address indexed debtor,
        address indexed supplier,
        uint128 face,
        uint40 dueAt,
        uint40 payBy,
        bytes32 invoiceHash,
        uint256 debtorAgentId,
        bool agentVerified
    );
    event BillListed(uint256 indexed billId, address indexed seller, uint128 price, uint40 expiry, uint64 version);
    event BillDelisted(uint256 indexed billId, uint64 version);
    event BillSold(
        uint256 indexed billId,
        address indexed seller,
        address indexed buyer,
        uint128 price,
        uint256 lineId
    );
    event BillProtested(uint256 indexed billId, address indexed debtor, address indexed protester, uint40 protestedAt);
    event BillSettled(uint256 indexed billId, address indexed debtor, address indexed holder, uint128 face);
    event BillDishonored(
        uint256 indexed billId,
        address indexed debtor,
        address indexed holder,
        uint128 face,
        DishonorReason reason
    );
    event BillLapsed(uint256 indexed billId, address indexed debtor, address indexed holder, uint128 face);
    event CreditLineOpened(
        uint256 indexed lineId,
        address indexed treasury,
        address indexed agent,
        uint128 totalCap,
        uint16 minDiscountBps,
        uint40 expiry
    );
    event LineDebtorUpdated(uint256 indexed lineId, address indexed debtor, bool allowed);
    event CreditLineRevoked(uint256 indexed lineId, address indexed treasury);
    event CreditAccrued(address indexed account, uint256 amount);
    event CreditWithdrawn(address indexed account, address indexed to, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error TypehashMismatch();
    error SelfDrawnBill();
    error InvalidSchedule();
    error BillAlreadyExists(uint256 billId);
    error BillNotActive(uint256 billId);
    error AuthorizationAlreadyConsumed();
    error InvalidDebtorSignature();
    error DebtorNotAuthorizedForAgent(address debtor, uint256 agentId);
    error InsufficientGasForIdentityCheck();
    error InsufficientGasForProtest();
    error NotBillOwner();
    error InvalidPrice();
    error InvalidExpiry();
    error ListingNotActive();
    error ListingExpired();
    error BillMatured();
    error PriceMismatch(uint128 actual, uint128 expected);
    error InvalidBuyer();
    error NotYetDue(uint40 dueAt, uint256 currentTimestamp);
    error PastPayBy(uint40 payBy, uint256 currentTimestamp);
    error TokenPaused();
    error AlreadyProtested();
    error DebtorSolvent();
    error NotDishonorable();
    error InvalidLineParams();
    error InsufficientAllowance();
    error InsufficientTreasuryBalance();
    error LineNotFound();
    error NotLineTreasury();
    error NotLineAgent();
    error LineRevoked();
    error LineExpired();
    error DiscountBelowFloor(uint128 price, uint256 maxAllowedPrice);
    error ExceedsMaxBillFace();
    error ExceedsLineCap();
    error ExceedsMaxTerm();
    error ExceedsDebtorExposure();
    error DebtorNotApproved();
    error DebtorHasDishonor();
    error AgentIdentityRequired();
    error InsufficientCreditHistory();
    error AccountFrozen();
    error NoCreditAvailable();
    error TransferFailed();

    constructor(address usdToken, address registry) ERC721("Usance Trade Bill", "USANCE") {
        if (usdToken == address(0)) revert ZeroAddress();
        usd = IFiatTokenV2_2(usdToken);
        if (usd.RECEIVE_WITH_AUTHORIZATION_TYPEHASH() != RECEIVE_WITH_AUTHORIZATION_TYPEHASH) {
            revert TypehashMismatch();
        }
        identityRegistry = registry;
    }

    // --- Deterministic nonce & key helpers ---

    function billNonce(Terms calldata t) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                BILL_NONCE_TAG,
                block.chainid,
                address(this),
                t.debtor,
                t.supplier,
                t.face,
                t.dueAt,
                t.payBy,
                t.invoiceHash,
                t.debtorAgentId,
                t.useAgentId
            )
        );
    }

    function buyNonce(uint256 billId, uint128 price, uint64 listingVersion, address buyer)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(BUY_NONCE_TAG, block.chainid, address(this), billId, price, listingVersion, buyer));
    }

    function computeAgentCreditKey(uint256 agentId, address ownerAtDraw) public pure returns (bytes32) {
        return keccak256(abi.encode("ERC8004", agentId, ownerAtDraw));
    }

    function computeAddressCreditKey(address debtor) public pure returns (bytes32) {
        return keccak256(abi.encode("ADDR", debtor));
    }

    // --- Bill issuance ---

    function draw(Terms calldata t, bytes calldata debtorSig) external nonReentrant returns (uint256 billId) {
        if (t.debtor == address(0) || t.supplier == address(0)) revert ZeroAddress();
        if (t.debtor == t.supplier) revert SelfDrawnBill();
        if (t.face == 0) revert ZeroAmount();
        if (t.dueAt <= block.timestamp) revert InvalidSchedule();
        if (t.dueAt > block.timestamp + MAX_TERM) revert InvalidSchedule();
        if (t.payBy < t.dueAt + MIN_GRACE_WINDOW) revert InvalidSchedule();
        if (t.payBy > t.dueAt + MAX_GRACE_WINDOW) revert InvalidSchedule();

        bytes32 nonce = billNonce(t);
        billId = uint256(nonce);
        if (_bills[billId].status != BillStatus.None) revert BillAlreadyExists(billId);
        if (usd.authorizationState(t.debtor, nonce)) revert AuthorizationAlreadyConsumed();

        bytes32 digest = _eip3009ReceiveDigest(t.debtor, t.face, t.dueAt, t.payBy, nonce);
        if (!SignatureChecker.isValidSignatureNow(t.debtor, digest, debtorSig)) {
            revert InvalidDebtorSignature();
        }

        (bool verified, address agentOwner) = _verifyAgentIdentity(t.debtor, t.debtorAgentId, t.useAgentId);
        // Key ERC-8004 credit by (agentId, agentOwner) so approved operators share the owner's history.
        bytes32 creditKey = verified
            ? computeAgentCreditKey(t.debtorAgentId, agentOwner)
            : computeAddressCreditKey(t.debtor);

        _bills[billId] = Bill({
            debtor: t.debtor,
            supplier: t.supplier,
            face: t.face,
            dueAt: t.dueAt,
            payBy: t.payBy,
            drawnAt: uint40(block.timestamp),
            protestedAt: 0,
            resolvedAt: 0,
            status: BillStatus.Active,
            invoiceHash: t.invoiceHash,
            creditKey: creditKey,
            debtorAgentId: t.debtorAgentId,
            agentVerified: verified,
            debtorSig: debtorSig
        });

        _allBillIds.push(billId);
        _debtorBillIds[t.debtor].push(billId);

        CreditRecord storage addrRec = addressRecords[t.debtor];
        addrRec.activeCount += 1;
        addrRec.activeFace += t.face;

        if (verified) {
            CreditRecord storage agentRec = agentRecords[creditKey];
            agentRec.activeCount += 1;
            agentRec.activeFace += t.face;
        }

        _mint(t.supplier, billId);

        emit BillDrawn(
            billId,
            t.debtor,
            t.supplier,
            t.face,
            t.dueAt,
            t.payBy,
            t.invoiceHash,
            t.debtorAgentId,
            verified
        );
    }

    // --- Secondary market (direct gasless buy) ---

    function list(uint256 billId, uint128 askPrice, uint40 expiry) external {
        Bill storage b = _bills[billId];
        if (b.status != BillStatus.Active) revert BillNotActive(billId);
        if (usd.authorizationState(b.debtor, bytes32(billId))) revert AuthorizationAlreadyConsumed();
        if (ownerOf(billId) != msg.sender) revert NotBillOwner();
        if (askPrice == 0 || askPrice > b.face) revert InvalidPrice();
        // Listing must close strictly before maturity so buys cannot race settlement.
        if (expiry <= block.timestamp || expiry >= b.dueAt) revert InvalidExpiry();

        Listing storage l = listings[billId];
        l.version += 1;
        l.price = askPrice;
        l.expiry = expiry;
        l.active = true;

        emit BillListed(billId, msg.sender, askPrice, expiry, l.version);
    }

    function delist(uint256 billId) external {
        if (ownerOf(billId) != msg.sender) revert NotBillOwner();
        Listing storage l = listings[billId];
        if (!l.active) return;

        l.version += 1;
        l.price = 0;
        l.expiry = 0;
        l.active = false;

        emit BillDelisted(billId, l.version);
    }

    function buy(
        uint256 billId,
        uint128 expectedPrice,
        address buyer,
        uint256 validAfter,
        uint256 validBefore,
        bytes calldata buyerSig
    ) external nonReentrant {
        Bill storage b = _bills[billId];
        if (b.status != BillStatus.Active) revert BillNotActive(billId);
        if (block.timestamp >= b.dueAt) revert BillMatured();
        if (usd.authorizationState(b.debtor, bytes32(billId))) revert AuthorizationAlreadyConsumed();

        Listing storage l = listings[billId];
        if (!l.active) revert ListingNotActive();
        if (block.timestamp > l.expiry) revert ListingExpired();
        if (l.price != expectedPrice) revert PriceMismatch(l.price, expectedPrice);

        address seller = ownerOf(billId);
        if (buyer == address(0) || buyer == seller) revert InvalidBuyer();

        bytes32 nonce = buyNonce(billId, expectedPrice, l.version, buyer);

        // _transfer invokes _update, which clears the listing and increments listing.version.
        _transfer(seller, buyer, billId);

        usd.receiveWithAuthorization(buyer, address(this), expectedPrice, validAfter, validBefore, nonce, buyerSig);
        _payoutOrCredit(seller, expectedPrice);

        emit BillSold(billId, seller, buyer, expectedPrice, 0);
    }

    // --- Permit-bounded AI factoring credit lines ---

    function openLine(LineParams calldata p) external returns (uint256 lineId) {
        if (usd.allowance(msg.sender, address(this)) < p.totalCap) revert InsufficientAllowance();
        return _createLine(msg.sender, p);
    }

    function openLineWithPermit(LineParams calldata p, uint256 permitDeadline, bytes calldata permitSig)
        external
        returns (uint256 lineId)
    {
        // Wrap permit in try/catch to resist front-running DoS, then enforce the allowance floor.
        try usd.permit(msg.sender, address(this), p.totalCap, permitDeadline, permitSig) {} catch {}
        if (usd.allowance(msg.sender, address(this)) < p.totalCap) revert InsufficientAllowance();
        return _createLine(msg.sender, p);
    }

    function setLineDebtor(uint256 lineId, address debtor, bool allowed) external {
        CreditLine storage line = creditLines[lineId];
        if (line.treasury == address(0)) revert LineNotFound();
        if (line.treasury != msg.sender) revert NotLineTreasury();
        if (debtor == address(0)) revert ZeroAddress();

        lineDebtorAllowed[lineId][debtor] = allowed;
        emit LineDebtorUpdated(lineId, debtor, allowed);
    }

    function revokeLine(uint256 lineId) external {
        CreditLine storage line = creditLines[lineId];
        if (line.treasury == address(0)) revert LineNotFound();
        if (line.treasury != msg.sender) revert NotLineTreasury();
        if (line.revoked) return;

        line.revoked = true;
        emit CreditLineRevoked(lineId, msg.sender);
    }

    function buyWithLine(uint256 lineId, uint256 billId, uint128 maxPrice) external nonReentrant {
        CreditLine storage line = creditLines[lineId];
        if (line.treasury == address(0)) revert LineNotFound();
        if (msg.sender != line.agent) revert NotLineAgent();
        if (line.revoked) revert LineRevoked();
        if (block.timestamp > line.expiry) revert LineExpired();

        Bill storage b = _bills[billId];
        if (b.status != BillStatus.Active) revert BillNotActive(billId);
        if (usd.authorizationState(b.debtor, bytes32(billId))) revert AuthorizationAlreadyConsumed();

        Listing storage l = listings[billId];
        if (!l.active) revert ListingNotActive();
        if (block.timestamp > l.expiry) revert ListingExpired();

        uint128 price = l.price;
        if (price > maxPrice) revert PriceMismatch(price, maxPrice);

        // Enforce on-chain desk risk mandate invariants.
        uint256 maxAllowedPrice = (uint256(b.face) * (MAX_BPS - line.minDiscountBps)) / MAX_BPS;
        if (price > maxAllowedPrice) revert DiscountBelowFloor(price, maxAllowedPrice);
        if (b.face > line.maxBillFace) revert ExceedsMaxBillFace();
        if (uint256(line.spent) + price > line.totalCap) revert ExceedsLineCap();
        if (b.dueAt <= block.timestamp || b.dueAt - block.timestamp > line.maxTerm) revert ExceedsMaxTerm();
        if (uint256(lineDebtorExposure[lineId][b.debtor]) + b.face > line.maxDebtorExposure) {
            revert ExceedsDebtorExposure();
        }
        if (line.requireDebtorAllowlist && !lineDebtorAllowed[lineId][b.debtor]) {
            revert DebtorNotApproved();
        }

        CreditRecord storage addrRec = addressRecords[b.debtor];
        if (line.requireZeroDishonor) {
            if (addrRec.dishonoredCount > 0) revert DebtorHasDishonor();
            if (b.agentVerified && agentRecords[b.creditKey].dishonoredCount > 0) {
                revert DebtorHasDishonor();
            }
        }
        if (line.requireVerifiedAgent && !b.agentVerified) revert AgentIdentityRequired();
        if (addrRec.uniqueSuppliersSettled < line.minDistinctSuppliers) revert InsufficientCreditHistory();

        if (usd.allowance(line.treasury, address(this)) < price) revert InsufficientAllowance();
        if (usd.balanceOf(line.treasury) < price) revert InsufficientTreasuryBalance();

        address seller = ownerOf(billId);
        if (seller == line.treasury) revert InvalidBuyer();

        // Transfer NFT to treasury first so _update releases any prior line exposure and clears listing.
        _transfer(seller, line.treasury, billId);

        line.spent += price;
        lineDebtorExposure[lineId][b.debtor] += b.face;
        billActiveLine[billId] = lineId;

        bool pulled = usd.transferFrom(line.treasury, address(this), price);
        if (!pulled) revert TransferFailed();
        _payoutOrCredit(seller, price);

        emit BillSold(billId, seller, line.treasury, price, lineId);
    }

    // --- Maturity protest, settlement & provable dishonor/lapse ---

    /// @notice Records a formal protest during the maturity window using view-only fault proofs
    ///         so an uncollected bill cannot unfairly brand a solvent debtor.
    function protest(uint256 billId) external nonReentrant {
        if (gasleft() < MIN_PROTEST_GAS) revert InsufficientGasForProtest();
        Bill storage b = _bills[billId];
        if (b.status != BillStatus.Active) revert BillNotActive(billId);
        if (b.protestedAt != 0) revert AlreadyProtested();
        if (block.timestamp <= b.dueAt) revert NotYetDue(b.dueAt, block.timestamp);
        if (block.timestamp >= b.payBy) revert PastPayBy(b.payBy, block.timestamp);
        if (usd.paused()) revert TokenPaused();

        bool debtorFault = usd.authorizationState(b.debtor, bytes32(billId))
            || usd.balanceOf(b.debtor) < b.face
            || usd.isBlacklisted(b.debtor)
            || !SignatureChecker.isValidSignatureNow(b.debtor, _billDigest(b, billId), b.debtorSig);
        if (!debtorFault) revert DebtorSolvent();

        b.protestedAt = uint40(block.timestamp);
        emit BillProtested(billId, b.debtor, msg.sender, b.protestedAt);
    }

    function settle(uint256 billId) external nonReentrant {
        Bill storage b = _bills[billId];
        if (b.status != BillStatus.Active) revert BillNotActive(billId);
        // EIP-3009 enforces strict inequalities: validAfter < block.timestamp < validBefore.
        if (block.timestamp <= b.dueAt) revert NotYetDue(b.dueAt, block.timestamp);
        if (block.timestamp >= b.payBy) revert PastPayBy(b.payBy, block.timestamp);

        address holder = ownerOf(billId);

        b.status = BillStatus.Settled;
        b.resolvedAt = uint40(block.timestamp);
        _clearListingIfActive(billId);
        _releaseLineExposure(billId, b.debtor, b.face);

        CreditRecord storage addrRec = addressRecords[b.debtor];
        addrRec.activeCount -= 1;
        addrRec.activeFace -= b.face;
        addrRec.settledCount += 1;
        addrRec.totalSettledFace += b.face;
        if (!debtorSettledSupplier[b.debtor][b.supplier]) {
            debtorSettledSupplier[b.debtor][b.supplier] = true;
            addrRec.uniqueSuppliersSettled += 1;
        }

        if (b.agentVerified) {
            CreditRecord storage agentRec = agentRecords[b.creditKey];
            agentRec.activeCount -= 1;
            agentRec.activeFace -= b.face;
            agentRec.settledCount += 1;
            agentRec.totalSettledFace += b.face;
            if (!agentSettledSupplier[b.creditKey][b.supplier]) {
                agentSettledSupplier[b.creditKey][b.supplier] = true;
                agentRec.uniqueSuppliersSettled += 1;
            }
        }

        usd.receiveWithAuthorization(
            b.debtor,
            address(this),
            uint256(b.face),
            uint256(b.dueAt),
            uint256(b.payBy),
            bytes32(billId),
            b.debtorSig
        );
        _payoutOrCredit(holder, b.face);

        emit BillSettled(billId, b.debtor, holder, b.face);
    }

    /// @notice Finalizes a voided or expired bill: marks Dishonored only with objective debtor fault
    ///         (voided authorization or protested non-payment), otherwise marks neutral Lapsed.
    function dishonor(uint256 billId) external nonReentrant {
        Bill storage b = _bills[billId];
        if (b.status != BillStatus.Active) revert BillNotActive(billId);

        address holder = ownerOf(billId);

        if (block.timestamp < b.payBy) {
            if (usd.authorizationState(b.debtor, bytes32(billId))) {
                _recordDishonor(b, billId, holder, DishonorReason.VoidedByDebtor);
                return;
            }
            revert NotDishonorable();
        }

        if (b.protestedAt != 0) {
            _recordDishonor(b, billId, holder, DishonorReason.ExpiredUnpaid);
            return;
        }

        // Unprotested expiry: holder failed to collect, so debtor's credit record stays clean.
        b.status = BillStatus.Lapsed;
        b.resolvedAt = uint40(block.timestamp);
        _clearListingIfActive(billId);
        _releaseLineExposure(billId, b.debtor, b.face);

        CreditRecord storage addrRec = addressRecords[b.debtor];
        addrRec.activeCount -= 1;
        addrRec.activeFace -= b.face;
        addrRec.lapsedCount += 1;

        if (b.agentVerified) {
            CreditRecord storage agentRec = agentRecords[b.creditKey];
            agentRec.activeCount -= 1;
            agentRec.activeFace -= b.face;
            agentRec.lapsedCount += 1;
        }

        emit BillLapsed(billId, b.debtor, holder, b.face);
    }

    function withdraw(address to) external nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (usd.isBlacklisted(msg.sender)) revert AccountFrozen();

        uint256 amount = credits[msg.sender];
        if (amount == 0) revert NoCreditAvailable();

        credits[msg.sender] = 0;
        totalCredits -= amount;

        bool ok = usd.transfer(to, amount);
        if (!ok) revert TransferFailed();

        emit CreditWithdrawn(msg.sender, to, amount);
    }

    // --- Read views for UI (avoids scanning >1,000-block RPC log ranges) ---

    function billCount() external view returns (uint256) {
        return _allBillIds.length;
    }

    function billIdAt(uint256 index) external view returns (uint256) {
        return _allBillIds[index];
    }

    function getBill(uint256 billId) external view returns (Bill memory) {
        return _bills[billId];
    }

    function getBillIds(uint256 offset, uint256 limit) external view returns (uint256[] memory ids) {
        uint256 len = _allBillIds.length;
        if (offset >= len || limit == 0) return new uint256[](0);
        uint256 end = offset + limit > len ? len : offset + limit;
        ids = new uint256[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            ids[i - offset] = _allBillIds[i];
        }
    }

    function getDebtorBillIds(address debtor) external view returns (uint256[] memory) {
        return _debtorBillIds[debtor];
    }

    // --- Internal helpers ---

    function _eip3009ReceiveDigest(address debtor, uint128 face, uint40 dueAt, uint40 payBy, bytes32 nonce)
        private
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(
            abi.encode(
                RECEIVE_WITH_AUTHORIZATION_TYPEHASH,
                debtor,
                address(this),
                uint256(face),
                uint256(dueAt),
                uint256(payBy),
                nonce
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", usd.DOMAIN_SEPARATOR(), structHash));
    }

    function _billDigest(Bill storage b, uint256 billId) private view returns (bytes32) {
        return _eip3009ReceiveDigest(b.debtor, b.face, b.dueAt, b.payBy, bytes32(billId));
    }

    function _recordDishonor(Bill storage b, uint256 billId, address holder, DishonorReason reason) private {
        b.status = BillStatus.Dishonored;
        b.resolvedAt = uint40(block.timestamp);
        _clearListingIfActive(billId);
        _releaseLineExposure(billId, b.debtor, b.face);

        CreditRecord storage addrRec = addressRecords[b.debtor];
        addrRec.activeCount -= 1;
        addrRec.activeFace -= b.face;
        addrRec.dishonoredCount += 1;
        addrRec.totalDishonoredFace += b.face;

        if (b.agentVerified) {
            CreditRecord storage agentRec = agentRecords[b.creditKey];
            agentRec.activeCount -= 1;
            agentRec.activeFace -= b.face;
            agentRec.dishonoredCount += 1;
            agentRec.totalDishonoredFace += b.face;
        }

        emit BillDishonored(billId, b.debtor, holder, b.face, reason);
    }

    function _createLine(address treasury, LineParams calldata p) private returns (uint256 lineId) {
        if (p.agent == address(0)) revert ZeroAddress();
        if (p.totalCap == 0 || p.maxBillFace == 0 || p.maxDebtorExposure == 0 || p.maxTerm == 0) {
            revert InvalidLineParams();
        }
        if (p.expiry <= block.timestamp || p.minDiscountBps >= MAX_BPS) revert InvalidLineParams();

        lineId = nextLineId++;
        creditLines[lineId] = CreditLine({
            treasury: treasury,
            agent: p.agent,
            totalCap: p.totalCap,
            spent: 0,
            maxBillFace: p.maxBillFace,
            maxDebtorExposure: p.maxDebtorExposure,
            maxTerm: p.maxTerm,
            expiry: p.expiry,
            minDiscountBps: p.minDiscountBps,
            minDistinctSuppliers: p.minDistinctSuppliers,
            requireZeroDishonor: p.requireZeroDishonor,
            requireVerifiedAgent: p.requireVerifiedAgent,
            requireDebtorAllowlist: p.requireDebtorAllowlist,
            revoked: false
        });

        emit CreditLineOpened(lineId, treasury, p.agent, p.totalCap, p.minDiscountBps, p.expiry);
    }

    function _verifyAgentIdentity(address debtor, uint256 agentId, bool useAgentId)
        private
        view
        returns (bool verified, address agentOwner)
    {
        if (!useAgentId || identityRegistry == address(0) || identityRegistry.code.length == 0) {
            return (false, address(0));
        }
        // Guard against 63/64 relayer gas-starvation silently downgrading identity checks.
        if (gasleft() < MIN_IDENTITY_GAS) revert InsufficientGasForIdentityCheck();

        try IIdentityRegistry(identityRegistry).isAuthorizedOrOwner(debtor, agentId) returns (bool ok) {
            if (!ok) revert DebtorNotAuthorizedForAgent(debtor, agentId);
            try IIdentityRegistry(identityRegistry).ownerOf(agentId) returns (address owner) {
                if (owner == address(0)) return (false, address(0));
                return (true, owner);
            } catch {
                return (false, address(0));
            }
        } catch {
            // Graceful fallback when registry is unavailable or tokenId does not exist.
            return (false, address(0));
        }
    }

    function _clearListingIfActive(uint256 billId) private {
        Listing storage l = listings[billId];
        if (!l.active) return;
        l.version += 1;
        l.price = 0;
        l.expiry = 0;
        l.active = false;
        emit BillDelisted(billId, l.version);
    }

    function _releaseLineExposure(uint256 billId, address debtor, uint128 face) private {
        uint256 activeLine = billActiveLine[billId];
        if (activeLine == 0) return;
        billActiveLine[billId] = 0;
        lineDebtorExposure[activeLine][debtor] -= face;
    }

    function _payoutOrCredit(address recipient, uint256 amount) private {
        (bool ok, bytes memory ret) =
            address(usd).call(abi.encodeCall(IFiatTokenV2_2.transfer, (recipient, amount)));
        if (ok && (ret.length == 0 || abi.decode(ret, (bool)))) {
            return;
        }
        credits[recipient] += amount;
        totalCredits += amount;
        emit CreditAccrued(recipient, amount);
    }

    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0)) {
            // Resolved bills stay pinned to their final holder as immutable on-chain receipts.
            if (_bills[tokenId].status != BillStatus.Active) revert BillNotActive(tokenId);

            Listing storage l = listings[tokenId];
            l.version += 1;
            if (l.active) {
                l.price = 0;
                l.expiry = 0;
                l.active = false;
                emit BillDelisted(tokenId, l.version);
            }
            uint256 activeLine = billActiveLine[tokenId];
            if (activeLine != 0 && from == creditLines[activeLine].treasury && to != from) {
                billActiveLine[tokenId] = 0;
                lineDebtorExposure[activeLine][_bills[tokenId].debtor] -= _bills[tokenId].face;
            }
        }
    }
}

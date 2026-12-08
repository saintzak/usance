// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title MockIdentityRegistry
/// @notice Minimal local stand-in for Aevum's ERC-8004 AgentIdentity registry. FOR TESTING ONLY.
contract MockIdentityRegistry is ERC721 {
    uint256 public nextId;
    bool public forceRevert;
    mapping(uint256 agentId => string) private _uris;
    mapping(uint256 agentId => mapping(string key => bytes)) private _meta;

    error ForcedRegistryFailure();

    constructor() ERC721("AgentIdentity", "AGENT") {}

    function setForceRevert(bool flag) external {
        forceRevert = flag;
    }

    function register(string calldata agentURI) external returns (uint256 agentId) {
        agentId = nextId++;
        _mint(msg.sender, agentId);
        _uris[agentId] = agentURI;
        _meta[agentId]["agentWallet"] = abi.encodePacked(msg.sender);
    }

    function tokenURI(uint256 agentId) public view override returns (string memory) {
        _requireOwned(agentId);
        return _uris[agentId];
    }

    function setMetadata(uint256 agentId, string calldata key, bytes calldata value) external {
        require(isAuthorizedOrOwner(msg.sender, agentId), "not authorized");
        _meta[agentId][key] = value;
    }

    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory) {
        return _meta[agentId][key];
    }

    function isAuthorizedOrOwner(address spender, uint256 agentId) public view returns (bool) {
        if (forceRevert) revert ForcedRegistryFailure();
        address owner = ownerOf(agentId);
        return spender == owner || getApproved(agentId) == spender || isApprovedForAll(owner, spender);
    }
}

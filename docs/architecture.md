# System Architecture and Workflows

This document outlines the architecture, component interactions, and sequential workflows of the Tamper-Proof Online Examination Result Management System.

## High-Level System Architecture

```mermaid
graph TB
    subgraph Client Tier
        UI[React 18 Single Page Application]
        MM[MetaMask Browser Extension]
    end

    subgraph Authentication Backend
        API[Express 4.x Auth API]
        DB[(SQLite auth.db)]
    end

    subgraph Blockchain Tier
        Node[Ethereum JSON-RPC Node / Hardhat Network]
        SC[ExamResultRegistry Smart Contract]
    end

    UI -->|1. Enter ID and Password| API
    API -->|Query bcrypt hash| DB
    API -->|2. Return cryptographic nonce challenge| UI
    UI -->|3. Request personal_sign| MM
    MM -->|4. Return ECDSA signature| UI
    UI -->|5. Submit signature challenge| API
    API -->|6. Verify on-chain registration| SC
    API -->|7. Issue short-lived JWT| UI

    UI -->|Direct On-Chain Transactions via BrowserProvider| SC
    UI -->|Public Verification without login| SC
    SC -->|Emit privacy-preserving events| Node
```

## Authentication and Login Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Admin / Faculty / Student)
    participant UI as React Frontend
    participant MM as MetaMask Wallet
    participant API as Express Auth Backend
    participant DB as SQLite DB
    participant SC as ExamResultRegistry Contract

    User->>UI: Enter ID and Password
    UI->>API: POST /api/auth/login { id, password }
    API->>DB: Fetch user by id
    Note over API,DB: Check failed attempts & lockout
    API->>API: Verify bcrypt password hash
    API->>DB: Store 5-minute single-use nonce
    API-->>UI: Return nonce challenge message

    UI->>MM: personal_sign(nonceMessage, connectedAccount)
    MM-->>UI: Return ECDSA signature

    UI->>API: POST /api/auth/verify { id, signature }
    API->>API: Recover signer address from signature
    API->>SC: getWalletById(id)
    SC-->>API: Return registered on-chain wallet
    Note over API: Assert recovered wallet == on-chain wallet
    API->>SC: getUser(wallet)
    SC-->>API: Return User struct
    Note over API: Assert user.active == true
    API->>DB: Invalidate single-use nonce
    API-->>UI: Return JWT token (1h) and role
    UI->>UI: Store JWT in sessionStorage and redirect
```

## Result Lifecycle Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Faculty as Faculty Member
    actor Admin as System Administrator
    actor Student as Student / Public
    participant UI as React Frontend
    participant SC as ExamResultRegistry Contract

    Note over Faculty,SC: Phase 1: Uploading and Publishing Result
    Faculty->>UI: Input marks (DSA: 82, OS: 74, etc.)
    UI->>SC: uploadResult(rollNo, examId, subjects, marks, maxMarks)
    SC->>SC: Verify student belongs to faculty's class
    SC->>SC: Store draft result at Version 1
    SC-->>UI: Emit ResultDrafted event (hash only, no marks)

    Faculty->>UI: Click Publish Result
    UI->>SC: publishResult(rollNo, examId)
    SC->>SC: Mark status as Published (irreversible)
    SC-->>UI: Emit ResultPublished event

    Note over Student,SC: Phase 2: Result Inspection & Public Verification
    Student->>UI: Navigate to My Result / Verify
    UI->>SC: getResult(rollNo, examId) / verifyResult(rollNo, examId, hash)
    SC-->>UI: Return marks or boolean validation flag

    Note over Faculty,SC: Phase 3: Correction Workflow
    Faculty->>UI: Submit correction (DSA: 85) with reason
    UI->>SC: requestCorrection(rollNo, examId, newSubjects, newMarks, newMaxMarks, reason)
    SC->>SC: Create CorrectionRequest (Status: Pending)
    SC-->>UI: Emit CorrectionRequested event

    Admin->>UI: Review original vs proposed marks
    Admin->>SC: approveCorrection(requestId)
    SC->>SC: Increment currentVersion to 2
    SC->>SC: Store Version 2 (immutable snapshot)
    SC-->>UI: Emit CorrectionApproved event
    Note over SC: Version 1 remains intact in audit history
```

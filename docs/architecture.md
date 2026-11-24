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
        MAIL[Nodemailer SMTP Service]
    end

    subgraph Blockchain Tier
        Node[Ethereum JSON-RPC Node / Hardhat Network]
        SC[ExamResultRegistry Smart Contract]
    end

    UI -->|1. On-Chain Registration Transaction| SC
    UI -->|2. POST /api/admin/invitations| API
    API -->|3. Verify User Active On-Chain| SC
    API -->|4. Store SHA-256 Token Hash & Email| DB
    API -->|5. Dispatch Plain-Text Email with Fragment Link| MAIL
    MAIL -->|6. Deliver Email to User| User[Faculty / Student]
    User -->|7. Open /activate#token=...| UI
    UI -->|8. Request personal_sign| MM
    MM -->|9. Sign Nonce Challenge| UI
    UI -->|10. POST /api/auth/activate/complete| API
    API -->|11. Verify Wallet Match & Store Hash| DB

    UI -->|Login with ID + Password| API
    API -->|Verify Signature & Token Version| SC
    API -->|Issue 1-Hour JWT| UI
    UI -->|Direct Result Publishing & Corrections| SC
    UI -->|Public Verification without Login| SC
```

## Account Invitation and Activation Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Admin as System Administrator
    actor User as Faculty / Student User
    participant UI as React Frontend
    participant MM as MetaMask Wallet
    participant API as Express Auth Backend
    participant DB as SQLite DB
    participant SC as ExamResultRegistry Contract

    Note over Admin,SC: Step 1: On-Chain Registration
    Admin->>UI: Enter User Details & Wallet
    UI->>SC: registerFaculty(...) / registerStudent(...)
    SC-->>UI: Transaction Confirmed (Emits UserRegistered)

    Note over Admin,API: Step 2: Email Invitation Dispatch
    UI->>API: POST /api/admin/invitations { users: [{ id, email }] }
    API->>SC: getWalletById(id)
    SC-->>API: Return on-chain wallet
    API->>SC: getUser(wallet)
    SC-->>API: Return user status (active == true)
    API->>DB: Store user email & SHA-256 token hash (expires in 48h)
    API->>User: Send Email: Link to {APP_URL}/activate#token={token}
    API-->>UI: Return delivery status (Sent / Pending / Failed)

    Note over User,MM: Step 3: Activation via URL Fragment & Wallet Signature
    User->>UI: Clicks activation link in email
    UI->>UI: Read token from URL fragment (#token=)
    UI->>UI: Remove fragment from address bar (history.replaceState)
    UI->>API: POST /api/auth/activate/start { token }
    API->>DB: Lookup valid token hash (SHA-256)
    API->>SC: Verify user is active on-chain
    API->>DB: Set single-use 5-minute nonce
    API-->>UI: Return nonce message & expectedWallet
    Note over UI,MM: Verify connected MetaMask matches expectedWallet
    UI->>MM: personal_sign(nonceMessage, connectedAccount)
    MM-->>UI: Return ECDSA signature
    User->>UI: Enter chosen password & confirm
    UI->>API: POST /api/auth/activate/complete { token, signature, newPassword }
    API->>API: Recover address from signature
    Note over API: Assert recovered address == registered on-chain wallet
    API->>API: Verify password complexity (min 8 chars, letter + digit)
    API->>DB: Store bcrypt hash (cost 12), mark token used, set status Activated
    API-->>UI: Return success confirmation
    UI->>UI: Redirect to /login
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
    Note over API,DB: Check failed attempts & 15-minute lockout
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
    API-->>UI: Return JWT token (1h) containing tokenVersion
    UI->>UI: Store JWT in sessionStorage and redirect

    Note over API,DB: Immediate Session Revocation
    Note over Admin,API: If Admin resets password or user changes password,
    Note over Admin,API: DB increments token_version, instantly invalidating all prior JWTs.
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

    Note over Faculty,Admin: Phase 3: Correction & Dual Governance
    Faculty->>UI: requestCorrection(rollNo, examId, newMarks, reason)
    SC->>SC: Store pending correction request
    SC-->>UI: Emit CorrectionRequested event

    Admin->>UI: Review side-by-side comparison
    Admin->>SC: approveCorrection(requestId)
    SC->>SC: Lock Version 1 into history, activate Version 2
    SC-->>UI: Emit CorrectionApproved event
```
